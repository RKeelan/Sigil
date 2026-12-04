import { describe, expect, mock, test } from "bun:test";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { MermaidConfig } from "mermaid";
import { colour } from "../theme.ts";
import { DiagramWidget, drawing, isDiagram, prepare, show } from "./diagram.ts";
import { withStyles } from "./styles.ts";

/**
 * The settings Mermaid was given, the sources it drew, and the nonce of a style element made
 * while it drew each one.
 */
const configs: MermaidConfig[] = [];
const sources: string[] = [];
const nonces: string[] = [];

// Mermaid lays a diagram out on the page, which this DOM can't do, so a stand-in draws each
// diagram as its source, and fails on one that starts with "bad".
mock.module("mermaid", () => ({
  default: {
    initialize: (config: MermaidConfig) => configs.push(config),
    render: async (id: string, source: string) => {
      sources.push(source);
      nonces.push(document.createElement("style").nonce ?? "");
      if (source.startsWith("bad")) throw new Error("Parse error on line 1");
      return {
        svg: `<svg id="${id}" style="max-width: 100px;"><text>${source}</text></svg>`,
      };
    },
  },
}));

function editor(): EditorView {
  return new EditorView({
    state: EditorState.create({ extensions: EditorView.cspNonce.of("abc") }),
    parent: document.body,
  });
}

/** Waits until `done`, giving the diagrams being drawn the chance to be shown. */
async function until(done: () => boolean) {
  for (let i = 0; i < 100 && !done(); i++) await Bun.sleep(1);
}

function text(dom: HTMLElement): string | undefined {
  return dom.querySelector("text")?.textContent ?? undefined;
}

describe("a diagram's language", () => {
  test("is Mermaid, named by the info string's first word in any case", () => {
    expect(isDiagram("mermaid")).toBe(true);
    expect(isDiagram("Mermaid title")).toBe(true);
    expect(isDiagram("mermaidjs")).toBe(false);
    expect(isDiagram("js")).toBe(false);
  });
});

const markup =
  '<svg id="d1" style="max-width: 120px;"><g class="node" style="opacity: 0.5;"><rect></rect></g></svg>';

describe("a drawing", () => {
  test("is shown with its style attributes set through the CSS object model", () => {
    const drawing = prepare(markup);
    if ("error" in drawing) throw new Error(drawing.error);
    expect(drawing.svg.querySelector("[style]")).toBeNull();
    const dom = document.createElement("div");
    show(dom, drawing);
    const svg = dom.querySelector("svg") as SVGSVGElement;
    expect(svg.style.maxWidth).toBe("120px");
    expect((svg.querySelector(".node") as SVGElement).style.opacity).toBe(
      "0.5",
    );
    expect(svg.querySelector("[data-sg-style]")).toBeNull();
  });

  // The DOM the unit tests run against drops a style element inside an SVG when it parses one,
  // so the drawing's styles are given here, as `prepare` would take them out.
  test("is shown with its styles in a style element that has the nonce", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const dom = document.createElement("div");
    show(dom, { svg, css: "#d1 .node { fill: red; }" }, "abc");
    const style = dom.querySelector("svg")
      ?.firstElementChild as HTMLStyleElement;
    expect(style.localName).toBe("style");
    expect(style.nonce).toBe("abc");
    expect(style.textContent).toBe("#d1 .node { fill: red; }");
  });

  test("can be shown more than once", () => {
    const drawing = prepare(markup);
    if ("error" in drawing) throw new Error(drawing.error);
    const first = document.createElement("div");
    const second = document.createElement("div");
    show(first, drawing);
    show(second, drawing);
    expect(first.querySelector("svg")).not.toBe(second.querySelector("svg"));
    expect(second.querySelector("svg")?.style.maxWidth).toBe("120px");
  });

  test("that failed shows why", () => {
    const dom = document.createElement("div");
    show(dom, { error: "Parse error on line 2" });
    expect(dom.classList.contains("sg-diagram-error")).toBe(true);
    expect(dom.textContent).toBe(
      "Unable to render diagramParse error on line 2",
    );
    expect(prepare("<p>no picture</p>")).toEqual({
      error: "Unknown error",
    });
  });
});

