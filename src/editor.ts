import { indentUnit } from "@codemirror/language";
import {
  ChangeSet,
  Compartment,
  EditorSelection,
  EditorState,
  type Extension,
  type StateEffect,
  type Text,
  Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import { drawSelection, EditorView } from "@codemirror/view";
import {
  type Bases,
  bases as bases_,
  type ChangePosition,
  changePosition,
  changesView,
  goToChange,
  setBases,
} from "./changes/view.ts";
import {
  type Break,
  joinLines,
  keepApart,
  mapOdd,
  offsetIn,
  positionIn,
  splitLines,
  wholeBreaks,
} from "./eol.ts";
import { frontMatterFold, initialCursor } from "./frontmatter.ts";
import { lineNumbers } from "./gutter.ts";
import { goBack, goForward, jumpFrom, jumpHistory } from "./jumps.ts";
import { editingKeys } from "./keys/keymap.ts";
import { markdownLanguage } from "./markdown/parser.ts";
import { minimap } from "./minimap.ts";
import { backgrounds } from "./render/backgrounds.ts";
import { type CodeWrap, codeLayout } from "./render/codeWrap.ts";
import { wrapControl } from "./render/wrapControl.ts";
import { clickFollows, followLinks, openInBrowser } from "./render/links.ts";
import {
  livePreview,
  type RevealScope,
  revealScope,
} from "./render/preview.ts";
import { searchPanel } from "./search.ts";
import { type Snippet, snippets } from "./snippets.ts";
import { type Misspelling, spellCheck } from "./spell.ts";
import { replacement } from "./replace.ts";
import { Sync, type Unconfirmed } from "./sync.ts";
import {
  baseTheme,
  measureTheme,
  type Palette,
  paletteTheme,
} from "./theme.ts";

/** One replacement in a text: the characters from `from` to `to` become `insert`. */
export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/** The inclusive, 1-based source line numbers of the main selection's endpoints. */
export interface LineRange {
  start: number;
  end: number;
}

/** A place in the source: a line and a column in it, both counted from one. */
export interface SourcePosition {
  line: number;
  column: number;
}

/**
 * Everything the editor needs from outside itself. Every member is optional: a host that leaves
 * one out goes without what it provides.
 */
export interface Host {
  /**
   * Called with each edit the user makes, and `version`, the version of the host's text that the
   * editor knew of when the user made it. The changes are offsets into the host's text with the
   * editor's earlier edits applied, and none of them overlap. The host applies an edit only if
   * nothing but the editor has changed its text since `version`, and then calls
   * `Sigil.confirmEdit` with the version the edit made. It ignores any other edit: the editor
   * sends it again, with a newer version, once the host has told it of the change that came
   * first.
   */
  edit?(changes: readonly TextChange[], version: number): void;
  /** Checks the spelling of a piece of text, returning the misspelled ranges within it. */
  checkSpelling?(text: string): Promise<readonly Misspelling[]>;
  /** Called when the user adds a word to the dictionary. */
  addWord?(word: string): void;
  /** Called with the index's new text when the user stages or unstages a change. */
  setIndex?(text: string): void;
  /**
   * Opens a link the user followed (see `Settings.clickFollowsLinks`). `href` is the link's
   * destination as the document writes it, or as its reference definition does, so a relative
   * link is the host's to resolve against the document's location. An `#anchor` link goes to its
   * heading in the editor and never reaches the host. Without this member, the page opens web
   * and email links in a new tab, resolving a relative one against the page's address.
   */
  openLink?(href: string): void;
  /**
   * Called with how many changes are shown, and which of them the cursor is in, whenever either
   * changes, so that a host can offer its own Next Change and Previous Change and say "2 of 7".
   * No change is shown while changes are hidden.
   */
  changePosition?(position: ChangePosition): void;
  /** Called with the main selection's line range on creation and whenever either endpoint changes lines. */
  selection?(lines: LineRange): void;
}

export interface Settings {
  /** Light, dark, or whichever the host is; see `Sigil.setHostTheme`. */
  theme: Palette | "system";
  lineNumbers: boolean;
  /** Whether the minimap is shown along the right edge of the editor. */
  minimap: boolean;
  /**
   * The length of a line of text, in characters of English prose, or null to fill the view. The
   * text is set in a column this wide, centred in the view.
   */
  measure: number | null;
  /**
   * How a code block's long lines are laid out: wrapped at the edge of the column (`margin`), in a
   * block that grows past the column as far as the view's right edge and wraps there (`window`),
   * or never wrapped, in a block as wide as its longest line (`none`). A fenced block can ask for
   * its own with a `wrap=` word in its info string, as in `python wrap=none`.
   */
  codeWrap: CodeWrap;
  /**
   * How much raw source the cursor reveals: the whole of each line it is on, or only the
   * constructs it touches. See docs/design.md for what counts as a construct.
   */
  reveal: RevealScope;
  /**
   * Whether a plain click follows a link, as in Obsidian, and Ctrl+click (Cmd+click on a Mac)
   * places the cursor in it. Otherwise Ctrl+click follows a link and a plain click places the
   * cursor. A link is its text while its syntax is hidden, and its destination once the syntax
   * is shown.
   */
  clickFollowsLinks: boolean;
  /**
   * Whether changes are shown, once the host has supplied the index to compare with. While they
   * are hidden, the document is shown in the plain rendered view, whatever `changeView` says, and
   * the texts the host supplied are kept, ready for when they are shown again.
   */
  showChanges: boolean;
  /**
   * Which changes are shown. The Unstaged view is the document, compared with the index, and
   * stages changes. The Staged view is the index, read-only, compared with `HEAD`, and unstages
   * them; it needs `HEAD`'s text, and without it, or while changes are hidden, the document is
   * shown.
   */
  changeView: ChangeView;
  snippets: readonly Snippet[];
}

export type ChangeView = "unstaged" | "staged";

export const defaultSettings: Settings = {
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
};

export interface Options {
  /** The element the editor is put in. */
  parent: Element;
  /** The document's text. */
  text?: string;
  /**
   * The version of the host's text that `text` is. The host's version goes up by one with each
   * change to its text, whether the editor made the change or something else did.
   */
  version?: number;
  host?: Host;
  settings?: Partial<Settings>;
  /** Whether the host is light or dark, which the System theme follows. */
  hostTheme?: Palette | null;
  /** A nonce for the style elements the editor creates, for pages with a content security policy. */
  nonce?: string;
  /** The clock that snippets take today's date from. */
  now?: () => Date;
}

/**
 * The texts a document's changes are worked out against: the file as it is in the index, and as
 * it is in `HEAD`. A file that isn't in the index has an empty index, and every line of it is
 * shown as put in, ready to be staged; one that isn't in `HEAD` has an empty `HEAD`.
 */
export interface ChangeBases {
  index: string;
  /** The file's text in `HEAD`, which the Staged view needs. */
  head?: string;
}

interface Texts {
  index: Text;
  indexEol: string;
  /** The index's line breaks written other than with `indexEol`. */
  indexOdd: readonly Break[];
  head: Text | null;
}

/** A live-preview Markdown editor. */
export class Sigil {
  /** The CodeMirror view the editor is built on. */
  readonly view: EditorView;
  private current: Settings;
  private hostTheme: Palette | null;
  private readonly sync: Sync;
  private texts: Texts | null = null;
  /**
   * The working document's state while the Staged view is shown in its place, and where to scroll
   * to when it comes back. Null while the Unstaged view is shown.
   */
  private working: EditorState | null = null;
  private scroll: StateEffect<unknown> | null = null;
  private readonly host: Host;
  private readonly now: () => Date;
  private readonly theme = new Compartment();
  private readonly numbers = new Compartment();
  private readonly minimapRail = new Compartment();
  private readonly linkClick = new Compartment();
  private readonly measure = new Compartment();
  private readonly wrap = new Compartment();
  private readonly scope = new Compartment();
  private readonly changes = new Compartment();
  private readonly snippetList = new Compartment();
  private readonly spelling: Extension = [];
  private readonly recheck: ((view: EditorView) => void) | null = null;
  private readonly nonce: string | undefined;
  private readonly scheme: MediaQueryList | null;
  private readonly onScheme = () => this.applyTheme();
  private reportedSelection: LineRange | undefined;
  private reported: ChangePosition = { count: 0, current: null };

  constructor(options: Options) {
    this.host = options.host ?? {};
    this.current = { ...defaultSettings, ...options.settings };
    this.hostTheme = options.hostTheme ?? null;
    this.now = options.now ?? (() => new Date());
    this.nonce = options.nonce;
    const window = options.parent.ownerDocument.defaultView;
    this.scheme = window?.matchMedia?.("(prefers-color-scheme: dark)") ?? null;
    this.scheme?.addEventListener("change", this.onScheme);

    this.sync = new Sync(splitLines(options.text ?? ""), options.version ?? 0);
    const { checkSpelling } = this.host;
    if (checkSpelling) {
      const spelling = spellCheck({
        check: (piece) => checkSpelling.call(this.host, piece),
        addWord: this.host.addWord
          ? (word) => this.host.addWord?.(word)
          : undefined,
      });
      this.spelling = spelling.extension;
      this.recheck = spelling.recheck;
    }
    let state = EditorState.create({
      doc: this.sync.doc,
      extensions: this.extensions("unstaged"),
    });
    state = state.update({ selection: { anchor: initialCursor(state) } }).state;
    this.view = new EditorView({ state, parent: options.parent });
    this.reportPosition();
    this.reportSelection();
  }

  /** The inclusive, 1-based source line range of the main selection in the view. */
  selection(): LineRange {
    const { doc, selection } = this.view.state;
    const { from, to } = selection.main;
    return { start: doc.lineAt(from).number, end: doc.lineAt(to).number };
  }

  /** The document's text, with the line endings it was given with. */
  get text(): string {
    return joinLines(this.workingState.doc, this.sync.eol, this.sync.editorOdd);
  }

  /** The version of the host's text that the editor knows of. */
  get version(): number {
    return this.sync.version;
  }

  /**
   * Which view is shown: the Staged view only when the settings ask for it, changes are shown, and
   * the host has supplied `HEAD`.
   */
  get changeView(): ChangeView {
    return this.working ? "staged" : "unstaged";
  }

  /** How many changes are shown, and which of them, counted from one, the cursor is in. */
  get changePosition(): ChangePosition {
    return changePosition(this.view.state);
  }

  /**
   * Moves the cursor to the start of the next change after it, in the view that is shown, going
   * round to the first after the last, and scrolls it into view. Does nothing when no change is
   * shown.
   */
  nextChange() {
    goToChange(this.view);
  }

  /**
   * Moves the cursor to the start of the last change before it, going round to the last change
   * before the first, and scrolls it into view. Does nothing when no change is shown.
   */
  previousChange() {
    goToChange(this.view, true);
  }

  /**
   * Selects the source from `anchor` to `head`, or puts the cursor at `anchor` when `head` is left
   * out, and scrolls the selection into the middle of the view, as a host does to go to a line or
   * a search result. A line past the end of the document is taken as its last line, and a column
   * past the end of its line as the line's end. The move is a jump, so `back` returns to where the
   * cursor was. It doesn't focus the editor, which the host does with `focus` if it wants to.
   * Returns false, and does nothing, while the Staged view is shown, since the positions are in the
   * working document.
   */
  select(anchor: SourcePosition, head: SourcePosition = anchor): boolean {
    if (this.working) return false;
    const { state } = this.view;
    const { doc } = state;
    const offset = ({ line, column }: SourcePosition) => {
      const { from, length } = doc.line(Math.min(Math.max(line, 1), doc.lines));
      return from + Math.min(Math.max(column - 1, 0), length);
    };
    const range = EditorSelection.range(offset(anchor), offset(head));
    this.view.dispatch({
      selection: EditorSelection.create([range]),
      effects: [
        jumpFrom(state),
        EditorView.scrollIntoView(range, { y: "center" }),
      ],
      userEvent: "select",
    });
    return true;
  }

  /**
   * Goes back to where the cursor was before its last jump, such as following an `#anchor` link,
   * going to a change, Ctrl+End, or a click ten or more lines away, and scrolls it into view.
   * Returns false, and does nothing, if there is nowhere to go back to, so that a host can go back
   * in a history of its own instead.
   */
  back(): boolean {
    return goBack(this.view);
  }

  /**
   * Goes forward to where the cursor was before `back` took it away. Returns false, and does
   * nothing, if there is nowhere to go forward to.
   */
  forward(): boolean {
    return goForward(this.view);
  }

  /**
   * Replaces the document's text with the host's text at `version`, dropping any edits the host
   * hasn't confirmed. Only the part that differs is replaced, so the cursor and undo history
   * survive, and the change is not reported back to the host. A host that can say what changed
   * calls `applyEdit` instead, which keeps the user's unconfirmed edits.
   */
  setText(source: string, version = this.sync.version) {
    const lines = splitLines(source);
    this.sync.reset(lines, version);
    const changes = replacement(
      this.workingState.doc.toString(),
      lines.text.toString(),
    );
    if (!changes) return;
    this.updateWorking({
      changes,
      annotations: [
        Transaction.remote.of(true),
        Transaction.addToHistory.of(false),
      ],
    });
  }

  /**
   * Applies a change to the host's text made outside the editor, which made it `version`. The
   * changes are offsets into the host's text at the version before, and none of them overlap.
   * The user's edits that the host hasn't confirmed are kept, and sent to the host again, made to
   * `version`. Returns false, and changes nothing, if `version` isn't the one after the
   * editor's; the host then calls `setText` to start again from its text.
   */
  applyEdit(changes: readonly TextChange[], version: number): boolean {
    const { doc, eol, odd } = this.sync;
    // Each change is widened to whole line breaks, so that its text splits into lines as the
    // host's does where the change cuts into a `"\r\n"` break or brings a `"\r"` and a `"\n"`
    // together.
    const whole = wholeBreaks(joinLines(doc, eol, odd), changes);
    const specs = whole.map((change) => ({
      from: positionIn(doc, change.from, eol, odd),
      to: positionIn(doc, change.to, eol, odd),
      insert: splitLines(change.insert, eol),
    }));
    const outside = ChangeSet.of(
      specs.map(({ from, to, insert }) => ({ from, to, insert: insert.text })),
      doc.length,
    );
    // The breaks each change puts in, moved from the start of its text to where it goes.
    const inserted = specs.flatMap(({ from, insert }) => {
      const start = outside.mapPos(from, -1);
      return insert.odd.map(({ at, br }) => ({ at: start + at, br }));
    });
    const result = this.sync.remote(outside, version, inserted);
    if (!result) return false;
    this.updateWorking({
      changes: result.changes,
      annotations: [
        Transaction.remote.of(true),
        Transaction.addToHistory.of(false),
      ],
    });
    for (const edit of result.resend) this.send(edit);
    return true;
  }

  /**
   * Tells the editor that the host has applied the oldest edit it was sent, which made its text
   * `version`. Returns false if the editor wasn't waiting for that version.
   */
  confirmEdit(version: number): boolean {
    return this.sync.confirm(version);
  }

  get settings(): Settings {
    return this.current;
  }

  /** Changes some of the settings, leaving the rest as they are. */
  setSettings(settings: Partial<Settings>) {
    this.current = { ...this.current, ...settings };
    if (this.working)
      this.working = this.working.update({
        effects: this.reconfigure("unstaged"),
      }).state;
    this.view.dispatch({ effects: this.reconfigure(this.changeView) });
    this.showView();
  }

  /**
   * Says whether the host is light or dark, which the System theme follows. Given null, System
   * follows the page's `prefers-color-scheme` instead.
   */
  setHostTheme(theme: Palette | null) {
    this.hostTheme = theme;
    this.applyTheme();
  }

  /**
   * Supplies the texts that changes are worked out against, or null when there are none, as for
   * a file that isn't in a repository.
   */
  setChanges(texts: ChangeBases | null) {
    const had = this.texts !== null;
    if (texts) {
      const index = splitLines(texts.index);
      this.texts = {
        index: index.text,
        indexEol: index.eol,
        indexOdd: index.odd,
        head: texts.head === undefined ? null : splitLines(texts.head).text,
      };
    } else {
      this.texts = null;
    }
    const effects: StateEffect<unknown>[] = [setBases.of(this.workingBases())];
    if (had !== (this.texts !== null))
      effects.push(this.changes.reconfigure(this.changesExtension("unstaged")));
    this.updateWorking({ effects });
    if (this.working) {
      // The Staged view shows the index, which may have changed, against the new `HEAD`.
      const bases = this.stagedBases();
      if (bases) {
        const changes = replacement(
          this.view.state.doc.toString(),
          bases.doc.toString(),
        );
        this.view.dispatch({
          changes: changes ?? [],
          effects: setBases.of(bases.bases),
          annotations: Transaction.addToHistory.of(false),
        });
      }
    }
    this.showView();
  }

  /** Checks the spelling of the text in view again, as after the dictionary changes. */
  recheckSpelling() {
    if (!this.working) this.recheck?.(this.view);
  }

  focus() {
    this.view.focus();
  }

  destroy() {
    this.scheme?.removeEventListener("change", this.onScheme);
    this.view.destroy();
  }

  /** The working document's state, whether or not it is in view. */
  private get workingState(): EditorState {
    return this.working ?? this.view.state;
  }

  /** Updates the working document's state, in view or set aside behind the Staged view. */
  private updateWorking(spec: TransactionSpec) {
    if (!this.working) {
      this.view.dispatch(spec);
      return;
    }
    const tr = this.working.update(spec);
    this.working = tr.state;
    this.scroll = this.scroll?.map(tr.changes) ?? null;
  }

  /** Shows the view the settings ask for, if it can be shown. */
  private showView() {
    const staged =
      this.current.showChanges &&
      this.current.changeView === "staged" &&
      this.texts?.head != null;
    if (staged && !this.working) {
      const bases = this.stagedBases();
      if (!bases) return;
      this.working = this.view.state;
      this.scroll = this.view.scrollSnapshot();
      let state = EditorState.create({
        doc: bases.doc,
        extensions: this.extensions("staged"),
      });
      state = state.update({
        selection: { anchor: initialCursor(state) },
        effects: setBases.of(bases.bases),
      }).state;
      this.view.setState(state);
    } else if (!staged && this.working) {
      const working = this.working;
      const scroll = this.scroll;
      this.working = null;
      this.scroll = null;
      this.view.setState(working);
      // Unstaging in the Staged view changed the index the working document is compared with.
      const bases = this.workingBases();
      const shown = working.field(bases_)?.index;
      if (!(shown && bases ? shown.eq(bases.index) : !shown && !bases))
        this.view.dispatch({ effects: setBases.of(bases) });
      if (scroll) this.view.dispatch({ effects: scroll });
    }
    this.reportPosition();
    this.reportSelection();
  }

  /** Tells the host where the cursor is among the changes, if that has changed since it was told. */
  private reportPosition() {
    const position = changePosition(this.view.state);
    const { reported } = this;
    if (
      position.count === reported.count &&
      position.current === reported.current
    )
      return;
    this.reported = position;
    this.host.changePosition?.(position);
  }

  private reportSelection() {
    if (!this.host.selection) return;
    const { start, end } = this.selection();
    const previous = this.reportedSelection;
    if (previous?.start === start && previous.end === end) return;
    this.reportedSelection = { start, end };
    this.host.selection({ start, end });
  }

  /** What the working document is compared with: the index. */
  private workingBases(): Bases | null {
    const { texts } = this;
    return texts ? { index: texts.index } : null;
  }

  /** The Staged view's document, the index, and what it is compared with, `HEAD`. */
  private stagedBases(): { doc: Text; bases: Bases } | null {
    const { texts } = this;
    if (!texts?.head) return null;
    return { doc: texts.index, bases: { index: texts.head } };
  }

  /**
   * Takes the index's new lines, staged or unstaged, made from the old by `changes`, and passes
   * the new text to the host. Each line break kept from the old index is written as it was,
   * except a lone `"\r"` that the changes bring directly before a `"\n"` (see `keepApart`).
   */
  private indexChanged(lines: Text, changes: ChangeSet) {
    const { texts } = this;
    if (!texts) return;
    const { index, indexEol, indexOdd } = texts;
    const kept = keepApart(changes, index, indexEol, indexOdd);
    texts.index = lines;
    texts.indexOdd = mapOdd(indexOdd, kept);
    this.host.setIndex?.(joinLines(lines, texts.indexEol, texts.indexOdd));
  }

  private extensions(view: ChangeView): Extension[] {
    const working = view === "unstaged";
    const extensions: Extension[] = [
      markdownLanguage,
      EditorState.tabSize.of(4),
      indentUnit.of("    "),
      EditorState.allowMultipleSelections.of(true),
      EditorView.lineWrapping,
      // Nothing in the editor animates, the cursor included.
      drawSelection({ cursorBlinkRate: 0 }),
      backgrounds(),
      EditorView.contentAttributes.of({ spellcheck: "false" }),
      this.scope.of(revealScope.of(this.current.reveal)),
      livePreview(),
      followLinks((href) => this.openLink(href)),
      this.linkClick.of(clickFollows.of(this.current.clickFollowsLinks)),
      frontMatterFold(),
      searchPanel(),
      editingKeys(),
      jumpHistory(),
      bases_,
      this.snippetList.of(this.snippetExtension(view)),
      this.numbers.of(this.current.lineNumbers ? lineNumbers() : []),
      this.minimapRail.of(this.current.minimap ? minimap() : []),
      this.changes.of(this.changesExtension(view)),
      baseTheme(),
      this.theme.of(paletteTheme(this.palette())),
      this.measure.of(measureTheme(this.current.measure)),
      this.wrap.of(codeLayout(this.current.codeWrap)),
      wrapControl(),
      EditorView.updateListener.of((update) => {
        this.reportPosition();
        if (update.selectionSet || update.docChanged) this.reportSelection();
      }),
    ];
    if (working) {
      // The Staged view shows the index, which the user can't edit, and which isn't checked.
      extensions.push(
        EditorView.updateListener.of((update) => {
          for (const tr of update.transactions) this.report(tr);
        }),
        this.spelling,
      );
    } else {
      extensions.push(EditorState.readOnly.of(true));
    }
    if (this.nonce) extensions.push(EditorView.cspNonce.of(this.nonce));
    return extensions;
  }

  /** The effects that bring a view's state in line with the settings. */
  private reconfigure(view: ChangeView): StateEffect<unknown>[] {
    return [
      this.theme.reconfigure(paletteTheme(this.palette())),
      this.numbers.reconfigure(this.current.lineNumbers ? lineNumbers() : []),
      this.minimapRail.reconfigure(this.current.minimap ? minimap() : []),
      this.measure.reconfigure(measureTheme(this.current.measure)),
      this.wrap.reconfigure(codeLayout(this.current.codeWrap)),
      this.scope.reconfigure(revealScope.of(this.current.reveal)),
      this.linkClick.reconfigure(
        clickFollows.of(this.current.clickFollowsLinks),
      ),
      this.changes.reconfigure(this.changesExtension(view)),
      this.snippetList.reconfigure(this.snippetExtension(view)),
    ];
  }

  private palette(): Palette {
    if (this.current.theme !== "system") return this.current.theme;
    if (this.hostTheme) return this.hostTheme;
    return this.scheme?.matches ? "dark" : "light";
  }

  private applyTheme() {
    const effects = this.theme.reconfigure(paletteTheme(this.palette()));
    if (this.working) this.working = this.working.update({ effects }).state;
    this.view.dispatch({ effects });
  }

  private changesExtension(view: ChangeView): Extension {
    // Without texts to compare with there are no changes to show, and no room is kept for them.
    if (!this.current.showChanges || !this.texts) return [];
    return changesView(
      (lines, changes) => this.indexChanged(lines, changes),
      view === "unstaged" ? "stage" : "unstage",
    );
  }

  private snippetExtension(view: ChangeView): Extension {
    if (view === "staged") return [];
    return snippets({ snippets: this.current.snippets, now: this.now });
  }

  private openLink(href: string) {
    if (this.host.openLink) {
      this.host.openLink(href);
      return;
    }
    const window = this.view.dom.ownerDocument.defaultView;
    if (window) openInBrowser(href, window);
  }

  /** Tells the host about an edit, unless the edit came from the host. */
  private report(tr: Transaction) {
    if (!tr.docChanged || tr.annotation(Transaction.remote)) return;
    if (this.host.edit) this.send(this.sync.local(tr.changes));
    else this.sync.unsent(tr.changes);
  }

  private send({ changes: set, doc, odd, version }: Unconfirmed) {
    const { eol } = this.sync;
    const changes: TextChange[] = [];
    set.iterChanges((from, to, _fromB, _toB, inserted) => {
      changes.push({
        from: offsetIn(doc, from, eol, odd),
        to: offsetIn(doc, to, eol, odd),
        insert: joinLines(inserted, eol),
      });
    });
    this.host.edit?.(changes, version);
  }
}
