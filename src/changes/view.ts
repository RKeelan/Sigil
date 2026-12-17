import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import {
  ChangeSet,
  type EditorState,
  type Extension,
  Facet,
  Prec,
  type Range,
  RangeSet,
  StateEffect,
  StateField,
  Text,
  Transaction,
} from "@codemirror/state";
import {
  type BlockInfo,
  BlockType,
  Decoration,
  type DecorationSet,
  EditorView,
  GutterMarker,
  gutter,
  gutterLineClass,
  gutterWidgetClass,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { keepFrontMatterOpen } from "../frontmatter.ts";
import { baseLineNumbers } from "../gutter.ts";
import { jumpFrom } from "../jumps.ts";
import { frontMatterEnd, loadGrammars, parseText } from "../markdown/parser.ts";
import { renderLines } from "../render/dom.ts";
import { replacement } from "../replace.ts";
import { keepLineShown } from "../render/hidden.ts";
import { measureIn } from "../render/measure.ts";
import {
  baseLineFor,
  type Block,
  blockKey,
  blocksAfterStaging,
  buildBlocks,
  diffLines,
  type Hunk,
  indexAfter,
  indexAfterSelection,
  indexAfterUnstaging,
  indexBefore,
  type LineChange,
  linesOf,
  type Removal,
  updateBlocks,
} from "./model.ts";

/**
 * The text a document is compared with. In the Unstaged view the document is the working file and
 * the base is the index; in the Staged view the document is the index and the base is `HEAD`.
 */
export interface Bases {
  index: Text;
}

export const setBases = StateEffect.define<Bases | null>();

/** The base text. It is kept while changes aren't shown, ready for when they are. */
export const bases = StateField.define<Bases | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects)
      if (effect.is(setBases)) value = effect.value;
    return value;
  },
});

/** Goes with the new index when a change is staged, so that the others needn't be worked out again. */
const stage = StateEffect.define<Block>();

/**
 * Called with the index's new lines, and the changes that made them from the old, when a change
 * is staged or unstaged.
 */
const onIndex = Facet.define<(lines: Text, changes: ChangeSet) => void>();

/**
 * What a change's buttons do: stage it, in the Unstaged view, or unstage it, in the Staged view,
 * where the document is the index.
 */
export type ChangeAction = "stage" | "unstage";

const changeAction = Facet.define<ChangeAction, ChangeAction>({
  combine: (values) => values[0] ?? "stage",
});

class RemovedText extends WidgetType {
  constructor(readonly text: string) {
    super();
  }

  override eq(other: RemovedText) {
    return this.text === other.text;
  }

  override toDOM(view: EditorView) {
    const dom = view.dom.ownerDocument.createElement("del");
    dom.className = "sg-deleted";
    dom.textContent = this.text;
    return dom;
  }
}

/**
 * Lines a change took out, drawn where they were and rendered as the text around them is. Their
 * numbers in the base are shown in the line-number gutter. The key is the change's when the lines
 * are its first row, which carries its button, and null otherwise.
 */
class RemovedLines extends WidgetType {
  constructor(
    readonly base: Text,
    readonly from: number,
    readonly to: number,
    readonly key: string | null,
  ) {
    super();
  }

  override eq(other: RemovedLines) {
    return (
      this.base === other.base &&
      this.key === other.key &&
      this.from === other.from &&
      this.to === other.to
    );
  }

  override toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument;
    const dom = doc.createElement("div");
    dom.className = "sg-removed";
    const draw = () => {
      const src = {
        doc: this.base,
        tree: parseText(this.base),
        frontMatterTo: frontMatterEnd(this.base),
        measure: measureIn(view),
      };
      const lines = renderLines(src, this.from + 1, this.to, doc);
      lines.forEach((line, index) => {
        line.dataset.line = String(this.from + 1 + index);
      });
      dom.replaceChildren(...lines);
    };
    draw();
    // Code in a language whose grammar is still loading is drawn plain, and again once it loads.
    loadGrammars(this.base).then(
      (loaded) => {
        if (loaded) {
          draw();
          view.requestMeasure();
        }
      },
      () => {},
    );
    return dom;
  }

  override ignoreEvent() {
    return true;
  }
}

