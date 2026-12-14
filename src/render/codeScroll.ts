import {
  type ChangeDesc,
  EditorSelection,
  type EditorState,
  type Extension,
  MapMode,
  Prec,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  type EditorView,
  keymap,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { textSize } from "./diagram.ts";
import { measuredRoom } from "./hidden.ts";

/**
 * How far a code block whose lines don't wrap is scrolled sideways: how many pixels its lines are
 * moved left. The block is known by the position it starts at.
 */
export interface Scroll {
  at: number;
  px: number;
}

/** The scrolls of the blocks scrolled away from their start, after `scroll` is set. */
export function withScroll(
  list: readonly Scroll[],
  scroll: Scroll,
): readonly Scroll[] {
  const rest = list.filter((s) => s.at !== scroll.at);
  return scroll.px > 0 ? [...rest, scroll] : rest;
}

/** The scrolls of the blocks after a change, which drops those whose start it deleted. */
export function mapScrolls(
  list: readonly Scroll[],
  changes: ChangeDesc,
): readonly Scroll[] {
  const out: Scroll[] = [];
  for (const { at, px } of list) {
    const mapped = changes.mapPos(at, 1, MapMode.TrackDel);
    if (mapped !== null) out.push({ at: mapped, px });
  }
  return out;
}

/**
 * The scroll that keeps a point at `x` in view between `left` and `right`, scrolled no further
 * than `max`. Scrolling by one pixel moves the point a pixel left.
 */
export function follow(
  px: number,
  x: number,
  left: number,
  right: number,
  max: number,
): number {
  let next = px;
  if (x < left) next = px - (left - x);
  else if (x > right) next = px + (x - right);
  return Math.round(Math.max(0, Math.min(max, next)));
}

/**
 * How far a sideways wheel turn, or a vertical one with Shift held, scrolls, in pixels, or null
 * when the turn is mostly up or down and scrolls the view instead.
 */
export function wheelDelta(event: {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  shiftKey: boolean;
}): number | null {
  // A wheel that counts lines or pages is converted at a line to 16 pixels and a page to 800.
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 800 : 1;
  const x = event.shiftKey && event.deltaX === 0 ? event.deltaY : event.deltaX;
  const y = event.shiftKey && event.deltaX === 0 ? 0 : event.deltaY;
  if (x === 0 || Math.abs(x) < Math.abs(y)) return null;
  return x * unit;
}

/** Sets a block's scroll. */
export const setScroll = StateEffect.define<Scroll>({
  map: ({ at, px }, changes) => {
    const mapped = changes.mapPos(at, 1, MapMode.TrackDel);
    return mapped === null ? undefined : { at: mapped, px };
  },
});

/** The scrolls of the blocks that are scrolled away from their start. */
export const scrolls = StateField.define<readonly Scroll[]>({
  create: () => [],
  update(value, tr) {
    let out = tr.docChanged ? mapScrolls(value, tr.changes) : value;
    for (const effect of tr.effects)
      if (effect.is(setScroll)) out = withScroll(out, effect.value);
    return out;
  },
});

/** How far the block that starts at `at` is scrolled, in pixels, before it is kept to its range. */
export function blockScroll(state: EditorState, at: number): number {
  return state.field(scrolls, false)?.find((s) => s.at === at)?.px ?? 0;
}

/**
 * The attributes of a line of code in a block that scrolls: the block's start, its range in ems
 * and its scroll, which the theme moves the line's text left by.
 */
export function scrolled(at: number, range: number, style: string, px: number) {
  return {
    class: "sg-scroll-line",
    attributes: {
      style: `${style} --sg-scroll: ${px}px;`,
      "data-scroll-at": String(at),
      "data-scroll-range": String(range),
    },
  };
}

/** The block a scrolling line or scroll bar belongs to, and how far it can scroll in pixels. */
function blockOf(
  view: EditorView,
  element: Element | null,
): { at: number; max: number } | null {
  const holder = element?.closest<HTMLElement>("[data-scroll-at]");
  if (!holder) return null;
  return {
    at: Number(holder.dataset.scrollAt),
    max: Number(holder.dataset.scrollRange) * textSize(view),
  };
}

/** Scrolls a block, kept to its range. */
function scrollTo(view: EditorView, at: number, px: number, max: number) {
  const next = Math.round(Math.max(0, Math.min(max, px)));
  const current = Math.min(blockScroll(view.state, at), max);
  if (next !== Math.round(current))
    view.dispatch({ effects: setScroll.of({ at, px: next }) });
}

/** The scroll each scroll bar was last given to keep it in step with its block. */
const given = new WeakMap<HTMLElement, number>();

/**
 * The scroll bar under a block that scrolls. Its content is as wide as the block's lines, so that
 * it scrolls as far as they do.
 */
export class ScrollBar extends WidgetType {
  constructor(
    readonly at: number,
    readonly width: number,
    readonly range: number,
  ) {
    super();
  }

  override eq(other: ScrollBar) {
    return (
      this.at === other.at &&
      this.width === other.width &&
      this.range === other.range
    );
  }

  override toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument;
    const bar = doc.createElement("div");
    bar.className = "sg-scrollbar";
    bar.style.width = `${this.width}em`;
    bar.dataset.scrollAt = String(this.at);
    bar.dataset.scrollRange = String(this.range);
    const content = doc.createElement("div");
    content.className = "sg-scrollbar-content";
    content.style.width = `${this.width + this.range}em`;
    bar.append(content);
    bar.addEventListener("scroll", () => {
      const block = blockOf(view, bar);
      // A bar the editor has taken out reads as scrolled to its start, and a scroll the bar was
      // given to keep it in step with its block may arrive after the block has scrolled on.
      if (
        block &&
        bar.isConnected &&
        Math.abs(bar.scrollLeft - (given.get(bar) ?? -1)) >= 1
      )
        scrollTo(view, block.at, bar.scrollLeft, block.max);
    });
    return bar;
  }

  override get estimatedHeight() {
    return 12;
  }
}

