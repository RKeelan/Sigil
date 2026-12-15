import { indentUnit, syntaxTree } from "@codemirror/language";
import {
  type ChangeSpec,
  EditorSelection,
  type EditorState,
  type Line,
  type SelectionRange,
  type StateCommand,
  type Transaction,
} from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { frontMatterEnd } from "../markdown/parser.ts";
import {
  columnAt,
  type Item,
  itemInfo,
  lineEndNode,
  linePrefix,
  markerItem,
  type Prefix,
} from "../markdown/structure.ts";

/**
 * What indents and outdents as a whole: a list item, with everything in it, or a block that is
 * a child of the document, a quote or a list item.
 */
interface Unit {
  node: SyntaxNode;
  /** The item, when the unit is a list item. */
  item: Item | null;
}

/** A line to indent or outdent by one indent unit, and whether it is code in a fenced block. */
interface LineTarget {
  line: Line;
  code: boolean;
}

/** A unit at a cursor, with the line to indent or outdent instead when the unit can't move. */
interface UnitTarget {
  unit: Unit;
  line: LineTarget | null;
}

/** What a command moves: units at cursors, and lines. */
interface Targets {
  units: UnitTarget[];
  lines: LineTarget[];
}

/** What moving units comes to. */
interface Shifted {
  changes: ChangeSpec[];
  /** The nodes that move, with every line in them. */
  moved: SyntaxNode[];
  /** The lines of units that can't move. */
  unmoved: LineTarget[];
}

/** The nodes that hold blocks. */
const containers = /^(Document|Blockquote|FencedQuote|ListItem)$/;

/** The marks among a container's children, which aren't blocks. */
const marks = /Mark$|^(QuoteFence|Task)$/;

/** Blocks whose lines between their fences are code, which indents a line at a time. */
const fenced = /^(FencedCode|MathBlock)$/;

/** The whitespace a line has where an item's own indentation goes: after any outer quote marks. */
function indentAt(prefix: Prefix, line: Line, outerQuotes: number): number {
  let at = line.from;
  let seen = 0;
  for (const token of prefix.tokens) {
    if (token.type !== "quote" || seen >= outerQuotes) continue;
    seen++;
    at = token.to;
  }
  return at;
}

/** How many of the containers around a node are quotes written with `>`. */
function quotesAround(node: SyntaxNode): number {
  let count = 0;
  for (let parent = node.parent; parent; parent = parent.parent)
    if (parent.name === "Blockquote") count++;
  return count;
}

/** The lines of a unit, its first line first. */
function unitLines(state: EditorState, node: SyntaxNode): Line[] {
  const lines: Line[] = [];
  const last = state.doc.lineAt(node.to).number;
  for (let n = state.doc.lineAt(node.from).number; n <= last; n++)
    lines.push(state.doc.line(n));
  return lines;
}

/** Moves a unit, with everything in it, `columns` to the right. */
function shiftRight(
  state: EditorState,
  tree: Tree,
  unit: Unit,
  columns: number,
): ChangeSpec[] {
  const changes: ChangeSpec[] = [];
  const quotes = quotesAround(unit.node);
  const insert = " ".repeat(columns);
  for (const line of unitLines(state, unit.node)) {
    if (unit.item && line.from === unit.item.line) {
      changes.push({ from: unit.item.markFrom, insert });
      continue;
    }
    const from = indentAt(linePrefix(state.doc, tree, line), line, quotes);
    if (line.text.slice(from - line.from).trim())
      changes.push({ from, insert });
  }
  return changes;
}

/** Moves a unit, with everything in it, up to `columns` to the left. */
function shiftLeft(
  state: EditorState,
  tree: Tree,
  unit: Unit,
  columns: number,
): ChangeSpec[] {
  const changes: ChangeSpec[] = [];
  const quotes = quotesAround(unit.node);
  for (const line of unitLines(state, unit.node)) {
    const from = indentAt(linePrefix(state.doc, tree, line), line, quotes);
    if (!line.text.slice(from - line.from).trim()) continue;
    let to = from;
    const start = columnAt(line.text, from - line.from);
    while (
      to < line.to &&
      /[ \t]/.test(line.text[to - line.from] as string) &&
      columnAt(line.text, to + 1 - line.from) - start <= columns
    )
      to++;
    if (unit.item && line.from === unit.item.line)
      to = Math.min(to, unit.item.markFrom);
    if (to > from) changes.push({ from, to });
  }
  return changes;
}

/** The column a block starts at. An indented code block starts where its indentation does. */
function blockColumn(state: EditorState, tree: Tree, node: SyntaxNode): number {
  const line = state.doc.lineAt(node.from);
  const from =
    node.name === "CodeBlock"
      ? linePrefix(state.doc, tree, line).contentFrom
      : node.from;
  return columnAt(line.text, from - line.from);
}