class ChangeClass extends GutterMarker {
  constructor(override readonly elementClass: string) {
    super();
  }

  override eq(other: ChangeClass) {
    return this.elementClass === other.elementClass;
  }
}

const addedGutterClass = new ChangeClass("sg-gutter-added");
const removedGutterClass = new ChangeClass("sg-gutter-removed");

/**
 * A change's buttons: Stage, drawn as a plus as in VS Code's Source Control view, and Stage and Go
 * To Next, drawn as a plus and an arrow, or their Unstage twins, drawn with a minus.
 */
function buttons(action: ChangeAction) {
  const name = action === "stage" ? "Stage" : "Unstage";
  const symbol = action === "stage" ? "+" : "−";
  return [
    {
      className: "sg-action",
      text: symbol,
      label: name,
      next: false,
    },
    {
      className: "sg-action-next",
      text: `${symbol}↓`,
      label: `${name} and Go To Next`,
      next: true,
    },
  ];
}

/**
 * A change's buttons, which stage or unstage the change with the given key. Right-clicking them
 * opens the change's menu.
 */
function actionGroup(view: EditorView, key: string): HTMLElement {
  const doc = view.dom.ownerDocument;
  const dom = doc.createElement("span");
  dom.className = "sg-action-group";
  dom.dataset.key = key;
  dom.addEventListener("contextmenu", (event) => {
    const menu = view.plugin(changeMenu);
    if (!menu) return;
    event.preventDefault();
    menu.open(event, key);
  });
  for (const { className, text, label, next } of buttons(
    view.state.facet(changeAction),
  )) {
    const button = dom.appendChild(doc.createElement("button"));
    button.type = "button";
    button.className = className;
    button.textContent = text;
    button.title = label;
    button.setAttribute("aria-label", label);
    // Acting on mousedown, with its default prevented, keeps the editor's selection. Only the
    // main button acts; the others leave the selection too, for the change's menu.
    button.addEventListener("mousedown", (event) => {
      event.preventDefault();
      if (event.button === 0) applyChange(view, key, next);
    });
  }
  return dom;
}

class ActionMarker extends GutterMarker {
  constructor(readonly key: string) {
    super();
  }

  override eq(other: ActionMarker) {
    return this.key === other.key;
  }

  override toDOM(view: EditorView) {
    return actionGroup(view, this.key);
  }
}

/** Holds the buttons' column at the buttons' width, so that text never re-wraps as buttons come and go. */
class ActionSpacer extends GutterMarker {
  override toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument;
    const dom = doc.createElement("span");
    dom.className = "sg-action-group";
    for (const { text } of buttons(view.state.facet(changeAction))) {
      const spacer = dom.appendChild(doc.createElement("span"));
      spacer.className = "sg-action-spacer";
      spacer.textContent = text;
    }
    return dom;
  }
}

interface Model {
  blocks: Block[];
  decorations: DecorationSet;
  classes: RangeSet<GutterMarker>;
  actions: RangeSet<GutterMarker>;
}

/** Whether any of the document's lines from `from` up to `to`, counted from zero, are in a table. */
function touchesTable(state: EditorState, from: number, to: number): boolean {
  let found = false;
  syntaxTree(state).iterate({
    from: state.doc.line(from + 1).from,
    to: state.doc.line(to).to,
    enter(node) {
      if (node.name === "Table") found = true;
      return (
        !found &&
        !/^(Paragraph|FencedCode|CodeBlock|MathBlock)$/.test(node.name)
      );
    },
  });
  return found;
}

/**
 * Whether a change can show lines as edits. A table's rows are drawn as a whole, so an edit
 * inside one would be hidden; the row as it was is shown above the row as it is instead.
 */
const canEditIn = (state: EditorState) => (hunk: Hunk) =>
  !touchesTable(state, hunk.fromB, hunk.toB);

/** Works out every change from the start. */
function build(state: EditorState): Model | null {
  const base = state.field(bases);
  if (!base) return null;
  const index = linesOf(base.index);
  return draw(
    state,
    base,
    buildBlocks(index, linesOf(state.doc), canEditIn(state)),
  );
}

