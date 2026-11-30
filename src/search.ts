import {
  closeSearchPanel,
  findNext,
  findPrevious,
  openSearchPanel,
  search,
  selectSelectionMatches,
} from "@codemirror/search";
import { EditorState, type Extension, Prec } from "@codemirror/state";
import { type Command, keymap } from "@codemirror/view";

/** Opens the search panel with the cursor in its replace field. */
export const openReplacePanel: Command = (view) => {
  openSearchPanel(view);
  const field = view.dom.querySelector<HTMLInputElement>(
    ".cm-search input[name=replace]",
  );
  if (!field) return false;
  field.focus();
  field.select();
  return true;
};

/**
 * The panel's text. CodeMirror's own is lower case and abbreviated, as in "regexp" and "by
 * word", where other editors say "Regular expression" and "Whole word".
 */
const phrases = EditorState.phrases.of({
  next: "Next",
  previous: "Previous",
  all: "Select all",
  "match case": "Match case",
  regexp: "Regular expression",
  "by word": "Whole word",
  replace: "Replace",
  "replace all": "Replace all",
  close: "Close",
});

/**
 * Find and replace, in a panel above the text. Its keys are VS Code's: Ctrl+F finds, Ctrl+H
 * replaces, F3 and Shift+F3 go to the next and previous match, and Ctrl+Shift+L selects every
 * occurrence of the selection. Escape closes the panel.
 */
export function searchPanel(): Extension {
  const scope = "editor search-panel";
  return [
    search({ top: true }),
    phrases,
    // Above the editing keys, so that Escape closes the panel before it collapses a selection.
    Prec.high(
      keymap.of([
        { key: "Mod-f", run: openSearchPanel, scope, preventDefault: true },
        { key: "Mod-h", run: openReplacePanel, scope, preventDefault: true },
        {
          key: "F3",
          run: findNext,
          shift: findPrevious,
          scope,
          preventDefault: true,
        },
        { key: "Escape", run: closeSearchPanel, scope },
        { key: "Mod-Shift-l", run: selectSelectionMatches },
      ]),
    ),
  ];
}
