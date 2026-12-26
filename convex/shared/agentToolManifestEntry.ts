// The shape of one manifest entry and its builder, shared by every file that
// lists agent tools.
import type { z } from "zod";
import { agentToolArgs, type AgentToolName } from "./agentToolArgs";

export type AgentToolManifestEntry = {
  name: AgentToolName;
  description: string;
  context: string;
  backing: string;
  args: z.ZodObject;
  langchain: boolean;
  // Arguments only a deterministic graph node may supply. They stay out of the
  // model-visible LangChain schema so a model cannot assert their provenance.
  graphOnlyArgs: readonly string[];
  kind:
    | "read"
    | "research_write"
    | "audit_write"
    | "media_write"
    | "service_proposal";
};

export function entry(
  name: AgentToolName,
  kind:
    | "read"
    | "research_write"
    | "audit_write"
    | "media_write"
    | "service_proposal",
  backing: string,
  description: string,
  context: string,
  options: { langchain?: boolean; graphOnlyArgs?: readonly string[] } = {},
): AgentToolManifestEntry {
  return {
    name,
    kind,
    backing,
    description,
    context,
    args: agentToolArgs[name],
    langchain: options.langchain ?? true,
    graphOnlyArgs: options.graphOnlyArgs ?? [],
  };
}
