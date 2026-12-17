import { describe, expect, test } from "bun:test";
import { moveLineUp } from "@codemirror/commands";
import type { EditorState } from "@codemirror/state";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { marked, run, sourceOf, stateOf } from "../testing.ts";
import {
  DiagramWidget,
  diagramPlace,
  type Place,
  type Room,
} from "./diagram.ts";
import {
  hiddenLines,
  keepLineShown,
  setRoom,
  stopOnHidden,
  hideableLinesIn,
} from "./hidden.ts";
import { livePreview, revealScope } from "./preview.ts";

/** The text of each line of syntax in a document. */
function syntaxLines(source: string): string[] {
  const { doc, tree } = sourceOf(source);
  return hideableLinesIn(doc, tree).map((line) =>
    doc.sliceString(line.from, line.to),
  );
}

/** The numbers of the lines hidden in a state built from marked text. */
function hidden(marked: string, state?: EditorState): number[] {
  const built = state ?? stateOf(marked, livePreview());
  return hiddenLines(built).map((line) => built.doc.lineAt(line.from).number);
}

describe("lines of syntax", () => {
  test("are a fenced block's closing fence and a setext heading's underline", () => {
    expect(
      syntaxLines(
        "```js\ncode\n```\n\nTitle\n=====\n\nSub\n---\n\n~~~\nx\n~~~",
      ),
    ).toEqual(["```", "=====", "---", "~~~", "~~~"]);
  });

  test("include an opening fence only when it names no language", () => {
    expect(syntaxLines("```\ncode\n```")).toEqual(["```", "```"]);
    expect(syntaxLines("```py\ncode\n```")).toEqual(["```"]);
  });

  test("leave an empty block's opening fence, so that the block keeps a row", () => {
    expect(syntaxLines("```\n```")).toEqual(["```"]);
  });

  test("are found in quotes and list items", () => {
    expect(syntaxLines("> ```\n> code\n> ```")).toEqual(["> ```", "> ```"]);
    expect(syntaxLines("- item\n\n  ```\n  code\n  ```")).toEqual([
      "  ```",
      "  ```",
    ]);
  });

  test("leave out a fence that shares its line with a list marker", () => {
    expect(syntaxLines("- ```\n  code\n  ```")).toEqual(["  ```"]);
  });

  test("leave out an unclosed block's end, and fences inside code", () => {
    expect(syntaxLines("```js\ncode")).toEqual([]);
    expect(syntaxLines("~~~md\n```js\nx\n```\n~~~")).toEqual(["~~~"]);
  });

  test("include a fenced quote's fences, in the order they appear", () => {
    expect(syntaxLines(">>>\nquoted\n>>>")).toEqual([">>>", ">>>"]);
    expect(syntaxLines(">>>\n```\nx\n```\n>>>")).toEqual([
      ">>>",
      "```",
      "```",
      ">>>",
    ]);
    expect(syntaxLines("- item\n\n  >>>\n  in\n  >>>")).toEqual([
      "  >>>",
      "  >>>",
    ]);
  });

  test("leave an empty fenced quote's opening fence, and an unclosed quote's", () => {
    expect(syntaxLines(">>>\n>>>")).toEqual([">>>"]);
    expect(syntaxLines(">>>\nopen\n\nstill")).toEqual([]);
  });

  test("leave out the front matter", () => {
    expect(syntaxLines("---\ntitle: x\n---\n\nbody")).toEqual([]);
  });
});

/** The diagrams in a document: the source each is drawn from, once for each of its lines. */
function diagramLines(source: string): (string | undefined)[] {
  const { doc, tree } = sourceOf(source);
  return hideableLinesIn(doc, tree).map((line) => line.drawn?.source);
}

describe("lines of a diagram", () => {
  test("are every line of a fenced block of Mermaid code, with the diagram's source", () => {
    const source = "graph LR\n  A --> B";
    expect(
      diagramLines(`intro\n\n\`\`\`mermaid\n${source}\n\`\`\`\n\nend`),
    ).toEqual([source, source, source, source]);
    expect(diagramLines("~~~ Mermaid title\npie\n~~~")).toEqual([
      "pie",
      "pie",
      "pie",
    ]);
  });

  test("give each line of the source no more of its indentation than the fence has", () => {
    expect(diagramLines("  ```mermaid\n    a\n b\n  ```")).toEqual(
      Array(4).fill("  a\nb"),
    );
  });

  test("leave a block that is unclosed, empty, in a container or in another language as code", () => {
    expect(diagramLines("```mermaid\ngraph LR")).toEqual([]);
    expect(diagramLines("```mermaid\n```")).toEqual([undefined]);
    expect(diagramLines("- item\n\n  ```mermaid\n  graph\n  ```")).toEqual([
      undefined,
    ]);
    expect(diagramLines("> ```mermaid\n> graph\n> ```")).toEqual([undefined]);
    expect(diagramLines("```js\ngraph\n```")).toEqual([undefined]);
  });
});

