import type { Line, Text } from "@codemirror/state";
import type { SyntaxNode, SyntaxNodeRef, Tree } from "@lezer/common";
import { highlightTree } from "@lezer/highlight";
import { type Item, itemInfo, linePrefix } from "../markdown/structure.ts";
import { codeHighlighter } from "./highlight.ts";
import {
  autolinkHref,
  clickHint,
  destination,
  followHint,
  linkHref,
} from "./links.ts";

/** The width of one level of list indentation, in ems. */
export const INDENT = 1.6;
/** The width a quote's bar takes up, in ems. */
export const QUOTE = 1.2;
/** The width of a task's box, and the room after it, in ems. */
export const TASK = 0.9;
export const TASK_GAP = 0.2;

type Align = "left" | "center" | "right";

/** A table cell: its source text, where it starts in its row, and how its text is rendered. */
export interface Cell {
  text: string;
  offset: number;
  pieces: Piece[];
}

/** A rendered stand-in for a piece of source text, as plain data. */
export type WidgetSpec =
  /** A bullet, the width of its box in ems, and whether it is set at the box's left. */
  | { type: "bullet"; glyph: string; width: number; flush: boolean }
  | { type: "task"; checked: boolean }
  | { type: "image"; src: string; alt: string }
  | { type: "rule" }
  | { type: "bar" }
  /** Inline math: its TeX, and its source as typed, delimiters included. */
  | { type: "math"; tex: string; text: string }
  | {
      type: "row";
      kind: "header" | "delimiter" | "body";
      cells: Cell[];
      /** For each column, the width its widest cell needs on one row, in ems. */
      widths: number[];
      /** For each column, the width of its longest word, below which words have to break. */
      floors: number[];
      aligns: Align[];
    };

/**
 * One instruction for rendering a stretch of source: a class on a line, a class on a range, a
 * range to leave out, or a widget to put in a range's place. Both the editor's decorations and
 * the static renderer are built from these, so removed text is drawn the way live text is.
 */
export type Piece =
  | { kind: "line"; at: number; cls: string; style?: string }
  | {
      kind: "mark";
      from: number;
      to: number;
      cls: string;
      attrs?: Record<string, string>;
    }
  | { kind: "hide"; from: number; to: number }
  | { kind: "widget"; from: number; to: number; spec: WidgetSpec };

/** How a stretch of text is set, as far as its width goes. */
export interface TextStyle {
  bold: boolean;
  italic: boolean;
  code: boolean;
}

/** Measures the width of text set on one row, in ems of the body text. */
export type Measure = (text: string, style: TextStyle) => number;

export interface Source {
  doc: Text;
  tree: Tree;
  /** The end of the front matter, or zero. */
  frontMatterTo: number;
  /** Measures text, so that a table's columns can be made to fit their cells. */
  measure: Measure;
  /** Whether a plain click follows a link, rather than Ctrl+click. */
  clickFollows?: boolean;
}

/** A stretch of the document. */
export interface Span {
  from: number;
  to: number;
}

/**
 * Whether a piece of syntax, from `from` to `to`, is shown as typed rather than rendered.
 * `construct` is the construct the syntax belongs to, such as the emphasised span an emphasis
 * mark opens, when it is more than the syntax itself.
 */
export type Reveal = (from: number, to: number, construct?: Span) => boolean;

const never: Reveal = () => false;

/** Works out how to render the lines that the range from `from` to `to` touches. */
export function buildPieces(
  src: Source,
  from: number,
  to: number,
  reveal: Reveal = never,
): Piece[] {
  const out: Piece[] = [];
  const first = src.doc.lineAt(from);
  const last = src.doc.lineAt(to);
  const mono = new Set<number>();
  blocks(src, first.from, last.to, reveal, mono, out);
  prefixes(src, first, last, reveal, mono, out);
  return out;
}

/** Calls `f` for each line of `node` that the range from `from` to `to` touches. */
function eachLine(
  doc: Text,
  node: SyntaxNodeRef,
  from: number,
  to: number,
  f: (line: Line) => void,
) {
  const end = Math.min(node.to, to);
  for (let pos = Math.max(node.from, from); pos <= end;) {
    const line = doc.lineAt(pos);
    f(line);
    pos = line.to + 1;
  }
}

