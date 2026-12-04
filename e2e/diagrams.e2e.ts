import { type DemoPage, expect, test } from "./demo.ts";

// A fenced block of Mermaid code is drawn as a diagram in place of its source, until the cursor
// is in the block, which shows the source with the diagram below it.

const flowchart = "```mermaid\nflowchart LR\n    A[Start] --> B[Stop]\n```";
const doc = `intro\n\n${flowchart}\n\nend\n`;

/** The number of the line the cursor is on. */
function cursorLine(demo: DemoPage): Promise<number> {
  return demo.page.evaluate(() => {
    const { state } = window.sigil.editor.view;
    return state.doc.lineAt(state.selection.main.head).number;
  });
}

/** The line numbers the gutter shows, without its spacer. */
async function numbers(demo: DemoPage): Promise<string[]> {
  const shown = await demo.page
    .locator(".sg-numbers .cm-gutterElement")
    .allTextContents();
  return shown.slice(1).filter((text) => text !== "");
}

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
  expect(await numbers(demo)).toEqual(["1", "2", "7", "8", "9"]);
});

test("shows a diagram's source when it is clicked, with the diagram below it", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(doc, 0);
  const diagram = demo.page.locator(".sg-diagram");
  await expect(diagram.locator("svg")).toBeVisible();
  await diagram.click();
  expect(await cursorLine(demo)).toBe(4);
  await expect(demo.line("flowchart LR")).toBeVisible();
  await expect(demo.page.locator(".sg-code-line")).toHaveCount(4);
  const source = await demo.line("A[Start]").boundingBox();
  const drawn = await diagram.boundingBox();
  expect(drawn?.y ?? 0).toBeGreaterThan(source?.y ?? Number.NaN);
  await demo.page.keyboard.press("Control+End");
  await expect(demo.line("flowchart LR")).toHaveCount(0);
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
  expect(await cursorLine(demo)).toBe(3);
  await expect(demo.line("flowchart LR")).toBeVisible();
  await demo.cursorAfter("end");
  await demo.page.keyboard.press("ArrowUp");
  await demo.page.keyboard.press("ArrowUp");
  expect(await cursorLine(demo)).toBe(6);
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
