import { syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  EditorState,
  type Extension,
  Facet,
  type Line,
  type Range,
  Prec,
  type SelectionRange,
  StateEffect,
  StateField,
  type Text,
  type Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import {
  type Command,
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  ViewPlugin,
  type WidgetType,
} from "@codemirror/view";
import type { SyntaxNode, Tree } from "@lezer/common";
import { frontMatterEnd } from "../markdown/parser.ts";
import type { Palette } from "../theme.ts";
import {
  DiagramWidget,
  diagramPlace,
  isDiagram,
  type Place,
  placeDiagrams,
  type Room,
  textSize,
} from "./diagram.ts";
import { isMathFence, MathWidget } from "./math.ts";
import type { Span } from "./pieces.ts";
import { revealed, touches } from "./reveal.ts";

/** A block that is drawn in place of its source: a diagram, or display math. */
export interface Drawn {
  kind: "diagram" | "math";
  /** The diagram's code, or the math's TeX. */
  source: string;
}

/**
 * A line that is left out of the view while the construct it belongs to doesn't show its source:
 * a line that holds nothing but syntax, or a line of a block that is drawn in its place.
 */
export interface HiddenLine {
  /** The start of the line. */
  from: number;
  /** The end of the line, before its line break. */
  to: number;
  /** The construct the line belongs to. */
  block: Span;
  /** What the line's block is drawn as, if it is drawn. */
  drawn?: Drawn;
}

/**
 * Reasons to keep a hidden line in view whatever the cursor does, such as a change on it that is
 * waiting to be reviewed. Each is given the line's number.
 */
export const keepLineShown =
  Facet.define<(state: EditorState, line: number) => boolean>();

/** Whether the text on a line before `at` is only indentation and quote marks. */
function bareBefore(line: Line, at: number): boolean {
  return /^[\s>]*$/.test(line.text.slice(0, at - line.from));
}

/** Whether the text on a line after `at` is only white space. */
function bareAfter(line: Line, at: number): boolean {
  return /^\s*$/.test(line.text.slice(at - line.from));
}

function fenceLines(node: SyntaxNode, doc: Text, out: HiddenLine[]) {
  const block = { from: node.from, to: node.to };
  const open = node.firstChild;
  const close = node.lastChild;
  if (open?.name !== "CodeMark") return;
  const first = doc.lineAt(open.from);
  const last = close && close !== open ? doc.lineAt(close.from) : null;
  const closed =
    close?.name === "CodeMark" &&
    last !== null &&
    last.number > first.number &&
    bareBefore(last, close.from) &&
    bareAfter(last, close.to);
  // An opening fence that names a language keeps its row, which shows the language. One that
  // names none is as empty as the closing fence, but is kept when the block has no code, so that
  // an empty block still takes up a row.
  const end = closed ? last.number : doc.lineAt(node.to).number + 1;
  if (
    !node.getChild("CodeInfo") &&
    end > first.number + 1 &&
    bareBefore(first, open.from) &&
    bareAfter(first, open.to)
  )
    out.push({ from: first.from, to: first.to, block });
  if (closed) out.push({ from: last.from, to: last.to, block });
}

function underline(node: SyntaxNode, doc: Text, out: HiddenLine[]) {
  const mark = node.lastChild;
  if (mark?.name !== "HeaderMark") return;
  const line = doc.lineAt(mark.from);
  if (line.from <= node.from) return;
  if (bareBefore(line, mark.from) && bareAfter(line, mark.to))
    out.push({
      from: line.from,
      to: line.to,
      block: { from: node.from, to: node.to },
    });
}

/**
 * A fenced quote's `>>>` lines. Each is a construct of its own, as it is when the quote's syntax
 * is revealed, so it comes back only when the cursor is on it: a quote can run for pages, and
 * entering it shouldn't move lines that may be far from the cursor. The opening fence is hidden
 * like a code fence that names no language, since it can't carry anything else, but is kept
 * when the quote is empty, so that the quote takes up a row, and when the quote is never closed,
 * so that the fence the user has just typed stays in view and shows why the rest of the document
 * is quoted.
 */
function quoteFences(node: SyntaxNode, doc: Text, out: HiddenLine[]) {
  const open = node.firstChild;
  const close = node.lastChild;
  if (open?.name !== "QuoteFence" || close?.name !== "QuoteFence") return;
  if (close === open) return;
  const fence = (mark: SyntaxNode, line: Line) => {
    if (bareBefore(line, mark.from) && bareAfter(line, mark.to))
      out.push({
        from: line.from,
        to: line.to,
        block: { from: mark.from, to: mark.to },
      });
  };
  const first = doc.lineAt(open.from);
  const last = doc.lineAt(close.from);
  if (last.number > first.number + 1) fence(open, first);
  fence(close, last);
}

/**
 * The text of the lines between `first` and `last`, each without more of its indentation than
 * the opening delimiter has, as CommonMark says of a fenced block's code.
 */
function between(doc: Text, first: Line, last: Line, open: number): string {
  const indent = open - first.from;
  const code: string[] = [];
  for (let n = first.number + 1; n < last.number; n++) {
    const text = doc.line(n).text;
    const spaces = (/^ */.exec(text) as RegExpExecArray)[0].length;
    code.push(text.slice(Math.min(indent, spaces)));
  }
  return code.join("\n");
}

/** Every line of a block that is drawn, from its first line to its last, as drawn. */
function drawnLines(
  node: SyntaxNode,
  doc: Text,
  first: Line,
  last: Line,
  drawn: Drawn,
  out: HiddenLine[],
) {
  const block = { from: node.from, to: node.to };
  for (let n = first.number; n <= last.number; n++) {
    const line = doc.line(n);
    out.push({ from: line.from, to: line.to, block, drawn });
  }
}

/**
 * The lines of a fenced block that is drawn: a closed block of Mermaid code, drawn as a diagram,
 * or of math, typeset as display math, at the top level of the document. A block in a list item
 * or quote is shown as code, since its lines carry the item's indentation or the quote's marks.
 * Returns false, and finds nothing, for any other block.
 */
function drawnFence(node: SyntaxNode, doc: Text, out: HiddenLine[]): boolean {
  const info = node.getChild("CodeInfo");
  const open = node.firstChild;
  const close = node.lastChild;
  if (
    node.parent?.name !== "Document" ||
    !info ||
    open?.name !== "CodeMark" ||
    close?.name !== "CodeMark" ||
    close === open
  )
    return false;
  const language = doc.sliceString(info.from, info.to);
  const kind = isDiagram(language)
    ? "diagram"
    : isMathFence(language)
      ? "math"
      : null;
  if (!kind) return false;
  const first = doc.lineAt(open.from);
  const last = doc.lineAt(close.from);
  if (last.number < first.number + 2 || !bareAfter(last, close.to))
    return false;
  const source = between(doc, first, last, open.from);
  drawnLines(node, doc, first, last, { kind, source }, out);
  return true;
}

/**
 * The lines of a block of display math at the top level of the document, which is typeset in
 * their place, once it is closed and has TeX in it. A block in a list item or quote is shown as
 * source, as a fenced block there is.
 */
function mathLines(node: SyntaxNode, doc: Text, out: HiddenLine[]) {
  const open = node.firstChild;
  const close = node.lastChild;
  if (
    node.parent?.name !== "Document" ||
    open?.name !== "MathMark" ||
    close?.name !== "MathMark" ||
    close === open
  )
    return;
  const first = doc.lineAt(open.from);
  const last = doc.lineAt(close.from);
  const source =
    first.number === last.number
      ? doc.sliceString(open.to, close.from)
      : between(doc, first, last, open.from);
  if (!source.trim()) return;
  drawnLines(node, doc, first, last, { kind: "math", source }, out);
}

/** Blocks that can't hold a fenced block or a setext heading. */
const leaves =
  /^(Paragraph|ATXHeading\d|Table|CodeBlock|HTMLBlock|CommentBlock|ProcessingInstructionBlock|LinkReference|HorizontalRule)$/;

/**
 * The lines in a document that can be left out of the view: the lines that hold nothing but
 * syntax, which are the closing fence of a fenced block, its opening fence when that names no
 * language, the underline of a setext heading, and the `>>>` lines of a fenced quote; and every
 * line of a block that is drawn as a diagram or typeset as display math. They are in the order
 * they appear in the document.
 */
export function hideableLinesIn(doc: Text, tree: Tree): HiddenLine[] {
  const out: HiddenLine[] = [];
  const frontMatterTo = frontMatterEnd(doc);
  tree.iterate({
    enter(node) {
      if (node.name === "Document") return;
      if (node.from < frontMatterTo) return false;
      if (node.name === "FencedQuote") {
        // A fenced quote holds blocks, which can have lines of syntax of their own.
        quoteFences(node.node, doc, out);
        return;
      }
      if (node.name === "FencedCode") {
        if (!drawnFence(node.node, doc, out)) fenceLines(node.node, doc, out);
      } else if (node.name === "MathBlock") mathLines(node.node, doc, out);
      else if (/^SetextHeading\d$/.test(node.name))
        underline(node.node, doc, out);
      else return !leaves.test(node.name);
      return false;
    },
  });
  // A fenced quote's closing fence is found before the lines inside the quote.
  return out.sort((a, b) => a.from - b.from);
}

interface Hidden {
  doc: Text;
  tree: Tree;
  /** Every line in the document that can be hidden. */
  candidates: readonly HiddenLine[];
  /** The lines left out of the view. */
  lines: readonly HiddenLine[];
  /** The last lines of the drawn blocks whose source is shown, after which they are drawn. */
  shown: readonly HiddenLine[];
  /**
   * For each drawn block whose source is shown, where it is drawn beside its source, or null when
   * it is drawn below. Only a diagram is drawn beside its source.
   */
  places: readonly (Place | null)[];
  /** The room to the right of the editor's lines, or null before it is measured. */
  room: Room | null;
  palette: Palette;
  decorations: DecorationSet;
}

/** Gives the room to the right of the start of the editor's lines, as measured. */
export const setRoom = StateEffect.define<Room>();

function sameRoom(a: Room | null, b: Room | null): boolean {
  return (
    a === b ||
    (a !== null && b !== null && a.column === b.column && a.view === b.view)
  );
}

function samePlace(a: Place | null, b: Place | null | undefined): boolean {
  return a === b || (!!a && !!b && a.left === b.left && a.width === b.width);
}

function hiddenOf(
  state: EditorState,
  candidates: readonly HiddenLine[],
): HiddenLine[] {
  const { spans } = state.field(revealed);
  const keep = state.facet(keepLineShown);
  const shown = (line: HiddenLine) =>
    touches(spans, line.block.from, line.block.to) ||
    keep.some((reason) => reason(state, state.doc.lineAt(line.from).number));
  // A block is drawn in place of all of its lines or none of them.
  const drawings = new Set<number>();
  for (const line of candidates)
    if (line.drawn !== undefined && shown(line)) drawings.add(line.block.from);
  return candidates.filter((line) =>
    line.drawn === undefined ? !shown(line) : !drawings.has(line.block.from),
  );
}

/** The last line of each drawn block whose lines aren't hidden. */
function shownDrawings(
  candidates: readonly HiddenLine[],
  lines: readonly HiddenLine[],
): HiddenLine[] {
  const hidden = new Set(lines);
  return candidates.filter(
    (line, i) =>
      line.drawn !== undefined &&
      !hidden.has(line) &&
      candidates[i + 1]?.block.from !== line.block.from,
  );
}

function sameLines(a: readonly HiddenLine[], b: readonly HiddenLine[]) {
  return (
    a.length === b.length &&
    a.every(
      (line, i) =>
        line.from === b[i]?.from &&
        line.to === b[i]?.to &&
        sameDrawn(line.drawn, b[i]?.drawn),
    )
  );
}

function sameDrawn(a: Drawn | undefined, b: Drawn | undefined): boolean {
  return a?.kind === b?.kind && a?.source === b?.source;
}

/** The widget a block is drawn as, beside its source where `place` says. */
function drawing(
  drawn: Drawn,
  palette: Palette,
  place: Place | null = null,
): WidgetType {
  return drawn.kind === "diagram"
    ? new DiagramWidget(drawn.source, palette, place)
    : new MathWidget(drawn.source);
}

/**
 * Where each shown diagram is drawn beside its source, as `diagramPlace` gives it. Display math
 * is always drawn below its source.
 */
function placesOf(
  doc: Text,
  shown: readonly HiddenLine[],
  room: Room | null,
): (Place | null)[] {
  return shown.map((line) => {
    if (line.drawn?.kind !== "diagram") return null;
    const texts: string[] = [];
    const last = doc.lineAt(line.from).number;
    for (let n = doc.lineAt(line.block.from).number; n <= last; n++)
      texts.push(doc.line(n).text);
    return diagramPlace(texts, room);
  });
}

/**
 * Leaves the hidden lines out of the view, drawing each drawn block in place of its lines, and
 * draws a block whose source is shown beside its source, where `places` says, or below it.
 */
function decorate(
  doc: Text,
  lines: readonly HiddenLine[],
  shown: readonly HiddenLine[],
  places: readonly (Place | null)[],
  palette: Palette,
): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as HiddenLine;
    if (line.drawn === undefined) {
      ranges.push(
        Decoration.replace({ block: true }).range(line.from, line.to),
      );
      continue;
    }
    let last = line;
    while (lines[i + 1]?.block.from === line.block.from)
      last = lines[++i] as HiddenLine;
    const widget = drawing(line.drawn, palette);
    ranges.push(
      Decoration.replace({ block: true, widget }).range(line.from, last.to),
    );
  }
  shown.forEach((line, i) => {
    const place = places[i] ?? null;
    const widget = drawing(line.drawn as Drawn, palette, place);
    ranges.push(
      Decoration.widget({ block: true, side: 1, widget }).range(line.to),
    );
    if (!place) return;
    // The source's lines end where the diagram starts, and wrap there.
    const narrow = Decoration.line({
      class: "sg-diagram-source",
      attributes: { style: `margin-right: calc(100% - ${place.left}em)` },
    });
    for (let at = line.block.from; at <= line.from; at = doc.lineAt(at).to + 1)
      ranges.push(narrow.range(doc.lineAt(at).from));
  });
  return Decoration.set(ranges, true);
}