function blocks(
  src: Source,
  from: number,
  to: number,
  reveal: Reveal,
  mono: Set<number>,
  out: Piece[],
) {
  const { doc } = src;
  src.tree.iterate({
    from,
    to,
    enter(node) {
      const name = node.name;
      if (name === "Document") return;
      if (node.from < src.frontMatterTo) return false;
      const heading = /^(ATX|Setext)Heading(\d)$/.exec(name);
      if (heading) {
        const mark = heading[1] === "Setext" ? node.node.lastChild : null;
        const markLine = mark ? doc.lineAt(mark.from).from : -1;
        // The size goes on the heading's text and not on its line, so that the line's padding and
        // the boxes before its content are measured in the size of ordinary text.
        eachLine(doc, node, from, to, (line) => {
          if (line.from === markLine) return;
          out.push({
            kind: "mark",
            from: Math.max(node.from, line.from),
            to: Math.min(node.to, line.to),
            cls: `sg-h sg-h${heading[2] as string}`,
          });
        });
        return;
      }
      switch (name) {
        case "HeaderMark":
          headerMark(node, src, reveal, out);
          return false;
        case "FencedCode":
        case "CodeBlock":
        case "MathBlock":
          code(node.node, src, from, to, reveal, mono, out);
          return false;
        case "HorizontalRule":
          if (reveal(node.from, node.to)) {
            out.push(mark(node, "sg-syntax"));
          } else {
            out.push({
              kind: "widget",
              from: node.from,
              to: node.to,
              spec: { type: "rule" },
            });
          }
          return false;
        case "Table":
          table(node.node, src, from, to, reveal, mono, out);
          return false;
        case "HTMLBlock":
        case "CommentBlock":
        case "ProcessingInstructionBlock":
          eachLine(doc, node, from, to, (line) => {
            out.push({ kind: "line", at: line.from, cls: "sg-html-line" });
            mono.add(line.from);
          });
          return false;
        case "LinkReference": {
          // A definition is shown as typed, and its address is a link.
          const url = node.node.getChild("URL");
          if (!url) {
            out.push(mark(node, "sg-syntax"));
            return false;
          }
          out.push(mark({ from: node.from, to: url.from }, "sg-syntax"));
          out.push(
            linkMark(url, destination(doc.sliceString(url.from, url.to)), src),
          );
          if (url.to < node.to)
            out.push(mark({ from: url.to, to: node.to }, "sg-syntax"));
          return false;
        }
        case "QuoteFence":
          syntax(node, reveal(node.from, node.to), out);
          return false;
        case "Task": {
          const box = node.node.firstChild;
          if (box && /\[[xX]\]/.test(doc.sliceString(box.from, box.to)))
            out.push({
              kind: "mark",
              from: box.to,
              to: node.to,
              cls: "sg-done",
            });
          return;
        }
        case "TaskMarker":
          if (reveal(node.from, node.to)) {
            out.push(mark(node, "sg-syntax"));
          } else {
            const checked = /[xX]/.test(doc.sliceString(node.from, node.to));
            out.push({
              kind: "widget",
              from: node.from,
              to: node.to,
              spec: { type: "task", checked },
            });
          }
          return false;
        default:
          return inline(node, src, reveal, out);
      }
    },
  });
}

function mark(node: { from: number; to: number }, cls: string): Piece {
  return { kind: "mark", from: node.from, to: node.to, cls };
}

/** Shows a piece of syntax muted, or leaves it out. */
function syntax(
  node: { from: number; to: number },
  shown: boolean,
  out: Piece[],
) {
  if (node.from === node.to) return;
  if (shown) out.push(mark(node, "sg-syntax"));
  else out.push({ kind: "hide", from: node.from, to: node.to });
}

