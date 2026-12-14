import { syntaxTree } from "@codemirror/language";
import {
  type EditorState,
  type Extension,
  Facet,
  StateField,
  type Range,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { codeCharacterWidth, linePadding } from "../theme.ts";
import {
  blockScroll,
  codeScroll,
  ScrollBar,
  scrolled,
  scrolls,
} from "./codeScroll.ts";
import { isDiagram, type Room, textSize } from "./diagram.ts";
import { measuredRoom } from "./hidden.ts";
import { isMathFence } from "./math.ts";

/**
 * How a code block's long lines are laid out. `margin` wraps them at the edge of the text's
 * column. `window` lets the block grow past the column, as far as the view's right edge, and wraps
 * them there. `none` lets the block grow as `window` does, but never wraps its lines: a block whose
 * longest line is wider still scrolls sideways within itself, with a scroll bar of its own.
 */
export type CodeWrap = "margin" | "window" | "none";

const modes: readonly CodeWrap[] = ["margin", "window", "none"];

/** How code blocks lay out their long lines, unless a block's info string says otherwise. */
export const codeWrap = Facet.define<CodeWrap, CodeWrap>({
  combine: (values) => values[0] ?? "margin",
});

/**
 * The layout a fenced block's info string asks for, with a `wrap=` word after the language, as
 * in `python wrap=none`, or null when it asks for none.
 */
export function infoWrap(info: string): CodeWrap | null {
  const word = /(?:^|\s)wrap=(\S+)/.exec(info)?.[1];
  return modes.find((mode) => mode === word) ?? null;
}

/**
 * Characters as wide as two of code, as a terminal counts them: Chinese, Japanese and Korean
 * characters, fullwidth forms and most emoji, which the code font has no glyphs for.
 */
const wide =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{1F300}-\u{1F64F}\u{1F900}-\u{1F9FF}\u{20000}-\u{3FFFD}]/u;

/**
 * The number of columns a line of code takes up, with tab stops four columns apart and wide
 * characters taking up two.
 */
export function codeColumns(text: string): number {
  let n = 0;
  for (const ch of text)
    n = ch === "\t" ? n + 4 - (n % 4) : n + (wide.test(ch) ? 2 : 1);
  return n;
}

/**
 * The width, in ems of the text's size, that a code block's lines take up on one row each, padding
 * included. `longest` is the number of columns its longest line takes up. A block gets one column
 * to spare, for the cursor.
 */
export function codeExtent(longest: number): number {
  return (
    Math.ceil(((longest + 1) * codeCharacterWidth + linePadding) * 10) / 10
  );
}

/**
 * The width, in ems of the text's size, that a code block's lines are laid out in, or null when
 * they keep to the column. `longest` is the number of columns its longest line takes up.
 */
export function codeWidth(
  longest: number,
  mode: CodeWrap,
  room: Room | null,
): number | null {
  if (mode === "margin" || room === null) return null;
  const needed = codeExtent(longest);
  if (needed <= room.column) return null;
  // The room is measured to the nearest tenth of an em, which can be a little past the view's
  // edge, so a block kept to the view stops a tenth short of it.
  const edge = Math.round((room.view - 0.1) * 10) / 10;
  return Math.max(room.column, Math.min(needed, edge));
}

/** The layout a code block asks for, or the default when it asks for none. */
function blockWrap(node: SyntaxNode, state: EditorState): CodeWrap | null {
  if (node.name === "CodeBlock") return state.facet(codeWrap);
  const info = node.getChild("CodeInfo");
  const text = info ? state.doc.sliceString(info.from, info.to) : "";
  if (isDiagram(text) || isMathFence(text)) return null;
  return infoWrap(text) ?? state.facet(codeWrap);
}

/** How a code block is laid out, when it doesn't keep to the column. */
interface BlockLayout {
  mode: CodeWrap;
  /** The width of the block, in ems of the text's size. */
  width: number;
  /** How far the block's lines scroll sideways, in ems of the text's size: 0 when they fit. */
  range: number;
}

function blockLayout(
  node: SyntaxNode,
  state: EditorState,
  room: Room | null,
): BlockLayout | null {
  const mode = blockWrap(node, state);
  if (mode === null) return null;
  const { doc } = state;
  const last = doc.lineAt(node.to).number;
  let longest = 0;
  for (let n = doc.lineAt(node.from).number; n <= last; n++)
    longest = Math.max(longest, codeColumns(doc.line(n).text));
  const width = codeWidth(longest, mode, room);
  if (width === null) return null;
  const range =
    mode === "none"
      ? Math.max(0, Math.round((codeExtent(longest) - width) * 10) / 10)
      : 0;
  return { mode, width, range };
}

