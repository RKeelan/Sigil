import { afterEach, describe, expect, test } from "bun:test";
import { redo, undo } from "@codemirror/commands";
import type { EditorState } from "@codemirror/state";
import { runScopeHandlers } from "@codemirror/view";
import type { Sigil } from "../editor.ts";
import { closeSigil, marked, openSigil, stateOf } from "../testing.ts";
import { editingKeys } from "./keymap.ts";

/** Types text a character at a time, as a keyboard does. */
function type(state: EditorState, text: string): EditorState {
  for (const ch of text) {
    const { head } = state.selection.main;
    state = state.update({
      changes: { from: head, insert: ch },
      selection: { anchor: head + 1 },
      userEvent: "input.type",
    }).state;
  }
  return state;
}

function step(command: typeof undo, state: EditorState): EditorState {
  let next = state;
  command({
    state,
    dispatch: (tr) => {
      next = tr.state;
    },
  });
  return next;
}

describe("undo", () => {
  test("steps back a word and the space after it at a time", () => {
    let state = type(stateOf("¦", editingKeys()), "one two  three");
    state = step(undo, state);
    expect(marked(state)).toBe("one two  ¦");
    state = step(undo, state);
    expect(marked(state)).toBe("one ¦");
    state = step(undo, state);
    expect(marked(state)).toBe("¦");
  });

  test("puts the cursor back where it was before the step", () => {
    let state = type(stateOf("before ¦after", editingKeys()), "word");
    state = state.update({ selection: { anchor: 0 } }).state;
    state = step(undo, state);
    expect(marked(state)).toBe("before ¦after");
  });

  test("starts a new step for typing somewhere else", () => {
    let state = type(stateOf("ab ¦cd", editingKeys()), "x");
    state = state.update({ selection: { anchor: 0 } }).state;
    state = type(state, "y");
    state = step(undo, state);
    expect(marked(state)).toBe("¦ab xcd");
  });

  test("takes deletions next to one another as one step", () => {
    let state = stateOf("hello¦", editingKeys());
    for (let i = 0; i < 3; i++) {
      const { head } = state.selection.main;
      state = state.update({
        changes: { from: head - 1, to: head },
        userEvent: "delete.backward",
      }).state;
    }
    expect(marked(state)).toBe("he¦");
    expect(marked(step(undo, state))).toBe("hello¦");
  });

  test("can be redone", () => {
    let state = type(stateOf("¦", editingKeys()), "one two");
    state = step(undo, state);
    expect(marked(step(redo, state))).toBe("one two¦");
  });
});

describe("keys the editor handles", () => {
  afterEach(closeSigil);

  test("go no further than the editor", () => {
    const sigil = openSigil("one");
    const reached: string[] = [];
    const listener = (event: KeyboardEvent) => reached.push(event.key);
    window.addEventListener("keydown", listener);
    try {
      for (const [key, shiftKey] of [
        ["z", false],
        ["y", false],
        ["z", true],
        ["q", false],
      ] as const) {
        sigil.view.contentDOM.dispatchEvent(
          new KeyboardEvent("keydown", {
            key,
            ctrlKey: true,
            shiftKey,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    } finally {
      window.removeEventListener("keydown", listener);
    }
    expect(reached).toEqual(["q"]);
  });
});

describe("default keymap", () => {
  afterEach(closeSigil);

  /** Presses a key in an editor, returning whether the editor handled it. */
  function press(sigil: Sigil, key: string, modifiers: KeyboardEventInit) {
    return runScopeHandlers(
      sigil.view,
      new KeyboardEvent("keydown", { key, ...modifiers }),
      "editor",
    );
  }

  test("Ctrl+D deletes the line", () => {
    const sigil = openSigil("one\ntwo\nthree");
    sigil.view.dispatch({ selection: { anchor: 5 } });
    expect(press(sigil, "d", { ctrlKey: true })).toBe(true);
    expect(sigil.text).toBe("one\nthree");
  });

  test("Ctrl+Shift+K selects the next occurrence", () => {
    const sigil = openSigil("one two one");
    sigil.view.dispatch({ selection: { anchor: 0, head: 3 } });
    press(sigil, "K", { ctrlKey: true, shiftKey: true, keyCode: 75 });
    expect(
      sigil.view.state.selection.ranges.map((r) => [r.from, r.to]),
    ).toEqual([
      [0, 3],
      [8, 11],
    ]);
    expect(sigil.text).toBe("one two one");
  });

  test("Ctrl+] and Ctrl+[ indent and outdent the block", () => {
    const sigil = openSigil("- one\n- two");
    sigil.view.dispatch({ selection: { anchor: 9 } });
    expect(press(sigil, "]", { ctrlKey: true })).toBe(true);
    expect(sigil.text).toBe("- one\n  - two");
    expect(press(sigil, "[", { ctrlKey: true })).toBe(true);
    expect(sigil.text).toBe("- one\n- two");
  });

  test("types characters that aren't on the keyboard", () => {
    const sigil = openSigil("");
    press(sigil, ";", { ctrlKey: true });
    press(sigil, "A", { ctrlKey: true, shiftKey: true, keyCode: 65 });
    press(sigil, "C", { ctrlKey: true, shiftKey: true, keyCode: 67 });
    press(sigil, "D", { ctrlKey: true, shiftKey: true, keyCode: 68 });
    expect(sigil.text).toBe("—Æ¢°");
  });
});
