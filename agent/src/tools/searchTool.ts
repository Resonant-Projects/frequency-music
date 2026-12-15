import { tool } from "@langchain/core/tools";
import { z } from "zod";
import {
  appendRemoteAuditEvent,
  type ToolCaller,
} from "../graphs/shared/audit.js";
import { capturePriority } from "../shared/capturePriority.js";
import { redactError } from "../shared/redactError.js";
import { callConvex } from "./convexTools.js";
import { arxivIdForUrl } from "../../../convex/shared/arxiv.js";

// Firecrawl Cloud needs the paid key. A self-hosted Firecrawl (for example the
// Lab's, set through FIRECRAWL_API_URL) has no authentication and never
// receives the key.
const FIRECRAWL_CLOUD_URL = "https://api.firecrawl.dev";
const FIRECRAWL_SEARCH_TIMEOUT_MS = 15_000;
const RESEARCH_SEARCH_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_RESULTS = 5;
const MAX_RESULTS = 10;

export const webSearchInputSchema = z.object({
  query: z.string().trim().min(1),
  maxResults: z.number().int().positive().max(MAX_RESULTS).optional(),
});

export type WebSearchInput = z.infer<typeof webSearchInputSchema>;
export type WebSearchResult = {
  title: string;
  url: string;
  snippet: string;
  publishedAt?: string;
  // The provider's spelling when canonicalization rewrote `url`. A Source
  // ingested elsewhere under that spelling keys on it, so intake checks both.
  providerUrl?: string;
};

type SearchContext = {
  agentRunId?: string;
  targetGap?: string;
};

type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

type FirecrawlResult = {
  title?: unknown;
  url?: unknown;
  description?: unknown;
  markdown?: unknown;
};