/**
 * Keeps the scroll bars in step with their blocks' scrolls, turns sideways wheel turns over a
 * block's lines into scrolls of the block, and scrolls a block to keep the cursor in view.
 */
const scroller = ViewPlugin.fromClass(
  class {
    constructor(readonly view: EditorView) {
      view.contentDOM.addEventListener("wheel", this.wheel, { passive: false });
      this.sync();
    }

    update(update: ViewUpdate) {
      this.sync();
      // A change in the room lays the block out again, as when an edit brings in a change's
      // buttons, and can leave the cursor out of view.
      if (
        update.selectionSet ||
        update.transactions.some((tr) => tr.scrollIntoView) ||
        measuredRoom(update.startState) !== measuredRoom(update.state)
      )
        this.follow();
    }

    destroy() {
      this.view.contentDOM.removeEventListener("wheel", this.wheel);
    }

    wheel = (event: WheelEvent) => {
      const target = event.target as Element | null;
      // A scroll bar scrolls itself.
      if (!target || target.closest(".sg-scrollbar")) return;
      const block = blockOf(this.view, target.closest(".sg-scroll-line"));
      const delta = wheelDelta(event);
      if (!block || delta === null) return;
      event.preventDefault();
      const { at, max } = block;
      scrollTo(
        this.view,
        at,
        Math.min(blockScroll(this.view.state, at), max) + delta,
        max,
      );
    };

    /**
     * Scrolls each scroll bar as far as its block, and cuts the layers drawn under and over the
     * text, such as the selection, off at the left of the lines and the right of the view, as a
     * block that scrolls cuts its lines off.
     */
    sync() {
      this.view.requestMeasure({
        key: this,
        read: (view) => {
          const scroller = view.scrollDOM;
          const padding = Number.parseFloat(
            view.dom.ownerDocument.defaultView?.getComputedStyle(scroller)
              .paddingRight ?? "",
          );
          const left = view.contentDOM.getBoundingClientRect().left;
          const right =
            scroller.getBoundingClientRect().left +
            (scroller.clientLeft + scroller.clientWidth - (padding || 0)) *
              view.scaleX;
          return [
            ...scroller.querySelectorAll<HTMLElement>(":scope > .cm-layer"),
          ].map((layer) => {
            const box = layer.getBoundingClientRect();
            const scale = view.scaleX || 1;
            return {
              layer,
              width: `${(right - box.left) / scale}px`,
              clip: `inset(-100000px 0 -100000px ${(left - box.left) / scale}px)`,
            };
          });
        },
        write: (layers, view) => {
          for (const { layer, width, clip } of layers) {
            // A layer reaches to the view's right edge and is cut off there, so that what it
            // draws past the edge doesn't make the view scroll sideways.
            layer.style.width = width;
            layer.style.overflowX = "clip";
            layer.style.clipPath = clip;
          }
          for (const bar of view.contentDOM.querySelectorAll<HTMLElement>(
            ".sg-scrollbar",
          )) {
            const block = blockOf(view, bar);
            if (!block) continue;
            const px = Math.min(blockScroll(view.state, block.at), block.max);
            if (Math.abs(bar.scrollLeft - px) >= 1) {
              bar.scrollLeft = px;
              given.set(bar, bar.scrollLeft);
            }
          }
        },
      });
    }

    /** Scrolls the block the cursor is in, if any, to keep the cursor in view. */
    follow() {
      this.view.requestMeasure({
        read: (view) => {
          const { head } = view.state.selection.main;
          const line = scrollLine(view, head);
          const block = blockOf(view, line ?? null);
          const coords = view.coordsAtPos(head);
          if (!line || !block || !coords) return null;
          const style =
            view.dom.ownerDocument.defaultView?.getComputedStyle(line);
          const rect = line.getBoundingClientRect();
          const scale = view.scaleX || 1;
          const left =
            rect.left / scale + Number.parseFloat(style?.paddingLeft ?? "0");
          const right =
            rect.right / scale - Number.parseFloat(style?.paddingRight ?? "0");
          const px = Math.min(blockScroll(view.state, block.at), block.max);
          return {
            at: block.at,
            max: block.max,
            px: follow(px, coords.left / scale, left, right, block.max),
          };
        },
        write: (next, view) => {
          // A measurement can't update the state, so the scroll is set just after it.
          if (next)
            queueMicrotask(() => scrollTo(view, next.at, next.px, next.max));
        },
      });
    }
  },
);