function headerMark(
  node: SyntaxNodeRef,
  src: Source,
  reveal: Reveal,
  out: Piece[],
) {
  const parent = node.node.parent;
  if (!parent || parent.name.startsWith("Setext")) {
    out.push(mark(node, "sg-syntax"));
    return;
  }
  const line = src.doc.lineAt(node.from);
  if (reveal(node.from, node.to, parent)) {
    out.push(mark(node, "sg-syntax"));
    return;
  }
  let { from, to } = node;
  const text = line.text;
  if (from === parent.from) {
    while (to < line.to && /[ \t]/.test(text[to - line.from] as string)) to++;
  } else {
    while (
      from > line.from &&
      /[ \t]/.test(text[from - line.from - 1] as string)
    )
      from--;
  }
  out.push({ kind: "hide", from, to });
}

function code(
  node: SyntaxNode,
  src: Source,
  from: number,
  to: number,
  reveal: Reveal,
  mono: Set<number>,
  out: Piece[],
) {
  const { doc } = src;
  const first = doc.lineAt(node.from).from;
  const last = doc.lineAt(node.to).from;
  eachLine(doc, node, from, to, (line) => {
    let cls = "sg-code-line";
    if (line.from === first) cls += " sg-code-first";
    if (line.from === last) cls += " sg-code-last";
    out.push({ kind: "line", at: line.from, cls });
    mono.add(line.from);
  });
  if (node.name === "MathBlock") {
    // Display math is set as code while its source is shown, which is whenever it isn't
    // typeset in place of its lines, so its delimiters are always in view.
    for (const delimiter of node.getChildren("MathMark"))
      out.push(mark(delimiter, "sg-syntax"));
    return;
  }
  if (node.name !== "FencedCode") return;
  const shown = reveal(node.from, node.to);
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.to < from || child.from > to) continue;
    if (child.name === "CodeMark") syntax(child, shown, out);
    else if (child.name === "CodeInfo") out.push(mark(child, "sg-code-info"));
  }
  // The block's code has a tree of its own, in its language, when the info string names one
  // that is highlighted. A token that runs over several lines, such as a block comment, is
  // marked a line at a time, since rendered lines are built one by one.
  highlightTree(
    src.tree,
    codeHighlighter,
    (start, end, cls) => {
      for (let pos = start; pos < end;) {
        const line = doc.lineAt(pos);
        const stop = Math.min(end, line.to);
        if (stop > pos) out.push({ kind: "mark", from: pos, to: stop, cls });
        pos = line.to + 1;
      }
    },
    Math.max(node.from, from),
    Math.min(node.to, to),
  );
}

/**
 * Handles an inline node. Returns false when the node's children need no handling of their own.
 */
function inline(
  node: SyntaxNodeRef,
  src: Source,
  reveal: Reveal,
  out: Piece[],
): boolean | undefined {
  const shown = (construct?: Span) => reveal(node.from, node.to, construct);
  switch (node.name) {
    case "Emphasis":
      out.push(mark(node, "sg-em"));
      return;
    case "StrongEmphasis":
      out.push(mark(node, "sg-strong"));
      return;
    case "Strikethrough":
      out.push(mark(node, "sg-strike"));
      return;
    case "InlineCode":
      out.push(mark(node, "sg-code"));
      return;
    case "Note":
      out.push(mark(node, "sg-note"));
      return;
    case "InlineMath":
      return inlineMath(node.node, src, shown(), out);
    case "MathMark":
      out.push(mark(node, "sg-syntax"));
      return false;
    case "NoteMark":
      // Both dollar signs stay in view as part of the note.
      return false;
    case "EmphasisMark":
    case "StrikethroughMark":
    case "CodeMark":
      // A mark belongs to the span it opens or closes.
      syntax(node, shown(node.node.parent ?? undefined), out);
      return false;
    case "Link":
      link(node.node, src, shown(), out);
      return;
    case "Image":
      return image(node.node, src, shown(), out);
    case "Autolink": {
      const show = shown();
      for (const child of node.node.getChildren("LinkMark"))
        syntax(child, show, out);
      return;
    }
    case "URL": {
      const parent = node.node.parent?.name;
      // An address in the text, or an autolink's, is a link whether or not its syntax is shown.
      if (parent !== "Link" && parent !== "Image" && parent !== "LinkReference")
        out.push(
          linkMark(
            node,
            autolinkHref(src.doc.sliceString(node.from, node.to)),
            src,
          ),
        );
      return false;
    }
    case "Escape":
      syntax({ from: node.from, to: node.from + 1 }, shown(), out);
      return false;
    case "HardBreak":
      // The node takes in the line break. Only the backslash is marked.
      if (src.doc.sliceString(node.from, node.from + 1) === "\\")
        out.push(mark({ from: node.from, to: node.from + 1 }, "sg-syntax"));
      return false;
    case "HTMLTag":
    case "Comment":
    case "ProcessingInstruction":
      out.push(mark(node, "sg-html"));
      return false;
    default:
      return;
  }
}

