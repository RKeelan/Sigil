import { afterEach, describe, expect, test } from "bun:test";
import { blockKey } from "./changes/model.ts";
import { applyChange, shownChanges } from "./changes/view.ts";
import type { Host, LineRange, Sigil, TextChange } from "./editor.ts";
import { closeSigil, openSigil } from "./testing.ts";

afterEach(closeSigil);

function type(sigil: Sigil, from: number, insert: string, to = from) {
  sigil.view.dispatch({
    changes: { from, to, insert },
    userEvent: "input.type",
  });
}

describe("text", () => {
  test("comes back as it was given", () => {
    for (const text of ["", "one", "one\ntwo\n", "one\r\ntwo\r\n", "a\n\n\nb"])
      expect(openSigil(text).text).toBe(text);
  });

  test("comes back with each line break as given when the line endings are mixed", () => {
    for (const text of ["a\r\nb\nc\nd", "a\nb\r\nc", "a\rb\nc"])
      expect(openSigil(text).text).toBe(text);
  });

  test("keeps mixed line endings through an edit", () => {
    const sigil = openSigil("a\r\nb\nc\nd");
    type(sigil, 2, "x\n");
    type(sigil, 0, "", 1);
    expect(sigil.text).toBe("\r\nx\nb\nc\nd");
  });

  test("keeps Windows line endings through an edit", () => {
    const sigil = openSigil("one\r\ntwo\r\n");
    sigil.view.dispatch({ changes: { from: 3, insert: "\nnew" } });
    expect(sigil.text).toBe("one\r\nnew\r\ntwo\r\n");
  });

  test("is replaced by a change from outside, which is not reported", () => {
    const edits: TextChange[][] = [];
    const sigil = openSigil("alpha beta gamma", {
      host: { edit: (changes) => edits.push([...changes]) },
    });
    sigil.view.dispatch({ selection: { anchor: 16 } });
    sigil.setText("alpha BETA gamma");
    expect(sigil.text).toBe("alpha BETA gamma");
    expect(sigil.view.state.selection.main.head).toBe(16);
    expect(edits).toEqual([]);
    sigil.setText("alpha BETA gamma");
    expect(sigil.text).toBe("alpha BETA gamma");
  });

  test("starts with the cursor after any front matter", () => {
    const first = openSigil("# Title");
    expect(first.view.state.selection.main.head).toBe(0);
    first.destroy();
    const sigil = openSigil("---\na: 1\n---\n\n# Title");
    expect(sigil.view.state.selection.main.head).toBe(13);
  });
});

describe("selection", () => {
  test("reports the initial cursor after front matter", () => {
    const ranges: LineRange[] = [];
    const sigil = openSigil("---\na: 1\n---\n\n# Title", {
      host: { selection: (range) => ranges.push(range) },
    });
    expect(sigil.selection()).toEqual({ start: 4, end: 4 });
    expect(ranges).toEqual([{ start: 4, end: 4 }]);
  });

  test("reports cursor moves between lines and deduplicates moves within a line", () => {
    const ranges: LineRange[] = [];
    const sigil = openSigil("one\ntwo", {
      host: { selection: (range) => ranges.push(range) },
    });
    sigil.view.dispatch({ selection: { anchor: 4 } });
    expect(sigil.selection()).toEqual({ start: 2, end: 2 });
    sigil.view.dispatch({ selection: { anchor: 5 } });
    expect(ranges).toEqual([
      { start: 1, end: 1 },
      { start: 2, end: 2 },
    ]);
  });

  test("reports both endpoint lines of a backward selection", () => {
    const ranges: LineRange[] = [];
    const sigil = openSigil("one\ntwo", {
      host: { selection: (range) => ranges.push(range) },
    });
    sigil.view.dispatch({ selection: { anchor: 4, head: 1 } });
    expect(sigil.selection()).toEqual({ start: 1, end: 2 });
    expect(ranges).toEqual([
      { start: 1, end: 1 },
      { start: 1, end: 2 },
    ]);
  });

  test("reports line changes caused by edits and setText", () => {
    const ranges: LineRange[] = [];
    const sigil = openSigil("one", {
      host: { selection: (range) => ranges.push(range) },
    });
    sigil.view.dispatch({ selection: { anchor: 2 } });
    type(sigil, 0, "zero\n");
    expect(sigil.selection()).toEqual({ start: 2, end: 2 });
    sigil.setText("zero\none!");
    sigil.setText("one!");
    expect(sigil.selection()).toEqual({ start: 1, end: 1 });
    expect(ranges).toEqual([
      { start: 1, end: 1 },
      { start: 2, end: 2 },
      { start: 1, end: 1 },
    ]);
  });
});

