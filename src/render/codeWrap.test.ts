import { describe, expect, test } from "bun:test";
import { codeWidth, infoWrap } from "./codeWrap.ts";

describe("infoWrap", () => {
  test("reads a wrap= word after the language", () => {
    expect(infoWrap("python wrap=none")).toBe("none");
    expect(infoWrap("js   wrap=window title=x")).toBe("window");
    expect(infoWrap("wrap=margin")).toBe("margin");
  });

  test("is null without a wrap= word, or with one it doesn't know", () => {
    expect(infoWrap("python")).toBeNull();
    expect(infoWrap("")).toBeNull();
    expect(infoWrap("python wrap=sometimes")).toBeNull();
    expect(infoWrap("python nowrap=none")).toBeNull();
  });
});

describe("codeWidth", () => {
  const room = { column: 45.7, view: 70 };

  test("keeps to the column with margin, before the room is measured, or when the lines fit", () => {
    expect(codeWidth(200, "margin", room)).toBeNull();
    expect(codeWidth(200, "window", null)).toBeNull();
    expect(codeWidth(50, "window", room)).toBeNull();
    expect(codeWidth(50, "none", room)).toBeNull();
  });

  test("grows to the longest line, as far as the view's edge with window", () => {
    // 100 columns and one to spare, at 0.54em each, and 2.5em of padding.
    expect(codeWidth(100, "window", room)).toBe(57.1);
    expect(codeWidth(100, "none", room)).toBe(57.1);
    expect(codeWidth(200, "window", room)).toBe(70);
    expect(codeWidth(200, "none", room)).toBe(111.1);
  });
});
