import { expect, test } from "./demo.ts";
import type { DemoPage } from "./demo.ts";

const long = `x = ${"word ".repeat(80).trim()}`;
const text = `Some text.\n\n\`\`\`python\n${long}\ny = 1\n\`\`\`\n\nMore text.\n`;

async function open(demo: DemoPage) {
  await demo.open("basics");
  await demo.setText(text, 0);
}

test("the wrap control is shown while the pointer is over a block or the cursor is in it", async ({
  demo,
}) => {
  await open(demo);
  const button = demo.page.getByRole("button", { name: /^Code wrap/ });
  await expect(button).toHaveCount(0);

  await demo.line("y = 1").hover();
  await expect(button).toHaveAccessibleName("Code wrap: Default (Margin)");
  await expect(button).toHaveAttribute("data-label", "Wrap: Default");
  // It sits at the top right of the block's first row.
  const first = await demo.line("python").boundingBox();
  const box = await button.boundingBox();
  if (!first || !box)
    throw new Error("The block or the control isn't laid out.");
  expect(box.y).toBeGreaterThanOrEqual(first.y);
  expect(box.y).toBeLessThan(first.y + 10);
  expect(box.x + box.width).toBeLessThanOrEqual(first.x + first.width);
  expect(box.x + box.width).toBeGreaterThan(first.x + first.width - 20);

  await demo.line("More text.").hover();
  await expect(button).toHaveCount(0);

  await demo.cursorAfter("y = 1");
  await expect(button).toHaveCount(1);
  await demo.cursorAfter("More");
  await expect(button).toHaveCount(0);
});

test("choosing from the control's menu sets the block's wrap= word", async ({
  demo,
}) => {
  await open(demo);
  await demo.cursorAfter("y = 1");
  await demo.page.getByRole("button", { name: /^Code wrap/ }).click();
  const menu = demo.page.getByRole("menu", { name: "Code wrap" });
  await expect(
    menu.getByRole("menuitemradio", { name: "Default (Margin)" }),
  ).toHaveAttribute("aria-checked", "true");
  await menu.getByRole("menuitemradio", { name: "None" }).click();
  await expect(menu).toHaveCount(0);
  expect(await demo.text()).toBe(
    text.replace("```python", "```python wrap=none"),
  );
  await expect
    .poll(() =>
      demo.page.evaluate(() => {
        const scroller = document.querySelector(".cm-scroller") as HTMLElement;
        return scroller.scrollWidth > scroller.clientWidth;
      }),
    )
    .toBe(true);
  await expect(
    demo.page.getByRole("button", { name: "Code wrap: None" }),
  ).toHaveAttribute("data-label", "Wrap: None");

  // Default takes the word out again, and undo puts it back.
  await demo.page.getByRole("button", { name: /^Code wrap/ }).click();
  await menu.getByRole("menuitemradio", { name: "Default (Margin)" }).click();
  expect(await demo.text()).toBe(text);
  await demo.page.keyboard.press("Control+z");
  expect(await demo.text()).toBe(
    text.replace("```python", "```python wrap=none"),
  );
});

test("the control's menu works from the keyboard", async ({ demo }) => {
  await open(demo);
  await demo.cursorAfter("y = 1");
  const button = demo.page.getByRole("button", { name: /^Code wrap/ });
  await button.focus();
  await demo.page.keyboard.press("Enter");
  const menu = demo.page.getByRole("menu", { name: "Code wrap" });
  await expect(
    menu.getByRole("menuitemradio", { name: "Default (Margin)" }),
  ).toBeFocused();
  await demo.page.keyboard.press("ArrowUp");
  await expect(menu.getByRole("menuitemradio", { name: "None" })).toBeFocused();
  await demo.page.keyboard.press("ArrowUp");
  await demo.page.keyboard.press("Enter");
  expect(await demo.text()).toBe(
    text.replace("```python", "```python wrap=window"),
  );

  // Escape closes the menu without changing anything.
  await demo.page.getByRole("button", { name: /^Code wrap/ }).click();
  await expect(menu).toHaveCount(1);
  await demo.page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  expect(await demo.text()).toBe(
    text.replace("```python", "```python wrap=window"),
  );
});

/** The control's right edge, and the right edges of the block's long line and of the view. */
async function edges(demo: DemoPage, info: string) {
  await demo.open("basics");
  await demo.setText(text.replace("```python", `\`\`\`python ${info}`), 0);
  // Hovering a line by its locator would scroll its middle, past the view's edge, into view.
  const row = await demo.line("y = 1").boundingBox();
  if (!row) throw new Error("The line isn't laid out.");
  await demo.page.mouse.move(row.x + 10, row.y + row.height / 2);
  const button = demo.page.getByRole("button", { name: /^Code wrap/ });
  await expect(button).toBeVisible();
  // The block is laid out again once the view's room is measured.
  await expect
    .poll(async () => (await demo.line("x = word").boundingBox())?.width)
    .toBeGreaterThan(
      ((await demo.page.locator(".cm-content").boundingBox())?.width ?? 0) + 20,
    );
  const box = await button.boundingBox();
  const line = await demo.line("x = word").boundingBox();
  const view = await demo.page.evaluate(() => {
    const scroller = document.querySelector(".cm-scroller") as HTMLElement;
    const padding = Number.parseFloat(getComputedStyle(scroller).paddingRight);
    return (
      scroller.getBoundingClientRect().left + scroller.clientWidth - padding
    );
  });
  if (!box || !line) throw new Error("The control or the line isn't laid out.");
  return { control: box.x + box.width, line: line.x + line.width, view };
}

test("the control of a block that grows past the column stays at the block's right edge", async ({
  demo,
}) => {
  const { control, line } = await edges(demo, "wrap=window");
  expect(control).toBeLessThanOrEqual(line);
  expect(control).toBeGreaterThan(line - 20);
});

test("the control of a block wider than the view stays in view", async ({
  demo,
}) => {
  const { control, line, view } = await edges(demo, "wrap=none");
  expect(line).toBeGreaterThan(view);
  expect(control).toBeLessThanOrEqual(view);
  expect(control).toBeGreaterThan(view - 20);
});
