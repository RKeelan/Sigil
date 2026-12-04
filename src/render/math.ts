import { type EditorView, WidgetType } from "@codemirror/view";
import { fenceName } from "../markdown/languages.ts";
import { patchStyles } from "./styles.ts";

type Katex = typeof import("katex").default;

/** Whether a fenced block's info string names math, which is typeset as display math. */
export function isMathFence(info: string): boolean {
  return fenceName(info) === "math";
}

let library: Promise<Katex> | null = null;

/**
 * KaTeX, which is loaded the first time math is typeset, so that a document without any doesn't
 * pay for it. Resolves once it has loaded.
 */
export function loadKatex(): Promise<Katex> {
  library ??= import("katex").then((module) => {
    loaded = module.default;
    return loaded;
  });
  return library;
}

let loaded: Katex | null = null;

function message(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.trim() || "Unknown error";
}

/**
 * Typesets TeX into an element, in place of whatever it held, and returns null, or returns
 * KaTeX's message if the TeX can't be typeset. KaTeX styles what it draws through the CSS object
 * model, except for a few MathML elements, which `patchStyles` covers.
 */
function typeset(
  katex: Katex,
  dom: HTMLElement,
  tex: string,
  display: boolean,
): string | null {
  const restore = patchStyles(dom.ownerDocument, undefined);
  try {
    katex.render(tex, dom, {
      displayMode: display,
      throwOnError: true,
      strict: "ignore",
    });
    return null;
  } catch (error) {
    return message(error);
  } finally {
    restore();
  }
}

/** Math to typeset: the TeX, and the source as typed, delimiters included. */
export interface MathSource {
  tex: string;
  text: string;
}

/**
 * Shows why math can't be typeset. Display math says so, with the message, as a diagram that
 * can't be drawn does. Inline math shows its source in the text's flow, in the error colour,
 * with the message over it.
 */
function showError(
  dom: HTMLElement,
  math: MathSource,
  display: boolean,
  error: string,
) {
  dom.classList.add("sg-math-error");
  if (!display) {
    dom.textContent = math.text;
    dom.title = error;
    return;
  }
  const doc = dom.ownerDocument;
  const title = doc.createElement("div");
  title.className = "sg-math-title";
  title.textContent = "Unable to render math";
  const detail = doc.createElement("div");
  detail.className = "sg-math-detail";
  detail.textContent = error;
  dom.replaceChildren(title, detail);
}

function fill(
  katex: Katex,
  dom: HTMLElement,
  math: MathSource,
  display: boolean,
) {
  dom.classList.remove("sg-math-error");
  dom.removeAttribute("title");
  const error = typeset(katex, dom, math.tex, display);
  if (error !== null) showError(dom, math, display, error);
}

/** What each element is waiting to show, so that math typeset too late is dropped. */
const waiting = new WeakMap<HTMLElement, object>();

/**
 * Fills an element with typeset math. Until KaTeX has loaded, inline math shows its source, and
 * display math shows what it showed before. Returns a promise that resolves once the element is
 * filled, if it has to wait for KaTeX.
 */
export function fillMath(
  dom: HTMLElement,
  math: MathSource,
  display: boolean,
): Promise<void> | null {
  const token = {};
  waiting.set(dom, token);
  if (loaded) {
    fill(loaded, dom, math, display);
    return null;
  }
  if (!display) dom.textContent = math.text;
  return loadKatex().then(
    (katex) => {
      if (waiting.get(dom) === token) fill(katex, dom, math, display);
    },
    (error) => {
      if (waiting.get(dom) === token)
        showError(dom, math, display, message(error));
    },
  );
}

/** Display math, typeset from its TeX, as a block of its own. */
export class MathWidget extends WidgetType {
  constructor(readonly tex: string) {
    super();
  }

  override eq(other: MathWidget) {
    return other.tex === this.tex;
  }

  override toDOM(view: EditorView) {
    const dom = view.dom.ownerDocument.createElement("div");
    dom.className = "sg-math-block";
    this.fill(dom, view);
    return dom;
  }

  /**
   * Typesets the math again in the element that holds the last of it, so that typing in its
   * source doesn't make it flicker.
   */
  override updateDOM(dom: HTMLElement, view: EditorView) {
    this.fill(dom, view);
    return true;
  }

  override ignoreEvent() {
    return false;
  }

  private fill(dom: HTMLElement, view: EditorView) {
    const pending = fillMath(dom, { tex: this.tex, text: this.tex }, true);
    void pending?.then(() => view.requestMeasure());
  }
}