function hide(
  state: EditorState,
  room: Room | null,
  previous?: Hidden,
): Hidden {
  const { doc } = state;
  const tree = syntaxTree(state);
  const palette: Palette = state.facet(EditorView.darkTheme) ? "dark" : "light";
  const candidates =
    previous?.doc === doc && previous.tree === tree
      ? previous.candidates
      : hideableLinesIn(doc, tree);
  const lines = hiddenOf(state, candidates);
  const shown = shownDrawings(candidates, lines);
  const places = placesOf(doc, shown, room);
  if (
    previous &&
    previous.palette === palette &&
    sameLines(previous.lines, lines) &&
    sameLines(previous.shown, shown) &&
    places.every((place, i) => samePlace(place, previous.places[i]))
  )
    return previous.candidates === candidates && sameRoom(previous.room, room)
      ? previous
      : { ...previous, doc, tree, candidates, lines, shown, room };
  return {
    doc,
    tree,
    candidates,
    lines,
    shown,
    places,
    room,
    palette,
    decorations: decorate(doc, lines, shown, places, palette),
  };
}

/**
 * The lines left out of the view, and the diagrams and display math drawn. Leaving out a line
 * changes the view's height, and so does drawing a block, so the decorations have to come from
 * the state and not from a view plugin. Whether a diagram is drawn beside its source depends on
 * the room to the right of the editor's lines, which a view plugin measures and gives the state.
 */
