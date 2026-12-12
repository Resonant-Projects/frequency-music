import { type Infer, v } from "convex/values";

export const CONCEPT_DETAIL_LINK_LIMIT = 20;
export const SOURCE_MENTION_LIMIT = 32;

export const sampledMentionFields = v.object({
  conceptNames: v.optional(v.array(v.string())),
  canShowMentions: v.boolean(),
});
export type SampledMentionFields = Infer<typeof sampledMentionFields>;

export const sourceRelationshipFields = v.object({
  relationships: v.array(v.string()),
});
export type SourceRelationshipFields = Infer<typeof sourceRelationshipFields>;

export const relationConceptFields = v.object({
  conceptName: v.optional(v.string()),
});
export type RelationConceptFields = Infer<typeof relationConceptFields>;