/** The lines of the document an edit replaced, and how many lines replaced them. */
function lineChange(tr: Transaction): LineChange {
  let fromA = Number.MAX_SAFE_INTEGER;
  let toA = 0;
  let toB = 0;
  tr.changes.iterChangedRanges((from, to, _fromB, endB) => {
    fromA = Math.min(fromA, from);
    toA = Math.max(toA, to);
    toB = Math.max(toB, endB);
  });
  const from = tr.startState.doc.lineAt(fromA).number - 1;
  return {
    from,
    to: tr.startState.doc.lineAt(toA).number,
    length: tr.state.doc.lineAt(toB).number - from,
  };
}

/** Draws the changes. */
function draw(state: EditorState, base: Bases, blocks: Block[]): Model {
  const { doc } = state;
  const index = linesOf(base.index);
  const decorations: Range<Decoration>[] = [];
  const classes: Range<GutterMarker>[] = [];
  const actions: Range<GutterMarker>[] = [];
  for (const block of blocks) {
    const key = blockKey(block);
    const { hunk } = block;
    const edited = new Set<number>();
    for (const edit of block.edits) {
      edited.add(edit.b);
      const line = doc.line(edit.b + 1);
      const old = index[edit.a] as string;
      decorations.push(
        Decoration.line({ class: "sg-edited" }).range(line.from),
      );
      classes.push(addedGutterClass.range(line.from));
      for (const span of edit.spans) {
        if (span.toA > span.fromA)
          decorations.push(
            Decoration.widget({
              widget: new RemovedText(old.slice(span.fromA, span.toA)),
              side: -1,
            }).range(line.from + span.fromB),
          );
        if (span.toB > span.fromB)
          decorations.push(
            Decoration.mark({ class: "sg-inserted" }).range(
              line.from + span.fromB,
              line.from + span.toB,
            ),
          );
      }
    }
    for (let n = hunk.fromB; n < hunk.toB; n++) {
      if (edited.has(n)) continue;
      const line = doc.line(n + 1);
      decorations.push(Decoration.line({ class: "sg-added" }).range(line.from));
      classes.push(addedGutterClass.range(line.from));
    }
    // The change's first row carries its button: removed lines drawn above its first line, or
    // that line itself.
    let buttoned = false;
    for (const removal of block.removals) {
      const first = removal.at === hunk.fromB;
      buttoned ||= first;
      const widget = new RemovedLines(
        base.index,
        removal.from,
        removal.to,
        first ? key : null,
      );
      // Lines removed from the end of the document go below its last line.
      const below = removal.at >= doc.lines;
      decorations.push(
        Decoration.widget({ widget, block: true, side: below ? 1 : -1 }).range(
          below ? doc.length : doc.line(removal.at + 1).from,
        ),
      );
    }
    if (!buttoned)
      actions.push(new ActionMarker(key).range(doc.line(hunk.fromB + 1).from));
  }
  return {
    blocks,
    decorations: Decoration.set(decorations, true),
    classes: RangeSet.of(classes, true),
    actions: RangeSet.of(actions, true),
  };
}

const model = StateField.define<Model | null>({
  create: build,
  update(value, tr) {
    const base = tr.state.field(bases);
    if (!value || !base || base !== tr.startState.field(bases)) {
      const staged = tr.effects.find((effect) => effect.is(stage));
      const before = tr.startState.field(bases);
      if (value && base && before && staged && !tr.docChanged)
        return draw(
          tr.state,
          base,
          blocksAfterStaging(
            value.blocks,
            staged.value,
            base.index.lines - before.index.lines,
            linesOf(base.index),
            linesOf(tr.state.doc),
            canEditIn(tr.state),
          ),
        );
      return build(tr.state);
    }
    if (!tr.docChanged) return value;
    return draw(
      tr.state,
      base,
      updateBlocks(
        value.blocks,
        linesOf(base.index),
        linesOf(tr.state.doc),
        lineChange(tr),
        canEditIn(tr.state),
      ),
    );
  },
  provide: (field) => [
    EditorView.decorations.from(
      field,
      (value) => value?.decorations ?? Decoration.none,
    ),
    gutterLineClass.from(field, (value) => value?.classes ?? RangeSet.empty),
  ],
});