const hidden = StateField.define<Hidden>({
  create: (state) => hide(state, null),
  update: (value, tr) => {
    let room = value.room;
    for (const effect of tr.effects)
      if (effect.is(setRoom)) room = effect.value;
    return hide(tr.state, room, value);
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => value.decorations),
});

const measuring = {};

/**
 * The room to the right of the start of the editor's lines, in ems of the text's size, or null
 * when the editor isn't laid out.
 */
function measureRoom(view: EditorView): Room | null {
  const lines = view.contentDOM.getBoundingClientRect();
  if (lines.width <= 0) return null;
  const size = textSize(view) * view.scaleX;
  const em = (px: number) => Math.round(((px - lines.left) / size) * 10) / 10;
  const column = em(lines.right);
  // The scroller's padding on the right keeps the text clear of the minimap, and its client
  // width leaves out the scroll bar.
  const scroller = view.scrollDOM;
  const padding = Number.parseFloat(
    view.dom.ownerDocument.defaultView?.getComputedStyle(scroller)
      .paddingRight ?? "",
  );
  const right =
    scroller.getBoundingClientRect().left +
    (scroller.clientLeft + scroller.clientWidth - (padding || 0)) * view.scaleX;
  return { column, view: Math.max(column, em(right)) };
}

/**
 * Measures the room to the right of the editor's lines whenever the editor's geometry changes,
 * gives it to the state when it has changed, and places the diagrams drawn beside their source.
 */
