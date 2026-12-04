import { EditorView, WidgetType } from "@codemirror/view";
import type { Mermaid, MermaidConfig } from "mermaid";
import { fenceName } from "../markdown/languages.ts";
import { colour, type Palette, serif } from "../theme.ts";
import { withStyles } from "./styles.ts";

/** Whether a fenced block's info string names a language that is drawn as a diagram. */
export function isDiagram(info: string): boolean {
  return fenceName(info) === "mermaid";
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
function textSize(view: EditorView): number {
  const window = view.dom.ownerDocument.defaultView;
  const size = Number.parseFloat(
    window?.getComputedStyle(view.contentDOM).fontSize ?? "",
  );
  return size > 0 ? size : 16;
}

/** What each element is waiting to show, so that a drawing that comes too late is dropped. */
const waiting = new WeakMap<HTMLElement, object>();

/** A Mermaid diagram, drawn from its source in the editor's palette. */
export class DiagramWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly palette: Palette,
  ) {
    super();
  }

  override eq(other: DiagramWidget) {
    return other.source === this.source && other.palette === this.palette;
  }

  override toDOM(view: EditorView) {
    const dom = view.dom.ownerDocument.createElement("div");
    dom.className = "sg-diagram";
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
    const nonce = view.state.facet(EditorView.cspNonce) || undefined;
    const result = drawing(
      this.source,
      this.palette,
      textSize(view),
      dom.ownerDocument,
      nonce,
    );
    const token = {};
    waiting.set(dom, token);
    if (!(result instanceof Promise)) {
      show(dom, result, nonce);
      return;
    }
    void result.then((done) => {
      if (waiting.get(dom) !== token) return;
      show(dom, done, nonce);
      view.requestMeasure();
    });
  }
}
