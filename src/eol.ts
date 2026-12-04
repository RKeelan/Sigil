import { type ChangeDesc, ChangeSet, Text } from "@codemirror/state";
import type { TextChange } from "./editor.ts";

/** A line break written other than with a text's line ending, at its place in the editor's text. */
export interface Break {
  at: number;
  /** The break as it is written: `"\n"`, `"\r\n"` or `"\r"`. */
  br: string;
}

/**
 * A text split into lines, with the line ending it is written with, and the breaks written with
 * another, in order. A text with one kind of line ending has no other breaks.
 */
export interface Lines {
  text: Text;
  eol: string;
  odd: readonly Break[];
}

/**
 * Splits a string into lines. The editor counts every line break as one character, so the line
 * endings are kept to one side and put back when the text is read out: the line ending, which is
 * the commoner of `"\r\n"` and `"\n"` unless `eol` is given, and each break written otherwise.
 */
export function splitLines(source: string, eol?: string): Lines {
  const lines: string[] = [];
  const breaks: string[] = [];
  const pattern = /\r\n?|\n/g;
  let start = 0;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    lines.push(source.slice(start, match.index));
    breaks.push(match[0]);
    start = match.index + match[0].length;
  }
  lines.push(source.slice(start));
  if (eol === undefined) {
    const crlf = breaks.filter((br) => br === "\r\n").length;
    eol = crlf > breaks.length - crlf ? "\r\n" : "\n";
  }
  const odd: Break[] = [];
  let at = 0;
  breaks.forEach((br, n) => {
    at += (lines[n] as string).length;
    if (br !== eol) odd.push({ at, br });
    at++;
  });
  return { text: Text.of(lines), eol, odd };
}

/** A text as a string, with each break in `odd` as it is written and the rest as `eol`. */
export function joinLines(
  text: Text,
  eol: string,
  odd: readonly Break[] = [],
): string {
  let result = "";
  let from = 0;
  for (const { at, br } of odd) {
    result += text.sliceString(from, at, eol) + br;
    from = at + 1;
  }
  return result + text.sliceString(from, text.length, eol);
}

/** How many characters longer than `eol` the breaks in `odd` before `pos` are, in all. */
function oddExtra(odd: readonly Break[], pos: number, eol: string): number {
  let extra = 0;
  for (const { at, br } of odd) {
    if (at >= pos) break;
    extra += br.length - eol.length;
  }
  return extra;
}

/**
 * Where a position in the editor's text is in the string it was split from, in which each line
 * break before the position takes up its full length: `eol.length` characters, or the length of
 * the break as written for those in `odd`.
 */
export function offsetIn(
  text: Text,
  pos: number,
  eol: string,
  odd: readonly Break[] = [],
): number {
  const breaks = eol.length === 1 ? 0 : text.lineAt(pos).number - 1;
  return pos + breaks * (eol.length - 1) + oddExtra(odd, pos, eol);
}

/**
 * Where an offset into the string a text was split from is in the editor's text: the inverse of
 * `offsetIn`. An offset that falls inside a two-character line break is taken to be at the end
 * of its line.
 */
export function positionIn(
  text: Text,
  offset: number,
  eol: string,
  odd: readonly Break[] = [],
): number {
  if (eol.length === 1 && odd.length === 0)
    return Math.min(offset, text.length);
  // Where each line starts in the string.
  const start = (n: number) => {
    const { from } = text.line(n);
    return from + (n - 1) * (eol.length - 1) + oddExtra(odd, from, eol);
  };
  // The last line that starts at or before the offset in the string.
  let low = 1;
  let high = text.lines;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (start(mid) <= offset) low = mid;
    else high = mid - 1;
  }
  const line = text.line(low);
  return Math.min(line.from + offset - start(low), line.to);
}

/**
 * `changes` to `doc`, made also to write with the line ending each lone `"\r"` break they would
 * leave directly before a break written `"\n"`. Written as they were, the two would read as one
 * `"\r\n"` break, and the text would have a line fewer than the editor's. Such a `"\r"` is
 * rewritten in place, as a change that replaces the break with itself, so that the host is sent
 * the new break with the edit and `mapOdd` drops it from the breaks written otherwise. Where the
 * line ending is `"\n"`, a lone `"\r"` directly before a rewritten break is rewritten too.
 */
export function keepApart(
  changes: ChangeSet,
  doc: Text,
  eol: string,
  odd: readonly Break[],
): ChangeSet {
  if (changes.empty || !odd.some(({ br }) => br === "\r")) return changes;
  const after = changes.apply(doc);
  const mapped = mapOdd(odd, changes);
  const written = new Map(mapped.map(({ at, br }) => [at, br]));
  const rewrites: { from: number; to: number; insert: string }[] = [];
  for (let n = mapped.length - 1; n >= 0; n--) {
    const { at, br } = mapped[n] as Break;
    const next = at + 1;
    if (
      br === "\r" &&
      after.sliceString(next, next + 1) === "\n" &&
      (written.get(next) ?? eol) === "\n"
    ) {
      written.delete(at);
      rewrites.unshift({ from: at, to: next, insert: "\n" });
    }
  }
  if (rewrites.length === 0) return changes;
  return changes.compose(ChangeSet.of(rewrites, after.length));
}

/**
 * Non-overlapping `changes` to `source`, made so that no line break crosses the end of one,
 * before or after it is made: where a `"\r"` and a `"\n"` meet at an end, so that they are or
 * become one `"\r\n"` break, the change takes in the one outside it. Each change's text then
 * splits into lines as it does in the whole string. Changes that touch are joined.
 */
export function wholeBreaks(
  source: string,
  changes: readonly TextChange[],
): TextChange[] {
  const joined: TextChange[] = [];
  for (const change of [...changes].sort((a, b) => a.from - b.from)) {
    const last = joined[joined.length - 1];
    if (last && last.to === change.from) {
      last.to = change.to;
      last.insert += change.insert;
    } else {
      joined.push({ ...change });
    }
  }
  // Changes left apart have text between them. One character between two changes can't be
  // taken into both, which would need it to be the `"\n"` after the first and the `"\r"` before
  // the second.
  return joined.map(({ from, to, insert }) => {
    const first = insert ? insert[0] : source[to];
    const last = insert ? insert[insert.length - 1] : source[from - 1];
    const start =
      source[from - 1] === "\r" && (source[from] === "\n" || first === "\n")
        ? from - 1
        : from;
    const end =
      source[to] === "\n" && (source[to - 1] === "\r" || last === "\r")
        ? to + 1
        : to;
    return {
      from: start,
      to: end,
      insert: source.slice(start, from) + insert + source.slice(to, end),
    };
  });
}

/**
 * The breaks in `odd` after `changes`: a break the changes delete is gone, and the rest move with
 * the text around them. A break the user types is written with the line ending, so no new ones
 * come in.
 */
export function mapOdd(
  odd: readonly Break[],
  changes: ChangeDesc,
): readonly Break[] {
  if (odd.length === 0 || changes.empty) return odd;
  const deleted: [number, number][] = [];
  changes.iterChangedRanges((from, to) => {
    if (to > from) deleted.push([from, to]);
  });
  const mapped: Break[] = [];
  let n = 0;
  for (const { at, br } of odd) {
    while (n < deleted.length && (deleted[n] as [number, number])[1] <= at) n++;
    const range = deleted[n];
    if (!range || range[0] > at) mapped.push({ at: changes.mapPos(at, 1), br });
  }
  return mapped;
}
