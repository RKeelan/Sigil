import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  SearchQuery,
  search,
  selectSelectionMatches,
  setSearchQuery,
} from "@codemirror/search";
import {
  type ChangeSet,
  EditorSelection,
  type EditorState,
  type Extension,
  Prec,
  type SelectionRange,
  type StateEffect,
} from "@codemirror/state";
import {
  type Command,
  EditorView,
  keymap,
  type Panel,
  runScopeHandlers,
  type ViewUpdate,
} from "@codemirror/view";

/** The most matches the panel counts. Past it, the count says "9999+". */
export const matchLimit = 9999;

/**
 * The most matches that selecting every match selects, as in CodeMirror. Past it, typing in that
 * many places at once is slow enough to make the editor seem to hang, so nothing is selected and
 * the panel says why.
 */
export const selectLimit = 1000;

/** What the panel says when there are too many matches to select. */
const tooManyToSelect = "Too many matches to select";

/** Where the matches of a query are, in order, as many as the panel counts. */
export interface Matches {
  from: number[];
  to: number[];
  /** Whether there are more matches than were counted. */
  capped: boolean;
}

/** Queries for plain text, by the regular expressions that find the same text faster. */
const plainQueries = new WeakMap<SearchQuery, SearchQuery>();

/**
 * A cursor over the matches of a query. The search package finds plain text a character at a
 * time, which takes a large fraction of a second to search a document of a few megabytes, so a
 * query for plain text on one line is searched as the regular expression that matches the same
 * text, which the browser's own engine runs far faster.
 */
export function matchCursor(
  query: SearchQuery,
  state: EditorState,
  from?: number,
  to?: number,
): ReturnType<SearchQuery["getCursor"]> {
  if (query.regexp) return query.getCursor(state, from, to);
  let plain = plainQueries.get(query);
  if (!plain) {
    const text = query.literal
      ? query.search
      : query.search.replace(/\\([nrt\\])/g, (_, ch: string) =>
          ch === "n" ? "\n" : ch === "r" ? "\r" : ch === "t" ? "\t" : "\\",
        );
    plain = /[\n\r]/.test(text)
      ? query
      : new SearchQuery({
          search: text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"),
          caseSensitive: query.caseSensitive,
          wholeWord: query.wholeWord,
          regexp: true,
        });
    plainQueries.set(query, plain);
  }
  return plain.getCursor(state, from, to);
}

/** The matches of a query in a document, up to a limit. */
export function findMatches(
  state: EditorState,
  query: SearchQuery,
  limit = matchLimit,
): Matches {
  const matches: Matches = { from: [], to: [], capped: false };
  if (!query.search || !query.valid) return matches;
  const cursor = matchCursor(query, state);
  for (let next = cursor.next(); !next.done; next = cursor.next()) {
    if (matches.from.length === limit) {
      matches.capped = true;
      break;
    }
    matches.from.push(next.value.from);
    matches.to.push(next.value.to);
  }
  return matches;
}

/**
 * Whether a match of a query can run onto a second line. A string search can when it has a line
 * break, written or escaped, and a regular expression can when it could match one, by the test
 * the search package uses to choose its cursor for one.
 */
