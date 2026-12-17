import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, samples, test } from "./demo.ts";
const head = readFileSync(join(samples, "changes.head.md"), "utf8");
const index = readFileSync(join(samples, "changes.index.md"), "utf8");
const text = readFileSync(join(samples, "changes.md"), "utf8");

test("unstaged changes are shown with a Stage button, and staged ones as plain text", async ({
  demo,
}) => {
  await demo.open("changes");
  const stage = demo.page.locator(".sg-action");
  await expect(stage.first()).toHaveText("+");
  await expect(stage.first()).toHaveAttribute("aria-label", "Stage");
  await expect(demo.page.locator(".sg-action-next").first()).toHaveText("+↓");
  await expect(demo.page.locator(".sg-action-next").first()).toHaveAttribute(
    "aria-label",
    "Stage and Go To Next",
  );
  await expect(stage).toHaveCount(4);
  // An edit within a line is shown in the line: the old word struck out, the new one marked.
  await expect(demo.page.locator(".sg-deleted")).toHaveText("quie");
  // Lines taken out are drawn where they were, numbered as they were in the index in the gutter.
  const gone = demo.page.locator(".sg-removed", { hasText: "deleted since" });
  await expect(gone).toBeVisible();
  await expect(
    demo.page.locator(".sg-base-numbers .sg-removed-number", { hasText: "17" }),
  ).toBeVisible();
  // The staged changes, an edited word, an added item and a removed paragraph, aren't marked.
  await expect(demo.line("four years")).not.toHaveClass(/sg-edited|sg-added/);
  await expect(demo.line("candles")).not.toHaveClass(/sg-edited|sg-added/);
  await expect(demo.page.getByText("gulls")).toHaveCount(0);
});

test("staging a change gives the host the index with that change applied", async ({
  demo,
}) => {
  await demo.open("changes");
  expect(await demo.page.evaluate(() => window.sigil.index)).toBe(index);
  await demo.page.locator(".sg-action").first().click();
  const expected = index.replace(
    "The harbour was quiet when the ship came in. Nobody on the quay looked up.",
    "The harbour was silent when the ship came in. Nobody on the quay looked up from their work.",
  );
  expect(await demo.page.evaluate(() => window.sigil.index)).toBe(expected);
  await expect(demo.page.locator(".sg-action")).toHaveCount(3);
  // The staged edit is drawn as plain text.
  await expect(demo.page.locator(".sg-deleted")).toHaveCount(0);
  await expect(demo.line("silent")).not.toHaveClass(/sg-edited/);
  // The document itself is untouched.
  expect(await demo.text()).toBe(text);
});

test("staging every change makes the index the document", async ({ demo }) => {
  await demo.open("changes");
  const stage = demo.page.locator(".sg-action");
  for (let left = await stage.count(); left > 0; left = await stage.count())
    await stage.first().click();
  expect(await demo.page.evaluate(() => window.sigil.index)).toBe(text);
  await expect(demo.page.locator(".sg-removed")).toHaveCount(0);
});

test("right-clicking a change's buttons offers Revert Change, which puts the index's text back", async ({
  demo,
}) => {
  await demo.open("changes");
  const stage = demo.page.locator(".sg-action");
  await expect(stage).toHaveCount(4);
  await stage.first().click({ button: "right" });
  // The right button doesn't stage the change.
  expect(await demo.page.evaluate(() => window.sigil.index)).toBe(index);
  const menu = demo.page.getByRole("menu", { name: "Change" });
  await expect(menu).toBeInViewport();
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Stage Change",
    "Revert Change",
  ]);
  await demo.page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  // The page's own menu doesn't open over it.
  const defaultPrevented = demo.page.evaluate(
    () =>
      new Promise<boolean>((resolve) =>
        document.addEventListener(
          "contextmenu",
          (event) => resolve(event.defaultPrevented),
          { once: true },
        ),
      ),
  );
  await stage.first().click({ button: "right" });
  expect(await defaultPrevented).toBe(true);
  await menu.getByRole("menuitem", { name: "Revert Change" }).click();
  await expect(menu).toHaveCount(0);
  // The document gets the index's line back, and the index is untouched.
  const before =
    "The harbour was quiet when the ship came in. Nobody on the quay looked up.";
  const after =
    "The harbour was silent when the ship came in. Nobody on the quay looked up from their work.";
  expect(await demo.text()).toBe(text.replace(after, before));
  expect(await demo.page.evaluate(() => window.sigil.index)).toBe(index);
  await expect(stage).toHaveCount(3);
  await expect(
    demo.page.locator(".sg-deleted", { hasText: "quie" }),
  ).toHaveCount(0);
  // The revert is an edit, which undo takes back.
  await demo.page.keyboard.press("Control+z");
  expect(await demo.text()).toBe(text);
  await expect(stage).toHaveCount(4);
});

