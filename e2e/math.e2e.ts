import { expect, test } from "./demo.ts";

// Math is typeset by KaTeX in place of its source, until the cursor reveals the source. Display
// math then shows its source with the typeset math below it, as a diagram does.

const doc = "intro $`x^2`$ and $`\\alpha`$\n\n$$\n\\frac{a}{b}\n$$\n\nend\n";

test("typesets the math in the sample, and shows what can't be typeset", async ({
  demo,
}) => {
  await demo.open("math");
  await demo.cursor(0);
  const page = demo.page;
  await expect(page.locator(".sg-math-block .katex-display")).toHaveCount(3);
  await expect(page.locator(".sg-math .katex").first()).toBeVisible();
  // The notes in the sample are still notes, and a price is still text.
  await expect(page.locator(".sg-note")).toHaveCount(2);
  await expect(page.locator(".sg-note").last()).toHaveText(
    "$Editor set x = 5 here$",
  );
  await expect(page.locator(".sg-math", { hasText: "20" })).toHaveCount(0);
  await expect(page.locator(".cm-line", { hasText: "\\nabla" })).toHaveCount(0);
  // The math that can't be typeset is at the end of the sample.
  await page.keyboard.press("Control+End");
  await expect(page.locator(".sg-math-block.sg-math-error")).toHaveCount(1);
  await expect(page.locator(".sg-math-block.sg-math-error")).toContainText(
    "Unable to render math",
  );
  await expect(page.locator(".sg-math.sg-math-error")).toHaveCount(1);
  await expect(page.locator(".sg-math.sg-math-error")).toHaveText(
    "$`\\frac{1}{`$",
  );
});

test("sets math in KaTeX's fonts, loaded under the page's policy, in the text's colour", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(doc);
  const math = demo.page.locator(".sg-math .katex").first();
  await expect(math).toBeVisible();
  const loaded = await demo.page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts]
      .filter((face) => face.family.replaceAll('"', "") === "KaTeX_Math")
      .some((face) => face.status === "loaded");
  });
  expect(loaded).toBe(true);
  const colours = await math.evaluate((element) => [
    getComputedStyle(element).color,
    getComputedStyle(element.closest(".cm-line") as Element).color,
  ]);
  expect(colours[0]).toBe(colours[1]);
});

test("sets inline math in its line without making a single letter's line taller", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText("plain words\n\nso $`x`$ is\n\nend", 0);
  await expect(demo.page.locator(".sg-math .katex")).toBeVisible();
  const plain = await demo.line("plain words").boundingBox();
  const math = await demo.line("so").boundingBox();
  expect(math?.height).toBe(plain?.height);
});

test("shows inline math's source on the cursor's line", async ({ demo }) => {
  await demo.open("basics");
  await demo.reveal("Line");
  await demo.setText(doc, doc.length);
  await expect(demo.page.locator(".sg-math .katex")).toHaveCount(2);
  await expect(demo.line("intro")).not.toContainText("$`x^2`$");
  await demo.cursorAfter("intro");
  await expect(demo.line("intro")).toContainText("$`x^2`$ and $`\\alpha`$");
  await expect(demo.page.locator(".sg-math")).toHaveCount(0);
});

test("leaves display math's lines out of the numbering", async ({ demo }) => {
  await demo.open("basics");
  await demo.setText(doc, 0);
  await expect(demo.page.locator(".sg-math-block .katex")).toBeVisible();
  expect(await demo.numbers()).toEqual(["1", "2", "6", "7", "8"]);
});

test("shows display math's source when it is clicked, with the math below it", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(doc, 0);
  const block = demo.page.locator(".sg-math-block");
  await expect(block.locator(".katex")).toBeVisible();
  await block.click();
  expect(await demo.cursorLine()).toBe(4);
  await expect(demo.line("\\frac{a}{b}")).toBeVisible();
  const source = await demo.line("\\frac{a}{b}").boundingBox();
  const typeset = await block.boundingBox();
  expect(typeset?.y ?? 0).toBeGreaterThan(source?.y ?? Number.NaN);
  await demo.page.keyboard.press("Control+End");
  await expect(demo.line("\\frac{a}{b}")).toHaveCount(0);
});

test("typesets display math again as its source is edited", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(doc, 0);
  await demo.cursorAfter("\\frac{a}{b}");
  await expect(demo.page.locator(".sg-math-block .katex")).toBeVisible();
  await demo.page.keyboard.type(" + \\nope");
  await expect(demo.page.locator(".sg-math-block")).toContainText(
    "Unable to render math",
  );
  for (const _ of " + \\nope") await demo.page.keyboard.press("Backspace");
  await expect(demo.page.locator(".sg-math-block .katex")).toBeVisible();
});

test("stops Up and Down on display math, showing its source", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(doc, 0);
  await demo.page.keyboard.press("ArrowDown");
  await demo.page.keyboard.press("ArrowDown");
  expect(await demo.cursorLine()).toBe(3);
  await expect(demo.line("\\frac{a}{b}")).toBeVisible();
});

test("typesets math that styles its MathML without breaking the page's policy", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(
    "a $`\\fcolorbox{red}{white}{x}`$ and $`\\pmb{y}`$\n\nend",
  );
  await expect(demo.page.locator(".sg-math .katex")).toHaveCount(2);
});
