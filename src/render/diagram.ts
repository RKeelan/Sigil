import { EditorView, WidgetType } from "@codemirror/view";
import type { Mermaid, MermaidConfig } from "mermaid";
import { fenceName } from "../markdown/languages.ts";
import {
  codeCharacterWidth,
  colour,
  linePadding,
  type Palette,
  proseWidth,
  serif,
} from "../theme.ts";
import { withStyles } from "./styles.ts";

/** Whether a fenced block's info string names a language that is drawn as a diagram. */
export function isDiagram(info: string): boolean {
  return fenceName(info) === "mermaid";
}

/**
 * The narrowest room, in ems, a diagram is drawn in beside its source: the narrowest measure text is
 * set in, 45 characters, since the diagram's labels are set in the document's font and size.
 */
export function diagramColumn(): number {
  // A function rather than a constant, since the theme imports this module indirectly.
  return proseWidth(45);
}

/** The number of columns a line of code takes up, with tab stops four columns apart. */
export function columns(text: string): number {
  let n = 0;
  for (const ch of text) n = ch === "\t" ? n + 4 - (n % 4) : n + 1;
  return n;
}

/**
 * The room to the right of the start of the editor's lines, in ems of the text's size, measured
 * from the left edge of the lines.
 */
export interface Room {
  /** Where the lines end: the right edge of the text's column. */
  column: number;
  /**
   * Where the room in the view ends: its right edge, short of the minimap and the scroll bar.
   * The gutter of Stage buttons after the column is in this room (see `diagramPlace`).
   */
  view: number;
}

/**
 * Where a diagram drawn beside its source goes, in ems from the left edge of the editor's lines.
 * Its source's lines end at `left`.
 */
export interface Place {
  left: number;
  width: number;
}

/**
 * Where the diagram whose source is `lines` is drawn beside it, or null when there isn't room for
 * both and it is drawn below. The source keeps as much of the column as its longest line needs,
 * with a column to spare for the cursor, and the diagram takes the rest of the column and the
 * margin to its right, as far as the view's room goes. It needs at least `diagramColumn()`.
 *
 * The diagram passes under the gutter of Stage buttons after the column. That gutter is as wide
 * as its widest buttons whether or not any are shown, which at the default measure is most of the
 * margin, and beside a diagram's block it can hold buttons only for changes in the block itself.
 * The gutter has no background, so the diagram shows through it, and its buttons stay above the
 * diagram, where they can be clicked.
 */
export function diagramPlace(
  lines: readonly string[],
  room: Room | null,
): Place | null {
  if (room === null) return null;
  const longest = Math.max(0, ...lines.map(columns));
  const left = Math.min(
    room.column,
    Math.ceil(((longest + 1) * codeCharacterWidth + linePadding) * 100) / 100,
  );
  const width = Math.round((room.view - left) * 100) / 100;
  return width >= diagramColumn() ? { left, width } : null;
}

/** A diagram as drawn: its SVG, outside the page, and its styles, or why it couldn't be drawn. */
export type Drawing = { svg: SVGSVGElement; css: string } | { error: string };

let library: Promise<Mermaid> | null = null;

/**
 * Mermaid, which is loaded the first time a diagram is drawn, so that a document without one
 * doesn't pay for it.
 */
function mermaid(): Promise<Mermaid> {
  library ??= import("mermaid").then((module) => module.default);
  return library;
}

/**
 * The palette's colours that tell the parts of a chart apart, such as a pie chart's slices. They
 * are pale in the light palette and dark in the dark one, so that text reads on any of them.
 */
const series = [
  "selection",
  "added-text",
  "note",
  "match",
  "removed-text",
  "rule",
];

/**
 * Mermaid's settings for drawing in a palette, with text the size of the document's. Diagrams
 * are flat, like the rest of the document, so their boxes have no shadows.
 */
function settings(palette: Palette, size: number): MermaidConfig {
  const c = (name: string) => colour(palette, name);
  const slices: Record<string, string> = {};
  series.forEach((name, i) => {
    slices[`pie${i + 1}`] = c(name);
  });
  // The colours of the sections of a mind map, a timeline and the like, which Mermaid cycles through.
  for (let i = 0; i < 12; i++) {
    slices[`cScale${i}`] = c(series[i % series.length] as string);
    slices[`cScaleLabel${i}`] = c("fg");
  }
  return {
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    theme: "base",
    fontFamily: serif,
    darkMode: palette === "dark",
    themeVariables: {
      darkMode: palette === "dark",
      fontFamily: serif,
      fontSize: `${size}px`,
      background: c("bg"),
      primaryColor: c("surface"),
      primaryTextColor: c("fg"),
      primaryBorderColor: c("muted"),
      secondaryColor: c("code-bg"),
      tertiaryColor: c("note"),
      lineColor: c("muted"),
      textColor: c("fg"),
      titleColor: c("heading"),
      edgeLabelBackground: c("bg"),
      clusterBkg: c("code-bg"),
      clusterBorder: c("rule"),
      noteBkgColor: c("note"),
      noteTextColor: c("fg"),
      noteBorderColor: c("faint"),
      dropShadow: "none",
      ...slices,
      pieOpacity: "1",
      pieStrokeColor: c("bg"),
      pieOuterStrokeColor: c("bg"),
      pieTitleTextColor: c("fg"),
      pieSectionTextColor: c("fg"),
      pieLegendTextColor: c("fg"),
    },
  };
}