/**
 * A stretch of text that is a link: where it goes, and a tooltip that says so and says how to
 * follow it.
 */
function linkMark(
  range: { from: number; to: number },
  href: string,
  src: Source,
): Piece {
  const attrs: Record<string, string> = src.clickFollows
    ? { "data-href": href, "data-click": "", title: `${href}\n${clickHint}` }
    : { "data-href": href, title: `${href}\n${followHint}` };
  return {
    kind: "mark",
    from: range.from,
    to: range.to,
    cls: "sg-link",
    attrs,
  };
}

/**
 * A link. While its syntax is hidden, its text stands for it and is the link; once the syntax is
 * shown, the text is text like any other, and the destination, if the link has one, is the link.
 */
function link(node: SyntaxNode, src: Source, shown: boolean, out: Piece[]) {
  const marks = node.getChildren("LinkMark");
  const open = marks[0];
  const close = marks[1];
  if (!open || !close) return;
  // A link whose label names no reference is left as text, as most bracketed phrases are: `[sic]`
  // is a link only if the document defines `sic`.
  const href = linkHref(node, src.tree, (from, to) =>
    src.doc.sliceString(from, to),
  );
  if (href === null) return;
  syntax(open, shown, out);
  if (!shown) {
    if (open.to < close.from)
      out.push(linkMark({ from: open.to, to: close.from }, href, src));
    syntax({ from: close.from, to: node.to }, false, out);
    return;
  }
  const url = node.getChild("URL");
  if (!url) {
    syntax({ from: close.from, to: node.to }, true, out);
    return;
  }
  syntax({ from: close.from, to: url.from }, true, out);
  out.push(linkMark(url, href, src));
  syntax({ from: url.to, to: node.to }, true, out);
}

/**
 * Inline math is typeset in place of its source, and its source, set as code with its delimiters
 * muted, is shown instead while the selection reveals it.
 */
function inlineMath(
  node: SyntaxNode,
  src: Source,
  shown: boolean,
  out: Piece[],
): boolean | undefined {
  const open = node.firstChild;
  const close = node.lastChild;
  if (!open || !close || open === close) return false;
  if (shown) {
    out.push(mark(node, "sg-math-source"));
    return;
  }
  out.push({
    kind: "widget",
    from: node.from,
    to: node.to,
    spec: {
      type: "math",
      tex: src.doc.sliceString(open.to, close.from),
      text: src.doc.sliceString(node.from, node.to),
    },
  });
  return false;
}

function image(node: SyntaxNode, src: Source, shown: boolean, out: Piece[]) {
  const marks = node.getChildren("LinkMark");
  const url = node.getChild("URL");
  const open = marks[0];
  const close = marks[1];
  if (!open || !close || !url) return;
  const spec: WidgetSpec = {
    type: "image",
    src: src.doc.sliceString(url.from, url.to),
    alt: src.doc.sliceString(open.to, close.from),
  };
  if (shown) {
    // The picture stays below its source while the source is shown, so that the row doesn't
    // collapse to the height of a line of text.
    out.push(mark(node, "sg-syntax"));
    out.push({ kind: "widget", from: node.to, to: node.to, spec });
  } else {
    out.push({ kind: "widget", from: node.from, to: node.to, spec });
  }
  return false;
}

/** The pieces for a table cell's content, with its syntax hidden. */
function cellPieces(cell: SyntaxNode, src: Source): Piece[] {
  const out: Piece[] = [];
  cell.cursor().iterate((node) => {
    if (node.name === "TableCell") return;
    return inline(node, src, never, out);
  });
  return out;
}

/**
 * The width a cell's content needs on one row, and the width of its longest word, in ems, with
 * its hidden syntax left out.
 */
