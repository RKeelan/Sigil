import { expect, test } from "bun:test";
import { ChangeSet } from "@codemirror/state";
import { joinLines, mapOdd, offsetIn, positionIn, splitLines } from "./eol.ts";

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
