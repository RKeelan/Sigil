import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { undo } from "@codemirror/commands";
import { type Block, blockKey } from "./changes/model.ts";
import { applyChange, revertChange, shownChanges } from "./changes/view.ts";
import type { Host, Sigil, TextChange } from "./editor.ts";
import { foldedFrontMatter } from "./frontmatter.ts";
import { measureIn, remeasure } from "./render/measure.ts";
import { closeSigil, openSigil } from "./testing.ts";

// These tests look at what the editor draws. The DOM they run against lays nothing out, so they
// check structure and leave sizes and positions to the end-to-end tests.

afterEach(closeSigil);

/** The text of each line the editor has drawn. */
function drawn(sigil: Sigil): string[] {
  return [...sigil.view.contentDOM.querySelectorAll(".cm-line")].map(
    (line) => line.textContent ?? "",
  );
}

function mousedown(element: Element | null | undefined) {
  if (!element) throw new Error("There is nothing to click.");
  element.dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
  );
}

/** Right-clicks an element, and returns whether the page's own menu was kept from opening. */
function contextMenu(element: Element | null | undefined): boolean {
  if (!element) throw new Error("There is nothing to right-click.");
  return !element.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
  );
}

/** The labels of the items of the change menu that is open. */
function menuLabels(sigil: Sigil): string[] {
  return [
    ...sigil.view.dom.querySelectorAll(".sg-change-menu .sg-menu-item"),
  ].map((item) => item.textContent ?? "");
}

/** The item of the open change menu with the given label. */
function menuItem(sigil: Sigil, label: string): HTMLElement {
  const item = [
    ...sigil.view.dom.querySelectorAll<HTMLElement>(
      ".sg-change-menu .sg-menu-item",
    ),
  ].find((element) => element.textContent === label);
  if (!item) throw new Error(`The menu has no item "${label}".`);
  return item;
}