describe("select", () => {
  test("selects from one position to another and reports the lines", () => {
    const ranges: LineRange[] = [];
    const sigil = openSigil("one\ntwo\nthree", {
      host: { selection: (range) => ranges.push(range) },
    });
    expect(sigil.select({ line: 2, column: 2 }, { line: 3, column: 3 })).toBe(
      true,
    );
    const { anchor, head } = sigil.view.state.selection.main;
    expect([anchor, head]).toEqual([5, 10]);
    expect(ranges.at(-1)).toEqual({ start: 2, end: 3 });
  });

  test("puts the cursor at a position when no head is given", () => {
    const sigil = openSigil("one\ntwo");
    sigil.select({ line: 2, column: 3 });
    const { anchor, head } = sigil.view.state.selection.main;
    expect([anchor, head]).toEqual([6, 6]);
  });

  test("takes a position past the end of its line or the document as that end", () => {
    const sigil = openSigil("one\ntwo");
    sigil.select({ line: 1, column: 99 });
    expect(sigil.view.state.selection.main.head).toBe(3);
    sigil.select({ line: 9, column: 1 });
    expect(sigil.view.state.selection.main.head).toBe(4);
  });

  test("counts lines as the host does when its line endings are Windows ones", () => {
    const sigil = openSigil("one\r\ntwo\r\n");
    sigil.select({ line: 2, column: 2 });
    expect(sigil.view.state.selection.main.head).toBe(5);
  });

  test("is a jump that back returns from", () => {
    const sigil = openSigil("one\ntwo\nthree");
    sigil.select({ line: 3, column: 1 });
    expect(sigil.back()).toBe(true);
    expect(sigil.view.state.selection.main.head).toBe(0);
  });

  test("opens folded front matter to select in it", () => {
    const sigil = openSigil("---\na: 1\n---\n\n# Title");
    sigil.select({ line: 2, column: 1 });
    expect(sigil.view.state.selection.main.head).toBe(4);
    expect(sigil.view.dom.querySelector(".sg-fold-open")).not.toBeNull();
  });

  test("does nothing while the Staged view is shown", () => {
    const sigil = openSigil("one\ntwo\n");
    sigil.setChanges({ index: "one\n", head: "" });
    sigil.setSettings({ changeView: "staged" });
    const before = sigil.view.state.selection;
    expect(sigil.select({ line: 2, column: 1 })).toBe(false);
    expect(sigil.view.state.selection.eq(before)).toBe(true);
  });
});

describe("edits", () => {
  test("are reported as changes to the text before them", () => {
    const edits: TextChange[][] = [];
    const sigil = openSigil("one two", {
      host: { edit: (changes) => edits.push([...changes]) },
    });
    type(sigil, 3, ",");
    type(sigil, 0, "", 2);
    expect(edits).toEqual([
      [{ from: 3, to: 3, insert: "," }],
      [{ from: 0, to: 2, insert: "" }],
    ]);
  });

  test("are reported in the coordinates of the text with its line endings", () => {
    const edits: TextChange[][] = [];
    const sigil = openSigil("one\r\ntwo\r\nthree", {
      host: { edit: (changes) => edits.push([...changes]) },
    });
    // The start of "three" is 8 in the editor and 10 in the text.
    type(sigil, 8, "a\nb");
    expect(edits).toEqual([[{ from: 10, to: 10, insert: "a\r\nb" }]]);
    expect(sigil.text).toBe("one\r\ntwo\r\na\r\nbthree");
  });
});