/**
 * Takes the styles out of Mermaid's SVG, and moves its elements' style attributes aside, so that
 * the SVG can be put on a page whose content security policy allows neither. `show` puts them
 * back through the CSS object model, which such a policy allows.
 */
export function prepare(markup: string): Drawing {
  const parsed = new DOMParser().parseFromString(markup, "text/html");
  const svg = parsed.querySelector("svg");
  if (!svg) return { error: "Unknown error" };
  let css = "";
  for (const style of svg.querySelectorAll("style")) {
    css += style.textContent ?? "";
    style.remove();
  }
  for (const element of [svg, ...svg.querySelectorAll("[style]")]) {
    element.setAttribute("data-sg-style", element.getAttribute("style") ?? "");
    element.removeAttribute("style");
  }
  return { svg, css };
}

function message(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.trim() || "Unknown error";
}

let queue: Promise<unknown> = Promise.resolve();
let drawn = 0;

/**
 * Draws a diagram. Mermaid's settings are global, so diagrams are drawn one at a time, each in
 * its own palette.
 */
function draw(
  source: string,
  palette: Palette,
  size: number,
  doc: Document,
  nonce: string | undefined,
): Promise<Drawing> {
  const run = async (): Promise<Drawing> => {
    try {
      const library = await mermaid();
      // Mermaid measures the text as it lays a diagram out, so the font has to be there first.
      await doc.fonts?.load(`${size}px ${serif}`).catch(() => {});
      library.initialize(settings(palette, size));
      const { svg } = await withStyles(doc, nonce, () =>
        library.render(`sg-diagram-${++drawn}`, source),
      );
      return prepare(svg);
    } catch (error) {
      return { error: message(error) };
    }
  };
  const next = queue.then(run, run);
  queue = next;
  return next;
}

/** The diagrams drawn most recently, newest last, so that one drawn again appears at once. */
const drawings = new Map<string, Drawing | Promise<Drawing>>();
const kept = 64;

/** A diagram as drawn, or a promise of it while it is being drawn. */
export function drawing(
  source: string,
  palette: Palette,
  size: number,
  doc: Document,
  nonce: string | undefined,
): Drawing | Promise<Drawing> {
  const key = `${palette} ${size}\n${source}`;
  const found = drawings.get(key);
  if (found) {
    drawings.delete(key);
    drawings.set(key, found);
    return found;
  }
  const pending = draw(source, palette, size, doc, nonce).then((result) => {
    if (drawings.get(key) === pending) drawings.set(key, result);
    return result;
  });
  drawings.set(key, pending);
  if (drawings.size > kept)
    drawings.delete(drawings.keys().next().value as string);
  return pending;
}

/** Puts a drawing in an element, in place of whatever it held. */
export function show(dom: HTMLElement, drawing: Drawing, nonce?: string) {
  const doc = dom.ownerDocument;
  dom.classList.toggle("sg-diagram-error", "error" in drawing);
  if ("error" in drawing) {
    const title = doc.createElement("div");
    title.className = "sg-diagram-title";
    title.textContent = "Unable to render diagram";
    const detail = doc.createElement("div");
    detail.className = "sg-diagram-detail";
    detail.textContent = drawing.error;
    dom.replaceChildren(title, detail);
    return;
  }
  const svg = doc.importNode(drawing.svg, true);
  for (const element of [svg, ...svg.querySelectorAll("[data-sg-style]")]) {
    (element as SVGElement).style.cssText =
      element.getAttribute("data-sg-style") ?? "";
    element.removeAttribute("data-sg-style");
  }
  if (drawing.css) {
    const style = doc.createElement("style");
    if (nonce) style.nonce = nonce;
    style.textContent = drawing.css;
    svg.prepend(style);
  }
  dom.replaceChildren(svg);
}

/** The size of the document's text, in pixels, which a diagram's text is drawn at. */
export function textSize(view: EditorView): number {
  const window = view.dom.ownerDocument.defaultView;
  const size = Number.parseFloat(
    window?.getComputedStyle(view.contentDOM).fontSize ?? "",
  );
  return size > 0 ? size : 16;
}

