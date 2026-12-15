// @vitest-environment node
import { parseMarkdown } from "@tanstack/markdown/parser";
import { expect, it } from "vite-plus/test";

it("preserves spaces between words and turns trailing runs into hard breaks", () => {
  const spaces = " ".repeat(20_000);
  const line = `one${spaces}two`;
  expect(parseMarkdown(`${line}${spaces}\nthree  \nfour`).children).toEqual([
    {
      type: "paragraph",
      children: [
        { type: "text", value: line },
        { type: "break" },
        { type: "text", value: "three" },
        { type: "break" },
        { type: "text", value: "four" },
      ],
    },
  ]);
});