/** The block before one in its container, leaving out the container's marks. */
function blockBefore(node: SyntaxNode): SyntaxNode | null {
  let before = node.prevSibling;
  while (before && marks.test(before.name)) before = before.prevSibling;
  return before;
}

/** The item before one in its list. Inside a quote, the lines' `>` marks sit between items. */
function itemAbove(item: Item): SyntaxNode | null {
  let node = item.node.prevSibling;
  while (node && node.name !== "ListItem") node = node.prevSibling;
  return node;
}

function parentItem(state: EditorState, item: Item): Item | null {
  const parent = item.node.parent?.parent;
  return parent?.name === "ListItem" ? itemInfo(parent, state.doc) : null;
}

/**
 * How far to move a unit right, and the node that moves: an item nests under the item above it,
 * at that item's content column, and a block moves into the last item of a list just before it.
 * The first item of a list, with no item above it, moves its whole list. A unit after one that
 * has moved moves as far, so that units moved together keep their places relative to one
 * another.
 */
function indentation(
  state: EditorState,
  tree: Tree,
  unit: Unit,
  moved: Map<number, number>,
): { node: SyntaxNode; columns: number } | null {
  let { node } = unit;
  if (unit.item) {
    const above = itemAbove(unit.item);
    if (above) {
      const sibling = itemInfo(above, state.doc);
      const columns =
        moved.get(above.from) ??
        (sibling ? sibling.column - unit.item.markColumn : 0);
      return { node, columns };
    }
    node = node.parent as SyntaxNode;
  }
  const before = blockBefore(node);
  if (!before) return null;
  const prior = moved.get(before.from);
  if (prior !== undefined) return { node, columns: prior };
  if (!/List$/.test(before.name)) return null;
  let last = before.lastChild;
  while (last && last.name !== "ListItem") last = last.prevSibling;
  const item = last && itemInfo(last, state.doc);
  if (!item) return null;
  return { node, columns: item.column - blockColumn(state, tree, node) };
}

/**
 * How far to move a unit left: an item moves out to where the item it is nested in starts, and
 * a later block of an item moves out to where the item starts.
 */
function outdentation(state: EditorState, tree: Tree, unit: Unit): number {
  if (unit.item) {
    const parent = parentItem(state, unit.item);
    return parent ? unit.item.markColumn - parent.markColumn : 0;
  }
  const container = unit.node.parent;
  if (container?.name !== "ListItem") return 0;
  const item = itemInfo(container, state.doc);
  return item ? blockColumn(state, tree, unit.node) - item.markColumn : 0;
}

/**
 * Moves units in a level, returning the changes, the nodes that move, and the fallback lines of
 * units that can't move.
 */
function indentUnits(
  state: EditorState,
  tree: Tree,
  targets: UnitTarget[],
): Shifted {
  const shifted: Shifted = { changes: [], moved: [], unmoved: [] };
  const moved = new Map<number, number>();
  let coveredTo = -1;
  for (const { unit, line } of targets) {
    if (unit.node.from <= coveredTo) continue;
    const move = indentation(state, tree, unit, moved);
    if (!move || move.columns <= 0) {
      if (line) shifted.unmoved.push(line);
      continue;
    }
    moved.set(move.node.from, move.columns);
    if (move.node !== unit.node) moved.set(unit.node.from, move.columns);
    coveredTo = move.node.to;
    const node = move.node;
    shifted.moved.push(node);
    shifted.changes.push(
      ...shiftRight(
        state,
        tree,
        node === unit.node ? unit : { node, item: null },
        move.columns,
      ),
    );
  }
  return shifted;
}

/** Moves units out a level, as `indentUnits` moves them in. */
function outdentUnits(
  state: EditorState,
  tree: Tree,
  targets: UnitTarget[],
): Shifted {
  const shifted: Shifted = { changes: [], moved: [], unmoved: [] };
  let coveredTo = -1;
  for (const { unit, line } of targets) {
    if (unit.node.from <= coveredTo) continue;
    const columns = outdentation(state, tree, unit);
    if (columns <= 0) {
      if (line) shifted.unmoved.push(line);
      continue;
    }
    coveredTo = unit.node.to;
    shifted.moved.push(unit.node);
    shifted.changes.push(...shiftLeft(state, tree, unit, columns));
  }
  return shifted;
}

/** Moves list items out a level, as Enter does to an empty nested item. */
export function outdentItems(
  state: EditorState,
  tree: Tree,
  items: Item[],
): ChangeSpec[] {
  return outdentUnits(
    state,
    tree,
    items.map((item) => ({ unit: { node: item.node, item }, line: null })),
  ).changes;
}

