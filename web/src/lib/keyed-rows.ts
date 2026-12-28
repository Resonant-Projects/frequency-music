/** True when two id lists are the same ids in the same order. */
export function sameIds(previous: readonly string[], next: readonly string[]) {
  return (
    previous.length === next.length &&
    previous.every((id, index) => id === next[index])
  );
}