/** The display math in a document: the TeX each line is typeset from, by kind of drawing. */
function mathLines(source: string): (string | undefined)[] {
  const { doc, tree } = sourceOf(source);
  return hideableLinesIn(doc, tree).map(
    (line) => line.drawn && `${line.drawn.kind} ${line.drawn.source}`,
  );
}

describe("lines of display math", () => {
  test("are every line of a block between lines of $$, with its TeX", () => {
    expect(mathLines("a\n\n$$\nx^2\n\\alpha\n$$\n\nb")).toEqual(
      Array(4).fill("math x^2\n\\alpha"),
    );
  });

  test("are the line of a block on one line", () => {
    expect(mathLines("a\n$$ x^2 $$\nb")).toEqual(["math  x^2 "]);
  });

  test("are every line of a fenced block of math", () => {
    expect(mathLines("```math\nx\n```")).toEqual(Array(3).fill("math x"));
  });

  test("leave a block that is unclosed, empty or in a container as source", () => {
    expect(mathLines("$$\nx")).toEqual([]);
    expect(mathLines("$$\n$$")).toEqual([]);
    expect(mathLines("- a\n\n  $$\n  x\n  $$")).toEqual([]);
    expect(mathLines("> ```math\n> x\n> ```")).toEqual([undefined]);
  });
});

/**
 * Where a state draws the diagrams whose source is shown: each one's place beside its source, or
 * null for one drawn below it, and the numbers of the lines narrowed to end where a diagram
 * starts, with the style that narrows them.
 */
function diagramPlaces(state: EditorState) {
  const beside: (Place | null)[] = [];
  const narrowed: [number, string][] = [];
  for (const source of state.facet(EditorView.decorations)) {
    if (typeof source === "function") continue;
    source.between(0, state.doc.length, (from, to, deco) => {
      const { widget, attributes } = deco.spec;
      if (widget instanceof DiagramWidget && from === to)
        beside.push(widget.beside);
      if (deco.spec.class === "sg-diagram-source")
        narrowed.push([state.doc.lineAt(from).number, attributes?.style]);
    });
  }
  return { beside, narrowed };
}

describe("a diagram whose source is shown", () => {
  const diagram = "intro\n\n```mermaid\ngraph LR\nA --> B\n```\n\nend";
  const block = ["```mermaid", "graph LR", "A --> B", "```"];
  const inside = diagram.replace("A -->", "A¦ -->");
  const measured = (state: EditorState, room: Room) =>
    state.update({ effects: setRoom.of(room) }).state;
  const open = { column: 45, view: 60 };

  test("is drawn below its source until the room beside it is known", () => {
    expect(diagramPlaces(stateOf(inside, livePreview()))).toEqual({
      beside: [null],
      narrowed: [],
    });
  });

  test("is drawn beside its source, whose lines end where it starts, when there is room for both", () => {
    const state = measured(stateOf(inside, livePreview()), open);
    const place = diagramPlace(block, open);
    expect(place).not.toBeNull();
    const style = `margin-right: calc(100% - ${place?.left}em)`;
    expect(diagramPlaces(state)).toEqual({
      beside: [place],
      narrowed: [
        [3, style],
        [4, style],
        [5, style],
        [6, style],
      ],
    });
  });

  test("goes back below its source when the editor narrows", () => {
    const narrow = { column: 30, view: 30 };
    const state = measured(
      measured(stateOf(inside, livePreview()), open),
      narrow,
    );
    expect(diagramPlaces(state)).toEqual({ beside: [null], narrowed: [] });
  });

  test("stays beside its source as the document is edited", () => {
    let state = measured(stateOf(inside, livePreview()), open);
    state = state.update({ changes: { from: 0, insert: "more " } }).state;
    expect(diagramPlaces(state).beside).toEqual([diagramPlace(block, open)]);
  });

  test("is one of the drawn blocks that goes beside its source, which display math doesn't", () => {
    const math = "intro\n\n$$\nx¦^2\n$$\n\nend";
    const state = measured(stateOf(math, livePreview()), open);
    expect(diagramPlaces(state)).toEqual({ beside: [], narrowed: [] });
  });
});

