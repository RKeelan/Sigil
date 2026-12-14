import type { Locator } from "@playwright/test";
import { type DemoPage, expect, test } from "./demo.ts";

// A fenced block of Mermaid code is drawn as a diagram in place of its source, until the cursor
// is in the block, which shows the source with the diagram beside it, or below it when there
// isn't room for both.

const flowchart = "```mermaid\nflowchart LR\n    A[Start] --> B[Stop]\n```";
const doc = `intro\n\n${flowchart}\n\nend\n`;

test("draws each diagram in the sample in place of its source", async ({
  demo,
}) => {
  await demo.open("diagrams");
  await demo.cursor(0);
  await expect(demo.page.locator(".sg-diagram svg")).toHaveCount(4);
  await expect(demo.page.locator(".sg-diagram-error")).toHaveCount(1);
  await expect(demo.page.locator(".sg-diagram-error")).toContainText(
    "Unable to render diagram",
  );
  await expect(
    demo.page.locator(".cm-line", { hasText: "flowchart" }),
  ).toHaveCount(0);
  await expect(demo.page.locator(".sg-diagram").first()).toContainText(
    "Write the draft",
  );
});

test("draws a diagram's text in the document's font, and its labels fit their boxes", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(doc, 0);
  const label = demo.page.locator(".sg-diagram .nodeLabel", {
    hasText: "Start",
  });
  await expect(label).toBeVisible();
  const font = await label.evaluate(
    (element) => getComputedStyle(element).fontFamily,
  );
  expect(font).toContain("Source Serif 4");
  const fits = await demo.page
    .locator(".sg-diagram .node")
    .evaluateAll((nodes) =>
      nodes.every((node) => {
        const box = node
          .querySelector("rect, path, polygon")
          ?.getBoundingClientRect();
        const text = node.querySelector(".nodeLabel")?.getBoundingClientRect();
        return (
          box !== undefined &&
          text !== undefined &&
          text.left >= box.left - 1 &&
          text.right <= box.right + 1
        );
      }),
    );
  expect(fits).toBe(true);
});

test("does not re-wrap or clip long unbroken labels inside a diagram", async ({
  demo,
}) => {
  const longLabel =
    "```mermaid\nflowchart TD\n    A[LongUnbrokenComponentIdentifier] --> B[AnotherLongIdentifierName<br/>second line of text]\n```";
  await demo.open("basics");
  await demo.setText(`intro\n\n${longLabel}\n\nend\n`, 0);
  await expect(
    demo.page.locator(".sg-diagram .nodeLabel", {
      hasText: "LongUnbrokenComponentIdentifier",
    }),
  ).toBeVisible();
  const layout = await demo.page
    .locator(".sg-diagram .node")
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const fo = node.querySelector("foreignObject")?.getBoundingClientRect();
        const div = node
          .querySelector("foreignObject > div")
          ?.getBoundingClientRect();
        return {
          fitsVertically:
            fo !== undefined &&
            div !== undefined &&
            div.bottom <= fo.bottom + 1,
          fillsWidth:
            fo !== undefined && div !== undefined && div.width >= fo.width - 2,
        };
      }),
    );
  expect(layout).toEqual([
    { fitsVertically: true, fillsWidth: true },
    { fitsVertically: true, fillsWidth: true },
  ]);
});

test("leaves a diagram's lines out of the numbering", async ({ demo }) => {
  await demo.open("basics");
  await demo.setText(doc, 0);
  await expect(demo.page.locator(".sg-diagram svg")).toBeVisible();
  expect(await demo.numbers()).toEqual(["1", "2", "7", "8", "9"]);
});

test("shows a diagram's source when it is clicked", async ({ demo }) => {
  await demo.open("basics");
  await demo.setText(doc, 0);
  const diagram = demo.page.locator(".sg-diagram");
  await expect(diagram.locator("svg")).toBeVisible();
  await diagram.click();
  expect(await demo.cursorLine()).toBe(4);
  await expect(demo.line("flowchart LR")).toBeVisible();
  await expect(demo.page.locator(".sg-code-line")).toHaveCount(4);
  await demo.page.keyboard.press("Control+End");
  await expect(demo.line("flowchart LR")).toHaveCount(0);
});

