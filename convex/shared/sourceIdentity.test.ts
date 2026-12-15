import { describe, expect, test } from "vite-plus/test";
import * as sourceUtils from "../sourceUtils";
import * as sourceIdentity from "./sourceIdentity";

const urlKey = (canonicalUrl: string) =>
  sourceIdentity.generateDedupeKey("url", { canonicalUrl });

describe("shared Source identity", () => {
  test("sourceUtils keeps exporting the shared identity functions", () => {
    expect(sourceUtils.generateDedupeKey).toBe(
      sourceIdentity.generateDedupeKey,
    );
    expect(sourceUtils.computeCanonicalDedupeKey).toBe(
      sourceIdentity.computeCanonicalDedupeKey,
    );
    expect(sourceUtils.normalizeUrl).toBe(sourceIdentity.normalizeUrl);
    expect(sourceUtils.generateArchivedDedupeKey).toBe(
      sourceIdentity.generateArchivedDedupeKey,
    );
    expect(sourceUtils.extractYouTubeVideoId).toBe(
      sourceIdentity.extractYouTubeVideoId,
    );
    expect(sourceUtils.resolveYouTubeVideoId).toBe(
      sourceIdentity.resolveYouTubeVideoId,
    );
  });

  test("a Nature page and its doi.org link share one Dedupe Key", () => {
    expect(urlKey("https://www.nature.com/articles/nature18635")).toBe(
      "doi:10.1038/nature18635",
    );
    expect(urlKey("https://doi.org/10.1038/NATURE18635")).toBe(
      "doi:10.1038/nature18635",
    );
  });
});
