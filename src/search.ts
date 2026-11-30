import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  search,
  searchPanelOpen,
  selectSelectionMatches,
  setSearchQuery,
} from "@codemirror/search";
import {
  EditorSelection,
  EditorState,
  type Extension,
  Prec,
} from "@codemirror/state";
import { type Command, keymap, ViewPlugin } from "@codemirror/view";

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
 * Goes to a match as the text to find changes, as VS Code and browsers do: the first match at or
 * after the start of the selection, or the first in the document if there is none after it. A
 * selection that is a match is kept while it still matches, so typing more of a word stays on it.
 * Opening the panel, or typing in its replace field, moves nothing.
 */
const findAsYouType = EditorState.transactionFilter.of((tr) => {
  const query = tr.effects.find((effect) => effect.is(setSearchQuery))?.value;
  if (!query?.valid) return tr;
  if (!searchPanelOpen(tr.startState) || !searchPanelOpen(tr.state)) return tr;
  // Typing in the replace field changes the query too, but not what it finds.
  const before = getSearchQuery(tr.startState);
  if (
    query.search === before.search &&
    query.caseSensitive === before.caseSensitive &&
    query.regexp === before.regexp &&
    query.wholeWord === before.wholeWord
  )
    return tr;
  const from = tr.startState.selection.main.from;
  const after = query.getCursor(tr.state, from).next();
  const match = after.done ? query.getCursor(tr.state).next() : after;
  if (match.done) return tr;
  return [
    tr,
    {
      selection: EditorSelection.single(match.value.from, match.value.to),
      scrollIntoView: true,
      sequential: true,
    },
  ];
});

/**
 * Searches on every change to the panel's text, as from a paste, and not only when a key comes
 * up, which is when CodeMirror's panel reads it.
 */
const searchOnInput = ViewPlugin.define((view) => {
  const listener = (event: Event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.closest(".cm-search"))
      target.dispatchEvent(new Event("change"));
  };
  view.dom.addEventListener("input", listener);
  return {
    destroy: () => view.dom.removeEventListener("input", listener),
  };
});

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
 * Find and replace, in a panel above the text, which goes to a match as the user types. Its keys are VS Code's: Ctrl+F finds, Ctrl+H
 * replaces, F3 and Shift+F3 go to the next and previous match, and Ctrl+Shift+L selects every
 * occurrence of the selection. Escape closes the panel.
 */
export function searchPanel(): Extension {
  const scope = "editor search-panel";
  return [
    search({ top: true }),
    findAsYouType,
    searchOnInput,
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