const lineRoom = ViewPlugin.define((view) => {
  let destroyed = false;
  const measure = () =>
    view.requestMeasure<Room | null>({
      key: measuring,
      read: measureRoom,
      write: (room, view) => {
        if (room === null || sameRoom(room, view.state.field(hidden).room))
          return;
        // A measurement can't update the state, so the room is given just after it.
        queueMicrotask(() => {
          if (!destroyed && !sameRoom(view.state.field(hidden).room, room))
            view.dispatch({ effects: setRoom.of(room) });
        });
      },
    });
  measure();
  return {
    update(update) {
      if (update.geometryChanged) measure();
      if (update.geometryChanged || update.docChanged || update.viewportChanged)
        placeDiagrams(update.view);
    },
    destroy() {
      destroyed = true;
    },
  };
});

/** The room to the right of the start of the editor's lines, or null before it is measured. */
export function measuredRoom(state: EditorState): Room | null {
  return state.field(hidden, false)?.room ?? null;
}

/** The lines left out of the view. */
export function hiddenLines(state: EditorState): readonly HiddenLine[] {
  return state.field(hidden, false)?.lines ?? [];
}

/**
 * Where the cursor goes when it moves onto a hidden line: the end of the line's syntax when it
 * comes from below, and the start when it comes from above. Both are in the line's construct, so
 * the cursor there shows the line in either reveal scope.
 */
