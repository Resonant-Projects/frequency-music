import { Lexer, type Token, Tokenizer, type Tokens } from "marked";

interface NotionRichText {
  type: "text";
  text: { content: string };
}

export interface NotionBlock {
  object: "block";
  type: string;
  [key: string]: unknown;
}

const MAX_RICH_TEXT_PIECES = 100;

function chunkText(text: string, maxLen = 2000): NotionRichText[] {
  const chunks: NotionRichText[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + maxLen, text.length);
    // A code point above U+FFFF here starts a surrogate pair the cut would split.
    if (end < text.length && text.codePointAt(end - 1)! > 0xffff) end--;
    chunks.push({ type: "text", text: { content: text.slice(start, end) } });
    start = end;
  }
  return chunks;
}

/** Text too long for one block continues in further blocks of the same type. */
function textBlocks(type: string, text: string): NotionBlock[] {
  const pieces = chunkText(text);
  const blocks: NotionBlock[] = [];
  let start = 0;
  do {
    const end = start + MAX_RICH_TEXT_PIECES;
    blocks.push({
      object: "block",
      type,
      [type]: { rich_text: pieces.slice(start, end) },
    });
    start = end;
  } while (start < pieces.length);
  return blocks;
}

function proseBlocks(prose: string): NotionBlock[] {
  const blocks: NotionBlock[] = [];
  let buffer: string[] = [];

  function flushBuffer() {
    const text = buffer.join("\n").trim();
    buffer = [];
    if (!text) return;
    let paragraphLines: string[] = [];

    function flushParagraph() {
      const paragraph = paragraphLines.join("\n").trim();
      if (paragraph) blocks.push(...textBlocks("paragraph", paragraph));
      paragraphLines = [];
    }

    for (const line of text.split("\n")) {
      const bulletMatch = line.match(/^[-*]\s+(.*)/);
      if (bulletMatch) {
        flushParagraph();
        blocks.push(...textBlocks("bulleted_list_item", bulletMatch[1] ?? ""));
      } else {
        paragraphLines.push(line);
      }
    }
    flushParagraph();
  }

  for (const line of prose.split("\n")) {
    const headingMatch = line.match(/^(#{1,3})\s+(.*)/);
    if (headingMatch) {
      flushBuffer();
      const type = `heading_${headingMatch[1]!.length}`;
      blocks.push(...textBlocks(type, headingMatch[2] ?? ""));
    } else {
      buffer.push(line);
    }
  }
  flushBuffer();
  return blocks;
}

/** Marked drops a repeated link definition, so later line numbers could shift. */
class LineTokenizer extends Tokenizer {
  override def() {
    return undefined;
  }
}

/** Line numbers of a fenced example. `end` is exclusive. */
interface FencedLines {
  start: number;
  end: number;
}

function lineBreaks(text: string) {
  return text.split("\n").length - 1;
}

function* fencedLines(tokens: Token[], firstLine = 0): Generator<FencedLines> {
  let start = firstLine;
  for (const token of tokens) {
    if (token.type === "code" && token.codeBlockStyle !== "indented") {
      const end = start + lineBreaks(token.raw.replace(/\n$/, "")) + 1;
      yield { start, end };
    } else if (token.type === "blockquote") {
      yield* fencedLines(token.tokens ?? [], start);
    } else if (token.type === "list") {
      let itemStart = start;
      for (const item of (token as Tokens.List).items) {
        yield* fencedLinesInItem(item, itemStart);
        itemStart += lineBreaks(item.raw);
      }
    }
    start += lineBreaks(token.raw);
  }
}

/** Marked keeps a dedented line in an open fence, but that line ends the item. */
function* fencedLinesInItem(item: Tokens.ListItem, itemStart: number) {
  const raw = item.raw.split("\n");
  const text = item.text.split("\n");
  // Marked removes the item's indentation from every line that has it.
  const isDedented = (line: number) =>
    raw[line - itemStart] !== "" &&
    raw[line - itemStart] === text[line - itemStart];
  for (const { start, end } of fencedLines(item.tokens, itemStart)) {
    let itemEnd = start + 1;
    while (itemEnd < end && !isDedented(itemEnd)) itemEnd++;
    yield { start, end: itemEnd };
  }
}

/**
 * Converts saved Markdown to a complete, ordered block list. Fenced examples
 * become literal paragraphs, so their contents are never read as formatting.
 */
export function markdownToNotionBlocks(md: string): NotionBlock[] {
  const lines = md.split(/(?<=\n)|(?<=\r)(?!\n)/);
  // Marked normalizes text, so it only locates the fences by line number. It
  // also misses a closing fence that ends in a tab, hence the trim.
  const source = lines.map((line) => line.trimEnd()).join("\n");
  const lexer = new Lexer({ gfm: true, tokenizer: new LineTokenizer() });

  const sections: NotionBlock[][] = [];
  let proseStart = 0;
  for (const { start, end } of fencedLines(lexer.blockTokens(source))) {
    const example = lines.slice(start, end).join("");
    sections.push(
      proseBlocks(lines.slice(proseStart, start).join("")),
      textBlocks("paragraph", example.replace(/(?:\r\n|\r|\n)$/, "")),
    );
    proseStart = end;
  }
  sections.push(proseBlocks(lines.slice(proseStart).join("").trimEnd()));
  return sections.flat();
}