/** The changes being shown, or an empty list when none are. */
export function shownChanges(state: EditorState): readonly Block[] {
  return state.field(model, false)?.blocks ?? [];
}

/**
 * The lines after a change, the part of it the selection takes, or all of it when the selection
 * takes none, is applied to the base, or with `takeBack`, taken back out of the document. Staging
 * applies a change to the index, unstaging takes it back out of the index, and reverting takes it
 * back out of the working file. `base` is the base's lines: the index's in the Unstaged view, and
 * `HEAD`'s in the Staged view.
 */
function linesAfter(
  state: EditorState,
  block: Block,
  base: readonly string[],
  takeBack: boolean,
) {
  const { doc, selection } = state;
  const docLines = linesOf(doc);
  const ranges = selection.ranges.filter((range) => !range.empty);
  // A line is selected when the selection takes any of it, or the line break after it.
  const selected = (n: number) => {
    const line = doc.line(n + 1);
    return ranges.some((r) => r.from <= line.to && r.to > line.from);
  };
  // Removed lines are drawn above the line they were taken out before, or below the last line.
  const covered = ({ at }: Removal) => {
    const pos = at >= doc.lines ? doc.length : doc.line(at + 1).from;
    return ranges.some((r) => r.from < pos && r.to >= pos);
  };
  if (takeBack)
    return (
      (ranges.length > 0 &&
        indexAfterUnstaging(block, base, docLines, selected, covered)) ||
      indexBefore(block, base, docLines)
    );
  return (
    (ranges.length > 0 &&
      indexAfterSelection(block, base, docLines, selected, covered)) ||
    indexAfter(block, base, docLines)
  );
}

/**
 * The changes that make `text` into `lines`, a line at a time, so that each line kept keeps the
 * line break after it, and each line taken out takes its break with it.
 */
function lineChanges(text: Text, lines: readonly string[]): ChangeSet {
  const changes = diffLines(linesOf(text), lines).map(
    ({ fromA, toA, fromB, toB }) => {
      const put = lines.slice(fromB, toB);
      if (toA < text.lines)
        return {
          from: text.line(fromA + 1).from,
          to: text.line(toA + 1).from,
          insert: put.map((line) => `${line}\n`).join(""),
        };
      // The last line has no break after it, so lines put in or taken out at the end go with
      // the break before them, unless lines are taken out and put in, which keeps it.
      if (toA > fromA && put.length > 0)
        return {
          from: text.line(fromA + 1).from,
          to: text.length,
          insert: put.join("\n"),
        };
      return {
        from: fromA === 0 ? 0 : text.line(fromA).to,
        to: text.length,
        insert: put.map((line) => `\n${line}`).join(""),
      };
    },
  );
  return ChangeSet.of(changes, text.length);
}

/**
 * Stages or unstages the change with the given key, as its buttons would.
 *
 * Stages or unstages a change, or the part of it the selection takes, and with `next`, moves the
 * cursor to the next change, going round to the first after the last. What the index should hold
 * is worked out as lines and handed over; nothing here knows about Git. Staging changes the base,
 * the index, and unstaging changes the document, which in the Staged view is the index.
 */
export function applyChange(view: EditorView, key: string, next = false) {
  const { state } = view;
  const base = state.field(bases);
  const blocks = shownChanges(state);
  const at = blocks.findIndex((b) => blockKey(b) === key);
  const block = blocks[at];
  if (!base || !block) return;
  const unstaging = state.facet(changeAction) === "unstage";
  const lines = linesAfter(state, block, linesOf(base.index), unstaging);
  const newIndex = Text.of(lines);
  if (unstaging) {
    const changes = replacement(state.doc.toString(), lines.join("\n"));
    if (changes)
      view.dispatch({
        changes,
        annotations: [
          Transaction.remote.of(true),
          Transaction.addToHistory.of(false),
        ],
      });
  } else {
    view.dispatch({
      effects: [setBases.of({ ...base, index: newIndex }), stage.of(block)],
    });
  }
  const changes = lineChanges(unstaging ? state.doc : base.index, lines);
  for (const notify of state.facet(onIndex)) notify(newIndex, changes);
  if (next)
    goToNext(
      view,
      blocks[at + 1] ?? (at > 0 ? blocks[0] : undefined),
      unstaging,
    );
}