function mapResults(payload: unknown, maxResults: number): WebSearchResult[] {
  if (!payload || typeof payload !== "object") return [];
  const data = (payload as { data?: unknown }).data;
  if (!data || typeof data !== "object") return [];
  const results = (data as { web?: unknown }).web;
  if (!Array.isArray(results)) return [];
  return results
    .flatMap((entry): WebSearchResult[] => {
      if (!entry || typeof entry !== "object") return [];
      const result = entry as FirecrawlResult;
      const snippet =
        typeof result.description === "string" && result.description
          ? result.description
          : typeof result.markdown === "string"
            ? result.markdown
            : undefined;
      if (
        typeof result.title !== "string" ||
        typeof result.url !== "string" ||
        !snippet
      ) {
        return [];
      }
      return [
        {
          title: result.title,
          url: result.url,
          snippet,
        },
      ];
    })
    .slice(0, maxResults);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

// A DOI suffix is opaque data: `?`, `#`, and `%` inside it must be encoded in
// the resolver URL or they become URL syntax and truncate the DOI.
function doiUrl(value: unknown): string | undefined {
  const raw = text(value);
  if (!raw) return undefined;
  const resolver = /^https?:\/\/(?:dx\.)?doi\.org\//i;
  let name = raw.replace(resolver, "");
  if (name !== raw) {
    try {
      name = decodeURIComponent(name);
    } catch {
      return undefined;
    }
  }
  return /^10\.\d{4,9}\/\S+$/i.test(name)
    ? `https://doi.org/${name.replace(/[%?#]/g, encodeURIComponent)}`
    : undefined;
}

// Only a provider's full calendar date is a publication date; a bare year
// would become a fabricated January 1 timestamp on the Source.
function calendarDate(value: unknown): string | undefined {
  const date = text(value);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  // Date.parse rolls impossible days over (2014-02-30 -> March 2); reject them.
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === date
    ? date
    : undefined;
}

/** Rebuilds an OpenAlex abstract_inverted_index into its text, untrimmed. */
export function reconstructAbstract(value: unknown): string | undefined {
  const positions: Array<[number, string]> = [];
  for (const [word, offsets] of Object.entries(record(value))) {
    if (!Array.isArray(offsets)) continue;
    for (const offset of offsets) {
      if (Number.isInteger(offset) && offset >= 0 && offset < 5000)
        positions.push([offset, word]);
    }
  }
  return text(
    positions
      .sort((a, b) => a[0] - b[0])
      .map(([, word]) => word)
      .join(" "),
  );
}

function abstractText(value: unknown): string | undefined {
  return reconstructAbstract(value)?.slice(0, 1000);
}

function mapOpenAlex(payload: unknown, limit: number): WebSearchResult[] {
  const works = record(payload).results;
  if (!Array.isArray(works)) return [];
  return works
    .flatMap((entry): WebSearchResult[] => {
      const work = record(entry);
      const title = text(work.title);
      const url =
        doiUrl(work.doi) ??
        text(record(work.primary_location).landing_page_url) ??
        text(work.id);
      const snippet = abstractText(work.abstract_inverted_index) ?? title;
      if (!title || !url || !snippet) return [];
      const publishedAt = calendarDate(work.publication_date);
      return [{ title, url, snippet, ...(publishedAt ? { publishedAt } : {}) }];
    })
    .slice(0, limit);
}

function mapEuropePmc(payload: unknown, limit: number): WebSearchResult[] {
  const works = record(record(payload).resultList).result;
  if (!Array.isArray(works)) return [];
  return works
    .flatMap((entry): WebSearchResult[] => {
      const work = record(entry);
      const title = text(work.title);
      const id = text(work.id);
      const source = text(work.source);
      const url =
        doiUrl(work.doi) ??
        (id && source
          ? `https://europepmc.org/article/${encodeURIComponent(source)}/${encodeURIComponent(id)}`
          : undefined);
      const snippet =
        text(work.abstractText)
          ?.replace(/<[^>]*>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 1000) || title;
      if (!title || !url || !snippet) return [];
      const publishedAt = calendarDate(work.firstPublicationDate);
      return [{ title, url, snippet, ...(publishedAt ? { publishedAt } : {}) }];
    })
    .slice(0, limit);
}

function mapAlexandria(payload: unknown, limit: number): WebSearchResult[] {
  const response = record(payload);
  if (response.success !== true || !Array.isArray(response.results)) {
    throw new Error("Alexandria Research Index returned an invalid response");
  }
  return response.results
    .flatMap((entry): WebSearchResult[] => {
      const paper = record(entry);
      const ids = record(paper.ids);
      const firstId = (kind: string) => {
        const values = ids[kind];
        return Array.isArray(values) ? text(values[0]) : undefined;
      };
      const primary = text(paper.primaryId) ?? "";
      const doi =
        firstId("doi") ??
        (primary.startsWith("doi:") ? primary.slice(4) : undefined);
      const arxiv =
        firstId("arxiv") ??
        (primary.startsWith("arxiv:") ? primary.slice(6) : undefined);
      const pmid =
        firstId("pmid") ??
        (primary.startsWith("pmid:") ? primary.slice(5) : undefined);
      const pmcid =
        firstId("pmcid") ??
        (primary.startsWith("pmcid:") ? primary.slice(6) : undefined);
      const url =
        doiUrl(doi) ??
        (arxiv &&
        /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/i.test(
          arxiv,
        )
          ? `https://arxiv.org/abs/${arxiv}`
          : undefined) ??
        (pmid && /^\d+$/.test(pmid)
          ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`
          : undefined) ??
        (pmcid && /^PMC\d+$/i.test(pmcid)
          ? `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid.toUpperCase()}/`
          : undefined);
      const title = text(paper.title);
      if (!title || !url) return [];
      return [
        { title, url, snippet: text(paper.abstract)?.slice(0, 2000) ?? title },
      ];
    })
    .slice(0, limit);
}

function canonicalUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (
      parsed.hostname.toLowerCase() === "doi.org" ||
      parsed.hostname.toLowerCase() === "dx.doi.org"
    ) {
      return (
        doiUrl(decodeURIComponent(parsed.pathname.slice(1)))?.toLowerCase() ??
        url
      );
    }
    parsed.hash = "";
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (/^(utm_|fbclid$|gclid$)/i.test(key)) parsed.searchParams.delete(key);
    }
    parsed.searchParams.sort();
    if (parsed.pathname !== "/")
      parsed.pathname = parsed.pathname.replace(/\/$/, "");
    return parsed.toString();
  } catch {
    return url;
  }
}

function canonicalKey(url: string): string {
  const arxiv = arxivIdForUrl(url);
  if (arxiv) return `arxiv:${arxiv}`;
  try {
    const parsed = new URL(canonicalUrl(url));
    if (parsed.hostname.toLowerCase() === "doi.org")
      return `doi:${parsed.pathname.replace(/^\//, "")}`;
    return `url:${parsed.host.toLowerCase()}${parsed.pathname.replace(/\/$/, "")}${parsed.search}`;
  } catch {
    return `url:${url}`;
  }
}

type ProviderOutcome = {
  status: "ok" | "failed";
  returned: number;
  error?: string;
  partial?: boolean;
};

/**
 * OpenAlex request headers. Keyless calls share one small daily budget per
 * egress IP; a key, sent as a header so it never appears in a URL, has its own.
 */
export function openAlexHeaders(
  apiKey = process.env.OPENALEX_API_KEY,
): Record<string, string> {
  const key = apiKey?.trim();
  return key ? { authorization: `Bearer ${key}` } : {};
}

async function fetchResearch(
  fetchImpl: FetchLike,
  provider: "OpenAlex" | "Europe PMC" | "Alexandria Research Index",
  url: string,
  map: (payload: unknown, limit: number) => WebSearchResult[],
  limit: number,
  headers: Record<string, string> = {},
  timeoutMs = RESEARCH_SEARCH_TIMEOUT_MS,
): Promise<{ results: WebSearchResult[]; outcome: ProviderOutcome }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const payload = await Promise.race([
      (async () => {
        const response = await fetchImpl(url, {
          headers,
          signal: controller.signal,
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw new Error(`${provider} search failed with ${response.status}`);
        }
        return response.json();
      })(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const error = new Error(
            `${provider} search timed out after ${timeoutMs}ms`,
          );
          controller.abort(error);
          reject(error);
        }, timeoutMs);
      }),
    ]);
    const results = map(payload, limit);
    return {
      results,
      outcome: {
        status: "ok",
        returned: results.length,
        ...(record(payload).partial === true ? { partial: true } : {}),
      },
    };
  } catch (error) {
    const message = redactError(error);
    console.warn(`[source-scout] ${provider} search failed:`, message);
    return {
      results: [],
      outcome: { status: "failed", returned: 0, error: message },
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Only the exact HTTPS Cloud origin gets the key. A plaintext or look-alike
// URL is treated as self-hosted and receives no credential.
export function isFirecrawlCloud(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).origin === FIRECRAWL_CLOUD_URL;
  } catch {
    return false;
  }
}

export function createWebSearch(
  dependencies: {
    apiKey?: string;
    baseUrl?: string;
    fetchImpl?: FetchLike;
    callTool?: ToolCaller;
    openAlexApiKey?: string;
    alexandriaEnabled?: boolean;
  } = {},
) {
  const configuredApiKey = dependencies.apiKey;
  const fetchImpl = dependencies.fetchImpl ?? fetch;
  const callTool = dependencies.callTool ?? callConvex;

  return async (
    input: WebSearchInput,
    context: SearchContext = {},
  ): Promise<WebSearchResult[]> => {
    const args = webSearchInputSchema.parse(input);
    const maxResults = args.maxResults ?? DEFAULT_MAX_RESULTS;
    const providers: Record<string, ProviderOutcome> = {};
    // Start independent scholarly lookups before awaiting the optional web channel.
    const openAlexUrl = new URL("https://api.openalex.org/works");
    openAlexUrl.searchParams.set("search", args.query);
    openAlexUrl.searchParams.set("per_page", String(maxResults));
    openAlexUrl.searchParams.set(
      "select",
      "id,title,doi,publication_date,abstract_inverted_index,primary_location",
    );
    const europePmcUrl = new URL(
      "https://www.ebi.ac.uk/europepmc/webservices/rest/search",
    );
    europePmcUrl.searchParams.set("query", args.query);
    europePmcUrl.searchParams.set("format", "json");
    europePmcUrl.searchParams.set("pageSize", String(maxResults));
    europePmcUrl.searchParams.set("resultType", "core");
    const research = Promise.all([
      fetchResearch(
        fetchImpl,
        "OpenAlex",
        openAlexUrl.toString(),
        mapOpenAlex,
        maxResults,
        openAlexHeaders(dependencies.openAlexApiKey),
      ),
      fetchResearch(
        fetchImpl,
        "Europe PMC",
        europePmcUrl.toString(),
        mapEuropePmc,
        maxResults,
      ),
      (dependencies.alexandriaEnabled ??
      process.env.ALEXANDRIA_RESEARCH_ENABLED === "true")
        ? fetchResearch(
            fetchImpl,
            "Alexandria Research Index",
            `https://api.firecrawl.dev/v2/search/research/papers?${new URLSearchParams({ query: args.query, k: String(maxResults) })}`,
            mapAlexandria,
            maxResults,
            {},
            30_000,
          )
        : Promise.resolve(null),
    ]);
    let firecrawlResults: WebSearchResult[] = [];
    try {
      // An empty FIRECRAWL_API_URL (as in the env templates) means Cloud.
      const baseUrl = (
        dependencies.baseUrl ||
        process.env.FIRECRAWL_API_URL ||
        FIRECRAWL_CLOUD_URL
      ).replace(/\/+$/, "");
      const cloud = isFirecrawlCloud(baseUrl);
      const apiKey = cloud
        ? (configuredApiKey ?? process.env.FIRECRAWL_API_KEY)
        : undefined;
      if (cloud && !apiKey) throw new Error("FIRECRAWL_API_KEY is required");
      const controller = new AbortController();
      let rejectTimeout!: (reason: Error) => void;
      const deadline = new Promise<never>((_resolve, reject) => {
        rejectTimeout = reject;
      });
      const timeout = setTimeout(() => {
        const error = new Error(
          `Firecrawl search timed out after ${FIRECRAWL_SEARCH_TIMEOUT_MS}ms`,
        );
        controller.abort(error);
        rejectTimeout(error);
      }, FIRECRAWL_SEARCH_TIMEOUT_MS);
      let response: Response;
      try {
        response = await Promise.race([
          fetchImpl(`${baseUrl}/v2/search`, {
            method: "POST",
            headers: apiKey
              ? {
                  authorization: `Bearer ${apiKey}`,
                  "content-type": "application/json",
                }
              : { "content-type": "application/json" },
            body: JSON.stringify({
              query: args.query,
              limit: maxResults,
              sources: ["web"],
            }),
            signal: controller.signal,
          }),
          deadline,
        ]);
        if (!response.ok) {
          // Release the pooled connection; the status alone is audited.
          await response.body?.cancel().catch(() => undefined);
          throw new Error(`Firecrawl search failed with ${response.status}`);
        }
        firecrawlResults = mapResults(
          await Promise.race([response.json(), deadline]),
          maxResults,
        );
      } finally {
        clearTimeout(timeout);
      }
      providers.firecrawl = { status: "ok", returned: firecrawlResults.length };
    } catch (error) {
      const message = redactError(error);
      if (message !== "FIRECRAWL_API_KEY is required")
        console.warn(
          "[source-scout] Firecrawl search failed; skipping provider:",
          message,
        );
      providers.firecrawl = { status: "failed", returned: 0, error: message };
    }

    const [openalex, europePmc, alexandria] = await research;
    providers.openalex = openalex.outcome;
    providers.europePmc = europePmc.outcome;
    if (alexandria) providers.alexandria = alexandria.outcome;
    const results: WebSearchResult[] = [];
    const resultProviders: Array<{ url: string; provider: string }> = [];
    const slots = new Map<string, number>();
    // Interleave provider rankings so a full web result page cannot crowd out
    // paper metadata. Preserve each provider's own ordering and the global cap.
    const ranked = [
      firecrawlResults,
      openalex.results,
      europePmc.results,
      alexandria?.results ?? [],
    ];
    const names = ["firecrawl", "openalex", "europePmc", "alexandria"] as const;
    for (let rank = 0; rank < maxResults; rank++) {
      for (
        let providerIndex = 0;
        providerIndex < ranked.length;
        providerIndex++
      ) {
        const result = ranked[providerIndex]?.[rank];
        if (!result) continue;
        const key = canonicalKey(result.url);
        // Even after the cap, a later arXiv page can replace a PDF in place.
        const slot = slots.get(key) ?? results.length;
        if (slot >= maxResults) continue;
        const prior = results[slot];
        if (
          prior &&
          (!key.startsWith("arxiv:") ||
            capturePriority(result.url) >= capturePriority(prior.url))
        )
          continue;
        slots.set(key, slot);
        const url = canonicalUrl(result.url);
        results[slot] = {
          ...result,
          url,
          ...(url === result.url ? {} : { providerUrl: result.url }),
        };
        resultProviders[slot] = { url, provider: names[providerIndex]! };
      }
    }
    const status = Object.values(providers).some(
      (provider) => provider.status === "ok",
    )
      ? "ok"
      : "failed";
    await appendRemoteAuditEvent(
      callTool,
      context.agentRunId,
      "tool_call",
      status === "ok"
        ? "Searched federated providers for source-scout candidates"
        : "Source-scout search providers failed",
      {
        query: args.query,
        ...(context.targetGap ? { targetGap: context.targetGap } : {}),
        requested: maxResults,
        returned: results.length,
        status,
        providers,
        resultProviders,
      },
    );
    return results;
  };
}

const defaultWebSearch = createWebSearch();

export const webSearchTool = tool(
  (input, config) =>
    defaultWebSearch(input, {
      agentRunId:
        typeof config?.configurable?.agentRunId === "string"
          ? config.configurable.agentRunId
          : undefined,
      targetGap:
        typeof config?.configurable?.targetGap === "string"
          ? config.configurable.targetGap
          : undefined,
    }),
  {
    name: "web_search",
    description:
      "Search Firecrawl, OpenAlex, Europe PMC, and the optionally enabled Alexandria Research Index for source-scout candidates. Research providers work without API keys; individual provider failures do not discard other results.",
    schema: webSearchInputSchema,
  },
);
