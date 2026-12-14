import { expect, test } from "./demo.ts";
import type { DemoPage } from "./demo.ts";

const long = `x = ${"word ".repeat(80).trim()}`;
const short = "y = 1";

/** The left and right of a line of code, its height, and the content's and the view's right edges. */
async function layout(demo: DemoPage, text: string) {
  return demo.page.evaluate((text) => {
    const line = [...document.querySelectorAll<HTMLElement>(".cm-line")].find(
      (element) => element.textContent?.includes(text),
    ) as HTMLElement;
    const short = [...document.querySelectorAll<HTMLElement>(".cm-line")].find(
      (element) => element.textContent === "y = 1",
    ) as HTMLElement;
    const scroller = document.querySelector(".cm-scroller") as HTMLElement;
    const content = document.querySelector(".cm-content") as HTMLElement;
    const box = line.getBoundingClientRect();
    return {
      left: box.left,
      right: box.right,
      height: box.height,
      rowHeight: short.getBoundingClientRect().height,
      shortRight: short.getBoundingClientRect().right,
      contentLeft: content.getBoundingClientRect().left,
      contentRight: content.getBoundingClientRect().right,
      viewRight: scroller.getBoundingClientRect().left + scroller.clientWidth,
      scrolls: scroller.scrollWidth > scroller.clientWidth,
    };
  }, text);
}

async function open(demo: DemoPage, info: string) {
  await demo.open("basics");
  await demo.setText(
    `Some text.\n\n\`\`\`${info}\n${long}\n${short}\n\`\`\`\n`,
    0,
  );
}

test("code wraps at the column by default", async ({ demo }) => {
  await open(demo, "python");
  const box = await layout(demo, "x = word");
  expect(box.right).toBeLessThanOrEqual(box.contentRight + 1);
  expect(box.height).toBeGreaterThan(box.rowHeight * 1.5);
  expect(box.scrolls).toBe(false);
});

test("with window, a block grows to the view's right edge and wraps there", async ({
  demo,
}) => {
  await open(demo, "python");
  await demo.page.evaluate(() =>
    window.sigil.editor.setSettings({ codeWrap: "window" }),
  );
  await expect
    .poll(async () => (await layout(demo, "x = word")).right)
    .toBeGreaterThan((await layout(demo, "x = word")).contentRight + 20);
  const box = await layout(demo, "x = word");
  expect(box.left).toBe(box.contentLeft);
  expect(box.right).toBeLessThanOrEqual(box.viewRight + 1);
  // Every line of the block is as wide, so that its background is one rectangle.
  expect(Math.abs(box.shortRight - box.right)).toBeLessThan(1);
  expect(box.scrolls).toBe(false);
});

test("with none, a block's lines never wrap and the view scrolls sideways", async ({
  demo,
}) => {
  await open(demo, "python");
  await demo.page.evaluate(() =>
    window.sigil.editor.setSettings({ codeWrap: "none" }),
  );
  await expect
    .poll(async () => (await layout(demo, "x = word")).scrolls)
    .toBe(true);
  const box = await layout(demo, "x = word");
  expect(Math.abs(box.height - box.rowHeight)).toBeLessThan(1);
  expect(box.right).toBeGreaterThan(box.viewRight);
});

test("a fenced block's info string can ask for its own layout", async ({
  demo,
}) => {
  await open(demo, "python wrap=none");
  await expect
    .poll(async () => (await layout(demo, "x = word")).scrolls)
    .toBe(true);
  const box = await layout(demo, "x = word");
  expect(Math.abs(box.height - box.rowHeight)).toBeLessThan(1);
  // It is still coloured as Python.
  await expect(
    demo.page.locator(".sg-tok-literal", { hasText: "1" }),
  ).toBeAttached();
});

test("a change's buttons and line numbers are never painted over by a line that doesn't wrap", async ({
  demo,
}) => {
  // Wide enough for the minimap, whose width is kept clear on the left of the gutters too.
  await demo.page.setViewportSize({ width: 1400, height: 800 });
  await open(demo, "python wrap=none");
  // The long line is put in, so it has buttons beside it.
  await demo.page.evaluate(
    (index) => window.sigil.editor.setChanges({ index }),
    `Some text.\n\n\`\`\`python wrap=none\n${short}\n\`\`\`\n`,
  );
  const stage = demo.page.locator(".sg-action").first();
  await expect(stage).toBeVisible();
  const gutters = demo.page.locator(".cm-gutters-before");
  for (const sideways of [0, 400]) {
    await demo.page.evaluate(
      (x) => document.querySelector(".cm-scroller")?.scrollTo(x, 0),
      sideways,
    );
    const box = await stage.boundingBox();
    const edge = await gutters.boundingBox();
    const scroller = await demo.page.locator(".cm-scroller").boundingBox();
    if (!box || !edge || !scroller)
      throw new Error("The buttons or the gutters aren't laid out.");
    expect(box.x + box.width).toBeLessThanOrEqual(edge.x + edge.width);
    // Everything left of the text looks the same with the text and its backgrounds hidden, so
    // none of the text shows beside or under the buttons.
    const shot = () =>
      demo.page.screenshot({
        clip: {
          x: scroller.x,
          y: box.y,
          width: edge.x + edge.width - scroller.x,
          height: box.height,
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
