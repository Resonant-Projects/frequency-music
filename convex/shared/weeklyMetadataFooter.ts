import { Lexer } from "marked";

/** Only the model's column-zero JSON fence at the end of the Turn is metadata. */
export function weeklyMetadataFooter(markdown: string) {
  const trimmed = markdown.trimEnd();
  const token = new Lexer({ gfm: true }).lex(trimmed).at(-1);
  if (token?.type !== "code" || token.lang !== "json") return;
  if (!/^```json[ \t]*\n/.test(token.raw) || !/\n {0,3}`{3,}$/.test(token.raw))
    return;
  // Marked normalizes CRLF. Count lines to slice the original Markdown.
  const lines = trimmed.split(/(?<=\n)|(?<=\r)(?!\n)/);
  return {
    json: token.text,
    body: lines.slice(0, -token.raw.split("\n").length).join("").trimEnd(),
  };
}
