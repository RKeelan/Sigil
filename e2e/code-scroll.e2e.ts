import { expect, test } from "./demo.ts";
import type { DemoPage } from "./demo.ts";

// The block's scroll bar is drawn, as it is in a browser with a window, so that it can be dragged.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

const long = `x = ${"word ".repeat(30).trim()} middle ${"word ".repeat(30).trim()} END`;
const text = `Some text.\n\n\`\`\`sh wrap=none\n${long}\ny = 1\n\`\`\`\n\nMore text.\n`;
const lineStart = text.indexOf("x = ");

/** Opens a document with a block of code whose long line doesn't fit, with the cursor at `at`. */
async function open(demo: DemoPage, at = 0) {
  await demo.open("basics");
  await demo.setText(text, at);
  await expect(demo.line("x = word")).toHaveClass(/sg-scroll-line/);
}

/** How far the block is scrolled, in pixels, as its long line and its scroll bar have it. */
function scroll(demo: DemoPage) {
  return demo.page.evaluate(() => {
    const line = [...document.querySelectorAll<HTMLElement>(".cm-line")].find(
      (element) => element.textContent?.startsWith("x = "),
    ) as HTMLElement;
    const bar = document.querySelector(".sg-scrollbar") as HTMLElement;
    return {
      line: Number.parseFloat(line.style.getPropertyValue("--sg-scroll")),
      bar: bar.scrollLeft,
    };
  });
}

/** The part of the long line its text shows in, the cursor's left edge, and whether the view scrolls sideways. */
function geometry(demo: DemoPage) {
  return demo.page.evaluate(() => {
    const line = [...document.querySelectorAll<HTMLElement>(".cm-line")].find(
      (element) => element.textContent?.startsWith("x = "),
    ) as HTMLElement;
    const box = line.getBoundingClientRect();
    const style = getComputedStyle(line);
    const scroller = document.querySelector(".cm-scroller") as HTMLElement;
    return {
      left: box.left + Number.parseFloat(style.paddingLeft),
      right: box.right - Number.parseFloat(style.paddingRight),
      top: box.top,
      bottom: box.bottom,
      cursor:
        document.querySelector(".cm-cursor")?.getBoundingClientRect().left ??
        Number.NaN,
      viewScrolled:
        scroller.scrollLeft !== 0 ||
        scroller.scrollWidth > scroller.clientWidth ||
        window.scrollX !== 0,
    };
  });
}

/** Where a character of the long line is drawn: the left edge of its box and its vertical middle. */
function charAt(demo: DemoPage, index: number) {
  return demo.page.evaluate((index) => {
    const line = [...document.querySelectorAll<HTMLElement>(".cm-line")].find(
      (element) => element.textContent?.startsWith("x = "),
    ) as HTMLElement;
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let left = index;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent?.length ?? 0;
      if (left < length) {
        const range = document.createRange();
        range.setStart(node, left);
        range.setEnd(node, left + 1);
        const box = range.getBoundingClientRect();
        return { x: box.left, right: box.right, y: box.top + box.height / 2 };
      }
      left -= length;
    }
    throw new Error("The line is shorter than that.");
  }, index);
}

async function expectCursorShown(demo: DemoPage) {
  await expect
    .poll(async () => {
      const view = await geometry(demo);
      return (
        view.cursor >= view.left - 1 &&
        view.cursor <= view.right + 1 &&
        !view.viewScrolled
      );
    })
    .toBe(true);
}

test("the wheel, sideways or with Shift held, scrolls the block and not the view", async ({
  demo,
}) => {
  await open(demo);
  const { left, top, bottom } = await geometry(demo);
  await demo.page.mouse.move(left + 100, (top + bottom) / 2);
  await demo.page.mouse.wheel(300, 0);
  await expect.poll(async () => (await scroll(demo)).line).toBe(300);
  await expect.poll(async () => (await scroll(demo)).bar).toBe(300);
  await demo.page.keyboard.down("Shift");
  await demo.page.mouse.wheel(0, 100);
  await demo.page.keyboard.up("Shift");
  await expect.poll(async () => (await scroll(demo)).line).toBe(400);
  await demo.page.mouse.wheel(-1000, 0);
  await expect.poll(async () => (await scroll(demo)).line).toBe(0);
  expect((await geometry(demo)).viewScrolled).toBe(false);
});

