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
  // A view wide enough to leave a block that grows past the column room beside the minimap.
  await demo.page.setViewportSize({ width: 1400, height: 800 });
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

test("with none, a block grows as with window, its lines never wrap, and the view doesn't scroll sideways", async ({
  demo,
}) => {
  await open(demo, "python");
  await demo.page.evaluate(() =>
    window.sigil.editor.setSettings({ codeWrap: "none" }),
  );
  await expect(demo.line("x = word")).toHaveClass(/sg-scroll-line/);
  const box = await layout(demo, "x = word");
  expect(Math.abs(box.height - box.rowHeight)).toBeLessThan(1);
  expect(box.right).toBeGreaterThan(box.contentRight + 20);
  expect(box.right).toBeLessThanOrEqual(box.viewRight + 1);
  expect(Math.abs(box.shortRight - box.right)).toBeLessThan(1);
  expect(box.scrolls).toBe(false);
});

test("a fenced block's info string can ask for its own layout", async ({
  demo,
}) => {
  await open(demo, "python wrap=none");
  await expect(demo.line("x = word")).toHaveClass(/sg-scroll-line/);
  const box = await layout(demo, "x = word");
  expect(Math.abs(box.height - box.rowHeight)).toBeLessThan(1);
  // It is still coloured as Python.
  await expect(
    demo.page.locator(".sg-tok-literal", { hasText: "1" }),
  ).toBeAttached();
});
