import { expect, test } from "bun:test";
import { ChangeSet } from "@codemirror/state";
import {
  joinLines,
  keepApart,
  mapOdd,
  offsetIn,
  positionIn,
  splitLines,
  wholeBreaks,
} from "./eol.ts";

test("a text is split into lines and its line ending kept", () => {
  const unix = splitLines("a\nb\n");
  expect(unix.eol).toBe("\n");
  expect(unix.text.lines).toBe(3);
  const windows = splitLines("a\r\nb\r\n");
  expect(windows.eol).toBe("\r\n");
  expect(windows.text.toString()).toBe("a\nb\n");
  expect(splitLines("no breaks").eol).toBe("\n");
});

test("a text of mixed line endings takes the commoner", () => {
  expect(splitLines("a\r\nb\r\nc\nd").eol).toBe("\r\n");
  expect(splitLines("a\r\nb\nc\nd").eol).toBe("\n");
});

test("a text is put back together with its line ending", () => {
  for (const source of ["", "a", "a\r\nb", "a\r\n\r\nb\r\n", "a\nb\n"]) {
    const { text, eol } = splitLines(source);
    expect(joinLines(text, eol)).toBe(source);
  }
});

test("a position counts each line break before it at its full length", () => {
  const { text } = splitLines("ab\r\ncd\r\nef");
  expect(offsetIn(text, 0, "\r\n")).toBe(0);
  expect(offsetIn(text, 2, "\r\n")).toBe(2);
  expect(offsetIn(text, 3, "\r\n")).toBe(4);
  expect(offsetIn(text, 8, "\r\n")).toBe(10);
  expect(offsetIn(text, 8, "\n")).toBe(8);
});

test("an offset into the text is found in the editor's text", () => {
  const { text } = splitLines("ab\r\ncd\r\nef");
  for (const pos of [0, 2, 3, 5, 6, 8])
    expect(positionIn(text, offsetIn(text, pos, "\r\n"), "\r\n")).toBe(pos);
  // Between the \r and the \n of the first break.
  expect(positionIn(text, 3, "\r\n")).toBe(2);
  expect(positionIn(text, 5, "\n")).toBe(5);
});

test("a text of mixed line endings is put back together with each break as written", () => {
  for (const source of ["a\r\nb\nc\nd", "a\nb\r\nc", "a\rb\nc", "\r\n\n\r"]) {
    const { text, eol, odd } = splitLines(source);
    expect(joinLines(text, eol, odd)).toBe(source);
  }
  expect(splitLines("a\r\nb\nc\nd").odd).toEqual([{ at: 1, br: "\r\n" }]);
  expect(splitLines("a\nb\r\nc", "\r\n").odd).toEqual([{ at: 1, br: "\n" }]);
});

test("a position counts each break written otherwise at its own length", () => {
  const source = "ab\r\ncd\nef\rgh";
  const { text, eol, odd } = splitLines(source);
  for (let pos = 0; pos <= text.length; pos++) {
    const offset = offsetIn(text, pos, eol, odd);
    expect(source.slice(0, offset).replace(/\r\n?/g, "\n").length).toBe(pos);
    expect(positionIn(text, offset, eol, odd)).toBe(pos);
  }
  // Between the \r and the \n of the first break.
  expect(positionIn(text, 3, eol, odd)).toBe(2);
});

test("breaks written otherwise move with the text, and go when it is deleted", () => {
  const { text, odd } = splitLines("a\r\nb\nc\r\nd\ne");
  expect(odd.map(({ at }) => at)).toEqual([1, 5]);
  const typed = ChangeSet.of({ from: 0, insert: "xy" }, text.length);
  expect(mapOdd(odd, typed).map(({ at }) => at)).toEqual([3, 7]);
  // Joining the first two lines deletes the first break.
  const joined = ChangeSet.of({ from: 1, to: 2 }, text.length);
  expect(mapOdd(odd, joined)).toEqual([{ at: 4, br: "\r\n" }]);
  // Text typed at the end of a line goes before its break.
  const atEnd = ChangeSet.of({ from: 1, insert: "!" }, text.length);
  expect(mapOdd(odd, atEnd).map(({ at }) => at)).toEqual([2, 6]);
});

test.each([
  ["a line feed written with the line ending", "a\rb\nc", "\n", "a\n\nc"],
  [
    "a line feed written otherwise",
    "x\r\ny\r\nz\r\na\rb\nc",
    "\r\n",
    "x\r\ny\r\nz\r\na\r\n\nc",
  ],
  ["a run of them", "a\r\rb\nc", "\n", "a\n\n\nc"],
])(
  "a lone carriage return an edit brings directly before %s is written with the line ending",
  (_what, source, eol, expected) => {
    const lines = splitLines(source);
    expect(lines.eol).toBe(eol);
    const b = lines.text.toString().indexOf("b");
    const changes = ChangeSet.of({ from: b, to: b + 1 }, lines.text.length);
    const kept = keepApart(changes, lines.text, lines.eol, lines.odd);
    const text = kept.apply(lines.text);
    expect(text.toString()).toBe(changes.apply(lines.text).toString());
    expect(joinLines(text, lines.eol, mapOdd(lines.odd, kept))).toBe(expected);
  },
);

test("an edit that brings no lone carriage return before a line feed is left as it is", () => {
  const { text, eol, odd } = splitLines("a\rb\r\nc\nd");
  const changes = ChangeSet.of({ from: 2, to: 3 }, text.length);
  expect(keepApart(changes, text, eol, odd)).toBe(changes);
});

test.each([
  [
    "deletes the text between a \\r and a \\n",
    "a\rb\nc",
    2,
    3,
    "",
    { from: 1, to: 4, insert: "\r\n" },
  ],
  [
    "puts a \\n after a \\r",
    "a\rb",
    2,
    2,
    "\n",
    { from: 1, to: 2, insert: "\r\n" },
  ],
  [
    "puts a \\r before a \\n",
    "a\nb",
    1,
    1,
    "x\r",
    { from: 1, to: 2, insert: "x\r\n" },
  ],
  [
    "cuts into a \\r\\n",
    "a\r\nb",
    2,
    2,
    "x",
    { from: 1, to: 3, insert: "\rx\n" },
  ],
  [
    "deletes the \\r of a \\r\\n",
    "a\r\nb",
    1,
    2,
    "",
    { from: 1, to: 3, insert: "\n" },
  ],
  [
    "leaves the breaks whole",
    "a\r\nb",
    3,
    4,
    "c",
    { from: 3, to: 4, insert: "c" },
  ],
])(
  "a change that %s is widened to whole line breaks",
  (_what, source, from, to, insert, expected) => {
    expect(wholeBreaks(source, [{ from, to, insert }])).toEqual([expected]);
  },
);

test("changes that touch are joined before they are widened", () => {
  expect(
    wholeBreaks("a\rbc\nd", [
      { from: 3, to: 4, insert: "" },
      { from: 2, to: 3, insert: "" },
    ]),
  ).toEqual([{ from: 1, to: 5, insert: "\r\n" }]);
});
