/** Only the model's column-zero JSON fence at the end of the Turn is metadata. */
export function weeklyMetadataFooter(markdown: string) {
  const trimmed = markdown.trimEnd();
  let fence:
    | { delimiter: string; metadata: boolean; start: number; content: number }
    | undefined;
  for (const match of trimmed.matchAll(/[^\r\n]+|\r\n|[\r\n]/g)) {
    const line = match[0];
    const marker = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(line);
    if (!marker) continue;
    const [, indent, delimiter = "", info = ""] = marker;
    if (fence) {
      if (!delimiter.startsWith(fence.delimiter) || info.trim()) continue;
      if (fence.metadata && match.index + line.length === trimmed.length) {
        return {
          json: trimmed.slice(fence.content, match.index),
          body: trimmed.slice(0, fence.start).trimEnd(),
        };
      }
      fence = undefined;
    } else if (!(delimiter.startsWith("`") && info.includes("`"))) {
      fence = {
        delimiter,
        metadata: !indent && delimiter === "```" && info.trimEnd() === "json",
        start: match.index,
        content: match.index + line.length,
      };
    }
  }
}