/** Where the drawing of the diagram whose source is shown is, and the source's lines. */
async function layout(demo: DemoPage) {
  const drawing = demo.page.locator(".sg-drawing svg");
  await expect(drawing).toBeVisible();
  const box = async (locator: Locator) => {
    const found = await locator.boundingBox();
    if (!found) throw new Error("Not on the page.");
    return found;
  };
  return {
    drawing: await box(drawing),
    fence: await box(demo.line("```mermaid")),
    code: await box(demo.line("A[Start]")),
    close: await box(demo.page.locator(".sg-code-last")),
    after: await box(demo.line("end")),
  };
}

test("draws a diagram beside its source, from the top of its block, when there is room for both", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(doc, doc.indexOf("A[Start]"));
  await expect(demo.page.locator(".sg-diagram-beside")).toHaveCount(1);
  const { drawing, fence, code, close, after } = await layout(demo);
  // The source's lines end where the diagram's column starts.
  expect(drawing.x).toBeGreaterThanOrEqual(code.x + code.width);
  expect(drawing.y).toBeGreaterThanOrEqual(fence.y);
  expect(drawing.y).toBeLessThan(fence.y + fence.height);
  // The text after the block starts below the diagram, or below the block if that is lower.
  expect(after.y).toBeGreaterThanOrEqual(
    Math.max(drawing.y + drawing.height, close.y + close.height),
  );
});

test("reaches past the column into the margin, short of the minimap, at the default measure", async ({
  demo,
}) => {
  await demo.page.setViewportSize({ width: 1400, height: 900 });
  await demo.open("basics");
  await demo.setText(doc, doc.indexOf("A[Start]"));
  await expect(demo.page.locator(".sg-minimap-shown")).toHaveCount(1);
  await expect(demo.page.locator(".sg-diagram-beside")).toHaveCount(1);
  const holder = await demo.page
    .locator(".sg-diagram-beside .sg-drawing")
    .boundingBox();
  const column = await demo.page.locator(".cm-content").boundingBox();
  const minimap = await demo.page.locator(".sg-minimap").boundingBox();
  if (!holder || !column || !minimap) throw new Error("Not on the page.");
  expect(holder.x + holder.width).toBeGreaterThan(column.x + column.width);
  expect(holder.x + holder.width).toBeLessThanOrEqual(minimap.x + 1);
});

test("puts the Stage buttons of a diagram's block left of the line numbers, clear of the diagram", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(doc, doc.indexOf("B[Stop]") + "B[Stop]".length);
  await demo.page.keyboard.type(" --> C");
  await expect(demo.page.locator(".sg-diagram-beside")).toHaveCount(1);
  const stage = demo.page.locator(".sg-action").first();
  await expect(stage).toBeVisible();
  const box = await stage.boundingBox();
  const numbers = await demo.page.locator(".sg-numbers").boundingBox();
  const holder = await demo.page
    .locator(".sg-diagram-beside .sg-drawing")
    .boundingBox();
  if (!box || !numbers || !holder) throw new Error("Not on the page.");
  expect(box.x + box.width).toBeLessThanOrEqual(numbers.x);
  expect(box.x + box.width).toBeLessThan(holder.x);
  await stage.click();
  await expect
    .poll(() => demo.page.evaluate(() => window.sigil.index))
    .toContain("B[Stop] --> C");
});

test("draws a diagram below its source when there isn't room for both", async ({
  demo,
}) => {
  await demo.page.setViewportSize({ width: 600, height: 800 });
  await demo.open("basics");
  await demo.setText(doc, doc.indexOf("A[Start]"));
  const { drawing, close, after } = await layout(demo);
  await expect(demo.page.locator(".sg-diagram-beside")).toHaveCount(0);
  expect(drawing.y).toBeGreaterThanOrEqual(close.y + close.height);
  expect(after.y).toBeGreaterThanOrEqual(drawing.y + drawing.height);
});

