import { syntaxTree } from "@codemirror/language";
import {
  type ChangeSpec,
  EditorSelection,
  type EditorState,
  type Line,
  type StateCommand,
} from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { frontMatterEnd } from "../markdown/parser.ts";
import {
  type Item,
  itemInfo,
  lineEndNode,
  linePrefix,
  markerItem,
  type Prefix,
} from "../markdown/structure.ts";
import { outdentItems } from "./indent.ts";

interface Edit {
  changes: ChangeSpec;
  /** Where the cursor goes, as a position in the document after the changes. */
  cursor?: number;
}

/** Blocks whose lines Enter doesn't continue. */
const verbatim =
  /^(FencedCode|CodeBlock|MathBlock|Table|HTMLBlock|CommentBlock)$/;

/** The text that continues a line's quotes: its prefix with list markers blanked out. */
function quotePrefix(line: Line, prefix: Prefix, to: number): string {
  let text = line.text.slice(0, to - line.from);
  for (const token of prefix.tokens) {
    if (token.type !== "marker" || token.from >= to) continue;
    const from = token.from - line.from;
    const end = Math.min(token.to, to) - line.from;
    text = text.slice(0, from) + " ".repeat(end - from) + text.slice(end);
  }
  return text;
}

/** The marker of the item after one: the same bullet, or the next number. */
function nextMarker(item: Item): string {
  const numbered = /^(\d+)([.)])$/.exec(item.marker);
  if (!numbered) return item.marker;
  return `${Number(numbered[1]) + 1}${numbered[2] as string}`;
}

/** The item whose first paragraph holds a position, when the position is in one. */
function itemAround(
  state: EditorState,
  tree: Tree,
  pos: number,
  line: Line,
  prefix: Prefix,
): Item | null {
  const marked = markerItem(prefix);
  const innermost = prefix.chain[prefix.chain.length - 1];
  if (marked) return innermost?.name === "ListItem" ? marked : null;
  if (innermost?.name !== "ListItem") return null;
  const item = itemInfo(innermost, state.doc);
  if (!item) return null;
  // Only the paragraph that starts on the marker's line continues into a new item. Enter in a
  // later paragraph of the item, or in a block nested in it, starts another line of that block.
  // The block is found from `lineEndNode`, as `containersOf` finds containers, so that
  // `innermost` is among its ancestors as the same object.
  let block: SyntaxNode | null = lineEndNode(tree, line);
  while (block && block.parent !== innermost) block = block.parent;
  if (!block || state.doc.lineAt(block.from).from !== item.line) return null;
  return pos >= block.from && pos <= block.to ? item : null;
}

function continueItem(
  state: EditorState,
  tree: Tree,
  pos: number,
  item: Item,
): Edit | null {
  const { doc } = state;
  const first = doc.lineAt(item.line);
  const prefix = linePrefix(doc, tree, first);
  const contentFrom = item.task
    ? Math.min(
        first.to,
        item.task.to +
          (/[ \t]/.test(doc.sliceString(item.task.to, item.task.to + 1))
            ? 1
            : 0),
      )
    : item.contentFrom;
  if (pos < contentFrom) return null;
  const empty =
    doc.sliceString(contentFrom, first.to).trim() === "" &&
    item.node.to <= first.to;
  if (empty) {
    if (prefix.lists > 1) {
      const changes = outdentItems(state, tree, [item]);
      return changes.length ? { changes } : null;
    }
    // An empty item that isn't nested loses its marker, which ends the list.
    let from = first.from;
    for (const token of prefix.tokens)
      if (token.type === "quote" && token.to <= item.markFrom) from = token.to;
    return { changes: { from, to: first.to }, cursor: from };
  }
  const gap = doc.sliceString(item.markTo, item.contentFrom) || " ";
  const insert =
    state.lineBreak +
    quotePrefix(first, prefix, item.markFrom) +
    nextMarker(item) +
    gap +
    (item.task ? "[ ] " : "");
  const line = doc.lineAt(pos);
  let to = pos;
  while (to < line.to && /[ \t]/.test(line.text[to - line.from] as string))
    to++;
  return { changes: { from: pos, to, insert }, cursor: pos + insert.length };
}

function continueQuote(
  state: EditorState,
  pos: number,
  line: Line,
  prefix: Prefix,
): Edit | null {
  const { doc } = state;
  const quote = prefix.tokens.findLast((token) => token.type === "quote");
  if (!quote || pos < prefix.contentFrom) return null;
  const empty = doc.sliceString(prefix.contentFrom, line.to).trim() === "";
  if (empty && line.number > 1) {
    // Two empty quoted lines in a row end the quote; one is a break between its paragraphs.
    const above = doc.line(line.number - 1);
    const column = quote.from - line.from;
    if (/^>[ \t]*$/.test(above.text.slice(column))) {
      return {
        changes: [
          { from: above.from + column, to: above.to },
          { from: quote.from, to: line.to },
        ],
      };
    }
  }
  const insert =
    state.lineBreak + quotePrefix(line, prefix, prefix.contentFrom);
  return { changes: { from: pos, insert }, cursor: pos + insert.length };
}

function continuation(state: EditorState, pos: number): Edit | null {
  const { doc } = state;
  if (pos < frontMatterEnd(doc)) return null;
  const tree = syntaxTree(state);
  for (
    let node: SyntaxNode | null = tree.resolveInner(pos, -1);
    node;
    node = node.parent
  )
    if (verbatim.test(node.name)) return null;
  const line = doc.lineAt(pos);
  const prefix = linePrefix(doc, tree, line);
  const innermost = prefix.chain[prefix.chain.length - 1];
  if (!innermost) return null;
  const item = itemAround(state, tree, pos, line, prefix);
  if (item) return continueItem(state, tree, pos, item);
  if (innermost.name === "Blockquote")
    return continueQuote(state, pos, line, prefix);
  return null;
}

/**
 * Enter in a list item or quote starts the next one: the same bullet or the next number, an open
 * task, and the item's indentation and quote marks. Enter in an empty item outdents it, or takes
 * its marker away when it isn't nested. Other items are left as they are, numbers included.
 */
export const continueMarkup: StateCommand = ({ state, dispatch }) => {
  let handled = true;
  const spec = state.changeByRange((range) => {
    const edit = range.empty ? continuation(state, range.head) : null;
    if (!edit) {
      handled = false;
      return { range };
    }
    return {
      changes: edit.changes,
      range:
        edit.cursor === undefined
          ? range.map(state.changes(edit.changes))
          : EditorSelection.cursor(edit.cursor),
    };
  });
  if (!handled) return false;
  dispatch(state.update(spec, { scrollIntoView: true, userEvent: "input" }));
  return true;
};