test("dragging the scroll bar scrolls the block", async ({ demo }) => {
  await open(demo);
  const bar = await demo.page.locator(".sg-scrollbar").boundingBox();
  if (!bar) throw new Error("The scroll bar isn't laid out.");
  // The thumb starts just past the button at the bar's left end.
  const y = bar.y + bar.height / 2;
  await demo.page.mouse.move(bar.x + 30, y);
  await demo.page.mouse.down();
  await demo.page.mouse.move(bar.x + 230, y, { steps: 5 });
  await demo.page.mouse.up();
  await expect.poll(async () => (await scroll(demo)).line).toBeGreaterThan(100);
  const { line, bar: offset } = await scroll(demo);
  expect(Math.abs(line - offset)).toBeLessThanOrEqual(1);
  expect((await geometry(demo)).viewScrolled).toBe(false);
});

test("the block scrolls to keep the cursor in view as it moves past either edge", async ({
  demo,
}) => {
  await open(demo, lineStart);
  await demo.page.keyboard.press("End");
  await expect.poll(async () => (await scroll(demo)).line).toBeGreaterThan(0);
  await expectCursorShown(demo);
  const end = (await scroll(demo)).line;
  await demo.page.keyboard.type("!!");
  await expect.poll(async () => (await scroll(demo)).line).toBeGreaterThan(end);
  await expectCursorShown(demo);
  await demo.page.keyboard.press("Home");
  await expect.poll(async () => (await scroll(demo)).line).toBe(0);
  await expectCursorShown(demo);
  // Moving a character at a time past the right edge.
  const { right } = await geometry(demo);
  let at = 0;
  while ((await charAt(demo, at)).right <= right + 1) at++;
  for (let i = 0; i <= at; i++) await demo.page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await scroll(demo)).line).toBeGreaterThan(0);
  await expectCursorShown(demo);
});

test("dragging a selection past the block's edge scrolls it", async ({
  demo,
}) => {
  await open(demo);
  const { left, right, top, bottom } = await geometry(demo);
  const y = (top + bottom) / 2;
  await demo.page.mouse.move(left + 50, y);
  await demo.page.mouse.down();
  for (let i = 1; i <= 10; i++)
    await demo.page.mouse.move(right + 10 + i, y, { steps: 2 });
  await demo.page.mouse.up();
  expect((await scroll(demo)).line).toBeGreaterThan(0);
  await expectCursorShown(demo);
});

test("going to a search match in the block scrolls it into view", async ({
  demo,
}) => {
  await open(demo);
  await demo.page.keyboard.press("Control+f");
  await demo.page.locator(".sg-find [name=search]").pressSequentially("END");
  await expect.poll(async () => (await scroll(demo)).line).toBeGreaterThan(0);
  const match = await charAt(demo, long.indexOf("END"));
  const view = await geometry(demo);
  expect(match.x).toBeGreaterThanOrEqual(view.left - 1);
  expect(match.right).toBeLessThanOrEqual(view.right + 1);
});