function cellWidth(
  cell: Cell,
  header: boolean,
  measure: Measure,
): { width: number; word: number } {
  const bounds = new Set([0, cell.text.length]);
  let width = 0;
  let word = 0;
  for (const piece of cell.pieces) {
    if (piece.kind === "line") continue;
    bounds.add(piece.from).add(piece.to);
    // A picture's size isn't known here, nor is typeset math's, which is taken to be about as
    // wide as its TeX. Inline code is padded.
    if (piece.kind === "widget")
      width +=
        piece.spec.type === "math"
          ? measure(piece.spec.tex, { bold: false, italic: true, code: false })
          : 8;
    else if (piece.kind === "mark" && piece.cls === "sg-code") width += 0.5;
  }
  const stops = [...bounds].sort((a, b) => a - b);
  for (let i = 0; i + 1 < stops.length; i++) {
    const from = stops[i] as number;
    const to = stops[i + 1] as number;
    const style = { bold: header, italic: false, code: false };
    let hidden = false;
    for (const piece of cell.pieces) {
      if (piece.kind === "line" || piece.from > from || piece.to < to) continue;
      if (piece.kind !== "mark") hidden = true;
      else if (piece.cls === "sg-strong") style.bold = true;
      else if (piece.cls === "sg-em") style.italic = true;
      else if (piece.cls === "sg-code") style.code = true;
    }
    if (hidden) continue;
    const text = cell.text.slice(from, to);
    width += measure(text, style);
    for (const part of text.split(/\s+/))
      if (part) word = Math.max(word, measure(part, style));
  }
  return { width, word: Math.min(word, width) };
}

function alignments(delimiter: string): Align[] {
  const cells = delimiter.trim().replace(/^\|/, "").replace(/\|$/, "");
  return cells.split("|").map((cell) => {
    const text = cell.trim();
    if (text.endsWith(":")) return text.startsWith(":") ? "center" : "right";
    return "left";
  });
}

function rowCells(row: SyntaxNode, columns: number, src: Source): Cell[] {
  const cells: Cell[] = [];
  for (let i = 0; i < columns; i++)
    cells.push({ text: "", offset: 0, pieces: [] });
  let column = 0;
  let filled = false;
  for (let child = row.firstChild; child; child = child.nextSibling) {
    if (child.name === "TableDelimiter") {
      if (filled || child.from > row.from) column++;
      filled = false;
    } else if (child.name === "TableCell") {
      filled = true;
      const cell = cells[column];
      if (!cell) continue;
      cell.text = src.doc.sliceString(child.from, child.to);
      cell.offset = child.from - row.from;
      cell.pieces = cellPieces(child, src).map((piece) =>
        shift(piece, -child.from),
      );
    }
  }
  return cells;
}

function shift(piece: Piece, by: number): Piece {
  if (piece.kind === "line") return { ...piece, at: piece.at + by };
  return { ...piece, from: piece.from + by, to: piece.to + by };
}

/**
 * Draws a table a row per source line, its delimiter row included, so that every source line
 * keeps a row of its own to be numbered against.
 */
