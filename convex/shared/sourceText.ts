// Pure cross-runtime check of whether captured source text is worth an
// Extraction. Feed excerpts and bot walls cost a model call and yield no
// claims: 92% of Nautilus teaser Extractions returned none (2026-10-02 audit).
import { looksLikeBotChallenge } from "./agentContract";
import { EXTRACTION_CONTENT_MAX_CHARS } from "./extractionPrompt";

// Below this many words there is nothing to extract.
export const MIN_EXTRACTABLE_WORDS = 25;
// One cap for automatically captured source text (URL fetches and PDFs):
// the most text Extraction reads, so capture never stores unread text.
export const SOURCE_TEXT_MAX_CHARS = EXTRACTION_CONTENT_MAX_CHARS;
// A truncated feed excerpt is short; full articles that end in an ellipsis are not.
const EXCERPT_MAX_WORDS = 150;
const EXCERPT_MARKERS = [
  // WordPress feed footer: "The post <title> appeared first on <site>."
  /\bThe post\b[\s\S]{1,300}\bappeared first on\b[^\n]{1,80}$/i,
  // "Continue reading <title> →", the WordPress excerpt link.
  /\bcontinue reading\b.{0,150}(?:→|&rarr;)$/i,
  // A standalone call to action closing the text: it follows a sentence end,
  // a closing bracket or a line break, so "wanted to read more." is prose.
  /(?:[.!?…"”’)\]]\s*|\n\s*)(?:read more|continue reading|keep reading|read the full (?:article|story|post))\s*(?:→|»|›|&rarr;|&raquo;|…|\.\.\.)?\s*[.!]?$/i,
  // A truncated description: a bracketed ellipsis closes the text.
  /\[\s*(?:…|\.\.\.|&hellip;)\s*\]$/,
];
// A bare closing ellipsis marks a truncated description, but in a transcript
// it is a speaker trailing off.
const TRAILING_ELLIPSIS = /(?:…|&hellip;|\.\.\.)$/;

/** Why captured text should not be extracted, or null when it should. */
export function unextractableTextReason(
  text: string,
  options: { allowExcerpt?: boolean; spoken?: boolean } = {},
): string | null {
  const trimmed = text.trim();
  if (looksLikeBotChallenge(trimmed)) {
    return "Captured text is a bot wall or browser check, not the source.";
  }
  // Markers and word counts read the prose: link text without its URL.
  const prose = trimmed
    // HTML tags are markup, not prose (feed descriptions can be bare HTML).
    .replaceAll(/<[^>]*>/g, " ")
    // A link destination may hold balanced parentheses and a quoted title.
    .replaceAll(/!?\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1")
    .replaceAll(/https?:\/\/\S+/g, " ")
    .trim();
  const words = prose.split(/\s+/).filter(Boolean).length;
  if (words < MIN_EXTRACTABLE_WORDS) {
    return `Captured text has only ${words} words.`;
  }
  if (
    !options.allowExcerpt &&
    words <= EXCERPT_MAX_WORDS &&
    (EXCERPT_MARKERS.some((marker) => marker.test(prose)) ||
      (!options.spoken && TRAILING_ELLIPSIS.test(prose)))
  ) {
    return `Captured text is a ${words}-word feed excerpt; the full text was not captured.`;
  }
  return null;
}

/** The same check for the text a stored Source would send to Extraction. */
export function unextractableSourceReason(source: {
  type: string;
  rawText?: string;
  transcript?: string;
}): string | null {
  return unextractableTextReason(source.rawText || source.transcript || "", {
    spoken: source.type === "youtube" && !source.rawText,
  });
}
