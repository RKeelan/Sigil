import { afterEach, describe, expect, test } from "bun:test";
import { closeSigil, openSigil } from "../testing.ts";
import { blockScroll, scrolls, setScroll } from "./codeScroll.ts";
import { codeColumns, codeExtent, codeWidth, infoWrap } from "./codeWrap.ts";
import { setRoom } from "./hidden.ts";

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

  test("grows to the longest line, short of the view's edge", () => {
    // 100 columns and one to spare, at 0.54em each, and 2.5em of padding.
    expect(codeWidth(100, "window", room)).toBe(57.1);
    expect(codeWidth(100, "none", room)).toBe(57.1);
    expect(codeWidth(200, "window", room)).toBe(69.9);
    expect(codeWidth(200, "none", room)).toBe(69.9);
  });
});

describe("codeExtent", () => {
  test("counts a column for the cursor, and wide characters as two columns", () => {
    expect(codeExtent(100)).toBe(57.1);
    expect(codeColumns("ab\tc")).toBe(5);
    expect(codeColumns("x = \u4e2d\u6587")).toBe(8);
    expect(codeColumns("\u{1F600}")).toBe(2);
  });
});

describe("code blocks in the editor", () => {
  afterEach(closeSigil);

  const long = `x = ${"word ".repeat(80).trim()}`;
  const text = `Text.\n\n\`\`\`python wrap=none\n${long}\n\`\`\`\n\n\`\`\`js\n${long}\n\`\`\`\n\n    ${long}\n\n\`\`\`mermaid\n${long}\n\`\`\`\n`;

  /** The style of the line that holds the long line of code, for each block in turn. */
  const styles = (open: ReturnType<typeof openSigil>) =>
    [...open.view.contentDOM.querySelectorAll<HTMLElement>(".cm-line")]
      .filter((line) => line.textContent?.includes("word word"))
      .map((line) => line.getAttribute("style") ?? "");

  test("are laid out as their info string or the setting says, once the room is known", () => {
    const sigil = openSigil(text, { settings: { codeWrap: "window" } });
    expect(styles(sigil).every((style) => !style.includes("width"))).toBe(true);
    sigil.view.dispatch({ effects: setRoom.of({ column: 45.7, view: 70 }) });
    const [none, window, indented, diagram] = styles(sigil);
    expect(none).toContain("width: 69.9em");
    expect(none).toContain("white-space: pre");
    expect(none).toContain("overflow: clip");
    expect(window).not.toContain("overflow");
    expect(window).toContain("width: 69.9em");
    expect(window).not.toContain("white-space");
    expect(indented).toContain("width: 69.9em");
    expect(diagram ?? "").not.toContain("width");
    sigil.setSettings({ codeWrap: "margin" });
    expect(styles(sigil)[1]).not.toContain("width");
  });
});

describe("a block that scrolls", () => {
  afterEach(closeSigil);

  const long = `x = ${"word ".repeat(80).trim()}`;
  const text = `Text.\n\n\`\`\`python wrap=none\n${long}\ny = 1\n\`\`\`\n\nMore.\n`;
  const start = text.indexOf("```");

  const lines = (open: ReturnType<typeof openSigil>) =>
    [...open.view.contentDOM.querySelectorAll<HTMLElement>(".cm-line")].filter(
      (line) => line.getAttribute("style")?.includes("overflow: clip"),
    );

  test("moves the text of the lines between its fences by its scroll, and has a scroll bar", () => {
    const sigil = openSigil(text);
    sigil.view.dispatch({ effects: setRoom.of({ column: 45.7, view: 70 }) });
    // The opening fence, its marks hidden, and the lines of code are cut off at the block's edges.
    // The closing fence is hidden.
    expect(lines(sigil).map((line) => line.textContent)).toEqual([
      "python wrap=none",
      long,
      "y = 1",
    ]);
    const scrolled = lines(sigil).filter((line) =>
      line.classList.contains("sg-scroll-line"),
    );
    expect(scrolled.map((line) => line.textContent)).toEqual([long, "y = 1"]);
    expect(scrolled[0]?.dataset.scrollAt).toBe(String(start));
    // 80 words and "x = " take up 403 columns, 220.7em with one to spare and padding.
    expect(scrolled[0]?.dataset.scrollRange).toBe("150.8");
    const bar =
      sigil.view.contentDOM.querySelector<HTMLElement>(".sg-scrollbar");
    expect(bar?.style.width).toBe("69.9em");
    sigil.view.dispatch({ effects: setScroll.of({ at: start, px: 120 }) });
    expect(scrolled[0]?.getAttribute("style")).toContain("--sg-scroll: 120px");
  });

  test("keeps its scroll through edits, and loses it when an edit takes its start out", () => {
    const sigil = openSigil(text);
    sigil.view.dispatch({ effects: setScroll.of({ at: start, px: 120 }) });
    sigil.view.dispatch({ changes: { from: 0, insert: "New. " } });
    expect(blockScroll(sigil.view.state, start + 5)).toBe(120);
    const inside = sigil.view.state.doc.toString().indexOf("y = 1");
    sigil.view.dispatch({ changes: { from: inside, insert: "z = 2\n" } });
    expect(blockScroll(sigil.view.state, start + 5)).toBe(120);
    sigil.view.dispatch({ changes: { from: start + 3, to: start + 8 } });
    expect(sigil.view.state.field(scrolls)).toEqual([]);
  });
});
