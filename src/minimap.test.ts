import { afterEach, describe, expect, test } from "bun:test";
import {
  closeSearchPanel,
  openSearchPanel,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import { type BlockInfo, BlockType } from "@codemirror/view";
import { buildBlocks } from "./changes/model.ts";
import { Sigil } from "./editor.ts";
import {
  attachedWidgetSpan,
  diffMarkers,
  lineContentSpan,
  mergeMarks,
  minimapLayout,
  minimapShownClass,
  minimapWidth,
  yToScrollTop,
} from "./minimap.ts";
import { colour } from "./theme.ts";

const opened: Sigil[] = [];

function open(text: string, minimap = true): Sigil {
  const parent = document.createElement("div");
  document.body.append(parent);
  const editor = new Sigil({ parent, text, settings: { minimap } });
  opened.push(editor);
  return editor;
}

afterEach(() => {
  for (const editor of opened.splice(0)) {
    editor.view.dom.parentElement?.remove();
    editor.destroy();
  }
});

describe("diffMarkers", () => {
  test("extracts added and removed ranges from change blocks", () => {
    const base = ["one", "two", "three", "four"];
    const doc = ["one", "TWO", "inserted", "four"];
    const blocks = buildBlocks(base, doc);
    const markers = diffMarkers(blocks, doc.length);
    expect(markers).toContainEqual({ kind: "added", fromLine: 1, toLine: 3 });
    expect(markers.some((marker) => marker.kind === "removed")).toBe(true);
  });

  test("marks a pure deletion at the line where it was removed", () => {
    const base = ["one", "gone", "two"];
    const doc = ["one", "two"];
    const blocks = buildBlocks(base, doc);
    expect(diffMarkers(blocks, doc.length)).toEqual([
      { kind: "removed", fromLine: 1, toLine: 1 },
    ]);
  });

  test("returns nothing when there are no changes", () => {
    expect(diffMarkers([], 10)).toEqual([]);
  });
});

describe("mergeMarks", () => {
  test("merges marks that overlap or touch into one run", () => {
    expect(mergeMarks([10, 11, 12, 20], 2)).toEqual([10, 14, 20, 22]);
    expect(mergeMarks([10, 12], 2)).toEqual([10, 14]);
  });

  test("merges marks that fall on the same device pixel row", () => {
    expect(mergeMarks([10, 10.2, 10.4], 2)).toEqual([10, 12]);
    expect(mergeMarks([10, 10.2, 10.4], 2, 2)).toEqual([10, 12.5]);
  });

  test("snaps the runs to device pixels", () => {
    expect(mergeMarks([3.3], 2, 2)).toEqual([3.5, 5.5]);
  });

  test("returns nothing when there are no marks", () => {
    expect(mergeMarks([], 2)).toEqual([]);
  });
});

describe("minimapLayout", () => {
  test("scales short documents at the default pixel ratio without stretching", () => {
    const layout = minimapLayout(600, 0, 400, 600);
    expect(layout.contentHeight).toBe(48);
    expect(layout.scale).toBeCloseTo(0.12, 5);
    expect(layout.sliderTop).toBe(0);
    expect(layout.sliderHeight).toBe(48);
  });

  test("scales long documents to fit the minimap height", () => {
    const layout = minimapLayout(500, 2000, 10000, 500);
    expect(layout.contentHeight).toBe(500);
    expect(layout.scale).toBeCloseTo(0.05, 5);
    expect(layout.sliderHeight).toBeGreaterThanOrEqual(16);
    expect(layout.sliderTop).toBeCloseTo(
      (2000 / 9500) * (500 - layout.sliderHeight),
      5,
    );
  });

  test("returns zero slider dimensions when unmeasured", () => {
    const layout = minimapLayout(0, 0, 0, 0);
    expect(layout.sliderTop).toBe(0);
    expect(layout.sliderHeight).toBe(0);
  });
});

describe("yToScrollTop", () => {
  test("maps top, middle and bottom pointer positions to scroll bounds", () => {
    const layout = minimapLayout(500, 0, 10000, 500);
    expect(yToScrollTop(0, layout, 10000, 500)).toBe(0);
    expect(yToScrollTop(250, layout, 10000, 500)).toBeCloseTo(4750, 5);
    expect(yToScrollTop(500, layout, 10000, 500)).toBe(9500);
  });

  test("returns zero when the document does not scroll", () => {
    const layout = minimapLayout(500, 0, 200, 500);
    expect(yToScrollTop(100, layout, 200, 500)).toBe(0);
  });
});

describe("composite block spans", () => {
  const composite = {
    top: 100,
    bottom: 280,
    height: 180,
    type: [
      { top: 100, bottom: 250, height: 150, type: BlockType.WidgetBefore },
      { top: 250, bottom: 280, height: 30, type: BlockType.Text },
    ],
  } as unknown as BlockInfo;

  test("separates a line's own content span from a removed-lines widget above it", () => {
    expect(lineContentSpan(composite)).toEqual({ top: 250, bottom: 280 });
    expect(attachedWidgetSpan(composite, "before")).toEqual({
      top: 100,
      bottom: 250,
    });
    expect(attachedWidgetSpan(composite, "after")).toBeNull();
  });
});

/** A rectangle the minimap filled. */
interface Fill {
  fillStyle: string;
  x: number;
  width: number;
  height: number;
}

/**
 * Opens an editor in a view wide and tall enough to show the minimap, and records the rectangles
 * of the minimap's last drawing.
 */
function drawn(text: string): { editor: Sigil; calls: Fill[] } {
  const editor = open(text);
  const scroller = editor.view.scrollDOM;
  const size = {
    clientHeight: 200,
    scrollHeight: 1000,
    // Wide enough for the column and the minimap's width on both sides.
    offsetWidth: 1400,
    clientWidth: 1385,
  };
  for (const [name, value] of Object.entries(size))
    Object.defineProperty(scroller, name, { value, configurable: true });

  const canvas = editor.view.dom.querySelector(
    ".sg-minimap-canvas",
  ) as HTMLCanvasElement;
  const calls: Fill[] = [];
  const context = {
    fillStyle: "",
    globalAlpha: 1,
    save() {},
    restore() {},
    scale() {},
    clearRect() {
      // Keep only the last drawing.
      calls.length = 0;
    },
    fillRect(x: number, _y: number, width: number, height: number) {
      calls.push({ fillStyle: this.fillStyle, x, width, height });
    },
  };
  canvas.getContext = (() => context) as unknown as typeof canvas.getContext;
  return { editor, calls };
}

const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 30));

