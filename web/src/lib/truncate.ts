/** Shorten to at most `maxLength` code units, ending in an ellipsis. */
export function truncate(text: string, maxLength: number) {
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}…`;
}