test("moves a diagram between beside and below its source as the editor is resized", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(doc, doc.indexOf("A[Start]"));
  const beside = demo.page.locator(".sg-diagram-beside");
  await expect(beside).toHaveCount(1);
  await demo.page.setViewportSize({ width: 500, height: 800 });
  await expect(beside).toHaveCount(0);
  const below = await layout(demo);
  expect(below.drawing.y).toBeGreaterThanOrEqual(
    below.close.y + below.close.height,
  );
  await demo.page.setViewportSize({ width: 1000, height: 800 });
  await expect(beside).toHaveCount(1);
});

test("keeps the line being typed on in place as a diagram beside it grows", async ({
  demo,
}) => {
  const tall = "```mermaid\nflowchart TD\n    A[Start] --> B[Stop]\n```";
  const text = `intro\n\n${tall}\n\nend\n`;
  await demo.open("basics");
  await demo.setText(text, text.indexOf("B[Stop]") + "B[Stop]".length);
  await expect(demo.page.locator(".sg-diagram-beside")).toHaveCount(1);
  const before = await layout(demo);
  await demo.page.keyboard.type(" --> C");
  await expect(
    demo.page.locator(".sg-drawing .nodeLabel", { hasText: /^C$/ }),
  ).toBeVisible();
  const grown = await layout(demo);
  expect(grown.drawing.height).toBeGreaterThan(before.drawing.height);
  expect(grown.code.y).toBe(before.code.y);
  expect(grown.drawing.y).toBe(before.drawing.y);
  expect(grown.after.y).toBeGreaterThanOrEqual(
    grown.drawing.y + grown.drawing.height,
  );
});

test("wraps a line of a diagram's source that is wider than its column", async ({
  demo,
}) => {
  // Each of these characters is about twice as wide as the column the source's width is worked
  // out from.
  const wide =
    "```mermaid\nflowchart LR\n    A[Start] --> B[開始停止開始停止開始]\n```";
  const source = `intro\n\n${wide}\n\nend\n`;
  await demo.open("basics");
  await demo.setText(source, source.indexOf(" --> B"));
  await expect(demo.page.locator(".sg-diagram-beside")).toHaveCount(1);
  const { drawing, fence } = await layout(demo);
  const text = await demo.line("A[Start]").evaluate((line) => {
    const range = document.createRange();
    range.selectNodeContents(line);
    const rows = new Set([...range.getClientRects()].map((r) => r.top)).size;
    return { rows, right: range.getBoundingClientRect().right };
  });
  expect(text.rows).toBe(2);
  expect(text.right).toBeLessThanOrEqual(drawing.x);
  expect(drawing.y).toBeLessThan(fence.y + fence.height);
});

test("draws a diagram again as its source is edited", async ({ demo }) => {
  await demo.open("basics");
  await demo.setText(doc, 0);
  await demo.cursorAfter("B[Stop]");
  await expect(demo.page.locator(".sg-diagram svg")).toBeVisible();
  await demo.page.keyboard.type(" --> C[Again]");
  await expect(
    demo.page.locator(".sg-diagram .nodeLabel", { hasText: "Again" }),
  ).toBeVisible();
});

test("stops Up and Down on a diagram, showing its source", async ({ demo }) => {
  await demo.open("basics");
  await demo.setText(doc, 0);
  await demo.page.keyboard.press("ArrowDown");
  await demo.page.keyboard.press("ArrowDown");
  expect(await demo.cursorLine()).toBe(3);
  await expect(demo.line("flowchart LR")).toBeVisible();
  await demo.cursorAfter("end");
  await demo.page.keyboard.press("ArrowUp");
  await demo.page.keyboard.press("ArrowUp");
  expect(await demo.cursorLine()).toBe(6);
  await expect(demo.line("flowchart LR")).toBeVisible();
});

test("draws a diagram in the dark palette when the editor is dark", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(doc, 0);
  const light = await demo.page
    .locator(".sg-diagram .node rect")
    .first()
    .evaluate((rect) => getComputedStyle(rect).fill);
  await demo.page.getByRole("radio", { name: "Dark" }).check();
  await demo.cursor(0);
  await expect
    .poll(() =>
      demo.page
        .locator(".sg-diagram .node rect")
        .first()
        .evaluate((rect) => getComputedStyle(rect).fill),
    )
    .not.toBe(light);
});
