import { afterEach, describe, expect, test } from "bun:test";
import { ChangeSet } from "@codemirror/state";
import { runScopeHandlers } from "@codemirror/view";
import { closeSigil, openSigil } from "../testing.ts";
import {
  blockScroll,
  boundary,
  follow,
  mapScrolls,
  setScroll,
  wheelDelta,
  withScroll,
} from "./codeScroll.ts";
import { setRoom } from "./hidden.ts";

describe("withScroll", () => {
  test("sets a block's scroll, and forgets it at its start", () => {
    const list = withScroll([{ at: 5, px: 10 }], { at: 20, px: 30 });
    expect(list).toEqual([
      { at: 5, px: 10 },
      { at: 20, px: 30 },
    ]);
    expect(withScroll(list, { at: 5, px: 40 })).toEqual([
      { at: 20, px: 30 },
      { at: 5, px: 40 },
    ]);
    expect(withScroll(list, { at: 5, px: 0 })).toEqual([{ at: 20, px: 30 }]);
  });
});

describe("mapScrolls", () => {
  const list = [
    { at: 5, px: 10 },
    { at: 20, px: 30 },
  ];

  test("moves the blocks' starts with the text", () => {
    const insert = ChangeSet.of({ from: 5, insert: "abc" }, 40);
    expect(mapScrolls(list, insert)).toEqual([
      { at: 8, px: 10 },
      { at: 23, px: 30 },
    ]);
  });

  test("drops a block whose start is deleted", () => {
    const remove = ChangeSet.of({ from: 18, to: 22 }, 40);
    expect(mapScrolls(list, remove)).toEqual([{ at: 5, px: 10 }]);
  });
});

describe("follow", () => {
  test("leaves the scroll alone while the point is in view", () => {
    expect(follow(50, 120, 100, 400, 500)).toBe(50);
  });

  test("scrolls right just far enough to bring a point past the right edge into view", () => {
    expect(follow(50, 430, 100, 400, 500)).toBe(80);
  });

  test("scrolls left just far enough to bring a point past the left edge into view", () => {
    expect(follow(50, 90, 100, 400, 500)).toBe(40);
  });

  test("stays within the block's range", () => {
    expect(follow(50, 20, 100, 400, 500)).toBe(0);
    expect(follow(450, 600, 100, 400, 500)).toBe(500);
  });
});

describe("wheelDelta", () => {
  const turn = (
    deltaX: number,
    deltaY: number,
    shiftKey = false,
    deltaMode = 0,
  ) => wheelDelta({ deltaX, deltaY, deltaMode, shiftKey });

  test("scrolls by a sideways turn", () => {
    expect(turn(40, 0)).toBe(40);
    expect(turn(-40, 10)).toBe(-40);
  });

  test("leaves a turn that is mostly up or down to the view", () => {
    expect(turn(0, 40)).toBeNull();
    expect(turn(10, 40)).toBeNull();
  });

  test("scrolls sideways by a vertical turn with Shift held", () => {
    expect(turn(0, 40, true)).toBe(40);
  });

  test("converts lines and pages to pixels", () => {
    expect(turn(3, 0, false, 1)).toBe(48);
    expect(turn(1, 0, false, 2)).toBe(800);
  });
});

describe("boundary", () => {
  test("takes End to the line's end", () => {
    expect(boundary("  x = 1", 3, true)).toBe(7);
  });

  test("takes Home to the end of the indentation, and from there to the line's start", () => {
    expect(boundary("  x = 1", 5, false)).toBe(2);
    expect(boundary("  x = 1", 2, false)).toBe(0);
    expect(boundary("x = 1", 3, false)).toBe(0);
  });
});

describe("setScroll", () => {
  test("follows its block through a change, and is dropped with the block's start", () => {
    const effect = setScroll.of({ at: 10, px: 40 });
    expect(
      effect.map(ChangeSet.of({ from: 0, insert: "ab" }, 20))?.value,
    ).toEqual({ at: 12, px: 40 });
    expect(effect.map(ChangeSet.of({ from: 8, to: 12 }, 20))).toBeUndefined();
  });
});

describe("a block that scrolls, in the editor", () => {
  afterEach(closeSigil);

  const long = `x = ${"word ".repeat(80).trim()}`;
  const text = `Text.\n\n\`\`\`sh wrap=none\n${long}\ny = 1\n\`\`\`\n\nMore.\n`;
  const start = text.indexOf("```");
  const lineStart = text.indexOf("x = ");

  function open(at = 0) {
    const sigil = openSigil(text);
    sigil.view.dispatch({
      selection: { anchor: at },
      effects: setRoom.of({ column: 45.7, view: 70 }),
    });
    // The editor draws the line again as it scrolls, so it is found afresh each time.
    const line = () =>
      [
        ...sigil.view.contentDOM.querySelectorAll<HTMLElement>(
          ".sg-scroll-line",
        ),
      ].find((element) => element.textContent === long) as HTMLElement;
    const bar = sigil.view.contentDOM.querySelector(
      ".sg-scrollbar",
    ) as HTMLElement;
    return { sigil, line, bar };
  }

  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

  test("scrolls by a sideways turn of the wheel over its lines, within its range", () => {
    const { sigil, line } = open();
    const turn = (deltaX: number, deltaY = 0) => {
      const event = new WheelEvent("wheel", {
        deltaX,
        deltaY,
        bubbles: true,
        cancelable: true,
      });
      line().dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(turn(120)).toBe(true);
    expect(blockScroll(sigil.view.state, start)).toBe(120);
    expect(turn(50)).toBe(true);
    expect(blockScroll(sigil.view.state, start)).toBe(170);
    // A turn that is mostly down scrolls the view.
    expect(turn(10, 60)).toBe(false);
    expect(blockScroll(sigil.view.state, start)).toBe(170);
    turn(-1000);
    expect(blockScroll(sigil.view.state, start)).toBe(0);
    // The range is 150.8em at the editor's 16px.
    turn(100000);
    expect(blockScroll(sigil.view.state, start)).toBe(2413);
  });

  test("keeps its scroll bar in step with it, and scrolls when the bar does", async () => {
    const { sigil, bar } = open();
    sigil.view.dispatch({ effects: setScroll.of({ at: start, px: 300 }) });
    await frame();
    expect(bar.scrollLeft).toBe(300);
    // The bar's own scroll, given to keep it in step, doesn't scroll the block again.
    bar.dispatchEvent(new Event("scroll"));
    expect(blockScroll(sigil.view.state, start)).toBe(300);
    bar.scrollLeft = 450;
    bar.dispatchEvent(new Event("scroll"));
    expect(blockScroll(sigil.view.state, start)).toBe(450);
  });

  test("takes Home and End to the ends of the line, not of the part of it in view", () => {
    const { sigil } = open(lineStart + 10);
    const press = (key: string, shiftKey = false) =>
      runScopeHandlers(
        sigil.view,
        new KeyboardEvent("keydown", { key, shiftKey }),
        "editor",
      );
    expect(press("End")).toBe(true);
    expect(sigil.view.state.selection.main.head).toBe(lineStart + long.length);
    expect(press("Home", true)).toBe(true);
    expect(sigil.view.state.selection.main.anchor).toBe(
      lineStart + long.length,
    );
    expect(sigil.view.state.selection.main.head).toBe(lineStart);
    // Outside a block that scrolls, Home and End are the editor's own.
    sigil.view.dispatch({ selection: { anchor: 2 } });
    press("End");
    expect(sigil.view.state.selection.main.head).toBe("Text.".length);
  });
});