/** Whether changes can be reverted: in the Unstaged view, of a document the user can edit. */
function canRevert(state: EditorState): boolean {
  return state.facet(changeAction) === "stage" && !state.readOnly;
}

/**
 * Reverts the change with the given key, or the part of it the selection takes, as VS Code's
 * Revert Change does: the document's lines are put back as the index has them, by the rules
 * staging follows. The revert is an edit to the document like any other, a step of undo of its
 * own, which reaches the host as an edit. It does nothing in the Staged view, whose document is
 * the index: a staged change is unstaged before it is reverted, as in every Git client.
 */
export function revertChange(view: EditorView, key: string) {
  const { state } = view;
  const base = state.field(bases);
  const block = shownChanges(state).find((b) => blockKey(b) === key);
  if (!base || !block || !canRevert(state)) return;
  const lines = linesAfter(state, block, linesOf(base.index), true);
  view.dispatch({
    changes: lineChanges(state.doc, lines),
    userEvent: "revert",
    annotations: isolateHistory.of("full"),
  });
}

/**
 * Moves the cursor to the start of a change and scrolls it into view: `following`, the change
 * that came next before staging or unstaging, or else what is left of the change acted on.
 */
function goToNext(
  view: EditorView,
  following: Block | undefined,
  unstaging: boolean,
) {
  const left = shownChanges(view.state);
  // Staging moves changes in the index, the base, but not in the document. Unstaging moves them
  // in the document, the index, but not in the base, `HEAD`.
  const target = following
    ? left.find(({ hunk }) =>
        unstaging
          ? hunk.fromA === following.hunk.fromA &&
            hunk.toA === following.hunk.toA
          : hunk.fromB === following.hunk.fromB &&
            hunk.toB === following.hunk.toB,
      )
    : left[0];
  if (target) moveTo(view, changeStart(view.state, target));
}

/** Where a change starts in the document: the start of its first line. */
function changeStart(state: EditorState, block: Block): number {
  const { doc } = state;
  const { fromB } = block.hunk;
  return fromB >= doc.lines ? doc.length : doc.line(fromB + 1).from;
}

/** Puts the cursor at `pos`, scrolls it into view, and focuses the editor. */
function moveTo(view: EditorView, pos: number) {
  view.dispatch({
    selection: { anchor: pos },
    effects: [
      jumpFrom(view.state),
      EditorView.scrollIntoView(pos, { y: "center" }),
    ],
  });
  view.focus();
}

/**
 * How many changes are shown, and which of them, counted from one, the cursor is in, or null when
 * it is in none of them. A change the cursor is in runs from the start of its first line to the
 * end of its last, or is the line its removed lines are drawn above.
 */
export interface ChangePosition {
  count: number;
  current: number | null;
}

export function changePosition(state: EditorState): ChangePosition {
  const blocks = shownChanges(state);
  const line = state.doc.lineAt(state.selection.main.head).number - 1;
  const at = blocks.findIndex(({ hunk }) =>
    hunk.toB > hunk.fromB
      ? hunk.fromB <= line && line < hunk.toB
      : line === Math.min(hunk.fromB, state.doc.lines - 1),
  );
  return { count: blocks.length, current: at < 0 ? null : at + 1 };
}

/**
 * Moves the cursor to the start of the next change after it, or with `back`, the last change that
 * starts before it, going round at either end, and scrolls it into view. Returns false, and does
 * nothing, when no change is shown.
 */
export function goToChange(view: EditorView, back = false): boolean {
  const { state } = view;
  const starts = shownChanges(state).map((block) => changeStart(state, block));
  const first = starts[0];
  const last = starts[starts.length - 1];
  if (first === undefined || last === undefined) return false;
  const head = state.selection.main.head;
  const pos = back
    ? (starts.findLast((start) => start < head) ?? last)
    : (starts.find((start) => start > head) ?? first);
  moveTo(view, pos);
  return true;
}

