import { afterEach, describe, expect, test } from "bun:test";
import { searchPanelOpen } from "@codemirror/search";
import { EditorSelection } from "@codemirror/state";
import { runScopeHandlers } from "@codemirror/view";
import type { Sigil, TextChange } from "./editor.ts";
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
    `.cm-search input[name=${name}]`,
  );
  if (!input) throw new Error(`The panel has no ${name} field.`);
  return input;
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
    const labels = [...document.querySelectorAll(".cm-search button")].map(
      (button) => button.getAttribute("aria-label") ?? button.textContent,
    );
    expect(labels).toEqual([
      "Next",
      "Previous",
      "Select all",
      "Replace",
      "Replace all",
      "Close",
    ]);
    const options = [...document.querySelectorAll(".cm-search label")].map(
      (label) => label.textContent,
    );
    expect(options).toEqual(["Match case", "Regular expression", "Whole word"]);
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
    function typeToFind(text: string) {
      const find = field("search");
      find.value = text;
      find.dispatchEvent(new Event("input", { bubbles: true }));
    }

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
      .querySelector<HTMLButtonElement>(".cm-search [name=replaceAll]")
      ?.click();
    expect(sigil.text).toBe("three two three");
    expect(edits.length).toBe(1);
    let host = "one two one";
    for (const change of [...(edits[0] ?? [])].sort((a, b) => b.from - a.from))
      host = host.slice(0, change.from) + change.insert + host.slice(change.to);
    expect(host).toBe("three two three");
  });
});