function entryPoint(line: HiddenLine, fromBelow: boolean): number {
  return fromBelow
    ? Math.min(line.to, line.block.to)
    : Math.max(line.from, line.block.from);
}

/**
 * Where a vertical move from `range` should stop instead of `moved`, where it would otherwise
 * go: on the nearest hidden line it would pass, with the goal column it had, so that the next
 * move goes on from the column it started at. Null if it passes no hidden line.
 */
export function stopOnHidden(
  state: EditorState,
  range: SelectionRange,
  moved: SelectionRange,
  forward: boolean,
  extend: boolean,
): SelectionRange | null {
  const { doc } = state;
  const start = doc.lineAt(range.head).number;
  const end = doc.lineAt(moved.head).number;
  const passed = hiddenLines(state).filter((line) => {
    const number = doc.lineAt(line.from).number;
    return forward
      ? number > start && number < end
      : number < start && number > end;
  });
  const line = forward ? passed[0] : passed[passed.length - 1];
  if (!line) return null;
  const at = entryPoint(line, !forward);
  return extend
    ? EditorSelection.range(range.anchor, at, moved.goalColumn)
    : EditorSelection.cursor(at, 0, undefined, moved.goalColumn);
}

/**
 * Up or Down, with `extend` set by Shift, stopping on a hidden line instead of passing it. The
 * view has no row for a hidden line, so CodeMirror's own commands would go to the row past it;
 * this one declines, leaving them to act, unless the move passes a hidden line.
 */