/** Whether a change touches the front matter, which then has to be in view. */
function touchesFrontMatter(state: EditorState): boolean {
  const end = frontMatterEnd(state.doc);
  if (!end) return false;
  const lines = state.doc.lineAt(end).number;
  return shownChanges(state).some(({ hunk }) => hunk.fromB < lines);
}

/**
 * Whether a change puts in the line with the given number, counted from one, or takes out lines
 * next to it. A line of syntax that is usually hidden is then kept in view, so that the change
 * can be read in place.
 */
function touchesLine(state: EditorState, number: number): boolean {
  const line = number - 1;
  return shownChanges(state).some(
    ({ hunk, removals }) =>
      (hunk.fromB <= line && line < hunk.toB) ||
      removals.some(({ at }) => at === line || at === line + 1),
  );
}

/**
 * The top and bottom of a change's rows, from the top of the document, or null when none of its
 * rows are laid out. A line out of the viewport has an estimated height, and lines taken out there
 * aren't found, which matters only for a change far from the top of the view.
 */
export function changeExtent(
  view: EditorView,
  block: Block,
): { top: number; bottom: number } | null {
  const { doc } = view.state;
  const { hunk } = block;
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  const parts = (pos: number) => {
    const line = view.lineBlockAt(pos);
    return typeof line.type === "number" ? [line] : line.type;
  };
  const take = (part: BlockInfo) => {
    top = Math.min(top, part.top);
    bottom = Math.max(bottom, part.bottom);
  };
  // The lines put in run from the first to the last, so only those two need be looked at.
  for (const n of hunk.toB > hunk.fromB ? [hunk.fromB, hunk.toB - 1] : []) {
    const line = doc.line(n + 1);
    for (const part of parts(line.from))
      if (
        part.type === BlockType.Text &&
        part.from <= line.to &&
        part.to >= line.from
      )
        take(part);
  }
  for (const removal of block.removals) {
    const pos =
      removal.at >= doc.lines ? doc.length : doc.line(removal.at + 1).from;
    for (const part of parts(pos))
      if (
        part.widget instanceof RemovedLines &&
        part.widget.from === removal.from
      )
        take(part);
  }
  return top <= bottom ? { top, bottom } : null;
}

/** Where a change's buttons are held at the top of the view, as `stickyPlace` works it out. */
interface Stuck {
  key: string;
  /** The top of the buttons, from the top of the document. */
  top: number;
}

/**
 * Which change's buttons are held at the top of the view, and where, when the top of the view,
 * `top` from the top of the document, cuts through a change. The buttons, `height` tall, stay at
 * the top of the view until the change's bottom reaches them, and then go up with it.
 */
export function stickyPlace(
  view: EditorView,
  top: number,
  height: number,
): Stuck | null {
  for (const block of shownChanges(view.state)) {
    const extent = changeExtent(view, block);
    if (!extent || extent.top >= top || extent.bottom <= top) continue;
    return {
      key: blockKey(block),
      top: Math.max(extent.top, Math.min(top, extent.bottom - height)),
    };
  }
  return null;
}

/**
 * Holds the buttons of a change whose first row has gone above the top of the view at the top of
 * the view, beside the change, until the change's bottom pushes them up and out of it. The buttons
 * held are a copy, in a layer over the editor that is clipped to the scroller, and the change's own
 * buttons are hidden meanwhile.
 */