describe("live preview", () => {
  test("shows the syntax of the cursor's line only", () => {
    const sigil = openSigil("# Title\n\nsome *text*\n\n- item", {
      settings: { reveal: "line" },
    });
    expect(drawn(sigil)).toEqual(["# Title", "", "some text", "", "– item"]);
    sigil.view.dispatch({ selection: { anchor: 12 } });
    expect(drawn(sigil)).toEqual(["Title", "", "some *text*", "", "– item"]);
    sigil.view.dispatch({ selection: { anchor: 25 } });
    expect(drawn(sigil)).toEqual(["Title", "", "some text", "", "- item"]);
  });

  test("shows the lines a selection touches", () => {
    const sigil = openSigil("*a*\n*b*\n*c*");
    sigil.view.dispatch({ selection: { anchor: 5, head: 9 } });
    expect(drawn(sigil)).toEqual(["a", "*b*", "*c*"]);
  });

  test("draws a table a row per line, and shows its source as a whole", () => {
    const sigil = openSigil("intro\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    const rows = sigil.view.contentDOM.querySelectorAll(".sg-row");
    expect(rows.length).toBe(3);
    expect(rows[1]?.classList.contains("sg-row-delimiter")).toBe(true);
    mousedown(rows[2]?.querySelectorAll(".sg-cell")[1]);
    expect(sigil.view.state.selection.main.head).toBe(33);
    expect(sigil.view.contentDOM.querySelectorAll(".sg-row").length).toBe(0);
    expect(drawn(sigil).slice(2)).toEqual([
      "| a | b |",
      "|---|---|",
      "| 1 | 2 |",
    ]);
  });

  test("leaves out lines of syntax until the cursor is in their construct", () => {
    const sigil = openSigil("intro\n\nTitle\n===\n\n```\ncode\n```\n\nend");
    expect(drawn(sigil)).toEqual(["intro", "", "Title", "", "code", "", "end"]);
    sigil.view.dispatch({ selection: { anchor: 9 } });
    expect(drawn(sigil)).toEqual([
      "intro",
      "",
      "Title",
      "===",
      "",
      "code",
      "",
      "end",
    ]);
    sigil.view.dispatch({ selection: { anchor: 25 } });
    expect(drawn(sigil)).toEqual([
      "intro",
      "",
      "Title",
      "",
      "```",
      "code",
      "```",
      "",
      "end",
    ]);
  });

  test("ticks a task when its box is clicked", () => {
    const sigil = openSigil("intro\n\n- [ ] task");
    mousedown(sigil.view.contentDOM.querySelector(".sg-task"));
    expect(sigil.text).toBe("intro\n\n- [x] task");
    mousedown(sigil.view.contentDOM.querySelector(".sg-task"));
    expect(sigil.text).toBe("intro\n\n- [ ] task");
  });

  test("keeps the shown lines as they are while a mouse button is down", () => {
    const sigil = openSigil("*a*\n\n*b*");
    mousedown(sigil.view.contentDOM.querySelector(".cm-line"));
    sigil.view.dispatch({ selection: { anchor: 6 } });
    expect(drawn(sigil)).toEqual(["*a*", "", "b"]);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    expect(drawn(sigil)).toEqual(["a", "", "*b*"]);
  });

  test("keeps the shown lines through an edit while a mouse button is down", () => {
    const sigil = openSigil("*a*\n\n*b*");
    mousedown(sigil.view.contentDOM.querySelector(".cm-line"));
    sigil.view.dispatch({ changes: { from: 0, insert: "x" } });
    expect(drawn(sigil)).toEqual(["x*a*", "", "b"]);
  });

  test("draws a picture in place of its source", () => {
    const sigil = openSigil("intro\n\n![alt](pic.png)");
    const image = sigil.view.contentDOM.querySelector("img.sg-image");
    expect(image?.getAttribute("src")).toBe("pic.png");
    // The editor measures again once the picture's size is known, or it has failed to load.
    const measure = spyOn(sigil.view, "requestMeasure");
    image?.dispatchEvent(new Event("load"));
    expect(measure).toHaveBeenCalledTimes(1);
    image?.dispatchEvent(new Event("error"));
    expect(measure).toHaveBeenCalledTimes(2);
  });

  test("measures text, and notices when the font changes", () => {
    const sigil = openSigil("text");
    const measure = measureIn(sigil.view);
    const plain = { bold: false, italic: false, code: false };
    expect(measure("abcd", plain)).toBeGreaterThan(0);
    expect(measure("abcd", plain)).toBe(measure("abcd", plain));
    // The editor had no font until it was put on the page.
    remeasure(sigil.view);
    expect(remeasure(sigil.view)).toBe(false);
    sigil.view.scrollDOM.style.fontSize = "30px";
    expect(remeasure(sigil.view)).toBe(true);
    expect(remeasure(sigil.view, true)).toBe(true);
  });
});

describe("live preview, revealing constructs", () => {
  /** An editor on a text, with the cursor at the `¦` in it. */
  function openAt(marked: string): Sigil {
    closeSigil();
    const anchor = marked.indexOf("¦");
    const sigil = openSigil(marked.replace("¦", ""), {
      settings: { reveal: "construct" },
    });
    sigil.view.dispatch({ selection: { anchor } });
    return sigil;
  }

  /** What the editor draws with the cursor at the `¦` in a text. */
  function at(marked: string): string[] {
    return drawn(openAt(marked));
  }

  test("shows the syntax of the span the cursor is in, and no other", () => {
    expect(at(`so¦me **bold** and [link](u) here`)).toEqual([
      "some bold and link here",
    ]);
    expect(at(`some **bo¦ld** and [link](u) here`)).toEqual([
      "some **bold** and link here",
    ]);
    expect(at(`some **bold** and [li¦nk](u) here`)).toEqual([
      "some bold and [link](u) here",
    ]);
  });

  test("counts a cursor at either end of a span as touching it", () => {
    expect(at("a ¦*b* c")).toEqual(["a *b* c"]);
    expect(at("a *b*¦ c")).toEqual(["a *b* c"]);
    expect(at("a *b* ¦c")).toEqual(["a b c"]);
    expect(at("*a*¦**b**")).toEqual(["*a***b**"]);
  });

  test("shows every span around the cursor, but not those beside it", () => {
    expect(at("**a *b* c¦**")).toEqual(["**a b c**"]);
    expect(at("**a *b¦* c**")).toEqual(["**a *b* c**"]);
  });

  test("shows code spans, escapes and addresses", () => {
    expect(at("x `co¦de` y")).toEqual(["x `code` y"]);
    expect(at("x `code` ¦y")).toEqual(["x code y"]);
    expect(at("x \\¦* y")).toEqual(["x \\* y"]);
    expect(at("x \\* ¦y")).toEqual(["x * y"]);
    expect(at("<http://a.b¦>")).toEqual(["<http://a.b>"]);
  });

  test("shows a heading's marks from anywhere in the heading", () => {
    expect(at("# Ti¦tle *x*\n\ntext")).toEqual(["# Title x", "", "text"]);
    expect(at("# Title\n\nte¦xt")).toEqual(["Title", "", "text"]);
  });

  test("shows a list marker, task box or quote mark only where the cursor touches it", () => {
    expect(at("- it¦em\n- next")).toEqual(["– item", "– next"]);
    expect(at("- ¦item\n- next")).toEqual(["- item", "– next"]);
    // A task's bullet and its box are drawn with no text of their own.
    expect(at("- [ ] ta¦sk")[0]?.trim()).toBe("task");
    expect(at("- [ ]¦ task")[0]?.trim()).toBe("[ ] task");
    const quoteShown = (marked: string) => {
      const mark = openAt(marked).view.contentDOM.querySelector(".sg-quote");
      return mark?.classList.contains("sg-syntax");
    };
    expect(quoteShown("> quo¦te")).toBe(false);
    expect(quoteShown(">¦ quote")).toBe(true);
  });

  test("shows a table or fenced block as a whole", () => {
    expect(at("```\nco¦de\n```")).toEqual(["```", "code", "```"]);
    expect(at("| a | b |\n|---|---|\n| 1¦ | 2 |")).toEqual([
      "| a | b |",
      "|---|---|",
      "| 1 | 2 |",
    ]);
  });

  test("changes to revealing lines while the editor is open", () => {
    const sigil = openSigil("some *text* here");
    sigil.view.dispatch({ selection: { anchor: 1 } });
    expect(drawn(sigil)).toEqual(["some text here"]);
    sigil.setSettings({ reveal: "line" });
    expect(drawn(sigil)).toEqual(["some *text* here"]);
    sigil.setSettings({ reveal: "construct" });
    expect(drawn(sigil)).toEqual(["some text here"]);
  });

  test("keeps what it shows as it is while a mouse button is down", () => {
    const sigil = openSigil("*a* *b*", { settings: { reveal: "construct" } });
    sigil.view.dispatch({ selection: { anchor: 1 } });
    mousedown(sigil.view.contentDOM.querySelector(".cm-line"));
    sigil.view.dispatch({ selection: { anchor: 5 } });
    expect(drawn(sigil)).toEqual(["*a* b"]);
    sigil.view.dispatch({ changes: { from: 0, insert: "x" } });
    expect(drawn(sigil)).toEqual(["x*a* b"]);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    expect(drawn(sigil)).toEqual(["xa *b*"]);
  });
});

describe("line numbers", () => {
  const numbers = (sigil: Sigil) =>
    [...sigil.view.dom.querySelectorAll(".sg-numbers .sg-number")].map(
      (number) => number.textContent,
    );

  test("number source lines, after a spacer as wide as the longest number", () => {
    expect(numbers(openSigil("a\nb\nc"))).toEqual(["0", "1", "2", "3"]);
  });

  test("skip the lines of syntax that are left out", () => {
    const sigil = openSigil("Title\n===\n\n```\ncode\n```\nend");
    sigil.view.dispatch({ selection: { anchor: sigil.view.state.doc.length } });
    expect(numbers(sigil).slice(1)).toEqual(["1", "3", "5", "7"]);
    sigil.view.dispatch({ selection: { anchor: 20 } });
    expect(numbers(sigil).slice(1)).toEqual(["1", "3", "4", "5", "6", "7"]);
  });

  test("widen for a longer number and never narrow", () => {
    const sigil = openSigil("a");
    sigil.setText(`${"x\n".repeat(999)}x`);
    expect(numbers(sigil)[0]).toBe("0000");
    sigil.setText("a");
    expect(numbers(sigil)[0]).toBe("0000");
  });
});

describe("front matter", () => {
  const text = "---\ntitle: x\n---\n\nbody";

  test("is folded behind a row that names its lines", () => {
    const sigil = openSigil(text);
    expect(foldedFrontMatter(sigil.view.state)).toEqual({ from: 0, to: 16 });
    const fold = sigil.view.contentDOM.querySelector(".sg-fold");
    expect(fold?.textContent).toBe("Front matter (lines 1–3)");
    expect(drawn(sigil)[0]).toBe("Front matter (lines 1–3)");
  });

  test("opens when its fold is clicked, and folds again from its button", () => {
    const sigil = openSigil(text);
    mousedown(sigil.view.contentDOM.querySelector(".sg-fold"));
    expect(foldedFrontMatter(sigil.view.state)).toBeNull();
    expect(drawn(sigil).slice(0, 3)).toEqual([
      "---Collapse",
      "title: x",
      "---",
    ]);
    sigil.view.dispatch({ selection: { anchor: 6 } });
    mousedown(sigil.view.contentDOM.querySelector(".sg-fold-open"));
    expect(foldedFrontMatter(sigil.view.state)).toEqual({ from: 0, to: 16 });
    expect(sigil.view.state.selection.main.head).toBe(17);
  });

  test("opens when it is edited, or the cursor is put in it", () => {
    const edited = openSigil(text);
    edited.view.dispatch({ changes: { from: 4, insert: "sub" } });
    expect(foldedFrontMatter(edited.view.state)).toBeNull();
    edited.destroy();
    const entered = openSigil(text);
    entered.view.dispatch({ selection: { anchor: 6 } });
    expect(foldedFrontMatter(entered.view.state)).toBeNull();
  });

  test("stays folded for edits and cursors elsewhere", () => {
    const sigil = openSigil(text);
    sigil.view.dispatch({
      changes: { from: 18, insert: "more " },
      selection: { anchor: 20 },
    });
    expect(foldedFrontMatter(sigil.view.state)).toEqual({ from: 0, to: 16 });
  });

  test("is not folded where there is none", () => {
    expect(
      foldedFrontMatter(openSigil("---\nnot closed").view.state),
    ).toBeNull();
  });
});

describe("changes", () => {
  const index = "one\ntwo words here to keep\nmiddle\nthree\nfour\n";
  const text = "one\ntwo more words here to keep\nmiddle\nfour\nfive\n";

  function review(host: Host = {}): Sigil {
    const sigil = openSigil(text, { host });
    sigil.setChanges({ index });
    return sigil;
  }

  const count = (sigil: Sigil, selector: string) =>
    sigil.view.dom.querySelectorAll(selector).length;

  test("draws lines taken out where they were, with base numbers in the left gutter column", () => {
    const sigil = review();
    const removed = sigil.view.contentDOM.querySelector(".sg-removed");
    expect(removed?.querySelector(".sg-removed-number")).toBeNull();
    expect(removed?.querySelector(".sg-line")?.textContent).toBe("three");
    expect(sigil.view.dom.classList.contains("sg-diff-numbers")).toBe(true);
    expect(
      sigil.view.dom.querySelector(".sg-base-numbers .sg-removed-number")
        ?.textContent,
    ).toBe("4");
    // Unchanged, edited, and unchanged lines carry their base numbers; added line 5 has none.
    const baseLines = [
      ...sigil.view.dom.querySelectorAll(
        ".sg-base-numbers .sg-base-number[data-doc-line]",
      ),
    ].map((el) => [el.getAttribute("data-doc-line"), el.textContent]);
    expect(baseLines).toEqual([
      ["1", "1"],
      ["2", "2"],
      ["3", "3"],
      ["4", "5"],
      ["6", "6"],
    ]);
    // Turning changes off or removing all diffs returns to a single column.
    sigil.setSettings({ showChanges: false });
    expect(sigil.view.dom.classList.contains("sg-diff-numbers")).toBe(false);
    sigil.setSettings({ showChanges: true });
    expect(sigil.view.dom.classList.contains("sg-diff-numbers")).toBe(true);
    sigil.setChanges({ index: text });
    expect(sigil.view.dom.classList.contains("sg-diff-numbers")).toBe(false);
    sigil.setChanges({ index });
    sigil.setSettings({ lineNumbers: false });
    expect(count(sigil, ".sg-base-numbers")).toBe(0);
    expect(count(sigil, ".sg-removed-number")).toBe(0);
  });

  test("marks an edit within a line, and lines put in", () => {
    const sigil = review();
    const content = sigil.view.contentDOM;
    expect(content.querySelector(".sg-inserted")?.textContent).toBe("more ");
    expect(content.querySelector(".sg-added")?.textContent).toBe("five");
    expect(content.querySelectorAll(".sg-edited").length).toBe(1);
    expect(count(sigil, ".sg-numbers .sg-gutter-added")).toBe(2);
    expect(count(sigil, ".sg-numbers .sg-gutter-removed")).toBe(1);
  });

  test("marks an edit within a line that has lines put in beside it", () => {
    const sigil = openSigil("a\naway for four years\n\nnew line\nb");
    sigil.setChanges({ index: "a\naway for three years\nb" });
    const content = sigil.view.contentDOM;
    expect(content.querySelector(".sg-deleted")?.textContent).toBe("three");
    expect(content.querySelector(".sg-inserted")?.textContent).toBe("four");
    expect(count(sigil, ".sg-edited")).toBe(1);
    expect(count(sigil, ".sg-added")).toBe(2);
    expect(count(sigil, ".sg-removed")).toBe(0);
    expect(count(sigil, ".sg-actions .sg-action")).toBe(1);
  });

  test("gives a change one button, on the removed lines above its edited line", () => {
    const sigil = openSigil("a\nthe slow brown fox\nb");
    sigil.setChanges({ index: "a\ngone entirely\nthe quick brown fox\nb" });
    const removed = sigil.view.contentDOM.querySelector(".sg-removed");
    expect(removed?.textContent).toBe("gone entirely");
    expect(count(sigil, ".sg-edited")).toBe(1);
    expect(count(sigil, ".sg-actions .sg-action")).toBe(1);
  });

  test("works out again only the changes an edit or a staging touches", () => {
    const sigil = openSigil("A\n\nb\n\nC\n\nD");
    sigil.setChanges({ index: "a\n\nb\n\nc\n\nd" });
    const before = shownChanges(sigil.view.state);
    expect(before.length).toBe(3);
    const line = sigil.view.state.doc.line(5);
    sigil.view.dispatch({ changes: { from: line.from, insert: "C" } });
    const typed = shownChanges(sigil.view.state);
    expect(typed[0]).toBe(before[0] as Block);
    expect(typed[2]).toBe(before[2] as Block);
    expect(sigil.view.state.doc.line(5).text).toBe("CC");
    applyChange(sigil.view, blockKey(typed[1] as Block));
    const staged = shownChanges(sigil.view.state);
    expect(staged).toEqual([typed[0] as Block, typed[2] as Block]);
    expect(staged[0]).toBe(typed[0] as Block);
  });

  test("draws an edit to a table row as the old row above the new", () => {
    const table = "| a | b |\n|---|---|\n| 1 | 2 |";
    const sigil = openSigil(`intro\n\n${table}`);
    sigil.setChanges({ index: `intro\n\n${table.replace("2", "9")}` });
    const removed = sigil.view.contentDOM.querySelector(".sg-removed");
    expect(removed?.querySelector(".sg-row")?.textContent).toBe("19");
    expect(count(sigil, ".sg-inserted")).toBe(0);
  });

  test("gives each change a button that stages it", () => {
    const indexes: string[] = [];
    const sigil = review({ setIndex: (value) => indexes.push(value) });
    const labels = () =>
      [...sigil.view.dom.querySelectorAll(".sg-actions .sg-action")].map(
        (button) => [button.textContent, button.getAttribute("aria-label")],
      );
    expect(labels()).toEqual([
      ["+", "Stage"],
      ["+", "Stage"],
      ["+", "Stage"],
    ]);
    mousedown(sigil.view.dom.querySelector(".sg-action"));
    expect(indexes).toEqual([
      "one\ntwo more words here to keep\nmiddle\nthree\nfour\n",
    ]);
    expect(labels()).toEqual([
      ["+", "Stage"],
      ["+", "Stage"],
    ]);
  });

  test("gives each change a button that stages it and goes to the next", () => {
    const indexes: string[] = [];
    const sigil = review({ setIndex: (value) => indexes.push(value) });
    const next = () =>
      sigil.view.dom.querySelector(".sg-actions .sg-action-next");
    expect(next()?.textContent).toBe("+↓");
    expect(next()?.getAttribute("title")).toBe("Stage and Go To Next");
    expect(next()?.getAttribute("aria-label")).toBe("Stage and Go To Next");
    expect(count(sigil, ".sg-actions .sg-action-next")).toBe(3);
    const cursor = () => sigil.view.state.selection.main.head;
    mousedown(next());
    expect(indexes.length).toBe(1);
    // The next change is the line taken out before "four".
    expect(cursor()).toBe(sigil.view.state.doc.line(4).from);
    const keys = () => shownChanges(sigil.view.state).map(blockKey);
    expect(keys()).toEqual(["3:4:3:3", "5:5:4:5"]);
    applyChange(sigil.view, "5:5:4:5", true);
    // After the last change, the cursor goes round to the first that is left.
    expect(cursor()).toBe(sigil.view.state.doc.line(4).from);
    sigil.view.dispatch({ selection: { anchor: 0 } });
    applyChange(sigil.view, "3:4:3:3", true);
    expect(shownChanges(sigil.view.state)).toEqual([]);
    expect(cursor()).toBe(0);
  });

  test("stages only the selected lines of a change", () => {
    const indexes: string[] = [];
    const sigil = openSigil("a\nx\ny\nz\n", {
      host: { setIndex: (value) => indexes.push(value) },
    });
    sigil.setChanges({ index: "a\nz\n" });
    const y = sigil.view.state.doc.line(3);
    sigil.view.dispatch({ selection: { anchor: y.from, head: y.to } });
    mousedown(sigil.view.dom.querySelector(".sg-action"));
    expect(indexes).toEqual(["a\ny\nz\n"]);
    expect(shownChanges(sigil.view.state).map(blockKey)).toEqual(["1:1:1:2"]);
    // A selection that takes none of the change leaves the whole change to be staged.
    sigil.view.dispatch({ selection: { anchor: 0, head: 1 } });
    applyChange(sigil.view, "1:1:1:2");
    expect(indexes[1]).toBe("a\nx\ny\nz\n");
  });

  test("stages lines taken out when the selection runs across them", () => {
    const indexes: string[] = [];
    const sigil = openSigil("a\nb\nc\n", {
      host: { setIndex: (value) => indexes.push(value) },
    });
    sigil.setChanges({ index: "a\ngone\nb\nc\n" });
    sigil.view.dispatch({ selection: { anchor: 0, head: 3 } });
    applyChange(sigil.view, "1:2:1:1");
    expect(indexes).toEqual(["a\nb\nc\n"]);
  });

  test("draws a staged change as plain text", () => {
    const sigil = review();
    for (const block of [...shownChanges(sigil.view.state)].reverse())
      applyChange(sigil.view, blockKey(block));
    expect(shownChanges(sigil.view.state)).toEqual([]);
    for (const selector of [
      ".sg-edited",
      ".sg-inserted",
      ".sg-deleted",
      ".sg-added",
      ".sg-removed",
      ".sg-gutter-added",
      ".sg-gutter-removed",
      ".sg-action",
    ])
      expect(count(sigil, selector)).toBe(0);
    expect(drawn(sigil)).toEqual([
      "one",
      "two more words here to keep",
      "middle",
      "four",
      "five",
      "",
    ]);
  });

  test("puts lines taken from the end below the last line", () => {
    const sigil = openSigil("one");
    sigil.setChanges({ index: "one\ntwo" });
    const removed = sigil.view.contentDOM.querySelector(".sg-removed");
    expect(removed?.textContent).toBe("two");
    applyChange(sigil.view, "1:2:1:1");
    expect(count(sigil, ".sg-removed")).toBe(0);
  });

  test("opens a menu with Stage Change and Revert Change when a change's buttons are right-clicked", () => {
    const indexes: string[] = [];
    const sigil = review({ setIndex: (value) => indexes.push(value) });
    const button = sigil.view.dom.querySelector(".sg-action");
    // The right button neither stages the change nor moves the selection.
    button?.dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 2,
      }),
    );
    expect(indexes).toEqual([]);
    expect(contextMenu(button)).toBe(true);
    expect(menuLabels(sigil)).toEqual(["Stage Change", "Revert Change"]);
    // Opening it again replaces it, and a click elsewhere, Escape, or an edit closes it.
    contextMenu(sigil.view.dom.querySelector(".sg-action-next"));
    expect(count(sigil, ".sg-change-menu")).toBe(1);
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(count(sigil, ".sg-change-menu")).toBe(0);
    contextMenu(button);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(count(sigil, ".sg-change-menu")).toBe(0);
    contextMenu(button);
    sigil.view.dispatch({ changes: { from: 0, insert: "!" } });
    expect(count(sigil, ".sg-change-menu")).toBe(0);
    sigil.view.dispatch({ changes: { from: 0, to: 1 } });
    contextMenu(sigil.view.dom.querySelector(".sg-action"));
    menuItem(sigil, "Stage Change").click();
    expect(indexes).toEqual([
      "one\ntwo more words here to keep\nmiddle\nthree\nfour\n",
    ]);
    expect(count(sigil, ".sg-change-menu")).toBe(0);
  });

  test("moves between the menu's items with the arrow keys", () => {
    const sigil = review();
    contextMenu(sigil.view.dom.querySelector(".sg-action"));
    const key = (name: string) =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: name, cancelable: true }),
      );
    const focused = () => document.activeElement?.textContent;
    key("ArrowDown");
    expect(focused()).toBe("Stage Change");
    key("ArrowDown");
    expect(focused()).toBe("Revert Change");
    key("ArrowDown");
    expect(focused()).toBe("Stage Change");
    key("ArrowUp");
    expect(focused()).toBe("Revert Change");
    key("Home");
    expect(focused()).toBe("Stage Change");
    key("End");
    expect(focused()).toBe("Revert Change");
    key("Enter");
    expect(count(sigil, ".sg-change-menu")).toBe(1);
    key("Tab");
    expect(count(sigil, ".sg-change-menu")).toBe(0);
  });

  test("reverts a change as an edit the host is told of, which undo takes back", () => {
    const edits: (readonly TextChange[])[] = [];
    const indexes: string[] = [];
    const sigil = review({
      edit: (changes) => edits.push(changes),
      setIndex: (value) => indexes.push(value),
    });
    contextMenu(sigil.view.dom.querySelector(".sg-action"));
    menuItem(sigil, "Revert Change").click();
    expect(sigil.text).toBe(
      "one\ntwo words here to keep\nmiddle\nfour\nfive\n",
    );
    expect(edits.length).toBe(1);
    expect(indexes).toEqual([]);
    expect(shownChanges(sigil.view.state).map(blockKey)).toEqual([
      "3:4:3:3",
      "5:5:4:5",
    ]);
    // Reverting the line put in at the end takes it out, and reverting the line taken out puts it
    // back.
    revertChange(sigil.view, "5:5:4:5");
    revertChange(sigil.view, "3:4:3:3");
    expect(sigil.text).toBe(index);
    expect(shownChanges(sigil.view.state)).toEqual([]);
    // Each revert is a step of undo of its own.
    expect(undo(sigil.view)).toBe(true);
    expect(sigil.text).toBe("one\ntwo words here to keep\nmiddle\nfour\n");
    undo(sigil.view);
    undo(sigil.view);
    expect(sigil.text).toBe(text);
  });

  test("reverts only the selected lines of a change", () => {
    const sigil = openSigil("a\nx\ny\nz\n");
    sigil.setChanges({ index: "a\nz\n" });
    const y = sigil.view.state.doc.line(3);
    sigil.view.dispatch({ selection: { anchor: y.from, head: y.to } });
    revertChange(sigil.view, "1:1:1:3");
    expect(sigil.text).toBe("a\nx\nz\n");
    expect(shownChanges(sigil.view.state).map(blockKey)).toEqual(["1:1:1:2"]);
    // A selection that takes none of the change leaves the whole change to be reverted.
    sigil.view.dispatch({ selection: { anchor: 0, head: 1 } });
    revertChange(sigil.view, "1:1:1:2");
    expect(sigil.text).toBe("a\nz\n");
  });

  test("keeps a line of syntax in view while a change to it is waiting", () => {
    const source = "```js\nlet x;\n```\n\nend";
    const sigil = openSigil(source);
    sigil.view.dispatch({ selection: { anchor: source.length } });
    expect(drawn(sigil)).toEqual(["js", "let x;", "", "end"]);
    sigil.setChanges({ index: source.replace("\n```\n", "\n~~~\n") });
    // The fence's row is back, marked as changed, with its syntax hidden as usual.
    expect(drawn(sigil)).toEqual(["js", "let x;", "", "", "end"]);
    const fence = sigil.view.contentDOM.querySelector(".cm-line.sg-code-last");
    expect(fence?.classList.contains("sg-added")).toBe(true);
    sigil.setChanges({ index: source });
    expect(drawn(sigil)).toEqual(["js", "let x;", "", "end"]);
  });

  test("keeps the front matter open while a change in it is waiting", () => {
    const source = "---\na: 1\n---\n\nbody";
    const sigil = openSigil(source);
    expect(foldedFrontMatter(sigil.view.state)).not.toBeNull();
    sigil.setChanges({ index: source.replace("1", "2") });
    expect(foldedFrontMatter(sigil.view.state)).toBeNull();
    sigil.setChanges({ index: source });
    expect(foldedFrontMatter(sigil.view.state)).not.toBeNull();
  });
});

