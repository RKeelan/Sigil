import { afterEach, describe, expect, test } from "bun:test";
import { SearchQuery, searchPanelOpen } from "@codemirror/search";
import { EditorSelection, EditorState } from "@codemirror/state";
import { runScopeHandlers } from "@codemirror/view";
import type { Sigil, TextChange } from "./editor.ts";
import {
  currentMatch,
  findMatches,
  matchCursor,
  panelMatches,
  selectLimit,
  updateMatches,
} from "./search.ts";
import { closeSigil, openSigil } from "./testing.ts";

afterEach(closeSigil);

/** Presses a key in the editor, returning whether a binding handled it. */
function press(sigil: Sigil, key: string, modifiers: KeyboardEventInit = {}) {
  return runScopeHandlers(
    sigil.view,
    new KeyboardEvent("keydown", { key, ...modifiers }),
    "editor",
  );
}

function field(name: string): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(
    `.sg-find input[name=${name}]`,
  );
  if (!input) throw new Error(`The panel has no ${name} field.`);
  return input;
}

function typeToFind(text: string) {
  const find = field("search");
  find.value = text;
  find.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("search panel", () => {
  test("opens on Ctrl+F with the selected text to find", () => {
    const sigil = openSigil("alpha beta alpha");
    sigil.view.dispatch({ selection: EditorSelection.range(0, 5) });
    expect(press(sigil, "f", { ctrlKey: true })).toBe(true);
    expect(searchPanelOpen(sigil.view.state)).toBe(true);
    expect(field("search").value).toBe("alpha");
  });

  test("opens on Ctrl+H with the cursor in the replace field", () => {
    const sigil = openSigil("alpha beta");
    expect(press(sigil, "h", { ctrlKey: true })).toBe(true);
    expect(document.activeElement).toBe(field("replace"));
  });

  test("closes on Escape, and Escape then collapses a selection", () => {
    const sigil = openSigil("alpha beta");
    sigil.view.dispatch({ selection: EditorSelection.range(0, 5) });
    press(sigil, "f", { ctrlKey: true });
    expect(press(sigil, "Escape")).toBe(true);
    expect(searchPanelOpen(sigil.view.state)).toBe(false);
    expect(sigil.view.state.selection.main.empty).toBe(false);
    expect(press(sigil, "Escape")).toBe(true);
    expect(sigil.view.state.selection.main.empty).toBe(true);
  });

  test("labels its controls in sentence case", () => {
    const sigil = openSigil("alpha");
    press(sigil, "f", { ctrlKey: true });
    const labels = [...document.querySelectorAll(".sg-find button")].map(
      (button) => button.getAttribute("aria-label"),
    );
    expect(labels).toEqual([
      "Toggle replace",
      "Match case (Alt+C)",
      "Match whole word (Alt+W)",
      "Use regular expression (Alt+R)",
      "Previous match (Shift+Enter)",
      "Next match (Enter)",
      "Select all matches (Alt+Enter)",
      "Close (Escape)",
      "Replace (Enter)",
      "Replace all (Ctrl+Alt+Enter)",
    ]);
  });

  test("shows the replace row on Ctrl+H, and the chevron hides it", () => {
    const sigil = openSigil("alpha");
    const panel = () => document.querySelector(".sg-find");
    press(sigil, "f", { ctrlKey: true });
    expect(panel()?.classList.contains("sg-find-replacing")).toBe(false);
    press(sigil, "h", { ctrlKey: true });
    expect(panel()?.classList.contains("sg-find-replacing")).toBe(true);
    document
      .querySelector<HTMLButtonElement>(".sg-find [name=toggleReplace]")
      ?.click();
    expect(panel()?.classList.contains("sg-find-replacing")).toBe(false);
  });

  test("counts the matches, and says which one is selected", () => {
    const sigil = openSigil("one two one two one");
    const count = () => document.querySelector(".sg-find-count")?.textContent;
    press(sigil, "f", { ctrlKey: true });
    expect(count()).toBe("No results");
    typeToFind("one");
    expect(count()).toBe("1 of 3");
    press(sigil, "F3");
    expect(count()).toBe("2 of 3");
    sigil.view.dispatch({ selection: { anchor: 5 } });
    expect(count()).toBe("? of 3");
    sigil.view.dispatch({ changes: { from: 0, insert: "one " } });
    expect(count()).toBe("? of 4");
    typeToFind("three");
    expect(count()).toBe("No results");
    const next = document.querySelector<HTMLButtonElement>(
      ".sg-find [name=next]",
    );
    expect(next?.disabled).toBe(true);
  });

  describe("selects every match", () => {
    const count = () => document.querySelector(".sg-find-count")?.textContent;
    const ranges = (sigil: Sigil) =>
      sigil.view.state.selection.ranges.map(({ from, to }) => [from, to]);
    const selectAll = () =>
      field("search").dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          altKey: true,
          bubbles: true,
        }),
      );

    test("on Alt+Enter", () => {
      const sigil = openSigil("one two one");
      press(sigil, "f", { ctrlKey: true });
      typeToFind("one");
      selectAll();
      expect(ranges(sigil)).toEqual([
        [0, 3],
        [8, 11],
      ]);
    });

    test("unless there are too many, which the panel says", () => {
      const sigil = openSigil("one ".repeat(selectLimit + 1));
      press(sigil, "f", { ctrlKey: true });
      typeToFind("one");
      selectAll();
      expect(ranges(sigil)).toEqual([[0, 3]]);
      expect(count()).toBe("Too many matches to select");
      // The count comes back once there is something else to say.
      sigil.view.dispatch({ selection: { anchor: 4, head: 7 } });
      expect(count()).toBe(`2 of ${selectLimit + 1}`);
    });

    test("of the selection on Ctrl+Shift+L", () => {
      const sigil = openSigil("one two one");
      sigil.view.dispatch({ selection: { anchor: 0, head: 3 } });
      press(sigil, "L", { ctrlKey: true, shiftKey: true, keyCode: 76 });
      expect(ranges(sigil)).toEqual([
        [0, 3],
        [8, 11],
      ]);
    });

    test("of the selection on Ctrl+Shift+L, unless there are too many, which the panel says", () => {
      const sigil = openSigil("one ".repeat(selectLimit + 1));
      sigil.view.dispatch({ selection: { anchor: 0, head: 3 } });
      press(sigil, "L", { ctrlKey: true, shiftKey: true, keyCode: 76 });
      expect(ranges(sigil)).toEqual([[0, 3]]);
      expect(searchPanelOpen(sigil.view.state)).toBe(true);
      expect(count()).toBe("Too many matches to select");
    });
  });

  test("toggles an option with its button or Alt and its letter", () => {
    const sigil = openSigil("One one");
    const count = () => document.querySelector(".sg-find-count")?.textContent;
    press(sigil, "f", { ctrlKey: true });
    typeToFind("one");
    expect(count()).toBe("1 of 2");
    field("search").dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "c",
        code: "KeyC",
        altKey: true,
        bubbles: true,
      }),
    );
    expect(count()).toBe("1 of 1");
    expect(sigil.view.state.selection.main.from).toBe(4);
    document.querySelector<HTMLButtonElement>(".sg-find [name=case]")?.click();
    expect(count()).toBe("2 of 2");
  });

  test("goes to the next match on F3 and the previous on Shift+F3", () => {
    const sigil = openSigil("one two one two one");
    sigil.view.dispatch({ selection: EditorSelection.range(0, 3) });
    press(sigil, "f", { ctrlKey: true });
    press(sigil, "F3");
    expect(sigil.view.state.selection.main.from).toBe(8);
    press(sigil, "F3");
    expect(sigil.view.state.selection.main.from).toBe(16);
    press(sigil, "F3", { shiftKey: true });
    expect(sigil.view.state.selection.main.from).toBe(8);
  });

  describe("goes to a match as the text to find changes", () => {
    const selected = (sigil: Sigil) => {
      const { from, to } = sigil.view.state.selection.main;
      return [from, to];
    };

    test("the first at or after the cursor", () => {
      const sigil = openSigil("one two one two");
      sigil.view.dispatch({ selection: { anchor: 4 } });
      press(sigil, "f", { ctrlKey: true });
      expect(selected(sigil)).toEqual([4, 4]);
      typeToFind("o");
      expect(selected(sigil)).toEqual([6, 7]);
      typeToFind("on");
      expect(selected(sigil)).toEqual([8, 10]);
      typeToFind("one");
      expect(selected(sigil)).toEqual([8, 11]);
    });

    test("the first in the document when there is none after", () => {
      const sigil = openSigil("one two");
      sigil.view.dispatch({ selection: { anchor: 5 } });
      press(sigil, "f", { ctrlKey: true });
      typeToFind("one");
      expect(selected(sigil)).toEqual([0, 3]);
    });

    test("not when only the replacement changes", () => {
      const sigil = openSigil("one two one");
      sigil.view.dispatch({ selection: { anchor: 4 } });
      press(sigil, "f", { ctrlKey: true });
      const replace = field("replace");
      replace.value = "three";
      replace.dispatchEvent(new Event("input", { bubbles: true }));
      expect(selected(sigil)).toEqual([4, 4]);
    });
  });

  test("replaces every match, as an edit the user made", () => {
    const edits: TextChange[][] = [];
    const sigil = openSigil("one two one", {
      host: { edit: (changes) => edits.push([...changes]) },
    });
    sigil.view.dispatch({ selection: EditorSelection.range(0, 3) });
    press(sigil, "h", { ctrlKey: true });
    const replace = field("replace");
    replace.value = "three";
    replace.dispatchEvent(new Event("change"));
    document
      .querySelector<HTMLButtonElement>(".sg-find [name=replaceAll]")
      ?.click();
    expect(sigil.text).toBe("three two three");
    expect(edits.length).toBe(1);
    let host = "one two one";
    for (const change of [...(edits[0] ?? [])].sort((a, b) => b.from - a.from))
      host = host.slice(0, change.from) + change.insert + host.slice(change.to);
    expect(host).toBe("three two three");
  });
});