const stickyActions = ViewPlugin.fromClass(
  class {
    readonly clip: HTMLElement;
    group: HTMLElement | null = null;
    key: string | null = null;
    readonly onScroll = () => this.measure();

    constructor(readonly view: EditorView) {
      const doc = view.dom.ownerDocument;
      this.clip = view.dom.appendChild(doc.createElement("div"));
      this.clip.className = "sg-actions-stuck";
      view.scrollDOM.addEventListener("scroll", this.onScroll);
      this.measure();
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.geometryChanged ||
        update.startState.field(model) !== update.state.field(model)
      )
        this.measure();
    }

    measure() {
      this.view.requestMeasure({
        key: this,
        read: (view) => {
          const column = view.scrollDOM.querySelector(".sg-actions");
          if (!column) return null;
          const outer = view.dom.getBoundingClientRect();
          const scroller = view.scrollDOM.getBoundingClientRect();
          const sample = column.querySelector(".sg-action-group");
          const height =
            (sample?.getBoundingClientRect().height ?? 0) / view.scaleY;
          const stuck = stickyPlace(
            view,
            (scroller.top - view.documentTop) / view.scaleY,
            height,
          );
          if (!stuck) return null;
          return {
            stuck,
            clip: {
              top: (scroller.top - outer.top) / view.scaleY,
              height: view.scrollDOM.clientHeight,
            },
            left:
              (column.getBoundingClientRect().left - outer.left) / view.scaleX,
            top: (view.documentTop - scroller.top) / view.scaleY + stuck.top,
          };
        },
        write: (place, view) => {
          const key = place?.stuck.key ?? null;
          for (const group of view.scrollDOM.querySelectorAll<HTMLElement>(
            ".sg-actions .sg-action-group",
          ))
            group.classList.toggle(
              "sg-action-hidden",
              group.dataset.key === key,
            );
          if (!place) {
            this.clip.style.display = "none";
            this.group?.remove();
            this.group = null;
            this.key = null;
            return;
          }
          if (this.key !== key || !this.group) {
            this.group?.remove();
            this.group = this.clip.appendChild(
              actionGroup(view, place.stuck.key),
            );
            this.key = key;
          }
          Object.assign(this.clip.style, {
            display: "block",
            top: `${place.clip.top}px`,
            height: `${place.clip.height}px`,
          });
          Object.assign(this.group.style, {
            left: `${place.left}px`,
            top: `${place.top}px`,
          });
        },
      });
    }

    destroy() {
      this.view.scrollDOM.removeEventListener("scroll", this.onScroll);
      this.clip.remove();
    }
  },
);

/** An item of a change's menu, and what it does to the change with the given key. */
interface MenuItem {
  label: string;
  run: (view: EditorView, key: string) => void;
}

/**
 * The items of a change's menu, named as VS Code names them: Stage Change and Revert Change in the
 * Unstaged view, and Unstage Change in the Staged view, where a change is unstaged before it can
 * be reverted.
 */
function menuItems(state: EditorState): MenuItem[] {
  if (state.facet(changeAction) === "unstage")
    return [
      { label: "Unstage Change", run: (view, key) => applyChange(view, key) },
    ];
  const items: MenuItem[] = [
    { label: "Stage Change", run: (view, key) => applyChange(view, key) },
  ];
  if (canRevert(state))
    items.push({ label: "Revert Change", run: revertChange });
  return items;
}

/**
 * A change's menu, opened by right-clicking its buttons, at the pointer. It closes when the user
 * clicks elsewhere, presses Escape or Tab, scrolls, or the document or its changes change. The
 * arrow keys, Home and End move between its items.
 */
class ChangeMenu {
  menu: HTMLElement | null = null;

  constructor(readonly view: EditorView) {}

  update(update: ViewUpdate) {
    if (
      update.docChanged ||
      update.startState.field(model, false) !== update.state.field(model, false)
    )
      this.close(false);
  }

  open(event: MouseEvent, key: string) {
    this.close(false);
    const { view } = this;
    const { dom } = view;
    const doc = dom.ownerDocument;
    const menu = doc.createElement("div");
    menu.className = "sg-menu sg-change-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "Change");
    for (const { label, run } of menuItems(view.state)) {
      const item = menu.appendChild(doc.createElement("button"));
      item.type = "button";
      item.className = "sg-menu-item";
      item.setAttribute("role", "menuitem");
      item.tabIndex = -1;
      item.textContent = label;
      item.addEventListener("mousedown", (e) => e.preventDefault());
      item.addEventListener("click", () => {
        this.close(false);
        run(view, key);
        view.focus();
      });
    }
    // The menu is placed within the editor, at the pointer, and kept inside the editor's edges.
    // The pointer's position is divided by the editor's scale in case the page is zoomed.
    dom.appendChild(menu);
    const box = dom.getBoundingClientRect();
    const left = (event.clientX - box.left) / (view.scaleX || 1);
    const top = (event.clientY - box.top) / (view.scaleY || 1);
    const maxLeft = dom.clientWidth - menu.offsetWidth - 4;
    const maxTop = dom.clientHeight - menu.offsetHeight - 4;
    menu.style.left = `${Math.max(0, Math.min(left, maxLeft))}px`;
    menu.style.top = `${Math.max(0, Math.min(top, maxTop))}px`;
    this.menu = menu;
    doc.addEventListener("mousedown", this.onOutside, true);
    doc.addEventListener("keydown", this.onKey, true);
    view.scrollDOM.addEventListener("scroll", this.onScroll);
  }