describe("staged view", () => {
  const head = "a\nold\nz\n";
  const index = "a\nx\ny\nz\n";
  const text = "a\nx\ny\nz\nworking\n";

  function staged(setIndex?: (text: string) => void): Sigil {
    const sigil = openSigil(text, { host: { setIndex } });
    sigil.setChanges({ index, head });
    sigil.setSettings({ changeView: "staged" });
    return sigil;
  }

  test("shows the index, read-only, with its changes from HEAD", () => {
    const sigil = staged();
    expect(sigil.changeView).toBe("staged");
    expect(sigil.view.state.doc.toString()).toBe("a\nx\ny\nz\n");
    expect(sigil.view.state.readOnly).toBe(true);
    expect(shownChanges(sigil.view.state).map(blockKey)).toEqual(["1:2:1:3"]);
    const unstage = sigil.view.dom.querySelector(".sg-action");
    expect(unstage?.textContent).toBe("−");
    expect(unstage?.getAttribute("aria-label")).toBe("Unstage");
    expect(sigil.view.dom.querySelector(".sg-action-next")?.textContent).toBe(
      "−↓",
    );
    expect(
      sigil.view.dom
        .querySelector(".sg-action-next")
        ?.getAttribute("aria-label"),
    ).toBe("Unstage and Go To Next");
    expect(sigil.text).toBe(text);
  });

  test("offers only Unstage Change in a change's menu, and doesn't revert", () => {
    const indexes: string[] = [];
    const sigil = staged((value) => indexes.push(value));
    contextMenu(sigil.view.dom.querySelector(".sg-action"));
    expect(menuLabels(sigil)).toEqual(["Unstage Change"]);
    revertChange(sigil.view, "1:2:1:3");
    expect(sigil.view.state.doc.toString()).toBe(index);
    menuItem(sigil, "Unstage Change").click();
    expect(indexes).toEqual([head]);
  });

  test("needs HEAD's text", () => {
    const sigil = openSigil(text);
    sigil.setChanges({ index });
    sigil.setSettings({ changeView: "staged" });
    expect(sigil.changeView).toBe("unstaged");
    sigil.setChanges({ index, head });
    expect(sigil.changeView).toBe("staged");
  });

  test("gives way to the document while changes are hidden", () => {
    const sigil = staged();
    sigil.setSettings({ showChanges: false });
    expect(sigil.changeView).toBe("unstaged");
    expect(sigil.view.state.doc.toString()).toBe(text);
    expect(sigil.view.state.readOnly).toBe(false);
    expect(shownChanges(sigil.view.state)).toEqual([]);
    expect(sigil.view.dom.querySelector(".sg-actions")).toBeNull();
    sigil.setSettings({ showChanges: true });
    expect(sigil.changeView).toBe("staged");
    expect(sigil.view.state.doc.toString()).toBe(index);
    expect(shownChanges(sigil.view.state).map(blockKey)).toEqual(["1:2:1:3"]);
  });

  test("unstages the selected lines of a change", () => {
    const indexes: string[] = [];
    const sigil = staged((value) => indexes.push(value));
    const y = sigil.view.state.doc.line(3);
    sigil.view.dispatch({ selection: { anchor: y.from, head: y.to } });
    mousedown(sigil.view.dom.querySelector(".sg-action"));
    expect(indexes).toEqual(["a\nold\nx\nz\n"]);
    expect(sigil.view.state.doc.toString()).toBe("a\nold\nx\nz\n");
    expect(shownChanges(sigil.view.state).map(blockKey)).toEqual(["2:2:2:3"]);
  });

  test("unstages a whole change, and shows it again in the Unstaged view", () => {
    const indexes: string[] = [];
    const sigil = staged((value) => indexes.push(value));
    applyChange(sigil.view, "1:2:1:3");
    expect(indexes).toEqual([head]);
    expect(shownChanges(sigil.view.state)).toEqual([]);
    sigil.setSettings({ changeView: "unstaged" });
    expect(sigil.view.state.doc.toString()).toBe(text);
    expect(shownChanges(sigil.view.state).map(blockKey)).toEqual([
      "1:2:1:3",
      "3:3:4:5",
    ]);
  });

  test("keeps the working document in step while the index is shown", () => {
    const sigil = staged();
    expect(sigil.applyEdit([{ from: 0, to: 1, insert: "A" }], 1)).toBe(true);
    sigil.setText(`${sigil.text}more\n`, 2);
    expect(sigil.view.state.doc.toString()).toBe(index);
    sigil.setSettings({ changeView: "unstaged" });
    expect(sigil.view.state.doc.toString()).toBe("A\nx\ny\nz\nworking\nmore\n");
  });

  test("shows a new index, or HEAD, in place", () => {
    const sigil = staged();
    sigil.setChanges({ index: "a\nx\nz\n", head });
    expect(sigil.view.state.doc.toString()).toBe("a\nx\nz\n");
    expect(shownChanges(sigil.view.state).map(blockKey)).toEqual(["1:2:1:2"]);
    sigil.setChanges({ index: "a\nx\nz\n" });
    expect(sigil.changeView).toBe("unstaged");
  });

  test("offers a file that isn't in the index for staging, line by line", () => {
    const indexes: string[] = [];
    const sigil = openSigil("first\nsecond\n", {
      host: { setIndex: (value) => indexes.push(value) },
    });
    sigil.setChanges({ index: "", head: "" });
    expect(shownChanges(sigil.view.state).map(blockKey)).toEqual(["0:0:0:2"]);
    const second = sigil.view.state.doc.line(2);
    sigil.view.dispatch({
      selection: { anchor: second.from, head: second.to },
    });
    applyChange(sigil.view, "0:0:0:2");
    expect(indexes).toEqual(["second\n"]);
  });
});