test("a click and a selection in a scrolled block are at the characters drawn", async ({
  demo,
}) => {
  await open(demo);
  const { left, top, bottom } = await geometry(demo);
  await demo.page.mouse.move(left + 100, (top + bottom) / 2);
  await demo.page.mouse.wheel(937, 0);
  await expect.poll(async () => (await scroll(demo)).line).toBe(937);
  const index = long.indexOf("middle");
  const char = await charAt(demo, index);
  expect(char.x).toBeGreaterThan(left);
  // A click on the left half of the "m" puts the cursor before it, where the cursor is drawn.
  await demo.page.mouse.click(char.x + 2, char.y);
  expect(await demo.head()).toBe(lineStart + index);
  // The cursor is drawn in the view's next measure, after the click has moved it.
  await expect
    .poll(async () => Math.abs((await geometry(demo)).cursor - char.x))
    .toBeLessThan(2);
  // Dragging over "middle" selects it, and its highlight is under it.
  const after = await charAt(demo, index + "middle".length);
  await demo.page.mouse.move(char.x + 2, char.y);
  await demo.page.mouse.down();
  await demo.page.mouse.move(after.x + 2, char.y, { steps: 4 });
  await demo.page.mouse.up();
  expect(
    await demo.page.evaluate(() => {
      const { main } = window.sigil.editor.view.state.selection;
      return window.sigil.editor.view.state.sliceDoc(main.from, main.to);
    }),
  ).toBe("middle");
  // The highlight, too, is drawn in the view's next measure.
  await expect
    .poll(async () => {
      const box = await demo.page
        .locator(".cm-selectionBackground")
        .first()
        .boundingBox();
      return (
        !!box &&
        Math.abs(box.x - char.x) < 2 &&
        Math.abs(box.x + box.width - after.x) < 2
      );
    })
    .toBe(true);
  expect((await scroll(demo)).line).toBe(937);
});

test("a change's buttons, the line numbers and the Wrap button stay put while the block scrolls", async ({
  demo,
}) => {
  // Wide enough for the minimap, whose width is kept clear on the left of the gutters too.
  await demo.page.setViewportSize({ width: 1400, height: 800 });
  // The cursor stays off the block's lines, whose numbers are drawn differently while it is on
  // them and the editor has the focus, which hiding the text takes away. The pointer over the block
  // shows its Wrap button.
  await open(demo);
  // The long line is put in, so it has buttons beside it.
  await demo.page.evaluate(
    (index) => window.sigil.editor.setChanges({ index }),
    text.replace(`${long}\n`, ""),
  );
  const stage = demo.page.locator(".sg-action").first();
  await expect(stage).toBeVisible();
  const { left, top, bottom } = await geometry(demo);
  await demo.page.mouse.move(left + 100, (top + bottom) / 2);
  const wrap = demo.page.getByRole("button", { name: /^Code wrap/ });
  await expect(wrap).toBeVisible();
  const gutters = demo.page.locator(".cm-gutters-before");
  const scroller = await demo.page.locator(".cm-scroller").boundingBox();
  const edge = await gutters.boundingBox();
  const before = {
    stage: await stage.boundingBox(),
    wrap: await wrap.boundingBox(),
  };
  if (!scroller || !edge || !before.stage || !before.wrap)
    throw new Error("The buttons or the gutters aren't laid out.");
  for (const sideways of [0, 400]) {
    await demo.page.mouse.move(left + 100, (top + bottom) / 2);
    await demo.page.mouse.wheel(sideways, 0);
    await expect.poll(async () => (await scroll(demo)).line).toBe(sideways);
    expect(await stage.boundingBox()).toEqual(before.stage);
    expect(await wrap.boundingBox()).toEqual(before.wrap);
    // Everything left of the text looks the same with the text and its backgrounds hidden, so
    // none of the text shows beside or under the buttons and the numbers.
    const shot = () =>
      demo.page.screenshot({
        clip: {
          x: scroller.x,
          y: before.stage?.y ?? 0,
          width: edge.x + edge.width - scroller.x,
          height: before.stage?.height ?? 0,
        },
      });
    const shown = await demo.pixels(await shot());
    await demo.page.evaluate(() => {
      for (const element of document.querySelectorAll<HTMLElement>(
        ".cm-content, .cm-layer",
      ))
        element.style.visibility = "hidden";
    });
    const hidden = await demo.pixels(await shot());
    await demo.page.evaluate(() => {
      for (const element of document.querySelectorAll<HTMLElement>(
        ".cm-content, .cm-layer",
      ))
        element.style.visibility = "";
    });
    expect(shown.data).toEqual(hidden.data);
  }
});