function table(
  node: SyntaxNode,
  src: Source,
  from: number,
  to: number,
  reveal: Reveal,
  mono: Set<number>,
  out: Piece[],
) {
  const { doc } = src;
  if (reveal(node.from, node.to)) {
    eachLine(doc, node, from, to, (line) => {
      out.push({ kind: "line", at: line.from, cls: "sg-table-source" });
      mono.add(line.from);
    });
    return;
  }
  const header = node.getChild("TableHeader");
  const delimiter = node.getChild("TableDelimiter");
  if (!header || !delimiter) return;
  const aligns = alignments(doc.sliceString(delimiter.from, delimiter.to));
  const columns = aligns.length;
  const rows: { node: SyntaxNode; kind: "header" | "body"; cells: Cell[] }[] =
    [];
  rows.push({
    node: header,
    kind: "header",
    cells: rowCells(header, columns, src),
  });
  for (const row of node.getChildren("TableRow"))
    rows.push({ node: row, kind: "body", cells: rowCells(row, columns, src) });
  // A column is as wide as its widest cell, up to a limit past which the cell wraps, and is
  // never squeezed narrower than its longest word while there is room. The 1.5em is the cell's
  // padding and a little room for the measurement to be off by.
  const widths: number[] = [];
  const floors: number[] = [];
  aligns.forEach((_, column) => {
    let widest = 0.5;
    let longest = 0.5;
    for (const row of rows) {
      const cell = row.cells[column];
      if (!cell?.text) continue;
      const { width, word } = cellWidth(
        cell,
        row.kind === "header",
        src.measure,
      );
      if (width > widest) widest = width;
      if (word > longest) longest = word;
    }
    const width = Math.min(widest, 32);
    widths.push(Math.round((width + 1.5) * 10) / 10);
    // A very long word is allowed to break, so that one column can't take the whole table.
    floors.push(Math.round((Math.min(longest, width, 6) + 1.5) * 10) / 10);
  });
  const layout = { widths, floors, aligns };
  const visible = (n: SyntaxNode) => n.to >= from && n.from <= to;
  for (const row of rows) {
    if (!visible(row.node)) continue;
    out.push({
      kind: "widget",
      from: row.node.from,
      to: row.node.to,
      spec: { type: "row", kind: row.kind, cells: row.cells, ...layout },
    });
  }
  if (visible(delimiter))
    out.push({
      kind: "widget",
      from: delimiter.from,
      to: delimiter.to,
      spec: { type: "row", kind: "delimiter", cells: [], ...layout },
    });
}

const glyphs: Record<string, string> = { "*": "•", "-": "–", "+": "+" };

/** The glyph a bullet's marker is drawn as. A task's box takes the place of its bullet. */
function glyph(item: Item): string {
  return item.task ? "" : (glyphs[item.marker] ?? item.marker);
}

/** Whether an item is in a list that isn't in another list, at the top of the document or a quote. */
function topLevel(item: Item): boolean {
  for (let node = item.node.parent?.parent; node; node = node.parent) {
    if (node.name === "ListItem") return false;
    if (node.name === "Blockquote" || node.name === "FencedQuote") break;
  }
  return true;
}

/**
 * Works out the width of each list item's marker box, in ems. A nested item's box is `INDENT`
 * wide, so each level of nesting steps in by the same amount. A top-level item's box is as wide
 * as the widest marker in its list, drawn or as typed, so that its items' text lines up; its
 * marker is set at the left of the box, flush with the text around the list.
 */
function markerWidths(src: Source, items: Map<number, Item | null>) {
  const lists = new Map<number, number>();
  const info = (node: SyntaxNode) => {
    let item = items.get(node.from);
    if (item === undefined) {
      item = itemInfo(node, src.doc);
      items.set(node.from, item);
    }
    return item;
  };
  // Numbers are set in tabular figures, which the canvas doesn't measure, so every digit is
  // measured as a zero, which is as wide as any. A little more is allowed for the measurement to
  // be off by.
  const plain = { bold: false, italic: false, code: false };
  const measure = (text: string) =>
    src.measure(text.replace(/\d/g, "0").replace(/\t/g, "    "), plain);
  const widest = (list: SyntaxNode) => {
    let width = 0;
    for (const node of list.getChildren("ListItem")) {
      const item = info(node);
      if (!item) continue;
      const to = Math.max(item.contentFrom, item.markTo);
      width = Math.max(width, measure(src.doc.sliceString(item.markFrom, to)));
      if (!item.ordered) width = Math.max(width, measure(`${glyph(item)} `));
    }
    return Math.ceil((width + 0.05) * 100) / 100;
  };
  return (item: Item): number => {
    const list = item.node.parent;
    if (!list || !topLevel(item)) return INDENT;
    let width = lists.get(list.from);
    if (width === undefined) {
      width = widest(list);
      lists.set(list.from, width);
    }
    return width;
  };
}

/**
 * Lays out what comes before each line's content: quote marks, indentation and list markers.
 * Each goes in a box of fixed width, and the line is padded so that wrapped rows hang under the
 * content's first row. The boxes are the same whether or not their syntax is shown, so
 * moving the cursor onto a list item or into a quote doesn't move its text.
 */