describe("change navigation", () => {
  const index = "one\ntwo\nthree\nfour\nfive\n";
  const text = "one\nTWO\nthree\nfive\nsix\n";
  const head = "one\ntwo\n";

  /** The line, counted from one, the cursor is on. */
  const line = (sigil: Sigil) =>
    sigil.view.state.doc.lineAt(sigil.view.state.selection.main.head).number;

  function review(host: Host = {}): Sigil {
    const sigil = openSigil(text, { host });
    sigil.setChanges({ index, head });
    sigil.view.dispatch({ selection: { anchor: 0 } });
    return sigil;
  }

  test("goes to the next change, going round to the first after the last", () => {
    const sigil = review();
    const lines = [1, 2, 3, 4].map(() => {
      sigil.nextChange();
      return line(sigil);
    });
    // TWO is edited, four is removed above five, and six is put in.
    expect(lines).toEqual([2, 4, 5, 2]);
  });

  test("goes to the previous change, going round to the last before the first", () => {
    const sigil = review();
    const lines = [1, 2, 3, 4].map(() => {
      sigil.previousChange();
      return line(sigil);
    });
    expect(lines).toEqual([5, 4, 2, 5]);
  });

  test("goes between the Staged view's changes", () => {
    const sigil = review();
    sigil.setSettings({ changeView: "staged" });
    // The index puts in three, four and five after HEAD's two.
    expect(sigil.changePosition).toEqual({ count: 1, current: null });
    sigil.nextChange();
    expect(line(sigil)).toBe(3);
    expect(sigil.changePosition).toEqual({ count: 1, current: 1 });
    sigil.previousChange();
    expect(line(sigil)).toBe(3);
  });

  test("tells the host how many changes there are and which the cursor is in", () => {
    const positions: unknown[] = [];
    const sigil = review({
      changePosition: (position) => positions.push(position),
    });
    sigil.nextChange();
    sigil.nextChange();
    sigil.view.dispatch({ selection: { anchor: 0 } });
    sigil.setSettings({ showChanges: false });
    expect(positions).toEqual([
      { count: 3, current: null },
      { count: 3, current: 1 },
      { count: 3, current: 2 },
      { count: 3, current: null },
      { count: 0, current: null },
    ]);
  });

  test("does nothing when no change is shown", () => {
    const sigil = review();
    sigil.setSettings({ showChanges: false });
    sigil.nextChange();
    sigil.previousChange();
    expect(line(sigil)).toBe(1);
    sigil.setSettings({ showChanges: true });
    sigil.setChanges({ index: text });
    sigil.nextChange();
    expect(line(sigil)).toBe(1);
    expect(sigil.changePosition).toEqual({ count: 0, current: null });
  });
});