describe("settings", () => {
  test("default to the system theme, line numbers, a 90-character measure, code wrapped at the column, construct reveal, links followed on a click and changes", () => {
    expect(openSigil("text").settings).toEqual({
      theme: "system",
      lineNumbers: true,
      minimap: true,
      measure: 90,
      codeWrap: "margin",
      reveal: "construct",
      clickFollowsLinks: true,
      showChanges: true,
      changeView: "unstaged",
      snippets: [],
    });
  });

  test("the system theme follows the host", () => {
    const sigil = openSigil("text", { hostTheme: "dark" });
    expect(sigil.view.dom.classList.contains("sg-dark")).toBe(true);
    sigil.setHostTheme("light");
    expect(sigil.view.dom.classList.contains("sg-light")).toBe(true);
    sigil.setSettings({ theme: "dark" });
    expect(sigil.view.dom.classList.contains("sg-dark")).toBe(true);
    sigil.setHostTheme(null);
    expect(sigil.view.dom.classList.contains("sg-dark")).toBe(true);
    sigil.setSettings({ theme: "system" });
    expect(sigil.view.dom.classList.contains("sg-light")).toBe(true);
  });

  test("line numbers can be turned off", () => {
    const sigil = openSigil("text");
    expect(sigil.view.dom.querySelector(".sg-numbers")).not.toBeNull();
    sigil.setSettings({ lineNumbers: false });
    expect(sigil.view.dom.querySelector(".sg-numbers")).toBeNull();
    expect(sigil.settings.lineNumbers).toBe(false);
  });

  test("a nonce is put on the editor's styles", () => {
    openSigil("text", { nonce: "abc123" });
    const styles = [...document.querySelectorAll("style")];
    expect(
      styles.some((style) => style.getAttribute("nonce") === "abc123"),
    ).toBe(true);
  });
});

describe("changes", () => {
  const index = "one\n2\nthree\n";
  const text = "one\ntwo\nthree\nfour\n";

  test("are shown once the host supplies the index to compare with", () => {
    const sigil = openSigil(text);
    expect(shownChanges(sigil.view.state)).toEqual([]);
    expect(sigil.view.dom.querySelector(".sg-actions")).toBeNull();
    sigil.setChanges({ index });
    expect(shownChanges(sigil.view.state).length).toBe(2);
    expect(sigil.view.dom.querySelector(".sg-actions")).not.toBeNull();
    sigil.setChanges(null);
    expect(shownChanges(sigil.view.state)).toEqual([]);
    expect(sigil.view.dom.querySelector(".sg-actions")).toBeNull();
  });

  test("staging hands the host the index's new text", () => {
    const indexes: string[] = [];
    const host: Host = { setIndex: (value) => indexes.push(value) };
    const sigil = openSigil(text, { host });
    sigil.setChanges({ index });
    applyChange(sigil.view, "3:3:3:4");
    expect(indexes).toEqual(["one\n2\nthree\nfour\n"]);
    // A staged change is in the index, so it is no longer shown.
    expect(shownChanges(sigil.view.state).map(blockKey)).toEqual(["1:2:1:2"]);
    applyChange(sigil.view, "1:2:1:2");
    expect(indexes[1]).toBe(text);
    expect(shownChanges(sigil.view.state)).toEqual([]);
    applyChange(sigil.view, "no such change");
    expect(indexes.length).toBe(2);
  });

  test("changes the host unstages reappear when it supplies the index again", () => {
    const sigil = openSigil(text);
    sigil.setChanges({ index: text });
    expect(shownChanges(sigil.view.state)).toEqual([]);
    sigil.setChanges({ index });
    expect(shownChanges(sigil.view.state).length).toBe(2);
  });

  test("the index is written with its own line endings", () => {
    const indexes: string[] = [];
    const sigil = openSigil("one\ntwo\n", {
      host: { setIndex: (value) => indexes.push(value) },
    });
    sigil.setChanges({ index: "one\r\n" });
    applyChange(sigil.view, "1:1:1:2");
    expect(indexes).toEqual(["one\r\ntwo\r\n"]);
  });

  test("staging keeps each line break of an index with mixed line endings as written", () => {
    const indexes: string[] = [];
    const sigil = openSigil("one\ntwo\nthree\nfour\n", {
      host: { setIndex: (value) => indexes.push(value) },
    });
    sigil.setChanges({ index: "one\r\n2\nthree\n" });
    applyChange(sigil.view, "3:3:3:4");
    expect(indexes).toEqual(["one\r\n2\nthree\nfour\n"]);
    applyChange(sigil.view, "1:2:1:2");
    expect(indexes[1]).toBe("one\r\ntwo\nthree\nfour\n");
  });

  test.each([
    ["a\r\nb\nc", "a\nb\nd", "a\r\nb\nd"],
    ["a\nb\r\nc\nd", "a\nb", "a\nb"],
    ["a\r\nb\nc", "a\r\nb\nc\nd", "a\r\nb\nc\nd"],
  ])(
    "staging at the end of the index %j keeps the breaks before it",
    (index, text, staged) => {
      const indexes: string[] = [];
      const sigil = openSigil(text, {
        host: { setIndex: (value) => indexes.push(value) },
      });
      sigil.setChanges({ index });
      const [block] = shownChanges(sigil.view.state);
      if (block) applyChange(sigil.view, blockKey(block));
      expect(indexes).toEqual([staged]);
    },
  );

  test("unstaging keeps each line break of an index with mixed line endings as written", () => {
    const indexes: string[] = [];
    const sigil = openSigil("a\nx\ny\nz\n", {
      host: { setIndex: (value) => indexes.push(value) },
    });
    sigil.setChanges({ index: "a\r\nx\ny\r\nz\n", head: "a\nold\nz\n" });
    sigil.setSettings({ changeView: "staged" });
    const y = sigil.view.state.doc.line(3);
    sigil.view.dispatch({ selection: { anchor: y.from, head: y.to } });
    applyChange(sigil.view, "1:2:1:3");
    expect(indexes).toEqual(["a\r\nold\nx\nz\n"]);
  });

  test("are hidden when the setting is off", () => {
    const sigil = openSigil(text, { settings: { showChanges: false } });
    sigil.setChanges({ index });
    expect(shownChanges(sigil.view.state)).toEqual([]);
    sigil.setSettings({ showChanges: true });
    expect(shownChanges(sigil.view.state).length).toBe(2);
  });
});

