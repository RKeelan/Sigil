import { syntaxTree } from "@codemirror/language";
import {
  type EditorState,
  type Extension,
  Facet,
  type Range,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { codeCharacterWidth, linePadding } from "../theme.ts";
import { columns, isDiagram, type Room } from "./diagram.ts";
import { measuredRoom } from "./hidden.ts";
import { isMathFence } from "./math.ts";

/**
 * How a code block's long lines are laid out. `margin` wraps them at the edge of the text's
 * column. `window` lets the block grow past the column, as far as the view's right edge, and wraps
 * them there. `none` lets the block grow as wide as its longest line, so that its lines never
 * wrap, and the view scrolls sideways when the block is wider than the view.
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
 * The width, in ems of the text's size, that a code block's lines are laid out in, or null when
 * they keep to the column. `longest` is the number of columns its longest line takes up. A block
 * gets one column to spare, for the cursor.
 */
export function codeWidth(
  longest: number,
  mode: CodeWrap,
  room: Room | null,
): number | null {
  if (mode === "margin" || room === null) return null;
  const needed =
    Math.ceil(((longest + 1) * codeCharacterWidth + linePadding) * 10) / 10;
  if (needed <= room.column) return null;
  // The room is measured to the nearest tenth of an em, which can be a little past the view's
  // edge, so a block kept to the view stops a tenth short of it.
  const edge = Math.round((room.view - 0.1) * 10) / 10;
  return mode === "window"
    ? Math.max(room.column, Math.min(needed, edge))
    : needed;
}

/** The layout a code block asks for, or the default when it asks for none. */
function blockWrap(node: SyntaxNode, state: EditorState): CodeWrap | null {
  if (node.name === "CodeBlock") return state.facet(codeWrap);
  const info = node.getChild("CodeInfo");
  const text = info ? state.doc.sliceString(info.from, info.to) : "";
  if (isDiagram(text) || isMathFence(text)) return null;
  return infoWrap(text) ?? state.facet(codeWrap);
}

/**
 * The width, in ems of the text's size, that a code block's lines are laid out in, or null when
 * they keep to the column or the room isn't measured yet.
 */
export function blockWidth(
  node: SyntaxNode,
  state: EditorState,
  room: Room | null = measuredRoom(state),
): number | null {
  const mode = blockWrap(node, state);
  if (mode === null) return null;
  const { doc } = state;
  const last = doc.lineAt(node.to).number;
  let longest = 0;
  for (let n = doc.lineAt(node.from).number; n <= last; n++)
    longest = Math.max(longest, columns(doc.line(n).text));
  return codeWidth(longest, mode, room);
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
        const width = blockWidth(ref.node, state, room);
        if (width === null) return false;
        const mode = blockWrap(ref.node, state);
        const first = doc.lineAt(ref.from).number;
        const last = doc.lineAt(ref.to).number;
        const style = `width: ${width}em; box-sizing: border-box;${
          mode === "none" ? " white-space: pre;" : ""
        }`;
        const line = Decoration.line({ attributes: { style } });
        for (let n = first; n <= last; n++)
          out.push(line.range(doc.line(n).from));
        return false;
      },
    });
  }
  return Decoration.set(out, true);
}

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
        syntaxTree(startState) !== syntaxTree(state)
      )
        this.decorations = decorate(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

/** Lays out code blocks' long lines as `mode` says, unless a block's info string says otherwise. */
export function codeLayout(mode: CodeWrap): Extension {
  return [codeWrap.of(mode), layout];
}