describe("hidden lines", () => {
  const code = "intro\n\n```js\nlet x;\n```\n\nend";
  const heading = "intro\n\nTitle\n=====\n\nend";

  test("are hidden while the cursor is elsewhere", () => {
    expect(hidden(`¦${code}`)).toEqual([5]);
    expect(hidden(code.replace("end", "e¦nd"))).toEqual([5]);
    expect(hidden(`¦${heading}`)).toEqual([4]);
    expect(hidden(heading.replace("end", "¦end"))).toEqual([4]);
  });

  test("are shown while the cursor is anywhere in their construct", () => {
    expect(hidden(code.replace("```js", "¦```js"))).toEqual([]);
    expect(hidden(code.replace("let", "l¦et"))).toEqual([]);
    expect(hidden(code.replace("x;\n```", "x;\n```¦"))).toEqual([]);
    expect(hidden(heading.replace("Title", "Ti¦tle"))).toEqual([]);
    expect(hidden(heading.replace("=====", "==¦==="))).toEqual([]);
  });

  test("are shown while a selection runs over them", () => {
    expect(
      hidden(code.replace("intro", "«intro").replace("end", "end»")),
    ).toEqual([]);
  });

  test("are a fenced quote's fences, each shown only while the cursor is on it", () => {
    const quote = "intro\n\n>>>\nfirst\n\nlast\n>>>\n\nend";
    expect(hidden(`¦${quote}`)).toEqual([3, 7]);
    expect(hidden(quote.replace("first", "fi¦rst"))).toEqual([3, 7]);
    expect(hidden(quote.replace(">>>\nfirst", ">>>¦\nfirst"))).toEqual([7]);
    expect(hidden(quote.replace("last\n>>>", "last\n¦>>>"))).toEqual([3]);
  });

  test("show a fenced quote's fence in construct scope while the cursor is at its edge", () => {
    const quote = "intro\n\n>>>\nquoted\n>>>\n\nend";
    const state = stateOf(quote.replace("quoted\n>>>", "quoted\n>>>¦"), [
      livePreview(),
      revealScope.of("construct"),
    ]);
    expect(hidden("", state)).toEqual([3]);
  });

  test("are a diagram's lines, which are hidden and shown together", () => {
    const diagram = "intro\n\n```mermaid\ngraph LR\nA --> B\n```\n\nend";
    expect(hidden(`¦${diagram}`)).toEqual([3, 4, 5, 6]);
    expect(hidden(diagram.replace("end", "e¦nd"))).toEqual([3, 4, 5, 6]);
    expect(hidden(diagram.replace("A -->", "A¦ -->"))).toEqual([]);
    const state = stateOf(`¦${diagram}`, [
      livePreview(),
      keepLineShown.of((_state, line) => line === 5),
    ]);
    expect(hidden("", state)).toEqual([]);
  });

  test("are display math's lines, which are shown when the cursor is in the block", () => {
    const math = "intro\n\n$$\nx^2\n$$\n\nend";
    expect(hidden(`¦${math}`)).toEqual([3, 4, 5]);
    expect(hidden(math.replace("x^2", "x¦^2"))).toEqual([]);
    expect(hidden("a\n$$x$$\n¦b")).toEqual([2]);
    expect(hidden("a\n$$x¦$$\nb")).toEqual([]);
  });

  test("are kept in view while something wants them shown", () => {
    const state = stateOf(`¦${code}`, [
      livePreview(),
      keepLineShown.of((_state, line) => line === 5),
    ]);
    expect(hidden("", state)).toEqual([]);
  });
});

/**
 * Deletes the character before the cursor, or after it, as Backspace and Delete do, and returns
 * the marked text left.
 */
function remove(text: string, direction: "backward" | "forward"): string {
  const state = stateOf(text, livePreview());
  const at = state.selection.main.head;
  const from = direction === "backward" ? at - 1 : at;
  const tr = state.update({
    changes: { from, to: from + 1 },
    selection: { anchor: from },
    userEvent: `delete.${direction}`,
  });
  return marked(tr.state);
}

