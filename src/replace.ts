import type { ChangeSpec } from "@codemirror/state";

/**
 * The one change that turns `before` into `after`: the part between what they have in common at
 * the start and what they have in common at the end, or null when they are the same. Replacing
 * only that part keeps the cursor and the changes worked out for the rest of the text.
 */
export function replacement(before: string, after: string): ChangeSpec | null {
  if (before === after) return null;
  let from = 0;
  const shorter = Math.min(before.length, after.length);
  while (from < shorter && before[from] === after[from]) from++;
  let endBefore = before.length;
  let endAfter = after.length;
  while (
    endBefore > from &&
    endAfter > from &&
    before[endBefore - 1] === after[endAfter - 1]
  ) {
    endBefore--;
    endAfter--;
  }
  return { from, to: endBefore, insert: after.slice(from, endAfter) };
}
