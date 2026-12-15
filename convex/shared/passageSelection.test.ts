import { describe, expect, test } from "vite-plus/test";
import {
  PASSAGE_RESPONSE_MAX_CHARS,
  PASSAGE_TRUNCATION_MARKER,
  type PassageHit,
} from "./passages";
import { selectPassages } from "./passageSelection";

const hit = (
  sourceId: string,
  score: number,
  chars: number,
  order = 0,
): PassageHit => ({
  sourceId,
  status: "text_ready",
  text: "x".repeat(chars),
  score,
  order,
});

const ids = (result: ReturnType<typeof selectPassages>) =>
  result.passages.map((passage) => `${passage.sourceId}:${passage.order}`);

describe("passage selection", () => {
  const packing = [
    hit("article", 0.9, 6_000),
    hit("transcript", 0.8, 7_000),
    hit("short-article", 0.7, 500),
  ];

  test("packs every candidate before applying a limit of 2", () => {
    const result = selectPassages(packing, 2);
    expect(ids(result)).toEqual(["article:0", "short-article:0"]);
    expect(result).toMatchObject({ truncated: true, omitted: 1 });
  });

  test("counts packed passages past a limit of 1 as omitted", () => {
    const result = selectPassages(packing, 1);
    expect(ids(result)).toEqual(["article:0"]);
    expect(result).toMatchObject({ truncated: true, omitted: 2 });
  });

  test("returns a distinct Source before a higher-scoring repeated hit", () => {
    const ranked = [
      hit("article", 0.9, 100),
      hit("article", 0.8, 100, 1),
      hit("transcript", 0.7, 100),
    ];
    const two = selectPassages(ranked, 2);
    expect(ids(two)).toEqual(["article:0", "transcript:0"]);
    expect(two).toMatchObject({ truncated: true, omitted: 1 });
    expect(ids(selectPassages(ranked, 3))).toEqual([
      "article:0",
      "transcript:0",
      "article:1",
    ]);
  });

  test("keeps repeated hits in ranked order after every distinct Source", () => {
    const ranked = [
      hit("a", 0.9, 10),
      hit("a", 0.85, 10, 2),
      hit("b", 0.8, 10),
      hit("a", 0.75, 10, 1),
      hit("b", 0.7, 10, 3),
      hit("c", 0.6, 10),
    ];
    expect(ids(selectPassages(ranked, 8))).toEqual([
      "a:0",
      "b:0",
      "c:0",
      "a:2",
      "a:1",
      "b:3",
    ]);
  });

  test("keeps the caller's order among equal scores", () => {
    const ranked = [
      hit("second", 0.5, 10),
      hit("first", 0.5, 10),
      hit("second", 0.5, 10, 1),
      hit("third", 0.5, 10),
    ];
    expect(ids(selectPassages(ranked, 8))).toEqual([
      "second:0",
      "first:0",
      "third:0",
      "second:1",
    ]);
  });

  test("lets a repeated hit use budget a distinct Source cannot", () => {
    const ranked = [
      hit("article", 0.9, 6_000),
      hit("article", 0.8, 500, 1),
      hit("transcript", 0.7, 7_000),
    ];
    const result = selectPassages(ranked, 2);
    expect(ids(result)).toEqual(["article:0", "article:1"]);
    expect(result).toMatchObject({ truncated: true, omitted: 1 });
  });

  test("clamps the requested limit to 1..8 and defaults to 5", () => {
    const ranked = Array.from({ length: 10 }, (_, index) =>
      hit(`source-${index}`, 1 - index / 100, 10),
    );
    expect(selectPassages(ranked, 0).passages).toHaveLength(1);
    expect(selectPassages(ranked, 50).passages).toHaveLength(8);
    expect(selectPassages(ranked, 3.9).passages).toHaveLength(3);
    const defaulted = selectPassages(ranked);
    expect(defaulted.passages).toHaveLength(5);
    expect(defaulted).toMatchObject({ truncated: true, omitted: 5 });
  });

  test("reports a window truncated by context bounds when nothing is omitted", () => {
    const windowed = { ...hit("article", 0.9, 100), truncated: true as const };
    expect(selectPassages([windowed, hit("transcript", 0.8, 100)], 2)).toEqual({
      passages: [windowed, hit("transcript", 0.8, 100)],
      truncated: true,
      omitted: 0,
    });
  });

  test("returns everything untruncated when it fits", () => {
    expect(selectPassages([hit("article", 0.9, 100)], 5)).toEqual({
      passages: [hit("article", 0.9, 100)],
      truncated: false,
      omitted: 0,
    });
    expect(selectPassages([], 5)).toEqual({
      passages: [],
      truncated: false,
      omitted: 0,
    });
  });

  test("cuts an oversized first passage without splitting a surrogate pair", () => {
    const room = PASSAGE_RESPONSE_MAX_CHARS - PASSAGE_TRUNCATION_MARKER.length;
    const oversized = {
      ...hit("article", 0.9, 0),
      text: `${"x".repeat(room - 1)}🎵${"y".repeat(100)}`,
    };
    const result = selectPassages([oversized, hit("transcript", 0.8, 10)], 2);
    expect(result.passages).toHaveLength(1);
    const [first] = result.passages;
    expect(first?.truncated).toBe(true);
    expect(first?.text).toBe(
      `${"x".repeat(room - 1)}${PASSAGE_TRUNCATION_MARKER}`,
    );
    expect(first?.text.isWellFormed()).toBe(true);
    expect(result).toMatchObject({ truncated: true, omitted: 1 });
  });
});
