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

test("the control of a block that grows past the column stays at the column's edge", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(text.replace("```python", "```python wrap=none"), 0);
  await demo.line("y = 1").hover();
  const button = demo.page.getByRole("button", { name: "Code wrap: None" });
  await expect(button).toBeVisible();
  const content = await demo.page.locator(".cm-content").boundingBox();
  const box = await button.boundingBox();
  if (!content || !box)
    throw new Error("The column or the control isn't laid out.");
  expect(box.x + box.width).toBeLessThanOrEqual(content.x + content.width);
  expect(box.x + box.width).toBeGreaterThan(content.x + content.width - 40);
});