test("the Staged view's change menu offers only Unstage Change", async ({
  demo,
}) => {
  await demo.open("changes");
  await demo.page.getByRole("radio", { name: "Staged", exact: true }).check();
  await demo.page.locator(".sg-action").first().click({ button: "right" });
  const menu = demo.page.getByRole("menu", { name: "Change" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Unstage Change"]);
  await menu.getByRole("menuitem", { name: "Unstage Change" }).click();
  await expect(demo.page.locator(".sg-action")).toHaveCount(2);
  expect(await demo.text()).toBe(text);
});

test("Stage and Go To Next scrolls the next change into view", async ({
  demo,
}) => {
  await demo.open("basics");
  const lines = Array.from({ length: 300 }, (_, i) => `Paragraph ${i + 1}.`);
  const index = `${lines.join("\n\n")}\n`;
  await demo.setText(
    index
      .replace("Paragraph 2.", "Paragraph two.")
      .replace("Paragraph 280.", "Paragraph two hundred and eighty."),
    0,
  );
  await demo.page.evaluate((text) => {
    window.sigil.editor.setChanges({ index: text });
  }, index);
  const next = demo.page.locator(".sg-action-next");
  await expect(next).toHaveCount(1);
  await expect(demo.line("two hundred and eighty")).not.toBeInViewport();
  await next.click();
  await expect(demo.line("two hundred and eighty")).toBeInViewport();
  expect(await demo.page.evaluate(() => window.sigil.index)).toContain(
    "Paragraph two.",
  );
  expect(await demo.head()).toBe(
    (await demo.text()).indexOf("Paragraph two hundred"),
  );
});

test("the demo's Unstage all puts HEAD back in the index", async ({ demo }) => {
  await demo.open("changes");
  const unstage = demo.page.getByRole("button", { name: "Unstage all" });
  await demo.page.locator(".sg-action").first().click();
  await unstage.click();
  expect(await demo.page.evaluate(() => window.sigil.index)).toBe(head);
  await expect(unstage).toBeDisabled();
  // The changes that were staged are shown again, as changes from the index. Against HEAD, the
  // edited line and the heading added below it are one change of one line into three, in which
  // the edited line is still drawn as an edit to it.
  await expect(demo.line("four years")).toHaveClass(/sg-edited/);
  await expect(
    demo.line("four years").locator(".sg-deleted", { hasText: "three" }),
  ).toHaveCount(1);
  await expect(demo.line("What she bought")).toHaveClass(/sg-added/);
  await expect(
    demo.page.locator(".sg-removed", { hasText: "three years" }),
  ).toHaveCount(0);
  await expect(demo.line("candles")).toHaveClass(/sg-added/);
  await expect(
    demo.page.locator(".sg-removed", { hasText: "gulls" }),
  ).toHaveCount(1);
  await demo.open("basics");
  await expect(unstage).toBeDisabled();
});

test("typing shows up as an unstaged change", async ({ demo }) => {
  await demo.open("basics");
  await expect(demo.page.locator(".sg-action")).toHaveCount(0);
  await demo.setText("a line of some length\n\ntwo\n");
  await demo.cursor(6);
  await demo.page.keyboard.type(" more");
  await expect(demo.page.locator(".sg-inserted")).toHaveText(" more");
  await expect(demo.page.locator(".sg-action")).toHaveCount(1);
  // The space and the word are two steps of undo.
  await demo.page.keyboard.press("Control+z");
  await demo.page.keyboard.press("Control+z");
  await expect(demo.page.locator(".sg-action")).toHaveCount(0);
  // A line that is mostly rewritten is shown as the old line taken out and the new one put in.
  await demo.cursorAfter("two");
  await demo.page.keyboard.type(" hundred and six");
  await expect(demo.page.locator(".sg-removed")).toHaveText("two");
  await expect(
    demo.page.locator(".sg-base-numbers .sg-removed-number"),
  ).toHaveText("3");
  await expect(demo.page.locator(".sg-added")).toHaveText(
    "two hundred and six",
  );
});

test("showing changes can be turned off", async ({ demo }) => {
  await demo.open("changes");
  await expect(demo.page.locator(".sg-action").first()).toBeVisible();
  await demo.page.getByRole("checkbox", { name: "Changes" }).uncheck();
  await expect(demo.page.locator(".sg-action")).toHaveCount(0);
  await expect(demo.page.locator(".sg-removed")).toHaveCount(0);
  await expect(demo.page.locator(".sg-actions")).toHaveCount(0);
  await demo.page.getByRole("checkbox", { name: "Changes" }).check();
  await expect(demo.page.locator(".sg-action").first()).toBeVisible();
});

test("turning changes off in the Staged view shows the document", async ({
  demo,
}) => {
  await demo.open("changes");
  const staged = demo.page.getByRole("radio", { name: "Staged", exact: true });
  await staged.check();
  await expect(demo.page.locator(".sg-action").first()).toHaveText("−");
  await demo.page.getByRole("checkbox", { name: "Changes" }).uncheck();
  await expect(demo.page.locator(".sg-action")).toHaveCount(0);
  await expect(staged).toBeDisabled();
  // The document, which the index doesn't have, is shown, and can be edited.
  await expect(demo.line("deleted since")).toHaveCount(0);
  await demo.line("silent").click();
  await demo.page.keyboard.type("zz");
  await expect(demo.page.getByText("zz")).toHaveCount(1);
  await demo.page.getByRole("checkbox", { name: "Changes" }).check();
  await expect(staged).toBeEnabled();
  await expect(demo.page.locator(".sg-action").first()).toHaveText("−");
});

test("a change in folded front matter opens the fold", async ({ demo }) => {
  await demo.open("front-matter");
  await expect(demo.page.locator(".sg-fold")).toHaveText(
    "Front matter (lines 1–9)",
  );
  const source = await demo.text();
  await demo.page.evaluate(
    (changed) => {
      window.sigil.editor.setChanges({ index: changed });
    },
    source.replace("draft: true", "draft: false"),
  );
  await expect(demo.line("draft: true")).toBeVisible();
  await expect(demo.page.locator(".sg-action")).toHaveCount(1);
});

test("a selection across removed lines doesn't show the browser's own", async ({
  demo,
}) => {
  await demo.open("changes");
  await demo.page.evaluate(() => {
    const { view } = window.sigil.editor;
    const doc = view.state.doc.toString();
    view.dispatch({
      selection: {
        anchor: doc.indexOf("She had"),
        head: doc.indexOf("A paragraph added"),
      },
    });
    view.focus();
  });
  const removed = demo.page.locator(".sg-removed", {
    hasText: "deleted since",
  });
  const shot = await removed.screenshot();
  // The browser paints its selection in a saturated blue that no colour of the palette comes near.
  // Text is antialiased with coloured fringes, so a few blue pixels are allowed, but not a fill.
  const { width, height, data } = await demo.pixels(shot);
  let blue = 0;
  for (let i = 0; i < data.length; i += 4)
    if ((data[i + 2] as number) - (data[i] as number) > 100) blue++;
  expect(blue / (width * height)).toBeLessThan(0.05);
});

test("the Staged view shows the index against HEAD, and unstages a change", async ({
  demo,
}) => {
  await demo.open("changes");
  await demo.page.getByRole("radio", { name: "Staged", exact: true }).check();
  // The staged changes: an edited word, an added item and a removed paragraph.
  const unstage = demo.page.locator(".sg-action");
  await expect(unstage.first()).toHaveText("−");
  await expect(unstage.first()).toHaveAttribute("aria-label", "Unstage");
  await expect(demo.page.locator(".sg-action-next").first()).toHaveText("−↓");
  await expect(unstage).toHaveCount(3);
  await expect(demo.line("four years")).toHaveClass(/sg-edited/);
  await expect(demo.line("candles")).toHaveClass(/sg-added/);
  // The index is read-only.
  await demo.line("candles").click();
  await demo.page.keyboard.type("zz");
  await expect(demo.page.getByText("zz")).toHaveCount(0);
  // Unstaging the added item takes it out of the index and leaves the document as it was.
  const candles = unstage.nth(1);
  await candles.click();
  expect(await demo.page.evaluate(() => window.sigil.index)).toBe(
    index.replace("- candles\n", ""),
  );
  await expect(unstage).toHaveCount(2);
  expect(await demo.text()).toBe(text);
  // The item is an unstaged change again.
  await demo.page.getByRole("radio", { name: "Unstaged", exact: true }).check();
  await expect(demo.line("candles")).toHaveClass(/sg-added/);
});

test("a file that isn't in the index can be staged a line at a time", async ({
  demo,
}) => {
  await demo.open("new-file");
  const line = demo.line("Lines staged move");
  await expect(line).toHaveClass(/sg-added/);
  await line.click({ clickCount: 3 });
  await demo.page.locator(".sg-action").first().click();
  expect(await demo.page.evaluate(() => window.sigil.index)).toBe(
    "- Lines staged move to the Staged view.\n",
  );
  await demo.page.getByRole("radio", { name: "Staged", exact: true }).check();
  await expect(demo.page.locator(".sg-action")).toHaveCount(1);
  await expect(demo.line("Lines staged move")).toHaveClass(/sg-added/);
});

test("diff mode shows two line-number columns, aligned with their lines, and collapses to one when off or clean", async ({
  demo,
}) => {
  await demo.open("basics");
  await expect(demo.page.locator(".sg-base-numbers")).toBeHidden();
  const wrapped =
    "A removed paragraph long enough to wrap onto more than one visual line in the editor column, so that the line after it starts further down.";
  const index = `intro\n\n${wrapped}\n\nsecond removed line\n\nend\n`;
  await demo.setText("intro\n\nend\n");
  await demo.page.evaluate((text) => {
    window.sigil.editor.setChanges({ index: text });
  }, index);
  await expect(demo.page.locator(".sg-base-numbers")).toBeVisible();
  const numbers = demo.page.locator(".sg-base-numbers .sg-removed-number");
  await expect(numbers).toHaveText(["3", "4", "5", "6"]);
  await expect
    .poll(() =>
      demo.page.evaluate(() => {
        const nums = [
          ...document.querySelectorAll<HTMLElement>(
            ".sg-base-numbers .sg-removed-number",
          ),
        ];
        const baseGutter =
          document.querySelector<HTMLElement>(".sg-base-numbers");
        const docGutter = document.querySelector<HTMLElement>(".sg-numbers");
        const docLine = document.querySelector<HTMLElement>(".cm-line");
        const removedLine = document.querySelector<HTMLElement>(
          ".sg-removed .sg-line",
        );
        const orderOk =
          !!baseGutter &&
          !!docGutter &&
          baseGutter.getBoundingClientRect().right <=
            docGutter.getBoundingClientRect().left + 1;
        const leftOk =
          !!docLine &&
          !!removedLine &&
          Math.abs(
            docLine.getBoundingClientRect().left -
              removedLine.getBoundingClientRect().left,
          ) < 1;
        // Each number is centred on its line's first row, which for a line of text is the
        // first box of the text in it.
        const rowsOk = nums.every((num) => {
          const line = document.querySelector<HTMLElement>(
            `.sg-removed .sg-line[data-line="${num.textContent}"]`,
          );
          if (!line) return false;
          const range = document.createRange();
          range.selectNodeContents(line);
          const row = [...range.getClientRects()].find(
            (box) => box.bottom > box.top,
          );
          if (!row) return false;
          const numBox = num.getBoundingClientRect();
          const mid = (numBox.top + numBox.bottom) / 2;
          return Math.abs(mid - (row.top + row.bottom) / 2) < 2;
        });
        return orderOk && leftOk && rowsOk;
      }),
    )
    .toBe(true);
  await demo.page.getByRole("checkbox", { name: "Changes" }).uncheck();
  await expect(demo.page.locator(".sg-base-numbers")).toBeHidden();
  await demo.page.getByRole("checkbox", { name: "Changes" }).check();
  await expect(demo.page.locator(".sg-base-numbers")).toBeVisible();
  // With an index that is the document, there are no changes.
  await demo.page.evaluate(() => {
    window.sigil.editor.setChanges({ index: window.sigil.text });
  });
  await expect(demo.page.locator(".sg-base-numbers")).toBeHidden();
  await demo.page.evaluate((text) => {
    window.sigil.editor.setChanges({ index: text });
  }, index);
  await expect(demo.page.locator(".sg-base-numbers")).toBeVisible();
  await demo.page.getByRole("checkbox", { name: "Line numbers" }).uncheck();
  await expect(demo.page.locator(".sg-base-numbers")).toHaveCount(0);
  await expect(demo.page.locator(".sg-numbers")).toHaveCount(0);
});

test("a base number is centred beside its line's own number", async ({
  demo,
}) => {
  await demo.open("basics");
  const wrapped = "A paragraph long enough to wrap. ".repeat(10).trim();
  const text = `intro\n\n# Heading\n\n${wrapped}\n\nend\n`;
  await demo.setText(text, 0);
  await demo.page.evaluate(
    (index) => {
      window.sigil.editor.setChanges({ index });
    },
    text.replace("intro\n\n", "intro\n\nremoved\n\n"),
  );
  await expect(demo.page.locator(".sg-h")).toHaveCount(1);
  // The heading, line 3, was line 5 in the index, and the wrapped paragraph, line 5, was line 7.
  const pairs = [
    ["3", "5"],
    ["5", "7"],
  ];
  await expect
    .poll(() =>
      demo.page.evaluate((pairs) => {
        const middle = (element: Element | undefined | null) => {
          const box = element?.getBoundingClientRect();
          return box ? (box.top + box.bottom) / 2 : Number.NaN;
        };
        return pairs.map(([line]) => {
          const number = [
            ...document.querySelectorAll(".sg-numbers .sg-number"),
          ].find((mark) => mark.textContent === line);
          const base = document.querySelector(
            `.sg-base-numbers .sg-base-number[data-doc-line="${line}"]`,
          );
          return {
            base: base?.textContent,
            aligned: Math.abs(middle(number) - middle(base)) < 1,
          };
        });
      }, pairs),
    )
    .toEqual(pairs.map(([, base]) => ({ base, aligned: true })));
});

test("a change's buttons stay at the top of the view until the change's bottom scrolls past", async ({
  demo,
}) => {
  await demo.open("basics");
  const paragraphs = Array.from(
    { length: 40 },
    (_, i) => `Paragraph ${i + 1}.`,
  );
  const index = `${paragraphs.join("\n\n")}\n`;
  const added = Array.from({ length: 150 }, (_, i) => `- Added ${i + 1}`);
  await demo.setText(
    index.replace("Paragraph 3.", `Paragraph 3.\n\n${added.join("\n")}`),
    0,
  );
  await demo.page.evaluate((text) => {
    window.sigil.editor.setChanges({ index: text });
  }, index);
  const stuck = demo.page.locator(".sg-actions-stuck .sg-action");
  await expect(stuck).toHaveCount(0);
  // Scroll well past the change's first row, further than CodeMirror keeps lines drawn above the
  // view, so that the change's own buttons are gone.
  const scrollTo = (text: string, offset: number) =>
    demo.page.evaluate(
      ([text, offset]) => {
        const { view } = window.sigil.editor;
        const at = view.state.doc.toString().indexOf(text);
        view.scrollDOM.scrollTop = view.lineBlockAt(at).top + offset;
      },
      [text, offset] as const,
    );
  await scrollTo("- Added 1", 2000);
  await expect(stuck).toBeInViewport();
  const top = await demo.page.evaluate(
    () => window.sigil.editor.view.scrollDOM.getBoundingClientRect().top,
  );
  const box = await stuck.boundingBox();
  expect(Math.abs((box?.y ?? 0) - top)).toBeLessThan(8);
  // Once the change's last row is above the view, its buttons go with it.
  await scrollTo("Paragraph 5.", 0);
  await expect(stuck).toHaveCount(0);
  // The held buttons stage the change.
  await scrollTo("- Added 1", 2000);
  await stuck.click();
  expect(await demo.page.evaluate(() => window.sigil.index)).toContain(
    "- Added 150",
  );
  await expect(demo.page.locator(".sg-action")).toHaveCount(0);
});