  private readonly onOutside = (event: Event) => {
    if (!this.menu?.contains(event.target as Node)) this.close(false);
  };

  private readonly onKey = (event: KeyboardEvent) => {
    const { menu } = this;
    if (!menu) return;
    const items = [...menu.querySelectorAll<HTMLElement>(".sg-menu-item")];
    const index = items.indexOf(
      menu.ownerDocument.activeElement as HTMLElement,
    );
    const last = items.length - 1;
    let next: number;
    if (event.key === "ArrowDown")
      next = index < 0 ? 0 : (index + 1) % items.length;
    else if (event.key === "ArrowUp") next = index <= 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    // Enter and Space press the item that has the focus.
    else if ((event.key === "Enter" || event.key === " ") && index >= 0) return;
    else {
      if (event.key === "Escape" || event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        this.close(true);
      } else this.close(index >= 0);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    items[next]?.focus();
  };

  private readonly onScroll = () => this.close(false);

  /** Closes the menu, and gives the editor its focus back if `refocus`. */
  close(refocus: boolean) {
    const { menu } = this;
    if (!menu) return;
    menu.remove();
    this.menu = null;
    const doc = this.view.dom.ownerDocument;
    doc.removeEventListener("mousedown", this.onOutside, true);
    doc.removeEventListener("keydown", this.onKey, true);
    this.view.scrollDOM.removeEventListener("scroll", this.onScroll);
    if (refocus) this.view.focus();
  }

  destroy() {
    this.close(false);
  }
}

const changeMenu = ViewPlugin.fromClass(ChangeMenu);

/**
 * Shows the differences between the base and the document in place. With `stage`, the document
 * is the working file and the base the index, and each change has Stage and Stage and Go To
 * Next, which stage it, or the part of it the selection takes. A staged change is in the index,
 * so it is shown as plain text, as VS Code's diff view against the index shows it. With
 * `unstage`, the document is the index and the base `HEAD`, and the buttons unstage instead.
 * Right-clicking a change's buttons opens its menu, which in the Unstaged view also offers
 * Revert Change.
 */
export function changesView(
  setIndex: (lines: Text, changes: ChangeSet) => void,
  action: ChangeAction = "stage",
): Extension {
  return [
    model,
    onIndex.of(setIndex),
    changeAction.of(action),
    keepFrontMatterOpen.of(touchesFrontMatter),
    keepLineShown.of(touchesLine),
    gutterWidgetClass.of((_view, widget) =>
      widget instanceof RemovedLines ? removedGutterClass : null,
    ),
    baseLineNumbers.of((state) => {
      const base = state.field(bases);
      const blocks = shownChanges(state);
      if (!base || blocks.length === 0) return null;
      return {
        key: blocks,
        lines: base.index.lines,
        lineNumber: (docLine) => baseLineFor(blocks, docLine),
        widgetNumbers: (widget) =>
          widget instanceof RemovedLines
            ? Array.from(
                { length: widget.to - widget.from },
                (_, index) => widget.from + 1 + index,
              )
            : null,
      };
    }),
    // The buttons' column is the first of the gutters before the text, left of the line numbers,
    // where text never reaches.
    Prec.high(
      gutter({
        class: "sg-actions",
        markers: (view) => view.state.field(model)?.actions ?? RangeSet.empty,
        widgetMarker: (_view, widget) =>
          widget instanceof RemovedLines && widget.key !== null
            ? new ActionMarker(widget.key)
            : null,
        initialSpacer: () => new ActionSpacer(),
      }),
    ),
    stickyActions,
    changeMenu,
  ];
}