describe("panelMatches", () => {
  test("gives the panel's matches only while it is open with text to find", () => {
    const sigil = openSigil("one two one");
    expect(panelMatches(sigil.view)).toBeNull();
    press(sigil, "f", { ctrlKey: true });
    expect(panelMatches(sigil.view)).toBeNull();
    typeToFind("one");
    const matches = panelMatches(sigil.view);
    expect(matches?.from).toEqual([0, 8]);
    // The same object until the matches change.
    press(sigil, "F3");
    expect(panelMatches(sigil.view) === matches).toBe(true);
    press(sigil, "Escape");
    expect(panelMatches(sigil.view)).toBeNull();
  });
});

describe("currentMatch", () => {
  const matches = { from: [0, 8, 20], to: [3, 11, 23], capped: false };

  test("finds the match the selection is", () => {
    expect(currentMatch(matches, { from: 8, to: 11 })).toBe(1);
    expect(currentMatch(matches, { from: 20, to: 23 })).toBe(2);
  });

  test("is -1 when the selection is none of the matches", () => {
    expect(currentMatch(matches, { from: 8, to: 8 })).toBe(-1);
    expect(currentMatch(matches, { from: 9, to: 11 })).toBe(-1);
    expect(currentMatch(matches, { from: 30, to: 33 })).toBe(-1);
    expect(
      currentMatch({ from: [], to: [], capped: false }, { from: 0, to: 3 }),
    ).toBe(-1);
  });
});

