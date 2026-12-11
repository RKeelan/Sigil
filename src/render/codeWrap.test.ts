import { afterEach, describe, expect, test } from "bun:test";
import { closeSigil, openSigil } from "../testing.ts";
import { codeWidth, infoWrap } from "./codeWrap.ts";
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

  test("grows to the longest line, short of the view's edge with window", () => {
    // 100 columns and one to spare, at 0.54em each, and 2.5em of padding.
    expect(codeWidth(100, "window", room)).toBe(57.1);
    expect(codeWidth(100, "none", room)).toBe(57.1);
    expect(codeWidth(200, "window", room)).toBe(69.9);
    expect(codeWidth(200, "none", room)).toBe(111.1);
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
    expect(none).toContain("white-space: pre");
    expect(window).toContain("width: 69.9em");
    expect(window).not.toContain("white-space");
    expect(indented).toContain("width: 69.9em");
    expect(diagram ?? "").not.toContain("width");
    sigil.setSettings({ codeWrap: "margin" });
    expect(styles(sigil)[1]).not.toContain("width");
  });
});