/** What each element is waiting to show, so that a drawing that comes too late is dropped. */
const waiting = new WeakMap<HTMLElement, object>();

/** The widget that last drew each diagram that is drawn beside its source. */
const besideWidgets = new WeakMap<HTMLElement, DiagramWidget>();

interface Placement {
  dom: HTMLElement;
  drawing: HTMLElement;
  /** How far the top of the diagram's block is above the widget, in pixels. */
  above: number;
  /** The height of the drawing, in pixels. */
  height: number;
}

const placing = {};

/**
 * Places each diagram drawn beside its source: its top level with the top of its block, and its
 * widget, which follows the block, as tall as the diagram reaches below the block, so that the
 * text after the block starts below the diagram.
 */
export function placeDiagrams(view: EditorView) {
  view.requestMeasure<Placement[]>({
    key: placing,
    read(view) {
      const { doc } = view.state;
      const out: Placement[] = [];
      for (const dom of view.contentDOM.querySelectorAll<HTMLElement>(
        ".sg-diagram-beside",
      )) {
        const widget = besideWidgets.get(dom);
        const drawing = dom.firstElementChild as HTMLElement | null;
        if (!widget || !drawing) continue;
        const last = doc.lineAt(view.posAtDOM(dom)).number;
        const first = doc.line(Math.max(1, last - widget.lines + 1));
        const top = view.lineBlockAt(first.from).top;
        const at =
          (dom.getBoundingClientRect().top - view.documentTop) / view.scaleY;
        out.push({
          dom,
          drawing,
          above: Math.max(0, at - top),
          height: drawing.offsetHeight,
        });
      }
      return out;
    },
    write(placements, view) {
      let moved = false;
      for (const { dom, drawing, above, height } of placements) {
        const top = `${-above}px`;
        const room = `${Math.max(0, height - above)}px`;
        if (drawing.style.top !== top) drawing.style.top = top;
        if (dom.style.height !== room) {
          dom.style.height = room;
          moved = true;
        }
      }
      // The widget's new height moves the text after it, which has to be measured again.
      if (moved) placeDiagrams(view);
    },
  });
}

/**
 * A Mermaid diagram, drawn from its source in the editor's palette. It is drawn below whatever
 * comes before it, or, when `beside` says where, beside its source, level with the top of its
 * block.
 */
export class DiagramWidget extends WidgetType {
  /** The number of lines in the diagram's block, fences included. */
  readonly lines: number;

  constructor(
    readonly source: string,
    readonly palette: Palette,
    readonly beside: Place | null = null,
  ) {
    super();
    this.lines = source.split("\n").length + 2;
  }

  override eq(other: DiagramWidget) {
    return (
      other.source === this.source &&
      other.palette === this.palette &&
      other.beside?.left === this.beside?.left &&
      other.beside?.width === this.beside?.width
    );
  }

  override toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument;
    const dom = doc.createElement("div");
    dom.className = "sg-diagram";
    const drawing = doc.createElement("div");
    drawing.className = "sg-drawing";
    dom.append(drawing);
    this.fill(dom, view);
    return dom;
  }

  /**
   * Draws the diagram again in the element that holds the last one. That drawing stays until
   * the new one is ready, so that typing in a diagram's source doesn't make it flicker.
   */
  override updateDOM(dom: HTMLElement, view: EditorView) {
    this.fill(dom, view);
    return true;
  }

  override ignoreEvent() {
    return false;
  }

  private fill(dom: HTMLElement, view: EditorView) {
    const holder = dom.firstElementChild as HTMLElement;
    dom.classList.toggle("sg-diagram-beside", this.beside !== null);
    if (this.beside === null) {
      besideWidgets.delete(dom);
      dom.style.height = "";
      holder.style.left = "";
      holder.style.width = "";
      holder.style.top = "";
    } else {
      besideWidgets.set(dom, this);
      holder.style.left = `${this.beside.left}em`;
      holder.style.width = `${this.beside.width}em`;
      placeDiagrams(view);
    }
    const nonce = view.state.facet(EditorView.cspNonce) || undefined;
    const result = drawing(
      this.source,
      this.palette,
      textSize(view),
      dom.ownerDocument,
      nonce,
    );
    const token = {};
    waiting.set(holder, token);
    if (!(result instanceof Promise)) {
      show(holder, result, nonce);
      return;
    }
    void result.then((done) => {
      if (waiting.get(holder) !== token) return;
      show(holder, done, nonce);
      view.requestMeasure();
      if (this.beside !== null) placeDiagrams(view);
    });
  }
}