/** Lets code blocks whose lines don't wrap scroll sideways within themselves. */
export function codeScroll(): Extension {
  return [
    scrolls,
    scroller,
    Prec.high(
      keymap.of([
        {
          key: "Home",
          run: (view) => lineBoundary(view, false, false),
          shift: (view) => lineBoundary(view, false, true),
        },
        {
          key: "End",
          run: (view) => lineBoundary(view, true, false),
          shift: (view) => lineBoundary(view, true, true),
        },
      ]),
    ),
  ];
}

/** The drawn line of a block that scrolls that holds `pos`, if there is one. */
function scrollLine(view: EditorView, pos: number): HTMLElement | undefined {
  const start = view.state.doc.lineAt(pos).from;
  return [
    ...view.contentDOM.querySelectorAll<HTMLElement>(".sg-scroll-line"),
  ].find((element) => view.posAtDOM(element) === start);
}

/**
 * Where Home or End takes a cursor at `offset` in a line of `text`, as an offset in the line: the
 * line's end, or the end of its indentation, unless the cursor is there already, when it is the
 * line's start.
 */
export function boundary(
  text: string,
  offset: number,
  forward: boolean,
): number {
  if (forward) return text.length;
  const indent = /^\s*/.exec(text)?.[0].length ?? 0;
  return offset === indent ? 0 : indent;
}

/**
 * Moves the cursor, or extends the selection, to the start or the end of its line, as Home and End
 * do, for a cursor in a block that scrolls. A line that wraps has its row's ends found at the view's
 * edges, which for a line that scrolls are wherever its text is cut off. Home goes to the end of
 * the line's indentation first, unless the cursor is there already.
 */
function lineBoundary(
  view: EditorView,
  forward: boolean,
  extend: boolean,
): boolean {
  const { state } = view;
  const { ranges, mainIndex } = state.selection;
  if (!ranges.some((range) => scrollLine(view, range.head))) return false;
  const moved = ranges.map((range) => {
    let head: number;
    if (scrollLine(view, range.head)) {
      const line = state.doc.lineAt(range.head);
      head = line.from + boundary(line.text, range.head - line.from, forward);
    } else head = view.moveToLineBoundary(range, forward, true).head;
    return extend
      ? EditorSelection.range(range.anchor, head)
      : EditorSelection.cursor(head);
  });
  view.dispatch({
    selection: EditorSelection.create(moved, mainIndex),
    scrollIntoView: true,
    userEvent: "select",
  });
  return true;
}