test("focus goes to the editor", () => {
  const sigil = openSigil("text");
  sigil.focus();
  expect(document.activeElement).toBe(sigil.view.contentDOM);
});

test("the spelling is checked again when asked", async () => {
  let checks = 0;
  const sigil = openSigil("some text", {
    host: {
      checkSpelling: async () => {
        checks++;
        return [];
      },
    },
  });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
  await tick();
  expect(checks).toBe(1);
  sigil.recheckSpelling();
  await tick();
  expect(checks).toBe(2);
});

describe("a lone carriage return that meets a line feed", () => {
  /** A text's lines, as a host that reads `\r\n`, `\r` and `\n` as line breaks splits it. */
  const lines = (text: string) => text.split(/\r\n?|\n/);

  test.each([
    ["deleting the text between them", "x\na\rb\nc", 4, 5, "", "x\na\n\nc"],
    ["typing a line break after it", "x\na\rb", 4, 4, "\n", "x\na\n\nb"],
    [
      "deleting the text between it and a line feed in a Windows text",
      "x\r\ny\r\nz\r\na\rb\nc",
      8,
      9,
      "",
      "x\r\ny\r\nz\r\na\r\n\nc",
    ],
    [
      "deleting the text after a run of them",
      "x\na\r\rb\nc",
      5,
      6,
      "",
      "x\na\n\n\nc",
    ],
  ])(
    "is written with the line ending after %s",
    (_how, source, from, to, insert, expected) => {
      const edits: TextChange[][] = [];
      const sigil = openSigil(source, {
        host: { edit: (changes) => edits.push([...changes]) },
      });
      type(sigil, from, insert, to);
      expect(sigil.text).toBe(expected);
      expect(lines(sigil.text)).toEqual(sigil.view.state.doc.toJSON());
      // The host's text, with the edit applied, is the editor's.
      let host = source;
      for (const change of [...(edits[0] ?? [])].reverse())
        host =
          host.slice(0, change.from) + change.insert + host.slice(change.to);
      expect(host).toBe(expected);
    },
  );

  test("is written with the line ending for a host that isn't sent edits", () => {
    const sigil = openSigil("x\na\rb\nc");
    type(sigil, 4, "", 5);
    expect(sigil.text).toBe("x\na\n\nc");
  });

  test("is written with the line ending in the index staging hands the host", () => {
    const indexes: string[] = [];
    const sigil = openSigil("a\n\nc\n", {
      host: { setIndex: (value) => indexes.push(value) },
    });
    sigil.setChanges({ index: "a\rb\n\nc\n" });
    const [block] = shownChanges(sigil.view.state);
    if (block) applyChange(sigil.view, blockKey(block));
    expect(indexes).toEqual(["a\n\nc\n"]);
  });
});