function decorate(view: EditorView): DecorationSet {
  const { state } = view;
  const { doc } = state;
  const room = measuredRoom(state);
  if (room === null) return Decoration.none;
  const out: Range<Decoration>[] = [];
  const done = new Set<number>();
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter(ref) {
        if (ref.name !== "FencedCode" && ref.name !== "CodeBlock") return;
        if (done.has(ref.from)) return false;
        done.add(ref.from);
        const layout = blockLayout(ref.node, state, room);
        if (layout === null) return false;
        const { mode, width, range } = layout;
        const first = doc.lineAt(ref.from).number;
        const last = doc.lineAt(ref.to).number;
        let style = `width: ${width}em; box-sizing: border-box;`;
        if (mode === "none") style += " white-space: pre;";
        if (range === 0) {
          const line = Decoration.line({ attributes: { style } });
          for (let n = first; n <= last; n++)
            out.push(line.range(doc.line(n).from));
          return false;
        }
        // The lines of a block that scrolls are cut off at its edges, and those between its fences
        // are moved left together by its scroll.
        const max = range * textSize(view);
        const px = Math.min(blockScroll(state, ref.from), max);
        const fence = Decoration.line({
          attributes: { style: `${style} overflow: clip;` },
        });
        const line = Decoration.line(
          scrolled(ref.from, range, `${style} overflow: clip;`, px),
        );
        const fenced = ref.name === "FencedCode";
        const close = ref.node.lastChild;
        const closed =
          fenced &&
          last > first &&
          close?.name === "CodeMark" &&
          close.from >= doc.line(last).from;
        for (let n = first; n <= last; n++) {
          const isFence = (fenced && n === first) || (closed && n === last);
          out.push((isFence ? fence : line).range(doc.line(n).from));
        }
        return false;
      },
    });
  }
  return Decoration.set(out, true);
}

/**
 * A scroll bar under each code block whose lines are wider than it and don't wrap. Block widgets
 * can't come from a view plugin, so the bars are kept for the whole document.
 */
function scrollBars(state: EditorState): DecorationSet {
  const room = measuredRoom(state);
  if (room === null) return Decoration.none;
  const { doc } = state;
  const out: Range<Decoration>[] = [];
  syntaxTree(state).iterate({
    enter(ref) {
      if (ref.name !== "FencedCode" && ref.name !== "CodeBlock")
        return !/^(Paragraph|ATXHeading\d|SetextHeading\d|Table|HTMLBlock)$/.test(
          ref.name,
        );
      const layout = blockLayout(ref.node, state, room);
      if (layout && layout.range > 0)
        out.push(
          Decoration.widget({
            widget: new ScrollBar(ref.from, layout.width, layout.range),
            block: true,
            side: 1,
          }).range(doc.lineAt(ref.to).to),
        );
      return false;
    },
  });
  return Decoration.set(out, true);
}

const bars = StateField.define<DecorationSet>({
  create: scrollBars,
  update(value, tr) {
    const { startState, state } = tr;
    return tr.docChanged ||
      measuredRoom(startState) !== measuredRoom(state) ||
      startState.facet(codeWrap) !== state.facet(codeWrap) ||
      syntaxTree(startState) !== syntaxTree(state)
      ? scrollBars(state)
      : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/**
 * Lays out the lines of code blocks as `codeWrap`, or their own info strings, say. The width
 * depends on the room the view has, which `hidden.ts` measures, so the lines are laid out again
 * whenever it changes.
 */
const layout = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = decorate(view);
    }

    update(update: ViewUpdate) {
      const { startState, state } = update;
      if (
        update.docChanged ||
        update.viewportChanged ||
        measuredRoom(startState) !== measuredRoom(state) ||
        startState.facet(codeWrap) !== state.facet(codeWrap) ||
        syntaxTree(startState) !== syntaxTree(state) ||
        startState.field(scrolls) !== state.field(scrolls)
      )
        this.decorations = decorate(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** Lays out code blocks' long lines as `mode` says, unless a block's info string says otherwise. */
export function codeLayout(mode: CodeWrap): Extension {
  return [codeWrap.of(mode), codeScroll(), layout, bars];
}
