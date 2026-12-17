import { searchPanelOpen, setSearchQuery } from "@codemirror/search";
import type { Extension } from "@codemirror/state";
import {
  type BlockInfo,
  BlockType,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import type { Block } from "./changes/model.ts";
import { shownChanges } from "./changes/view.ts";
import { currentMatch, type Matches, panelMatches } from "./search.ts";

/** Width of the minimap strip in CSS pixels. */
export const minimapWidth = 40;

/**
 * The class on the minimap while the view is wide enough to show it. The theme hides the minimap
 * without it, and with it keeps the text and gutters out from under the minimap.
 */
export const minimapShownClass = "sg-minimap-shown";

/** Maximum vertical scale (minimap pixels per document pixel) when the whole document fits easily. */
const maxScale = 0.12;

/** Minimum height of the draggable viewport slider, in CSS pixels. */
const minSliderHeight = 16;

/** Minimum height of a diff highlight band, in CSS pixels, so single-line changes stay visible. */
const minMarkerHeight = 4;

/** Height of a search match's mark, in CSS pixels. */
const matchMarkHeight = 2;

/** Height of the current search match's mark, in CSS pixels, taller so that it stands out. */
const currentMatchMarkHeight = 3;

/**
 * Width of the solid bars at either edge of a change band, in CSS pixels. Search matches' marks
 * are inset by it, so that the bars show beside them.
 */
const bandEdge = 3;

/** A diff marker on the minimap, in zero-based document line coordinates. */
export interface DiffMarker {
  kind: "added" | "removed";
  fromLine: number;
  toLine: number;
}

/** Vertical pixel range inside the document. */
export interface PixelSpan {
  top: number;
  bottom: number;
}

/**
 * Returns the vertical pixel bounds of the line's own content inside `block`, excluding any
 * `WidgetBefore` or `WidgetAfter` block widgets (such as removed-lines diffs) attached to it.
 */
export function lineContentSpan(block: BlockInfo): PixelSpan {
  if (!Array.isArray(block.type)) {
    return { top: block.top, bottom: block.bottom };
  }
  const content = block.type.find(
    (part) =>
      part.type === BlockType.Text || part.type === BlockType.WidgetRange,
  );
  return content
    ? { top: content.top, bottom: content.bottom }
    : { top: block.top, bottom: block.bottom };
}

/**
 * Returns the vertical pixel bounds of block widgets attached before or after a line (such as a
 * removed-lines diff block), or null when none are attached on that side.
 */
export function attachedWidgetSpan(
  block: BlockInfo,
  side: "before" | "after",
): PixelSpan | null {
  if (!Array.isArray(block.type)) return null;
  const target =
    side === "before" ? BlockType.WidgetBefore : BlockType.WidgetAfter;
  const widgets = block.type.filter((part) => part.type === target);
  if (widgets.length === 0) return null;
  const first = widgets[0] as BlockInfo;
  const last = widgets[widgets.length - 1] as BlockInfo;
  return { top: first.top, bottom: last.bottom };
}

/** Vertical mapping between document lines, scroll position, and minimap pixels. */
export interface MinimapLayout {
  /** Rendered height of the document inside the minimap, in CSS pixels. */
  contentHeight: number;
  /** Minimap pixels per rendered document pixel. */
  scale: number;
  /** Top offset of the viewport slider, in CSS pixels. */
  sliderTop: number;
  /** Height of the viewport slider, in CSS pixels. */
  sliderHeight: number;
}

/** Collects added and removed diff ranges from the editor's current change blocks. */
export function diffMarkers(
  blocks: readonly Block[],
  docLines: number,
): DiffMarker[] {
  const markers: DiffMarker[] = [];
  for (const block of blocks) {
    const { fromB, toB } = block.hunk;
    if (toB > fromB) {
      markers.push({
        kind: "added",
        fromLine: Math.max(0, Math.min(fromB, docLines)),
        toLine: Math.max(0, Math.min(toB, docLines)),
      });
    }
    for (const removal of block.removals) {
      const line = Math.max(0, Math.min(removal.at, docLines));
      markers.push({ kind: "removed", fromLine: line, toLine: line });
    }
  }
  return markers;
}

/**
 * Merges marks of one height, at tops in CSS pixels in ascending order, into runs that don't
 * overlap. Each top is snapped to a device pixel, so that marks on the same pixel row become one,
 * and the runs come back as alternating tops and bottoms in CSS pixels. A document with thousands
 * of matches has far fewer runs than matches, since the minimap has only so many rows.
 */
export function mergeMarks(
  tops: ArrayLike<number>,
  height: number,
  dpr = 1,
): number[] {
  const runs: number[] = [];
  const rows = Math.max(1, Math.round(height * dpr));
  let start = Number.NaN;
  let end = Number.NaN;
  for (let i = 0; i < tops.length; i++) {
    const row = Math.round((tops[i] ?? 0) * dpr);
    if (row <= end) {
      end = Math.max(end, row + rows);
      continue;
    }
    if (!Number.isNaN(start)) runs.push(start / dpr, end / dpr);
    start = row;
    end = row + rows;
  }
  if (!Number.isNaN(start)) runs.push(start / dpr, end / dpr);
  return runs;
}

/** Computes the minimap's document height, per-line pitch, and viewport slider geometry. */
export function minimapLayout(
  minimapHeight: number,
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
): MinimapLayout {
  const height = Math.max(0, minimapHeight);
  if (height <= 0 || scrollHeight <= 0 || clientHeight <= 0) {
    return { contentHeight: 0, scale: 0, sliderTop: 0, sliderHeight: 0 };
  }
  const contentHeight = Math.min(height, scrollHeight * maxScale);
  const scale = contentHeight / scrollHeight;
  const sliderHeight = Math.min(
    contentHeight,
    Math.max(minSliderHeight, clientHeight * scale),
  );
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  const scrollFraction =
    maxScroll > 0 ? Math.min(1, Math.max(0, scrollTop / maxScroll)) : 0;
  const sliderTop = scrollFraction * (contentHeight - sliderHeight);
  return { contentHeight, scale, sliderTop, sliderHeight };
}

/** Maps a pointer's Y coordinate inside the minimap to the editor's target `scrollTop`. */
export function yToScrollTop(
  pointerY: number,
  layout: MinimapLayout,
  scrollHeight: number,
  clientHeight: number,
): number {
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  if (maxScroll <= 0 || layout.contentHeight <= 0) return 0;
  const travel = layout.contentHeight - layout.sliderHeight;
  if (travel <= 0) return 0;
  const desiredTop = pointerY - layout.sliderHeight / 2;
  const fraction = Math.min(1, Math.max(0, desiredTop / travel));
  return fraction * maxScroll;
}

/** Reads a CSS custom property from the editor root, falling back when unstyled. */
function token(view: EditorView, name: string, fallback: string): string {
  const win = view.dom.ownerDocument.defaultView;
  const value = win?.getComputedStyle(view.dom).getPropertyValue(name).trim();
  return value || fallback;
}

class MinimapPlugin {
  private readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly slider: HTMLElement;
  private readonly observer: ResizeObserver | null = null;
  private dragging = false;
  private dragOffset = 0;
  private lastBlocks: readonly Block[] = [];
  private lastDark = false;
  private lastWidth = 0;
  private lastHeight = 0;
  private rafId: number | null = null;
  /** The merged marks of the search matches, and what they were worked out from. */
  private matchRuns: number[] = [];
  private runsMatches: Matches | null = null;
  private runsKey = "";
  /** Whether the heights of lines have changed since the marks were worked out. */
  private heightsChanged = true;

  constructor(private readonly view: EditorView) {
    const doc = view.dom.ownerDocument;
    this.root = doc.createElement("div");
    this.root.className = "sg-minimap";
    this.root.setAttribute("aria-hidden", "true");

    this.canvas = doc.createElement("canvas");
    this.canvas.className = "sg-minimap-canvas";

    this.slider = doc.createElement("div");
    this.slider.className = "sg-minimap-slider";

    this.root.append(this.canvas, this.slider);
    view.dom.append(this.root);

    view.scrollDOM.addEventListener("scroll", this.onScroll, { passive: true });
    this.root.addEventListener("pointerdown", this.onPointerDown);
    this.root.addEventListener("pointermove", this.onPointerMove);
    this.root.addEventListener("pointerup", this.onPointerUp);
    this.root.addEventListener("pointercancel", this.onPointerUp);
    this.root.addEventListener("wheel", this.onWheel, { passive: false });

    const ResizeObs = doc.defaultView?.ResizeObserver;
    if (ResizeObs) {
      this.observer = new ResizeObs(() => this.scheduleDraw());
      this.observer.observe(view.scrollDOM);
    }

    this.lastBlocks = shownChanges(view.state);
    this.lastDark = view.dom.classList.contains("sg-dark");
    this.scheduleDraw();
  }

  update(update: ViewUpdate) {
    const blocks = shownChanges(update.state);
    const dark = this.view.dom.classList.contains("sg-dark");
    // A change to the document or to the height of a line changes the geometry too.
    if (update.geometryChanged) this.heightsChanged = true;
    if (
      update.docChanged ||
      update.selectionSet ||
      update.geometryChanged ||
      blocks !== this.lastBlocks ||
      dark !== this.lastDark ||
      searchPanelOpen(update.state) !== searchPanelOpen(update.startState) ||
      update.transactions.some((tr) =>
        tr.effects.some((effect) => effect.is(setSearchQuery)),
      )
    ) {
      this.lastBlocks = blocks;
      this.lastDark = dark;
      this.scheduleDraw();
    }
  }

  destroy() {
    if (this.rafId !== null) {
      this.view.dom.ownerDocument.defaultView?.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.observer?.disconnect();
    this.view.scrollDOM.removeEventListener("scroll", this.onScroll);
    this.root.removeEventListener("pointerdown", this.onPointerDown);
    this.root.removeEventListener("pointermove", this.onPointerMove);
    this.root.removeEventListener("pointerup", this.onPointerUp);
    this.root.removeEventListener("pointercancel", this.onPointerUp);
    this.root.removeEventListener("wheel", this.onWheel);
    this.root.remove();
  }

  private scheduleDraw() {
    if (this.rafId !== null) return;
    const win = this.view.dom.ownerDocument.defaultView;
    if (!win?.requestAnimationFrame) {
      this.draw();
      return;
    }
    this.rafId = win.requestAnimationFrame(() => {
      this.rafId = null;
      this.draw();
    });
  }

  /**
   * Shows the minimap only when the view has room for the text column and its gutters with the
   * minimap's width clear on both sides, so that the column stays centred at its full measure and
   * nothing the user can click lies under the minimap. Text that fills the view has no column to
   * keep centred, so it only gives up the minimap's width on the right.
   */
  private updateShown(): boolean {
    const win = this.view.dom.ownerDocument.defaultView;
    const maxWidth = win?.getComputedStyle(this.view.contentDOM).maxWidth;
    let shown = true;
    if (maxWidth && maxWidth !== "none") {
      let used = Number.parseFloat(maxWidth) || 0;
      for (const gutters of this.view.scrollDOM.querySelectorAll<HTMLElement>(
        ":scope > .cm-gutters",
      ))
        used += gutters.offsetWidth;
      shown = used + 2 * minimapWidth <= this.view.scrollDOM.clientWidth;
    }
    this.root.classList.toggle(minimapShownClass, shown);
    return shown;
  }

  private positionRoot() {
    const scroller = this.view.scrollDOM;
    const scrollbar = Math.max(0, scroller.offsetWidth - scroller.clientWidth);
    this.root.style.top = `${scroller.offsetTop}px`;
    this.root.style.height = `${scroller.clientHeight}px`;
    this.root.style.right = `${scrollbar}px`;
  }

  private currentLayout(): MinimapLayout {
    const scroller = this.view.scrollDOM;
    return minimapLayout(
      scroller.clientHeight,
      scroller.scrollTop,
      Math.max(scroller.scrollHeight, this.view.contentHeight),
      scroller.clientHeight,
    );
  }

  private updateSlider(layout = this.currentLayout()) {
    this.slider.style.top = `${layout.sliderTop}px`;
    this.slider.style.height = `${layout.sliderHeight}px`;
  }

  private draw() {
    if (!this.updateShown()) return;
    this.positionRoot();
    const scroller = this.view.scrollDOM;
    const width = minimapWidth;
    const height = scroller.clientHeight;
    const layout = this.currentLayout();
    this.updateSlider(layout);

    if (height <= 0) return;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;

    const dpr = this.view.dom.ownerDocument.defaultView?.devicePixelRatio ?? 1;
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (this.lastWidth !== pixelWidth || this.lastHeight !== pixelHeight) {
      this.canvas.width = pixelWidth;
      this.canvas.height = pixelHeight;
      this.lastWidth = pixelWidth;
      this.lastHeight = pixelHeight;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const { doc } = this.view.state;
    const win = this.view.dom.ownerDocument.defaultView;
    const paddingTop =
      Number.parseFloat(
        win?.getComputedStyle(this.view.contentDOM).paddingTop ?? "0",
      ) || 0;
    const heading = token(this.view, "--sg-heading", "#004674");
    const addedBar = token(this.view, "--sg-added-bar", "#3a9d46");
    const removedBar = token(this.view, "--sg-removed-bar", "#cf4338");

    const markers = diffMarkers(this.lastBlocks, doc.lines);
    const toMinimapY = (docY: number) => (docY + paddingTop) * layout.scale;

    // Draw full-width diff bands using each block's actual rendered vertical bounds.
    for (const marker of markers) {
      if (marker.kind === "added") {
        const first = lineContentSpan(
          this.view.lineBlockAt(doc.line(marker.fromLine + 1).from),
        );
        const last = lineContentSpan(
          this.view.lineBlockAt(doc.line(marker.toLine).from),
        );
        const top = toMinimapY(first.top);
        const span = Math.max(
          minMarkerHeight,
          (last.bottom - first.top) * layout.scale,
        );
        ctx.fillStyle = addedBar;
        ctx.globalAlpha = 0.45;
        ctx.fillRect(0, top, width, span);
        ctx.globalAlpha = 1;
        ctx.fillRect(0, top, bandEdge, span);
        ctx.fillRect(width - bandEdge, top, bandEdge, span);
      } else {
        const atEnd = marker.fromLine >= doc.lines;
        const hostBlock = this.view.lineBlockAt(
          atEnd ? doc.length : doc.line(marker.fromLine + 1).from,
        );
        const widgetSpan = attachedWidgetSpan(
          hostBlock,
          atEnd ? "after" : "before",
        );
        const removedTop = widgetSpan
          ? widgetSpan.top
          : atEnd
            ? lineContentSpan(hostBlock).bottom
            : lineContentSpan(hostBlock).top;
        const removedBottom = widgetSpan ? widgetSpan.bottom : removedTop;
        const top = toMinimapY(removedTop);
        const span = Math.max(
          minMarkerHeight,
          (removedBottom - removedTop) * layout.scale,
        );
        ctx.fillStyle = removedBar;
        ctx.globalAlpha = 0.55;
        ctx.fillRect(0, top, width, span);
        ctx.globalAlpha = 1;
        ctx.fillRect(0, top, bandEdge, span);
        ctx.fillRect(width - bandEdge, top, bandEdge, span);
      }
    }

    // The search matches, inset so that a change band's edge bars show beside them.
    const matches = panelMatches(this.view);
    const markWidth = width - 2 * bandEdge;
    if (matches) {
      const runs = this.markMatches(matches, toMinimapY, dpr);
      ctx.fillStyle = token(this.view, "--sg-match-mark", "#a466bf");
      ctx.globalAlpha = 1;
      for (let i = 0; i < runs.length; i += 2) {
        const top = runs[i] ?? 0;
        ctx.fillRect(bandEdge, top, markWidth, (runs[i + 1] ?? top) - top);
      }
    }

    const { main } = this.view.state.selection;
    const headSpan = lineContentSpan(this.view.lineBlockAt(main.head));
    ctx.fillStyle = heading;
    ctx.globalAlpha = 0.65;
    ctx.fillRect(0, toMinimapY(headSpan.top), width, 1.5);

    // The current match, over the cursor's line, which is usually its own line. The inset leaves
    // the ends of the cursor's line showing.
    const current = matches ? currentMatch(matches, main) : -1;
    if (matches && current >= 0) {
      const span = lineContentSpan(
        this.view.lineBlockAt(matches.from[current] ?? 0),
      );
      const top = Math.round(toMinimapY(span.top) * dpr) / dpr;
      ctx.fillStyle = token(this.view, "--sg-current-match-mark", "#d9730d");
      ctx.globalAlpha = 1;
      ctx.fillRect(bandEdge, top, markWidth, currentMatchMarkHeight);
    }

    ctx.restore();
  }

  /**
   * The marks of the search matches, merged into runs. They are worked out again only when the
   * matches, the heights of the lines or the scale change, so that moving the cursor or going to
   * the next match only paints them. Matches on one line share its mark, so the line's position is
   * looked up once for all of them.
   */
  private markMatches(
    matches: Matches,
    toMinimapY: (docY: number) => number,
    dpr: number,
  ): number[] {
    const key = `${toMinimapY(0)} ${toMinimapY(1)} ${dpr}`;
    if (
      matches === this.runsMatches &&
      key === this.runsKey &&
      !this.heightsChanged
    )
      return this.matchRuns;
    const tops = new Float64Array(matches.from.length);
    let lineEnd = -1;
    let top = 0;
    for (let i = 0; i < tops.length; i++) {
      const from = matches.from[i] ?? 0;
      if (from > lineEnd) {
        const block = this.view.lineBlockAt(from);
        lineEnd = block.to;
        top = toMinimapY(lineContentSpan(block).top);
      }
      tops[i] = top;
    }
    this.matchRuns = mergeMarks(tops, matchMarkHeight, dpr);
    this.runsMatches = matches;
    this.runsKey = key;
    this.heightsChanged = false;
    return this.matchRuns;
  }

  private readonly onScroll = () => {
    this.updateSlider();
  };

  private readonly onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const rect = this.root.getBoundingClientRect();
    const pointerY = event.clientY - rect.top;
    const layout = this.currentLayout();
    this.dragging = true;
    this.root.setPointerCapture?.(event.pointerId);
    if (
      pointerY >= layout.sliderTop &&
      pointerY <= layout.sliderTop + layout.sliderHeight
    ) {
      this.dragOffset = pointerY - (layout.sliderTop + layout.sliderHeight / 2);
    } else {
      this.dragOffset = 0;
      this.scrollTo(pointerY);
    }
  };

  private readonly onPointerMove = (event: PointerEvent) => {
    if (!this.dragging) return;
    const rect = this.root.getBoundingClientRect();
    this.scrollTo(event.clientY - rect.top - this.dragOffset);
  };

  private readonly onPointerUp = (event: PointerEvent) => {
    if (!this.dragging) return;
    this.dragging = false;
    if (this.root.hasPointerCapture?.(event.pointerId)) {
      this.root.releasePointerCapture(event.pointerId);
    }
  };

  private readonly onWheel = (event: WheelEvent) => {
    event.preventDefault();
    this.view.scrollDOM.scrollTop += event.deltaY;
  };

  private scrollTo(pointerY: number) {
    const scroller = this.view.scrollDOM;
    const layout = this.currentLayout();
    scroller.scrollTop = yToScrollTop(
      pointerY,
      layout,
      Math.max(scroller.scrollHeight, this.view.contentHeight),
      scroller.clientHeight,
    );
    this.updateSlider();
  }
}

/**
 * A minimap docked to the right edge of the editor, marking the document's changes, the matches
 * the find panel has found, the cursor's line and the part of the document in view. It doesn't
 * draw the shape of the text: CodeMirror estimates the heights of lines out of view, so a sketch of
 * the lines would shift as they are measured.
 */
export function minimap(): Extension {
  return ViewPlugin.fromClass(MinimapPlugin);
}
