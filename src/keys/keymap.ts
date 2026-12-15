import {
  cursorDocEnd,
  cursorDocStart,
  cursorPageDown,
  cursorPageUp,
  defaultKeymap as codeMirrorKeymap,
  deleteLine,
  history,
  historyKeymap,
  redo,
  splitLine,
  undo,
} from "@codemirror/commands";
import { selectNextOccurrence } from "@codemirror/search";
import type { Extension, Transaction } from "@codemirror/state";
import {
  type Command,
  type KeyBinding,
  keymap,
  ViewPlugin,
} from "@codemirror/view";
import { jumping } from "../jumps.ts";
import { indentBlock, indentOrTab, outdentBlock } from "./indent.ts";
import { continueMarkup } from "./lists.ts";

/**
 * Whether an edit belongs to the undo step before it. Typing joins the step until it starts a
 * new word, so a step is a word and the whitespace after it, however long the typing took.
 */
function joinsUndoStep(tr: Transaction, adjacent: boolean): boolean {
  if (!adjacent) return false;
  if (!tr.isUserEvent("input.type")) return true;
  let startsWord = false;
  tr.changes.iterChanges((from, _to, _fromB, _toB, inserted) => {
    if (!inserted.length || /^\s/.test(inserted.sliceString(0, 1))) return;
    const before = from > 0 ? tr.startState.sliceDoc(from - 1, from) : "\n";
    if (/\s/.test(before)) startsWord = true;
  });
  return !startsWord;
}

/**
 * Keeps a key the editor has handled from going further up the page. A host that watches for
 * keys on its window, as VS Code's webviews do to pass keys on to the workbench, then acts only
 * on the keys the editor leaves alone.
 */
const keepHandledKeys = ViewPlugin.define((view) => {
  const listener = (event: KeyboardEvent) => {
    if (event.defaultPrevented) event.stopPropagation();
  };
  view.dom.addEventListener("keydown", listener);
  return {
    destroy: () => view.dom.removeEventListener("keydown", listener),
  };
});

/** Types `text` in place of each selection, as if the user had typed it. */
function insert(text: string): Command {
  return (view) => {
    if (view.state.readOnly) return false;
    view.dispatch(view.state.replaceSelection(text), {
      scrollIntoView: true,
      userEvent: "input.type",
    });
    return true;
  };
}

/**
 * The editor's keys, which come before CodeMirror's own where both bind a key. Ctrl+D deletes the
 * line and Ctrl+Shift+K selects the next occurrence, as in the developer's VS Code and Sublime Text
 * set-ups, and a few keys type characters that aren't on the keyboard.
 */
export const defaultKeymap: readonly KeyBinding[] = [
  { key: "Enter", run: continueMarkup },
  { key: "Tab", run: indentOrTab, shift: outdentBlock },
  { key: "Mod-]", run: indentBlock, preventDefault: true },
  { key: "Mod-[", run: outdentBlock, preventDefault: true },
  // Open line: break the line and leave the cursor before the break.
  { key: "Ctrl-Shift-Enter", run: splitLine },
  { key: "Mod-d", run: deleteLine, preventDefault: true },
  { key: "Mod-Shift-k", run: selectNextOccurrence, preventDefault: true },
  { key: "Mod-;", run: insert("—"), preventDefault: true },
  { key: "Mod-Shift-a", run: insert("Æ"), preventDefault: true },
  { key: "Mod-Shift-c", run: insert("¢"), preventDefault: true },
  { key: "Mod-Shift-d", run: insert("°"), preventDefault: true },
  // Undo and redo are the editor's even when it has nothing to undo or redo, so that a host
  // never undoes the document as well. Redo has both of VS Code's keys.
  { key: "Mod-z", run: undo, preventDefault: true },
  { key: "Mod-y", run: redo, preventDefault: true },
  { key: "Mod-Shift-z", run: redo, preventDefault: true },
  // Going to either end of the document, or a page up or down, is a jump that Back returns from.
  // Their Shift keys, which select, are CodeMirror's.
  { key: "Mod-Home", mac: "Mod-ArrowUp", run: jumping(cursorDocStart) },
  { key: "Mod-End", mac: "Mod-ArrowDown", run: jumping(cursorDocEnd) },
  { key: "PageUp", run: jumping(cursorPageUp, true) },
  { key: "PageDown", run: jumping(cursorPageDown, true) },
  ...historyKeymap,
  ...codeMirrorKeymap,
];

/** The editing keys, and an undo history that steps by word. */
export function editingKeys(): Extension {
  return [
    keepHandledKeys,
    // Steps are never split by how much time passes between keystrokes.
    history({
      newGroupDelay: Number.MAX_SAFE_INTEGER,
      joinToEvent: joinsUndoStep,
    }),
    keymap.of(defaultKeymap),
  ];
}