describe("updateMatches", () => {
  /** A generator of the same numbers each run, so a failure can be repeated. */
  function random(seed: number) {
    return (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % below;
    };
  }

  const pieces = ["ab", "a", "b", "abab", " ", "\n", "x", "AB", "ab ab"];

  for (const [label, spec, limit] of [
    ["a string", { search: "ab" }, 1000],
    ["a string, capped", { search: "ab" }, 5],
    ["a whole word, ignoring case", { search: "ab", wholeWord: true }, 1000],
    ["a regular expression", { search: "^a+b?", regexp: true }, 1000],
    ["a regular expression, capped", { search: "a+b?", regexp: true }, 4],
    ["a string across lines", { search: "b\\na" }, 1000],
  ] as const) {
    test(`counts what a full search does after edits, for ${label}`, () => {
      const next = random(label.length);
      const query = new SearchQuery({ ...spec });
      let state = EditorState.create({ doc: "ab x\nabab\n\nab ab a b\nAB" });
      let matches = findMatches(state, query, limit);
      for (let step = 0; step < 400; step++) {
        const length = state.doc.length;
        const edits = [];
        let at = 0;
        for (let n = next(3) + 1; n > 0 && at <= length; n--) {
          const from = at + next(Math.max(1, Math.min(8, length - at + 1)));
          if (from > length) break;
          const to = Math.min(length, from + next(4));
          const insert = next(3) ? (pieces[next(pieces.length)] ?? "") : "";
          edits.push({ from, to, insert });
          at = to + 1;
        }
        const tr = state.update({ changes: edits });
        state = tr.state;
        matches = updateMatches(matches, query, tr.changes, state, limit);
        expect(matches).toEqual(findMatches(state, query, limit));
      }
    });
  }
});

describe("matchCursor", () => {
  /** Where a cursor finds matches, as from-to pairs. */
  function ranges(cursor: ReturnType<SearchQuery["getCursor"]>) {
    const found: [number, number][] = [];
    for (let next = cursor.next(); !next.done; next = cursor.next())
      found.push([next.value.from, next.value.to]);
    return found;
  }

  const doc = [
    "Find a.b and (x) and [y] and a+b?",
    "c:\\path\\to and 50% of $5 {z} a|b ^c/d",
    "Word words WORD sword word.",
    "tab\there and Straße STRASSE.",
  ].join("\n");

  test("finds plain text where the search package does", () => {
    const state = EditorState.create({ doc });
    const searches = [
      "a.b",
      "(x)",
      "[y]",
      "a+b?",
      "\\path\\to",
      "\\\\path",
      "$5 {z}",
      "a|b ^c/d",
      "word",
      "\\t",
      "straße",
      "\\n",
    ];
    for (const search of searches)
      for (const options of [
        {},
        { caseSensitive: true },
        { wholeWord: true },
        { literal: true },
      ]) {
        const query = new SearchQuery({ search, ...options });
        expect(ranges(matchCursor(query, state))).toEqual(
          ranges(query.getCursor(state)),
        );
      }
  });

  test("searches only between the bounds it is given", () => {
    const state = EditorState.create({ doc });
    const query = new SearchQuery({ search: "word" });
    const from = doc.indexOf("words");
    const to = doc.indexOf("sword");
    expect(ranges(matchCursor(query, state, from, to))).toEqual(
      ranges(query.getCursor(state, from, to)),
    );
  });
});