function verticalMove(forward: boolean, extend: boolean): Command {
  return (view) => {
    const { state } = view;
    if (!hiddenLines(state).length) return false;
    let stopped = false;
    const ranges = state.selection.ranges.map((range) => {
      if (!extend && !range.empty)
        return EditorSelection.cursor(forward ? range.to : range.from);
      const moved = view.moveVertically(range, forward);
      const stop = stopOnHidden(state, range, moved, forward, extend);
      if (stop) stopped = true;
      if (extend)
        return (
          stop ??
          EditorSelection.range(range.anchor, moved.head, moved.goalColumn)
        );
      return stop ?? moved;
    });
    if (!stopped) return false;
    view.dispatch({
      selection: EditorSelection.create(ranges, state.selection.mainIndex),
      scrollIntoView: true,
      userEvent: "select",
    });
    return true;
  };
}

/**
 * Whether a line, from `from` to `to`, is still a line of its own with its text unchanged, and,
 * when lines are being moved, whether no line moves past it.
 */
function survives(tr: Transaction, from: number, to: number): boolean {
  const moving = tr.isUserEvent("move");
  let touched = false;
  tr.changes.iterChangedRanges((fromA, toA) => {
    if (moving ? fromA <= to && toA >= from : fromA < to && toA > from)
      touched = true;
  });
  if (touched) return false;
  const start = tr.changes.mapPos(from, 1);
  const end = tr.changes.mapPos(to, -1);
  const line = tr.newDoc.lineAt(start);
  return line.from === start && line.to === end;
}

/**
 * Keeps edits from changing a line the user can't see. An edit that would change a hidden line
 * of syntax, join it to another line, as Backspace at the start of the line below a closing
 * fence would, or move a line past it, isn't made: the cursor moves onto the hidden line
 * instead, where Up or Down would put it, which shows it, and the same key then acts in view.
 * Replace All is left alone, since it changes every match, wherever it is.
 */
const guard = EditorState.transactionFilter.of(
  (tr): Transaction | TransactionSpec => {
    if (
      !tr.docChanged ||
      tr.isUserEvent("input.replace.all") ||
      !(
        tr.isUserEvent("input") ||
        tr.isUserEvent("delete") ||
        tr.isUserEvent("move")
      )
    )
      return tr;
    const line = hiddenLines(tr.startState).find(
      (line) => !survives(tr, line.from, line.to),
    );
    if (!line) return tr;
    const head = tr.startState.selection.main.head;
    return {
      selection: { anchor: entryPoint(line, head > line.to) },
      scrollIntoView: true,
      userEvent: "select",
    };
  },
);

/**
 * Leaves lines that hold nothing but syntax out of the view, so that they take up no room,
 * until the construct they belong to shows its source, and draws diagrams and display math in
 * place of their source in the same way. A hidden line has no row, and so no number in the
 * gutter. Up and Down stop on a hidden line rather than pass it.
 */
export function syntaxLines(): Extension {
  return [
    hidden,
    lineRoom,
    guard,
    Prec.high(
      keymap.of([
        {
          key: "ArrowUp",
          run: verticalMove(false, false),
          shift: verticalMove(false, true),
        },
        {
          key: "ArrowDown",
          run: verticalMove(true, false),
          shift: verticalMove(true, true),
        },
      ]),
    ),
  ];
}