function prefixes(
  src: Source,
  first: Line,
  last: Line,
  reveal: Reveal,
  mono: Set<number>,
  out: Piece[],
) {
  const { doc } = src;
  const items = new Map<number, Item | null>();
  const width = markerWidths(src, items);
  // A top-level task's box is drawn flush with the text around its list, so its marker's box has
  // no width until the marker is shown.
  const drawn = (item: Item) => (item.task && topLevel(item) ? 0 : width(item));
  for (let n = first.number; n <= last.number; n++) {
    const line = doc.line(n);
    // Monospaced lines carry the font on their content, for the reason headings do.
    const monospace = (from: number) => {
      if (from < line.to)
        out.push({ kind: "mark", from, to: line.to, cls: "sg-mono" });
    };
    if (line.from < src.frontMatterTo) {
      out.push({ kind: "line", at: line.from, cls: "sg-front-matter" });
      monospace(line.from);
      continue;
    }
    const prefix = linePrefix(doc, src.tree, line, items);
    if (!prefix.chain.length) {
      if (mono.has(line.from)) monospace(line.from);
      continue;
    }
    let boxes = 0;
    let marker: { item: Item; box: number } | null = null;
    for (const token of prefix.tokens) {
      switch (token.type) {
        case "indent": {
          const indent = token.items.reduce(
            (sum, item) => sum + drawn(item),
            0,
          );
          boxes += indent;
          out.push({
            kind: "mark",
            from: token.from,
            to: token.to,
            cls: "sg-box",
            attrs: { style: `width: ${round(indent)}em` },
          });
          break;
        }
        case "quote":
          boxes += QUOTE;
          out.push({
            kind: "mark",
            from: token.from,
            to: token.to,
            cls: reveal(token.from, token.to)
              ? "sg-box sg-quote sg-syntax"
              : "sg-box sg-quote sg-unseen",
          });
          break;
        case "bar":
          boxes += QUOTE;
          out.push({
            kind: "widget",
            from: token.from,
            to: token.to,
            spec: { type: "bar" },
          });
          break;
        case "marker": {
          const { item } = token;
          const shown = item.ordered || reveal(token.from, token.to);
          const box = shown ? width(item) : drawn(item);
          const flush = topLevel(item);
          boxes += box;
          marker = { item, box };
          if (shown) {
            out.push({
              kind: "mark",
              from: token.from,
              to: token.to,
              cls: `sg-box sg-marker${item.ordered ? " sg-ordered" : ""}${flush ? " sg-flush" : ""}`,
              attrs: { style: `min-width: ${round(box)}em` },
            });
          } else {
            // A bullet's glyph takes the place of the whole box, marker and space, because a
            // widget that replaced only the marker would be drawn outside the box.
            out.push({
              kind: "widget",
              from: token.from,
              to: token.to,
              spec: {
                type: "bullet",
                glyph: glyph(item),
                width: round(box),
                flush,
              },
            });
          }
          break;
        }
      }
    }
    if (mono.has(line.from)) monospace(prefix.contentFrom);
    let pad = prefix.quotes * QUOTE;
    for (const node of prefix.chain) {
      const item = node.name === "ListItem" ? items.get(node.from) : null;
      if (item) pad += item === marker?.item ? marker.box : drawn(item);
    }
    // The rows a top-level task wraps onto hang under its text, past its box and the space after
    // it, as the rows of any other item do.
    let hang = 0;
    const task = marker?.item.task;
    if (task && marker && topLevel(marker.item)) {
      const space =
        /^[ \t]*/.exec(doc.sliceString(task.to, line.to))?.[0] ?? "";
      hang =
        TASK +
        TASK_GAP +
        src.measure(space, { bold: false, italic: false, code: false });
    }
    // The text of a line of code in a block that scrolls sideways is moved left by the block's
    // scroll, which its style sets.
    const indent = `-${round(boxes + hang)}em`;
    out.push({
      kind: "line",
      at: line.from,
      cls: "sg-nested",
      style: `padding-left: calc(var(--sg-pad) + ${round(pad + hang)}em); text-indent: ${
        mono.has(line.from) ? `calc(${indent} - var(--sg-scroll, 0px))` : indent
      }`,
    });
  }
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