function canSpanLines(query: SearchQuery): boolean {
  if (query.regexp) return /\\[sWDnr]|\n|\r|\[\^/.test(query.search);
  return query.literal
    ? /[\n\r]/.test(query.search)
    : /\\[nr]|[\n\r]/.test(query.search);
}

/**
 * The matches of a query after a change to the document, found by searching only the lines the
 * change touched and moving the rest. Searching the whole of a long document for every keystroke
 * is slow enough to make typing lag. A query whose matches can span lines is searched in full.
 */
export function updateMatches(
  matches: Matches,
  query: SearchQuery,
  changes: ChangeSet,
  state: EditorState,
  limit = matchLimit,
): Matches {
  if (!query.search || !query.valid) return findMatches(state, query, limit);
  if (changes.empty) return matches;
  if (canSpanLines(query)) return findMatches(state, query, limit);

  const doc = state.doc;
  // The lines the change touched, in the new document, merged where they meet.
  const regions: { from: number; to: number }[] = [];
  changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
    const from = doc.lineAt(fromB).from;
    const to = doc.lineAt(toB).to;
    const last = regions.at(-1);
    if (last && from <= last.to + 1) last.to = Math.max(last.to, to);
    else regions.push({ from, to });
  }, true);

  // How far the old matches were counted. When they were capped, matches past the last one are
  // unknown, so the count stops there, or at the start of a changed line that holds it.
  let horizon = doc.length;
  const lastTo = matches.to.at(-1);
  if (matches.capped && lastTo !== undefined) {
    horizon = changes.mapPos(lastTo, 1);
    for (const region of regions)
      if (region.from <= horizon && horizon <= region.to) {
        horizon = region.from;
        break;
      }
  }

  const updated: Matches = { from: [], to: [], capped: false };
  const add = (from: number, to: number) => {
    updated.from.push(from);
    updated.to.push(to);
  };
  const search = (from: number, to: number) => {
    if (from >= to) return;
    const cursor = matchCursor(query, state, from, to);
    for (let next = cursor.next(); !next.done; next = cursor.next())
      add(next.value.from, next.value.to);
  };

  // A match lies wholly in a changed line or wholly outside every one, since none spans lines.
  let index = 0;
  for (let i = 0; i < matches.from.length; i++) {
    const from = changes.mapPos(matches.from[i] ?? 0, 1);
    const to = changes.mapPos(matches.to[i] ?? 0, -1);
    if (to > horizon) break;
    while (index < regions.length && (regions[index]?.to ?? 0) < from) {
      const region = regions[index++];
      if (region) search(region.from, Math.min(region.to, horizon));
    }
    const region = regions[index];
    if (region && region.from <= from && to <= region.to) continue;
    add(from, to);
  }
  for (const region of regions.slice(index))
    search(region.from, Math.min(region.to, horizon));

  if (matches.capped && updated.from.length <= limit) {
    const cursor = matchCursor(query, state, horizon);
    for (let next = cursor.next(); !next.done; next = cursor.next()) {
      add(next.value.from, next.value.to);
      if (updated.from.length > limit) break;
    }
  }
  if (updated.from.length > limit) {
    updated.from.length = limit;
    updated.to.length = limit;
    updated.capped = true;
  }
  return updated;
}

/**
 * What the panel says of the matches, as VS Code does: "2 of 7" when the selection is the second
 * of seven, "? of 7" when it is none of them, and "No results" when there are none or there is
 * nothing to find.
 */
export function describeMatches(
  query: SearchQuery,
  matches: Matches,
  selection: { from: number; to: number },
): string {
  const total = matches.from.length;
  if (!query.search || total === 0) return "No results";
  const count = matches.capped ? `${total}+` : `${total}`;
  const index = currentMatch(matches, selection);
  return `${index < 0 ? "?" : index + 1} of ${count}`;
}

/** The index of the match that the selection is, or -1 when it is none of them. */
export function currentMatch(
  matches: Matches,
  selection: { from: number; to: number },
): number {
  // The first match that starts at or after the selection, found by halving.
  let low = 0;
  let high = matches.from.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((matches.from[mid] ?? 0) < selection.from) low = mid + 1;
    else high = mid;
  }
  return matches.from[low] === selection.from &&
    matches.to[low] === selection.to
    ? low
    : -1;
}

/** Whether a range is wholly in the part of the view the user can see, clear of the top panels. */
function inView(view: EditorView, range: { from: number; to: number }) {
  const { viewport } = view;
  if (range.from < viewport.from || range.to > viewport.to) return false;
  const start = view.coordsAtPos(range.from, 1);
  const end = view.coordsAtPos(range.to, -1);
  if (!start || !end) return false;
  const box = view.scrollDOM.getBoundingClientRect();
  const panels = view.dom.querySelector(".cm-panels-top");
  const top = Math.max(box.top, panels?.getBoundingClientRect().bottom ?? 0);
  return start.top >= top && end.bottom <= box.bottom;
}

/**
 * Scrolls to a match as VS Code does: not at all when it is in view, and to the middle of the
 * view when it isn't, so that a match found far away has the text around it in view.
 */
function scrollToMatch(
  range: SelectionRange,
  view: EditorView,
): StateEffect<unknown> {
  return EditorView.scrollIntoView(range, {
    y: inView(view, range) ? "nearest" : "center",
  });
}

const svgNamespace = "http://www.w3.org/2000/svg";

