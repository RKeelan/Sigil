import {
  EditorSelection,
  EditorState,
  type Extension,
  type SelectionRange,
  type StateCommand,
  Text,
} from "@codemirror/state";
import { type Options, Sigil } from "./editor.ts";
import { fenceLanguage } from "./markdown/languages.ts";
import {
  frontMatterEnd,
  markdownLanguage,
  parseText,
} from "./markdown/parser.ts";
import { estimate } from "./render/measure.ts";
import type { Source } from "./render/pieces.ts";
import { type Misspelling, misspellings } from "./spell.ts";

let opened: Sigil | null = null;

/** Opens an editor on a text, in the page's body, for `closeSigil` to close. */
export function openSigil(text: string, options: Partial<Options> = {}): Sigil {
  opened = new Sigil({ parent: document.body, text, ...options });
  return opened;
}

/** Closes the editor `openSigil` last opened and empties the page. */
export function closeSigil(): void {
  opened?.destroy();
  opened = null;
  document.body.innerHTML = "";
}

/** A text as the renderer reads it: its document, syntax tree and front matter. */
export function sourceOf(text: string): Source {
  const doc = Text.of(text.split("\n"));
  return {
    doc,
    tree: parseText(doc),
    frontMatterTo: frontMatterEnd(doc),
    measure: estimate,
  };
}

/**
 * A seeded generator, so that a failure can be reproduced: each call steps it and returns the
 * new seed, a number below 2³¹.
 */
export function seeded(seed: number): () => number {
  let value = seed;
  return () => {
    value = (value * 1103515245 + 12345) % 2147483648;
    return value;
  };
}

/** Loads the grammars of the languages fences name, so that their code is parsed at once. */
export async function loadLanguages(...names: string[]): Promise<void> {
  await Promise.all(names.map((name) => fenceLanguage(name)?.load()));
}

/**
 * Builds a state from text in which `¦` marks a cursor and `«` and `»` enclose a selection.
 * The document is the text without the marks.
 */
export function stateOf(
  marked: string,
  extensions: Extension = [],
): EditorState {
  let doc = "";
  let anchor = -1;
  const ranges: SelectionRange[] = [];
  for (const ch of marked) {
    if (ch === "¦") ranges.push(EditorSelection.cursor(doc.length));
    else if (ch === "«") anchor = doc.length;
    else if (ch === "»") ranges.push(EditorSelection.range(anchor, doc.length));
    else doc += ch;
  }
  return EditorState.create({
    doc,
    selection: ranges.length ? EditorSelection.create(ranges) : undefined,
    extensions: [
      markdownLanguage,
      EditorState.allowMultipleSelections.of(true),
      extensions,
    ],
  });
}

/** A state's text with its cursors and selections marked the way `stateOf` reads them. */
export function marked(state: EditorState): string {
  let text = state.doc.toString();
  const ranges = [...state.selection.ranges].sort((a, b) => b.from - a.from);
  for (const range of ranges) {
    text = range.empty
      ? `${text.slice(0, range.from)}¦${text.slice(range.from)}`
      : `${text.slice(0, range.from)}«${text.slice(range.from, range.to)}»${text.slice(range.to)}`;
  }
  return text;
}

/** Runs a command, returning the marked text it leaves, or null if it declined to run. */
export function run(
  command: StateCommand,
  text: string,
  extensions: Extension = [],
): string | null {
  let state = stateOf(text, extensions);
  const handled = command({
    state,
    dispatch: (tr) => {
      state = tr.state;
    },
  });
  return handled ? marked(state) : null;
}

/** The misspellings marked in a document, in order. */
export function misspellingsIn(state: EditorState): Misspelling[] {
  const found: Misspelling[] = [];
  state.field(misspellings, false)?.between(0, state.doc.length, (from, to) => {
    found.push({ from, to });
  });
  return found;
}