describe("minimap plugin", () => {
  test("mounts by default and can be toggled off and back on", () => {
    const editor = open("# Heading\n\nSome text\n");
    expect(editor.view.dom.querySelector(".sg-minimap")).not.toBeNull();
    expect(editor.view.dom.querySelector(".sg-minimap-canvas")).not.toBeNull();
    expect(editor.view.dom.querySelector(".sg-minimap-slider")).not.toBeNull();

    editor.setSettings({ minimap: false });
    expect(editor.view.dom.querySelector(".sg-minimap")).toBeNull();

    editor.setSettings({ minimap: true });
    expect(editor.view.dom.querySelector(".sg-minimap")).not.toBeNull();
  });

  test("is shown only when the view has room for the column and the minimap on both sides", async () => {
    const editor = open("# Title\n\nline one\n");
    const scroller = editor.view.scrollDOM;
    const rail = editor.view.dom.querySelector(".sg-minimap") as HTMLElement;
    let anchor = 0;
    const resize = async (width: number) => {
      Object.defineProperty(scroller, "clientWidth", {
        value: width,
        configurable: true,
      });
      // Moving the cursor has the minimap drawn again, which checks the view's width.
      anchor = anchor === 0 ? 1 : 0;
      editor.view.dispatch({ selection: { anchor } });
      await nextFrame();
    };
    await resize(1385);
    expect(rail.classList.contains(minimapShownClass)).toBe(true);
    await resize(400);
    expect(rail.classList.contains(minimapShownClass)).toBe(false);
  });

  test("updates when changes are supplied and forwards wheel scrolling", () => {
    const editor = open("# Title\n\nline one\nline two\n");
    editor.setChanges({ index: "# Title\n\nline one\nremoved\n" });
    const rail = editor.view.dom.querySelector(".sg-minimap") as HTMLElement;
    expect(rail).not.toBeNull();

    rail.dispatchEvent(
      new WheelEvent("wheel", { deltaY: 40, cancelable: true }),
    );
    expect(editor.view.scrollDOM.scrollTop).toBe(40);
  });

  test("draws the changes and the cursor's line across the canvas, but not the lines, and scrubs on drag", async () => {
    const { editor, calls } = drawn(
      "# Heading\n\nParagraph text\n```\ncode line\n```\nAdded line\n",
    );
    const scroller = editor.view.scrollDOM;

    editor.setChanges({
      index: "# Heading\n\nParagraph text\n```\ncode line\n```\nRemoved line\n",
    });
    await nextFrame();
    // An added band and a removed band, each filled across with a solid edge on either side, and
    // the cursor's line.
    expect(calls).toHaveLength(7);
    expect(calls.filter((call) => call.width === minimapWidth).length).toBe(3);
    expect(
      calls.every((call) => call.width === minimapWidth || call.width === 3),
    ).toBe(true);

    const rail = editor.view.dom.querySelector(".sg-minimap") as HTMLElement;
    rail.getBoundingClientRect = () =>
      ({ top: 0, left: 0, width: minimapWidth, height: 200 }) as DOMRect;
    rail.dispatchEvent(
      new PointerEvent("pointerdown", { button: 0, clientY: 18 }),
    );
    rail.dispatchEvent(
      new PointerEvent("pointermove", { button: 0, clientY: 20 }),
    );
    rail.dispatchEvent(new PointerEvent("pointerup", { button: 0 }));
    scroller.dispatchEvent(new Event("scroll"));
    expect(scroller.scrollTop).toBeGreaterThanOrEqual(0);
  });

  test("marks the find panel's matches, with the current match over the cursor's line", async () => {
    const { editor, calls } = drawn("one\n\ntwo one\n\nthree\n");
    const { view } = editor;
    const inset = minimapWidth - 6;
    const marks = () => calls.filter((call) => call.width === inset);
    await nextFrame();
    expect(marks()).toEqual([]);

    openSearchPanel(view);
    view.dispatch({
      effects: setSearchQuery.of(new SearchQuery({ search: "one" })),
      selection: { anchor: 0, head: 3 },
    });
    await nextFrame();
    const matchMark = colour("light", "match-mark");
    const currentMark = colour("light", "current-match-mark");
    // The matches' marks, then the cursor's line across the minimap, then the current match.
    expect(marks().length).toBeGreaterThan(1);
    expect(marks().at(-1)).toMatchObject({
      fillStyle: currentMark,
      x: 3,
      height: 3,
    });
    expect(
      marks()
        .slice(0, -1)
        .every((call) => call.fillStyle === matchMark && call.height > 0),
    ).toBe(true);
    const cursorLine = calls.findIndex((call) => call.width === minimapWidth);
    expect(cursorLine).toBe(calls.length - 2);

    // A selection that is none of the matches has no current match.
    view.dispatch({ selection: { anchor: 1 } });
    await nextFrame();
    expect(marks().every((call) => call.fillStyle === matchMark)).toBe(true);

    closeSearchPanel(view);
    await nextFrame();
    expect(marks()).toEqual([]);
  });
});