describe("drawing with styles", () => {
  test("sets style attributes through the CSS object model and gives style elements the nonce", async () => {
    const element = document.createElement("div");
    const style = await withStyles(document, "abc", async () => {
      element.setAttribute("style", "color: red");
      element.setAttribute("title", "kept");
      return document.createElement("style");
    });
    expect(element.style.color).toBe("red");
    expect(element.getAttribute("title")).toBe("kept");
    expect(style.nonce).toBe("abc");
  });

  test("puts the page's own methods back afterwards, even when the drawing fails", async () => {
    const setAttribute = Element.prototype.setAttribute;
    const work = withStyles(document, "abc", async () => {
      throw new Error("failed");
    });
    await expect(work).rejects.toThrow("failed");
    expect(Element.prototype.setAttribute).toBe(setAttribute);
    expect(Object.hasOwn(document, "createElement")).toBe(false);
    expect(document.createElement("style").nonce || "").toBe("");
  });
});

describe("a diagram widget", () => {
  test("draws its source in the editor's palette, with the editor's nonce", async () => {
    const view = editor();
    const dom = new DiagramWidget("graph one", "dark").toDOM(view);
    await until(() => text(dom) !== undefined);
    expect(text(dom)).toBe("graph one");
    const config = configs.at(-1);
    expect(config?.darkMode).toBe(true);
    expect(config?.themeVariables?.primaryTextColor).toBe(colour("dark", "fg"));
    expect(config?.themeVariables?.pie1).toBe(colour("dark", "selection"));
    expect(config?.themeVariables?.cScale6).toBe(colour("dark", "selection"));
    expect(nonces.at(-1)).toBe("abc");
    view.destroy();
  });

  test("shows a diagram drawn before at once, without drawing it again", async () => {
    const view = editor();
    const first = new DiagramWidget("graph two", "light").toDOM(view);
    await until(() => text(first) !== undefined);
    const count = sources.length;
    const second = new DiagramWidget("graph two", "light").toDOM(view);
    expect(text(second)).toBe("graph two");
    expect(sources.length).toBe(count);
    view.destroy();
  });

  test("keeps the last drawing until the next one is ready", async () => {
    const view = editor();
    const dom = new DiagramWidget("graph three", "light").toDOM(view);
    await until(() => text(dom) !== undefined);
    expect(new DiagramWidget("graph four", "light").updateDOM(dom, view)).toBe(
      true,
    );
    expect(text(dom)).toBe("graph three");
    await until(() => text(dom) === "graph four");
    expect(text(dom)).toBe("graph four");
    view.destroy();
  });

  test("drops a drawing that is ready after a newer one is shown", async () => {
    const view = editor();
    const drawn = new DiagramWidget("graph five", "light").toDOM(view);
    await until(() => text(drawn) !== undefined);
    const dom = new DiagramWidget("graph six", "light").toDOM(view);
    new DiagramWidget("graph five", "light").updateDOM(dom, view);
    await until(() => sources.includes("graph six"));
    await Bun.sleep(1);
    expect(text(dom)).toBe("graph five");
    view.destroy();
  });

  test("shows why a diagram couldn't be drawn", async () => {
    const view = editor();
    const dom = new DiagramWidget("bad graph", "light").toDOM(view);
    await until(() => dom.classList.contains("sg-diagram-error"));
    expect(dom.querySelector(".sg-diagram-detail")?.textContent).toBe(
      "Parse error on line 1",
    );
    view.destroy();
  });

  test("is the same as another only with the same source and palette", () => {
    const widget = new DiagramWidget("graph", "light");
    expect(widget.eq(new DiagramWidget("graph", "light"))).toBe(true);
    expect(widget.eq(new DiagramWidget("graph", "dark"))).toBe(false);
    expect(widget.eq(new DiagramWidget("graph LR", "light"))).toBe(false);
  });

  test("leaves its events to the editor, so that a click shows the source", () => {
    expect(new DiagramWidget("graph", "light").ignoreEvent()).toBe(false);
  });
});

describe("the drawings kept", () => {
  test("are the 64 drawn most recently", async () => {
    for (let i = 0; i <= 64; i++)
      await drawing(`graph ${i}`, "light", 16, document, undefined);
    const count = sources.length;
    const draw = (source: string) =>
      drawing(source, "light", 16, document, undefined);
    await draw("graph 64");
    expect(sources.length).toBe(count);
    // Drawing "graph 0" again puts out "graph 1", the oldest.
    await draw("graph 0");
    expect(sources.length).toBe(count + 1);
    // Reading "graph 2" makes it the newest, so "graph 65" puts out "graph 3" in its place.
    await draw("graph 2");
    expect(sources.length).toBe(count + 1);
    await draw("graph 65");
    expect(sources.length).toBe(count + 2);
    await draw("graph 2");
    expect(sources.length).toBe(count + 2);
    await draw("graph 3");
    expect(sources.length).toBe(count + 3);
  });
});