/** An icon, drawn in the current colour from 16-unit paths. */
function icon(...paths: string[]): SVGSVGElement {
  const svg = document.createElementNS(svgNamespace, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("sg-find-icon");
  for (const d of paths) {
    const path = document.createElementNS(svgNamespace, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

const icons = {
  chevron: () => icon("M6 3.5 10.5 8 6 12.5"),
  previous: () => icon("M8 13V3", "M3.5 7.5 8 3l4.5 4.5"),
  next: () => icon("M8 3v10", "M3.5 8.5 8 13l4.5-4.5"),
  selectAll: () =>
    icon("M2.5 3.5h11v3.5h-11z", "M2.5 9h11v3.5h-11z", "M5 1.5v13"),
  close: () => icon("M4 4l8 8", "M12 4l-8 8"),
  replace: () => icon("M12.5 3v4.5a2 2 0 0 1-2 2h-7", "M6 6.5l-3 3 3 3"),
  replaceAll: () =>
    icon(
      "M12.5 2v4.5a2 2 0 0 1-2 2h-7",
      "M6 5.5l-3 3 3 3",
      "M14.5 2v6.5a2 2 0 0 1-2 2",
    ),
};

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string>,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes))
    node.setAttribute(name, value);
  node.append(...children);
  return node;
}

/** A button with an icon or a few characters, named for the screen reader and the tooltip. */
function button(
  name: string,
  label: string,
  content: Node | string,
  onClick: () => void,
  className = "sg-find-button",
): HTMLButtonElement {
  const node = element(
    "button",
    {
      type: "button",
      name,
      class: className,
      "aria-label": label,
      title: label,
    },
    content,
  );
  // Clicking a button leaves the focus in the field the user was typing in.
  node.addEventListener("mousedown", (event) => event.preventDefault());
  node.addEventListener("click", onClick);
  return node;
}

/** Whether the replace row was showing when the panel was last open, by editor. */
const replaceShown = new WeakMap<EditorView, boolean>();

/** The open panels, by editor. */
const panels = new WeakMap<EditorView, FindPanel>();

/**
 * The matches the find panel has counted, the same object until they change, or null while the
 * panel is closed or has nothing to find. They are kept up to date as the panel updates, so they
 * are current once an update is over.
 */
export function panelMatches(view: EditorView): Matches | null {
  return panels.get(view)?.found() ?? null;
}

/**
 * Find and replace, laid out as VS Code's find widget is: a field to find with its options inside
 * it, a count of the matches, buttons to go between them, and a replace row the chevron on the
 * left shows and hides.
 */
class FindPanel implements Panel {
  readonly dom: HTMLElement;
  readonly top = true;
  /** The query as the panel's fields have it. */
  private query: SearchQuery;
  /** The query the matches were counted for, and the matches. */
  private counted: SearchQuery;
  private matches: Matches;
  private readonly searchField: HTMLInputElement;
  private readonly replaceField: HTMLInputElement;
  private readonly options: Record<
    "caseSensitive" | "wholeWord" | "regexp",
    HTMLButtonElement
  >;
  private readonly count: HTMLElement;
  private readonly toggle: HTMLButtonElement;
  private readonly needsMatches: HTMLButtonElement[];

  constructor(private readonly view: EditorView) {
    this.query = getSearchQuery(view.state);
    const commit = () => this.commit();
    const field = (name: string, label: string, value: string) => {
      const input = element("input", {
        type: "text",
        name,
        class: "sg-find-input",
        placeholder: label,
        "aria-label": label,
        spellcheck: "false",
        autocomplete: "off",
        form: "",
      });
      input.value = value;
      input.addEventListener("input", commit);
      input.addEventListener("change", commit);
      return input;
    };
    this.searchField = field("search", "Find", this.query.search);
    this.searchField.setAttribute("main-field", "true");
    this.replaceField = field("replace", "Replace", this.query.replace);

    const option = (
      name: string,
      label: string,
      content: Node | string,
      key: keyof FindPanel["options"],
    ) => {
      const node = button(
        name,
        label,
        content,
        () => {
          node.setAttribute(
            "aria-pressed",
            String(node.getAttribute("aria-pressed") !== "true"),
          );
          commit();
        },
        "sg-find-option",
      );
      node.setAttribute("aria-pressed", String(this.query[key]));
      return node;
    };
    this.options = {
      caseSensitive: option(
        "case",
        "Match case (Alt+C)",
        "Aa",
        "caseSensitive",
      ),
      wholeWord: option(
        "word",
        "Match whole word (Alt+W)",
        element("span", { class: "sg-find-word" }, "ab"),
        "wholeWord",
      ),
      regexp: option("re", "Use regular expression (Alt+R)", ".*", "regexp"),
    };

    this.count = element("div", {
      class: "sg-find-count",
      "aria-live": "polite",
    });
    const previous = button(
      "prev",
      "Previous match (Shift+Enter)",
      icons.previous(),
      () => findPrevious(view),
    );
    const next = button("next", "Next match (Enter)", icons.next(), () =>
      findNext(view),
    );
    const selectAll = button(
      "select",
      "Select all matches (Alt+Enter)",
      icons.selectAll(),
      () => this.selectAll(),
    );
    const close = button("close", "Close (Escape)", icons.close(), () =>
      closeSearchPanel(view),
    );
    const replace = button("replace", "Replace (Enter)", icons.replace(), () =>
      replaceNext(view),
    );
    const replaceEvery = button(
      "replaceAll",
      "Replace all (Ctrl+Alt+Enter)",
      icons.replaceAll(),
      () => replaceAll(view),
    );
    this.needsMatches = [previous, next, selectAll, replace, replaceEvery];

    this.toggle = button(
      "toggleReplace",
      "Toggle replace",
      icons.chevron(),
      () => this.showReplace(!this.replaceIsShown()),
    );
    this.toggle.className = "sg-find-toggle";

    const findRow = element(
      "div",
      { class: "sg-find-row" },
      element(
        "div",
        { class: "sg-find-field" },
        this.searchField,
        this.options.caseSensitive,
        this.options.wholeWord,
        this.options.regexp,
      ),
      this.count,
      previous,
      next,
      selectAll,
      close,
    );
    const replaceRow = element(
      "div",
      { class: "sg-find-row sg-find-replace-row" },
      element("div", { class: "sg-find-field" }, this.replaceField),
      replace,
      replaceEvery,
    );
    const readOnly = view.state.readOnly;
    this.dom = element(
      "div",
      {
        class: "sg-find",
        role: "search",
        "aria-label": readOnly ? "Find" : "Find and replace",
      },
      ...(readOnly ? [] : [this.toggle]),
      element(
        "div",
        { class: "sg-find-rows" },
        findRow,
        ...(readOnly ? [] : [replaceRow]),
      ),
    );
    this.dom.addEventListener("keydown", (event) => this.keydown(event));
    this.showReplace(!readOnly && (replaceShown.get(view) ?? false));
    this.counted = this.query;
    this.matches = findMatches(view.state, this.query);
    this.describe();
    panels.set(view, this);
  }

  mount() {
    this.searchField.select();
  }

  destroy() {
    panels.delete(this.view);
  }

  update(update: ViewUpdate) {
    for (const tr of update.transactions)
      for (const effect of tr.effects)
        if (effect.is(setSearchQuery) && !effect.value.eq(this.query))
          this.setQuery(effect.value);
    const query = getSearchQuery(update.state);
    const queryChanged = !query.eq(this.counted);
    if (queryChanged) {
      this.counted = query;
      this.matches = findMatches(update.state, query);
    } else if (update.docChanged) {
      this.matches = updateMatches(
        this.matches,
        query,
        update.changes,
        update.state,
      );
    }
    if (queryChanged || update.docChanged || update.selectionSet)
      this.describe();
  }

  /** The matches counted, or null when there is nothing to find. */
  found(): Matches | null {
    return this.counted.search ? this.matches : null;
  }

  /** Shows the replace row with the cursor in it. */
  focusReplace() {
    if (this.view.state.readOnly) return false;
    this.showReplace(true);
    this.replaceField.focus();
    this.replaceField.select();
    return true;
  }

  private replaceIsShown() {
    return this.dom.classList.contains("sg-find-replacing");
  }

  private showReplace(shown: boolean) {
    this.dom.classList.toggle("sg-find-replacing", shown);
    this.toggle.setAttribute("aria-expanded", String(shown));
    replaceShown.set(this.view, shown);
    if (
      !shown &&
      this.dom.contains(this.replaceField.ownerDocument.activeElement)
    )
      this.searchField.focus();
  }

  private commit() {
    const pressed = (key: keyof FindPanel["options"]) =>
      this.options[key].getAttribute("aria-pressed") === "true";
    const query = new SearchQuery({
      search: this.searchField.value,
      caseSensitive: pressed("caseSensitive"),
      regexp: pressed("regexp"),
      wholeWord: pressed("wholeWord"),
      replace: this.replaceField.value,
    });
    if (query.eq(this.query)) return;
    const before = this.query;
    this.query = query;
    // Typing in the replace field changes the query too, but not what it finds.
    const finds =
      query.search !== before.search ||
      query.caseSensitive !== before.caseSensitive ||
      query.regexp !== before.regexp ||
      query.wholeWord !== before.wholeWord;
    const match = finds ? this.firstMatch(query) : null;
    this.view.dispatch(
      match
        ? {
            selection: EditorSelection.single(match.from, match.to),
            effects: [
              setSearchQuery.of(query),
              scrollToMatch(
                EditorSelection.range(match.from, match.to),
                this.view,
              ),
            ],
            userEvent: "select.search",
          }
        : { effects: setSearchQuery.of(query) },
    );
  }

  /**
   * The match to go to as the text to find changes, as VS Code and browsers do: the first at or
   * after the start of the selection, or the first in the document if there is none after it. A
   * selection that is a match is kept while it still matches, so typing more of a word stays on
   * it.
   */
  private firstMatch(query: SearchQuery): { from: number; to: number } | null {
    if (!query.search || !query.valid) return null;
    const { state } = this.view;
    const after = matchCursor(query, state, state.selection.main.from).next();
    const match = after.done ? matchCursor(query, state).next() : after;
    return match.done ? null : match.value;
  }

  private setQuery(query: SearchQuery) {
    this.query = query;
    this.searchField.value = query.search;
    this.replaceField.value = query.replace;
    for (const key of ["caseSensitive", "wholeWord", "regexp"] as const)
      this.options[key].setAttribute("aria-pressed", String(query[key]));
  }

  private describe() {
    this.count.textContent = describeMatches(
      this.counted,
      this.matches,
      this.view.state.selection.main,
    );
    const none = this.matches.from.length === 0;
    this.dom.classList.toggle(
      "sg-find-none",
      Boolean(this.counted.search) && none,
    );
    for (const node of this.needsMatches) node.disabled = none;
  }

  /** Says that there are too many matches to select, until the count changes. */
  tooMany() {
    this.count.textContent = tooManyToSelect;
  }

  private selectAll() {
    const { from, to } = this.matches;
    if (!from.length) return;
    if (from.length > selectLimit) {
      this.tooMany();
      return;
    }
    this.view.dispatch({
      selection: EditorSelection.create(
        from.map((at, i) => EditorSelection.range(at, to[i] ?? at)),
      ),
      userEvent: "select.search.matches",
    });
    this.view.focus();
  }

  private keydown(event: KeyboardEvent) {
    if (runScopeHandlers(this.view, event, "search-panel")) {
      event.preventDefault();
      return;
    }
    const target = event.target;
    if (event.altKey && !event.ctrlKey && !event.metaKey) {
      const key = { KeyC: "caseSensitive", KeyW: "wholeWord", KeyR: "regexp" }[
        event.code
      ] as keyof FindPanel["options"] | undefined;
      if (key) {
        event.preventDefault();
        this.options[key].click();
        return;
      }
    }
    if (event.key !== "Enter") return;
    if (target === this.searchField) {
      event.preventDefault();
      if (event.altKey) this.selectAll();
      else (event.shiftKey ? findPrevious : findNext)(this.view);
    } else if (target === this.replaceField) {
      event.preventDefault();
      if ((event.ctrlKey || event.metaKey) && event.altKey)
        replaceAll(this.view);
      else replaceNext(this.view);
    }
  }
}

/**
 * Selects every occurrence of the selected text, as CodeMirror's command does, unless there are
 * more than it selects: then the search panel opens to find the text and says there are too many.
 */
const selectOccurrences: Command = (view) => {
  const { state } = view;
  const { main } = state.selection;
  if (state.selection.ranges.length > 1 || main.empty) return false;
  const query = new SearchQuery({
    search: state.sliceDoc(main.from, main.to),
    caseSensitive: true,
    literal: true,
  });
  const cursor = matchCursor(query, state);
  let count = 0;
  for (let next = cursor.next(); !next.done; next = cursor.next())
    if (++count > selectLimit) {
      openSearchPanel(view);
      panels.get(view)?.tooMany();
      return true;
    }
  return selectSelectionMatches(view);
};

/** Opens the search panel with its replace row showing and the cursor in its replace field. */
const openReplacePanel: Command = (view) => {
  openSearchPanel(view);
  return panels.get(view)?.focusReplace() ?? false;
};

/**
 * Find and replace, in a panel that floats over the top right of the text, as VS Code's does, and
 * that goes to a match as the user types and counts the matches. Its keys are VS Code's: Ctrl+F
 * finds, Ctrl+H replaces, F3 and Shift+F3 go to the next and previous match, and Ctrl+Shift+L
 * selects every occurrence of the selection. Escape closes the panel.
 */
export function searchPanel(): Extension {
  const scope = "editor search-panel";
  return [
    search({
      top: true,
      createPanel: (view) => new FindPanel(view),
      scrollToMatch,
    }),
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
        { key: "Mod-Shift-l", run: selectOccurrences },
      ]),
    ),
  ];
}