describe("editing next to a hidden line", () => {
  const text = "```js\nlet x;\n```\n";

  test("moves onto the line rather than join another line to it", () => {
    expect(remove(`${text}¦end`, "backward")).toBe("```js\nlet x;\n```¦\nend");
    expect(remove("intro¦\n```\nx\n```", "forward")).toBe(
      "intro\n¦```\nx\n```",
    );
  });

  test("edits the line once it is shown", () => {
    expect(remove("```js\nlet x;\n```¦\nend", "backward")).toBe(
      "```js\nlet x;\n``¦\nend",
    );
  });

  test("removes a blank line next to it, which leaves it as it is", () => {
    expect(remove(`${text}¦\nend`, "backward")).toBe(
      "```js\nlet x;\n```¦\nend",
    );
    expect(remove("intro\n¦\n```\nx\n```", "forward")).toBe(
      "intro\n¦```\nx\n```",
    );
  });

  test("moves onto the line rather than move another line past it", () => {
    expect(run(moveLineUp, `${text}end¦`, livePreview())).toBe(
      "```js\nlet x;\n```¦\nend",
    );
  });

  test("lets Replace All change it", () => {
    const state = stateOf(`intro¦\n\n${text}`, livePreview());
    expect(hidden("", state)).toEqual([5]);
    const fences = [7, 20];
    const tr = state.update({
      changes: fences.map((from) => ({ from, to: from + 3, insert: "~~~" })),
      userEvent: "input.replace.all",
    });
    expect(tr.state.doc.toString()).toBe("intro\n\n~~~js\nlet x;\n~~~\n");
  });

  test("is left alone where nothing is hidden", () => {
    expect(remove("a\n¦b", "backward")).toBe("a¦b");
  });

  test("moves onto a fence after its indentation, so that it shows in construct scope", () => {
    const text = "- item¦\n  ```\n  code\n  ```\n\nend";
    const state = stateOf(text, [livePreview(), revealScope.of("construct")]);
    expect(hidden("", state)).toEqual([2, 4]);
    const tr = state.update({
      changes: { from: 6, to: 7 },
      userEvent: "delete.forward",
    });
    expect(marked(tr.state)).toBe("- item\n  ¦```\n  code\n  ```\n\nend");
    expect(hidden("", tr.state)).toEqual([]);
  });
});

describe("moving up and down past a hidden line", () => {
  const code = "intro\n\n```\nlet x;\n```\n\nend";

  /**
   * Where Up or Down stops in marked text, when CodeMirror's own move would go to `to`, with a
   * goal column of 30.
   */
  function stop(
    text: string,
    to: number,
    forward: boolean,
    extend = false,
  ): string | null {
    const state = stateOf(text, livePreview());
    const range = state.selection.main;
    const moved = EditorSelection.cursor(to, 0, undefined, 30);
    const stopped = stopOnHidden(state, range, moved, forward, extend);
    if (!stopped) return null;
    expect(stopped.goalColumn).toBe(30);
    return marked(state.update({ selection: stopped }).state);
  }

  test("stops on the end of a closing fence coming up from below", () => {
    const at = code.indexOf("let");
    expect(stop(code.replace("\n\nend", "\n¦\nend"), at, false)).toBe(
      "intro\n\n```\nlet x;\n```¦\n\nend",
    );
  });

  test("stops on the start of an opening fence coming down from above", () => {
    const at = code.indexOf("let");
    expect(stop(code.replace("\n\n```", "\n¦\n```"), at, true)).toBe(
      "intro\n\n¦```\nlet x;\n```\n\nend",
    );
  });

  test("stops on a setext heading's underline coming up from below", () => {
    expect(stop("Title\n=====\n¦end", 2, false)).toBe("Title\n=====¦\nend");
  });

  test("stops on the edge of a diagram, inside its block", () => {
    const diagram = "intro\n```mermaid\ngraph\n```\nend";
    const at = diagram.indexOf("graph");
    expect(stop(diagram.replace("end", "¦end"), at, false)).toBe(
      "intro\n```mermaid\ngraph\n```¦\nend",
    );
    expect(stop(diagram.replace("intro", "¦intro"), at, true)).toBe(
      "intro\n¦```mermaid\ngraph\n```\nend",
    );
  });

  test("stops on a fenced quote's fences", () => {
    const quote = "intro\n>>>\nquoted\n>>>\nend";
    const at = quote.indexOf("quoted");
    expect(stop(quote.replace("end", "¦end"), at, false)).toBe(
      "intro\n>>>\nquoted\n>>>¦\nend",
    );
    expect(stop(quote.replace("intro", "¦intro"), at, true)).toBe(
      "intro\n¦>>>\nquoted\n>>>\nend",
    );
  });

  test("extends a selection onto the line", () => {
    const at = code.indexOf("let");
    expect(stop(code.replace("end", "end¦"), at, false, true)).toBe(
      "intro\n\n```\nlet x;\n```«\n\nend»",
    );
  });

  test("doesn't stop where the move passes no hidden line", () => {
    expect(stop(`¦${code}`, 6, true)).toBeNull();
    expect(stop(code.replace("let", "l¦et"), 3, false)).toBeNull();
  });
});
