import { type ChangeDesc, Text } from "@codemirror/state";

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
