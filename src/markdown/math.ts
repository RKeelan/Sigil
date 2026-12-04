import type {
  BlockContext,
  InlineContext,
  Line,
  MarkdownConfig,
} from "@lezer/markdown";

const dollar = 36;
const backtick = 96;
const newline = 10;

/** Inline math: where it ends, and how many characters each of its delimiters takes up. */
export interface InlineMath {
  end: number;
  delimiter: number;
}

/**
 * The inline math that opens at `pos` in `text`, if it does: a `$`, a run of backticks, the TeX,
 * a run of as many backticks, and a `$`, all on one line, as in `` $`x^2`$ ``.
 */
export function inlineMathAt(text: string, pos: number): InlineMath | null {
  if (text.charCodeAt(pos) !== dollar) return null;
  let open = pos + 1;
  while (text.charCodeAt(open) === backtick) open++;
  const size = open - pos - 1;
  if (!size) return null;
  for (let i = open; i < text.length;) {
    const ch = text.charCodeAt(i);
    if (ch === newline) return null;
    if (ch !== backtick) {
      i++;
      continue;
    }
    let run = i;
    while (text.charCodeAt(run) === backtick) run++;
    if (run - i === size) {
      if (text.charCodeAt(run) !== dollar || i === open) return null;
      return { end: run + 1, delimiter: size + 1 };
    }
    i = run;
  }
  return null;
}

function parseInlineMath(cx: InlineContext, next: number, pos: number): number {
  if (next !== dollar) return -1;
  const found = inlineMathAt(cx.text, pos - cx.offset);
  if (!found) return -1;
  const end = cx.offset + found.end;
  return cx.addElement(
    cx.elt("InlineMath", pos, end, [
      cx.elt("MathMark", pos, pos + found.delimiter),
      cx.elt("MathMark", end - found.delimiter, end),
    ]),
  );
}

/**
 * How a line takes part in display math: `$$` alone opens or closes a block, and a line that
 * starts and ends with `$$`, with TeX between, is a block on its own. Either may be indented by
 * up to three spaces, and have white space after it.
 */
function mathFence(line: Line): "fence" | "single" | null {
  if (line.indent - line.baseIndent >= 4) return null;
  if (line.next !== dollar) return null;
  const text = line.text.slice(line.pos).trimEnd();
  if (text === "$$") return "fence";
  if (text.length <= 4 || !text.startsWith("$$") || !text.endsWith("$$"))
    return null;
  const inner = text.slice(2, -2);
  if (!inner.trim() || inner.includes("$$")) return null;
  return "single";
}

/** How many of the open container blocks, such as quotes, the current line continues. */
function lineDepth(line: Line): number {
  // Lezer's own fenced code reads the same field, which its typings keep private.
  return (line as unknown as { depth: number }).depth;
}

function parseMathBlock(cx: BlockContext, line: Line): boolean {
  const kind = mathFence(line);
  if (!kind) return false;
  const from = cx.lineStart + line.pos;
  const marks = [cx.elt("MathMark", from, from + 2)];
  if (kind === "single") {
    const end = from + line.text.slice(line.pos).trimEnd().length;
    marks.push(cx.elt("MathMark", end - 2, end));
    cx.nextLine();
    cx.addElement(cx.elt("MathBlock", from, end, marks));
    return true;
  }
  while (cx.nextLine() && lineDepth(line) >= cx.depth) {
    marks.push(...line.markers);
    if (mathFence(line) === "fence") {
      const at = cx.lineStart + line.pos;
      marks.push(cx.elt("MathMark", at, at + 2));
      cx.nextLine();
      break;
    }
  }
  cx.addElement(cx.elt("MathBlock", from, cx.prevLineEnd(), marks));
  return true;
}

/**
 * Math, as GitHub writes it. Display math is a block between lines of `$$`, or a line that
 * starts and ends with `$$`; a block that isn't closed runs to the end of its container, as a
 * fenced block does. Inline math is `` $`…`$ ``; a note ends before its opening `$` rather than
 * being closed by it (see `notes`). A fenced block whose info string is `math` is display math too, but is parsed
 * as the fenced block it is.
 */
export const math: MarkdownConfig = {
  defineNodes: [
    { name: "MathBlock", block: true },
    { name: "InlineMath" },
    { name: "MathMark" },
  ],
  parseBlock: [
    {
      name: "MathBlock",
      before: "FencedCode",
      parse: parseMathBlock,
      endLeaf: (_cx, line) => mathFence(line) !== null,
    },
  ],
  parseInline: [{ name: "InlineMath", parse: parseInlineMath, before: "Note" }],
};