/**
 * Where a line's indentation is put in or taken out, when the line has text: after its quote
 * marks, and in code, after the indentation of the items the code is in too.
 */
function lineStart(
  state: EditorState,
  tree: Tree,
  { line, code }: LineTarget,
): number | null {
  const prefix = linePrefix(state.doc, tree, line);
  let from = line.from;
  if (code) from = prefix.contentFrom;
  else
    for (const token of prefix.tokens)
      if (token.type === "quote") from = token.to;
  return line.text.slice(from - line.from).trim() ? from : null;
}

function indentLines(
  state: EditorState,
  tree: Tree,
  lines: LineTarget[],
): ChangeSpec[] {
  const insert = state.facet(indentUnit);
  const changes: ChangeSpec[] = [];
  for (const target of lines) {
    const from = lineStart(state, tree, target);
    if (from !== null) changes.push({ from, insert });
  }
  return changes;
}

/** Takes up to one indent unit of whitespace from the start of each line. */
function outdentLines(
  state: EditorState,
  tree: Tree,
  lines: LineTarget[],
): ChangeSpec[] {
  const unit = state.facet(indentUnit);
  const width = columnAt(unit, unit.length);
  const changes: ChangeSpec[] = [];
  for (const target of lines) {
    const from = lineStart(state, tree, target);
    if (from === null) continue;
    const { text, from: lineFrom } = target.line;
    const start = columnAt(text, from - lineFrom);
    let to = from;
    while (
      /[ \t]/.test(text[to - lineFrom] ?? "") &&
      columnAt(text, to + 1 - lineFrom) - start <= width
    )
      to++;
    if (to > from) changes.push({ from, to });
  }
  return changes;
}

/** The numbers of the first and last lines a range touches. */
function lineSpan(state: EditorState, range: SelectionRange): [number, number] {
  const first = state.doc.lineAt(range.from);
  const end = state.doc.lineAt(range.to);
  // A selection that ends at the start of a line doesn't take that line in.
  const last =
    !range.empty && end.from === range.to && end.number > first.number
      ? end.number - 1
      : end.number;
  return [first.number, last];
}

/** Whether a range is all between the fences of one fenced block, or one block of display math. */
function inCode(state: EditorState, range: SelectionRange): boolean {
  const { doc } = state;
  let block: SyntaxNode | null = syntaxTree(state).resolveInner(range.from, 1);
  while (block && !fenced.test(block.name)) block = block.parent;
  if (!block) return false;
  const open = doc.lineAt(block.from);
  const close = block.lastChild;
  const closed =
    close !== null && marks.test(close.name) && close.from > open.to;
  const first = open.number + 1;
  const last = doc.lineAt(block.to).number - (closed ? 1 : 0);
  const [from, to] = lineSpan(state, range);
  return from >= first && to <= last;
}

/**
 * The innermost unit on a line: the item whose marker is last on it, or the block it is in. An
 * item's first block, and a line that continues it, stand for the item, and a quote's first
 * block for the quote.
 */
function unitOn(state: EditorState, tree: Tree, line: Line): Unit | null {
  if (line.to <= frontMatterEnd(state.doc) || !line.text.trim()) return null;
  const item = markerItem(linePrefix(state.doc, tree, line));
  if (item) return { node: item.node, item };
  let node = lineEndNode(tree, line);
  for (;;) {
    while (node.parent && !containers.test(node.parent.name))
      node = node.parent;
    if (marks.test(node.name)) return null;
    if (
      !node.parent ||
      !/^(Blockquote|FencedQuote)$/.test(node.parent.name) ||
      blockBefore(node)
    )
      break;
    node = node.parent;
  }
  const container = node.parent;
  if (!container) return null;
  if (container.name === "ListItem") {
    const item = itemInfo(container, state.doc);
    if (item && state.doc.lineAt(node.from).from === item.line)
      return { node: container, item };
  }
  return { node, item: null };
}

function spansLines(state: EditorState, range: SelectionRange): boolean {
  return (
    state.doc.lineAt(range.from).number !== state.doc.lineAt(range.to).number
  );
}

/**
 * What a range indents or outdents. A selection across lines, and a cursor in code, take the
 * lines they touch; a cursor anywhere else takes the innermost unit on its line, or its line
 * when the unit can't move.
 */
function targetsOf(
  state: EditorState,
  tree: Tree,
  range: SelectionRange,
  into: Targets,
): void {
  const code = inCode(state, range);
  if (code || spansLines(state, range)) {
    const [first, last] = lineSpan(state, range);
    for (let n = first; n <= last; n++)
      into.lines.push({ line: state.doc.line(n), code });
    return;
  }
  const line = state.doc.lineAt(range.head);
  const unit = unitOn(state, tree, line);
  if (unit) into.units.push({ unit, line: { line, code: false } });
  else into.lines.push({ line, code: false });
}

/** Lines that aren't inside a node that moves, which moves them already, without repeats. */
function looseLines(lines: LineTarget[], moved: SyntaxNode[]): LineTarget[] {
  const seen = new Set<number>();
  return lines.filter(({ line }) => {
    if (seen.has(line.number)) return false;
    seen.add(line.number);
    return !moved.some(
      (node) => node.from <= line.from && line.from <= node.to,
    );
  });
}

function shift(
  state: EditorState,
  targets: Targets,
  direction: "indent" | "outdent",
): Transaction {
  const tree = syntaxTree(state);
  const units = targets.units.sort(
    (a, b) => a.unit.node.from - b.unit.node.from,
  );
  const shifted =
    direction === "indent"
      ? indentUnits(state, tree, units)
      : outdentUnits(state, tree, units);
  const lines = looseLines(
    [...targets.lines, ...shifted.unmoved],
    shifted.moved,
  );
  const changes = state.changes([
    ...shifted.changes,
    ...(direction === "indent"
      ? indentLines(state, tree, lines)
      : outdentLines(state, tree, lines)),
  ]);
  return state.update({
    changes,
    // A cursor where text is put in moves with the text after it.
    selection: state.selection.map(changes, 1),
    scrollIntoView: true,
    userEvent: direction === "indent" ? "input.indent" : "delete.dedent",
  });
}

function command(direction: "indent" | "outdent"): StateCommand {
  return ({ state, dispatch }) => {
    if (state.readOnly) return false;
    const tree = syntaxTree(state);
    const targets: Targets = { units: [], lines: [] };
    for (const range of state.selection.ranges)
      targetsOf(state, tree, range, targets);
    const tr = shift(state, targets, direction);
    if (!tr.changes.empty) dispatch(tr);
    return true;
  };
}

/**
 * Indent (Ctrl+]) indents every line a selection touches by one indent unit. At a cursor, it
 * nests a list item under the item above it and moves a block into the last item of a list just
 * before it; where neither applies, or in code, it indents the cursor's line.
 */
export const indentBlock: StateCommand = command("indent");

/**
 * Outdent (Shift+Tab and Ctrl+[) takes up to one indent unit from the start of every line a
 * selection touches. At a cursor, it moves a nested list item out to where its parent starts and
 * a later block of a list item out of the item; where neither applies, or in code, it outdents
 * the cursor's line.
 */
export const outdentBlock: StateCommand = command("outdent");

/** The item a cursor is right after the marker of. */
function itemAtMarker(
  state: EditorState,
  tree: Tree,
  pos: number,
): Item | null {
  const line = state.doc.lineAt(pos);
  const item = markerItem(linePrefix(state.doc, tree, line));
  if (!item) return null;
  if (pos === item.contentFrom || pos === item.markTo) return item;
  if (!item.task || pos < item.task.to) return null;
  return /^[ \t]?$/.test(state.doc.sliceString(item.task.to, pos))
    ? item
    : null;
}

/** What Tab types at a position: a tab, or spaces to the next tab stop. */
function tabAt(state: EditorState, pos: number): string {
  const unit = state.facet(indentUnit);
  if (unit.includes("\t")) return "\t";
  const line = state.doc.lineAt(pos);
  const column = columnAt(line.text, pos - line.from);
  return " ".repeat(unit.length - (column % unit.length));
}

/**
 * Tab indents every line a selection across lines touches, as Indent does, and nests the item a
 * cursor is right after the marker of. Anywhere else, or where that would move nothing, it types
 * spaces to the next tab stop in place of the selection.
 */
export const indentOrTab: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const tree = syntaxTree(state);
  const targets: Targets = { units: [], lines: [] };
  let across = false;
  for (const range of state.selection.ranges) {
    if (spansLines(state, range)) {
      across = true;
      targetsOf(state, tree, range, targets);
    } else if (range.empty) {
      const item = itemAtMarker(state, tree, range.head);
      if (item)
        targets.units.push({ unit: { node: item.node, item }, line: null });
    }
  }
  const tr = shift(state, targets, "indent");
  if (!tr.changes.empty) dispatch(tr);
  else if (!across)
    dispatch(
      state.update(
        state.changeByRange((range) => {
          const insert = tabAt(state, range.from);
          return {
            changes: { from: range.from, to: range.to, insert },
            range: EditorSelection.cursor(range.from + insert.length),
          };
        }),
        { scrollIntoView: true, userEvent: "input.type" },
      ),
    );
  return true;
};
