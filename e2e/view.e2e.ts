import type { Page } from "@playwright/test";
import { expect, test } from "./demo.ts";

test("lines are numbered by source line, once per line", async ({ demo }) => {
  await demo.open("long-lines");
  const numbers = demo.page.locator(".sg-numbers .sg-number");
  // The long paragraph on line 3 wraps, and is still followed by 4.
  const shown = await numbers.allTextContents();
  expect(shown.slice(1, 6)).toEqual(["1", "2", "3", "4", "5"]);
  const paragraph = await demo.line("A paragraph is usually").boundingBox();
  const title = await demo.line("Long lines").boundingBox();
  expect(paragraph?.height).toBeGreaterThan((title?.height ?? 0) * 2);
});

test("the gutter is three digits wide, widens, and never narrows", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText("one\ntwo");
  const gutter = demo.page.locator(".sg-numbers");
  const narrow = (await gutter.boundingBox())?.width ?? 0;
  const spacer = demo.page.locator(".sg-numbers .cm-gutterElement").first();
  await expect(spacer).toHaveText("000");
  await demo.setText(`${"line\n".repeat(1200)}end`);
  await expect(spacer).toHaveText("0000");
  const wide = (await gutter.boundingBox())?.width ?? 0;
  expect(wide).toBeGreaterThan(narrow);
  await demo.setText("one\ntwo");
  await expect(spacer).toHaveText("0000");
  expect((await gutter.boundingBox())?.width).toBe(wide);
});

test("the cursor's line number stands out while the editor has focus", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText("one\ntwo\nthree", 5);
  const colour = (n: number) =>
    demo.page
      .locator(".sg-numbers .cm-gutterElement", { hasText: String(n) })
      .evaluate((element) => getComputedStyle(element).color);
  const muted = await colour(1);
  expect(await colour(2)).not.toBe(muted);
  await demo.page.evaluate(() =>
    (document.activeElement as HTMLElement).blur(),
  );
  await expect.poll(() => colour(2)).toBe(muted);
});

test("line numbers can be turned off", async ({ demo }) => {
  await demo.open("basics");
  await expect(demo.page.locator(".sg-numbers")).toBeVisible();
  await demo.page.getByRole("checkbox", { name: "Line numbers" }).uncheck();
  await expect(demo.page.locator(".sg-numbers")).toHaveCount(0);
});

test("the Reveal control switches between lines and constructs", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText("some **bold** and *more* here", 1);
  const line = demo.page.locator(".cm-line").first();
  await expect(line).toHaveText("some bold and more here");
  await demo.cursorAfter("**bo");
  await expect(line).toHaveText("some **bold** and more here");
  await demo.reveal("Line");
  await expect(line).toHaveText("some **bold** and *more* here");
  await demo.reveal("Construct");
  await expect(line).toHaveText("some **bold** and more here");
});

/** The number of characters in each row of a wrapped line, its last row left out. */
function rowLengths(page: Page, text: string) {
  return page.evaluate((text) => {
    const line = [...document.querySelectorAll(".cm-content > .cm-line")].find(
      (element) => element.textContent?.includes(text),
    );
    if (!line) return [];
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const rows: number[] = [];
    let top: number | null = null;
    let length = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (let i = 0; i < (node as Text).length; i++) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const y = range.getBoundingClientRect().top;
        top ??= y;
        if (y > top + 3) {
          rows.push(length);
          top = y;
          length = 0;
        }
        length++;
      }
    }
    return rows;
  }, text);
}

test("text is set at 90 characters a line, centred in the view", async ({
  demo,
}) => {
  await demo.open("long-lines");
  const rows = await rowLengths(demo.page, "A paragraph is usually");
  expect(rows.length).toBeGreaterThan(1);
  const mean = rows.reduce((sum, n) => sum + n, 0) / rows.length;
  expect(mean).toBeGreaterThan(84);
  expect(mean).toBeLessThan(96);
  // The column, gutters included, has as much room on its left as on its right, leaving out any
  // scroll bar, and the scroller still fills the view.
  const { width, inner, left, right } = await demo.page.evaluate(() => {
    const view = document.querySelector(".cm-scroller") as HTMLElement;
    const gutter = document.querySelector(".cm-gutters-before") as HTMLElement;
    // The gutter of Stage buttons follows the text, when there is one.
    const last = (document.querySelector(".cm-gutters-after") ??
      document.querySelector(".cm-content")) as HTMLElement;
    const box = view.getBoundingClientRect();
    return {
      width: box.width,
      inner: innerWidth,
      left: gutter.getBoundingClientRect().left - box.left,
      right: box.left + view.clientWidth - last.getBoundingClientRect().right,
    };
  });
  expect(width).toBe(inner);
  expect(left).toBeGreaterThan(0);
  expect(Math.abs(left - right)).toBeLessThan(2);
});

test("the Line length control sets the measure, or lets the text fill the view", async ({
  demo,
}) => {
  await demo.open("long-lines");
  const length = demo.page.getByRole("combobox", { name: "Line length" });
  const mean = async () => {
    const rows = await rowLengths(demo.page, "A paragraph is usually");
    return rows.reduce((sum, n) => sum + n, 0) / rows.length;
  };
  await length.selectOption("45 characters");
  await expect.poll(mean).toBeLessThan(50);
  await length.selectOption("Full width");
  const gutter = await demo.page.locator(".cm-gutters-before").boundingBox();
  expect(gutter?.x).toBe(0);
});

/**
 * For each drawn line, where its number's middle is, measured from the top and middle of the
 * line. `numbers` gives the number of each drawn line, which is its position unless lines are
 * hidden.
 */
function numberPlaces(page: Page, numbers?: readonly number[]) {
  return page.evaluate((numbers) => {
    const marks = [...document.querySelectorAll(".sg-numbers .sg-number")];
    return [...document.querySelectorAll(".cm-content > .cm-line")].map(
      (line, i) => {
        const row = line.getBoundingClientRect();
        const n = String(numbers?.[i] ?? i + 1);
        const number = marks
          .find((mark) => mark.textContent === n)
          ?.getBoundingClientRect();
        const middle = number ? (number.top + number.bottom) / 2 : Number.NaN;
        return {
          fromTop: middle - row.top,
          fromMiddle: middle - (row.top + row.bottom) / 2,
        };
      },
    );
  }, numbers);
}

test("each number is centred on its line, however tall", async ({ demo }) => {
  await demo.open("basics");
  const image = (await demo.text()).match(/!\[[^\n]*\)/)?.[0] ?? "";
  // The image is many rows tall. A setext heading's underline is hidden while the cursor is
  // elsewhere, so it has no row and no number.
  const lines = [
    "text",
    "# One",
    "## Two",
    "### Three",
    "#### Four",
    "##### Five",
    "###### Six",
    "Setext one",
    "===",
    "Setext two",
    "---",
    image,
    "",
    "***",
  ];
  const drawn = lines
    .map((line, i) => ({ line, number: i + 1 }))
    .filter(({ line }) => line !== "===" && line !== "---");
  await demo.setText(`${lines.join("\n")}\n`, 0);
  await expect(demo.page.locator(".sg-h")).toHaveCount(8);
  await expect(demo.page.locator(".sg-image")).toBeVisible();
  await expect
    .poll(async () => {
      const places = await numberPlaces(
        demo.page,
        drawn.map(({ number }) => number),
      );
      return drawn.map(({ line }, i) => ({
        line,
        centred: Math.abs(places[i]?.fromMiddle ?? Number.NaN) < 2,
      }));
    })
    .toEqual(drawn.map(({ line }) => ({ line, centred: true })));
});

test("a wrapped line's number is centred on its first row", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(`one\n\n${"wrapped ".repeat(200)}\n`, 0);
  const [single, , wrapped] = await numberPlaces(demo.page);
  // The line is several rows tall, so the middle of its first row is well above its own.
  expect(wrapped?.fromMiddle).toBeLessThan(-20);
  expect(
    Math.abs((wrapped?.fromTop ?? 99) - (single?.fromTop ?? 0)),
  ).toBeLessThan(1);
});

test("a table is drawn a row per source line", async ({ demo }) => {
  await demo.open("basics");
  await demo.setText(
    "intro\n\n| a | b |\n|---|--:|\n| 1 | *2* |\n| 3 | 4 |\n\nend\n",
    0,
  );
  await expect(demo.page.locator(".sg-row")).toHaveCount(4);
  await expect(demo.page.locator(".sg-row-delimiter")).toHaveCount(1);
  const numbers = await demo.page
    .locator(".sg-numbers .sg-number")
    .allTextContents();
  expect(numbers.slice(1)).toEqual([
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
  ]);
  // Columns line up from row to row.
  const lefts = await demo.page
    .locator(".sg-row:not(.sg-row-delimiter) .sg-cell:nth-child(2)")
    .evaluateAll((cells) => cells.map((c) => c.getBoundingClientRect().left));
  expect(new Set(lefts).size).toBe(1);
  await expect(demo.page.locator(".sg-row .sg-em")).toHaveText("2");
});

test("clicking a table shows the whole table's source", async ({ demo }) => {
  await demo.open("basics");
  await demo.setText("intro\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nend\n", 0);
  await demo.page.locator(".sg-cell", { hasText: "2" }).click();
  await expect(demo.page.locator(".sg-row")).toHaveCount(0);
  await expect(demo.page.locator(".sg-table-source")).toHaveCount(3);
  expect(await demo.head()).toBe(
    "intro\n\n| a | b |\n|---|---|\n| 1 | ".length,
  );
  await demo.cursor(0);
  await expect(demo.page.locator(".sg-row")).toHaveCount(3);
});

test("a fenced block shows its fences when the cursor is in it", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText("intro\n\n```js\nlet x;\n```\n\nend\n", 0);
  await expect(demo.page.locator(".sg-code-line")).toHaveCount(2);
  await expect(demo.page.locator(".sg-code-line").first()).toHaveText("js");
  await demo.cursorAfter("let");
  await expect(demo.page.locator(".sg-code-line").first()).toHaveText("```js");
  await expect(demo.page.locator(".sg-code-line").last()).toHaveText("```");
});

test("a fenced block's code is coloured by its language, in either theme", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText('intro\n\n```js\nlet x = "s";\n```\n\nend\n', 0);
  const colour = (selector: string) =>
    demo.page
      .locator(selector)
      .first()
      .evaluate((element) => getComputedStyle(element).color);
  const colours = async () => [
    await colour(".sg-code-line .sg-mono"),
    await colour(".sg-tok-keyword"),
    await colour(".sg-tok-string"),
  ];
  const light = await colours();
  expect(new Set(light).size).toBe(3);
  await demo.page.getByRole("radio", { name: "Dark" }).check();
  await expect(demo.page.locator(".cm-editor")).toHaveClass(/sg-dark/);
  const dark = await colours();
  expect(new Set(dark).size).toBe(3);
  expect(dark[1]).not.toBe(light[1]);
});

test("a language's grammar is fetched when a fence first names it", async ({
  demo,
}) => {
  await demo.open("tables");
  const scripts = () =>
    demo.page.evaluate(
      () =>
        performance
          .getEntriesByType("resource")
          .filter((entry) => entry.name.endsWith(".js")).length,
    );
  const before = await scripts();
  await demo.setText("intro\n\n```erlang\nf() -> ok.\n```\n", 0);
  await expect(demo.page.locator(".sg-tok-literal")).toHaveText("ok");
  expect(await scripts()).toBeGreaterThan(before);
});

test("front matter is folded behind a row that names its lines", async ({
  demo,
}) => {
  await demo.open("front-matter");
  const fold = demo.page.locator(".sg-fold");
  await expect(fold).toHaveText("Front matter (lines 1–9)");
  const numbers = demo.page.locator(".sg-numbers .sg-number");
  expect((await numbers.allTextContents()).slice(1, 4)).toEqual([
    "1",
    "10",
    "11",
  ]);
  await fold.click();
  await expect(demo.line("title: Front matter")).toBeVisible();
  expect((await numbers.allTextContents()).slice(1, 4)).toEqual([
    "1",
    "2",
    "3",
  ]);
  await demo.page.locator(".sg-fold-open").click();
  await expect(demo.page.locator(".sg-fold")).toHaveText(
    "Front matter (lines 1–9)",
  );
});

test("a fenced quote and a marked quote both carry a bar", async ({ demo }) => {
  await demo.open("basics");
  await demo.setText(
    "intro\n\n> marked\n\n>>>\nfenced\n\nstill fenced\n>>>\n\nend\n",
    0,
  );
  // The fenced quote's `>>>` lines are hidden, so its bar runs beside its three lines of content.
  await expect(demo.page.locator(".sg-quote")).toHaveCount(4);
  await expect(demo.line("still fenced").locator(".sg-quote")).toHaveCount(1);
  await expect(demo.line("end").locator(".sg-quote")).toHaveCount(0);
});

test("bullets keep the difference between their markers", async ({ demo }) => {
  await demo.open("basics");
  await demo.setText("intro\n\n* star\n\n- dash\n\n+ plus\n", 0);
  expect(await demo.page.locator(".sg-bullet").allTextContents()).toEqual([
    "• ",
    "– ",
    "+ ",
  ]);
});

test("a top-level list's markers are flush with the text around it", async ({
  demo,
}) => {
  await demo.open("basics");
  const long = "wraps ".repeat(40);
  await demo.setText(
    `intro\n\n* star\n  + nested\n\n9. nine\n10. ten\n\n- ${long}\n\n> quoted\n>\n> 1. in quote\n\n- [ ] task\n  - [ ] subtask\n\n- [ ] ${long}\n`,
    0,
  );
  // The left edges of the rows of the first text node that starts with `text`.
  const rows = (text: string) =>
    demo.page.evaluate((needle) => {
      const walker = document.createTreeWalker(
        document.querySelector(".cm-content") as Element,
        NodeFilter.SHOW_TEXT,
      );
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.textContent?.startsWith(needle)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        return [...range.getClientRects()].map((rect) => rect.left);
      }
      return [];
    }, text);
  const left = async (text: string) => (await rows(text))[0] ?? Number.NaN;
  const margin = await left("intro");
  for (const marker of ["• ", "9. ", "10. ", "– "])
    expect(Math.abs((await left(marker)) - margin)).toBeLessThanOrEqual(1);
  // The items' text follows the markers, lines up across a list, and wraps under itself.
  expect(await left("star")).toBeGreaterThan(margin + 5);
  expect(await left("nine")).toBe(await left("ten"));
  const wrapped = await rows(long);
  expect(wrapped.length).toBeGreaterThan(1);
  for (const row of wrapped) expect(row).toBe(wrapped[0] as number);
  // A nested item's marker is set in from its parent's text.
  expect(await left("+ ")).toBeGreaterThan(await left("star"));
  // In a quote, the text around the list is the quote's.
  const quoted = await left("quoted");
  expect(Math.abs((await left("1. ")) - quoted)).toBeLessThanOrEqual(1);
  // A top-level task's box is flush, and a nested task's is set in from it.
  const box = (n: number) =>
    demo.page
      .locator(".sg-task")
      .nth(n)
      .evaluate((element) => element.getBoundingClientRect().left);
  expect(Math.abs((await box(0)) - margin)).toBeLessThanOrEqual(1);
  expect(await box(1)).toBeGreaterThan((await box(0)) + 10);
  // A task's rows hang under its text, past its box and the space after it.
  const task = await rows(` ${long}`);
  expect(task.length).toBeGreaterThan(1);
  // The left edge of the task's text, past the space that follows its box.
  const text = await demo.page.evaluate((needle) => {
    const walker = document.createTreeWalker(
      document.querySelector(".cm-content") as Element,
      NodeFilter.SHOW_TEXT,
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.startsWith(needle)) continue;
      const range = document.createRange();
      range.setStart(node, 1);
      range.setEnd(node, 2);
      return range.getBoundingClientRect().left;
    }
    return Number.NaN;
  }, ` ${long}`);
  for (const row of task.slice(1))
    expect(Math.abs(row - text)).toBeLessThanOrEqual(1);
  // Its box as typed is flush too, while its marker is hidden.
  const at = await demo.text().then((doc) => doc.indexOf("[ ] task"));
  await demo.cursor(at + 3);
  await expect(demo.line("task")).toHaveText("[ ] task");
  expect(Math.abs((await left("[ ]")) - margin)).toBeLessThanOrEqual(1);
  // A marker shown as typed is flush too, and its item's text stays where it was.
  const star = await left("star");
  await demo.reveal("Line");
  await demo.cursorAfter("st");
  await expect(demo.line("star")).toHaveText("* star");
  expect(Math.abs((await left("* ")) - margin)).toBeLessThanOrEqual(1);
  expect(await left("star")).toBe(star);
  // A task's marker shown as typed is flush, and moves its box and text over by its own width.
  await demo.cursorAfter("[ ] ta");
  await expect(demo.line("task")).toHaveText("- [ ] task");
  expect(Math.abs((await left("- ")) - margin)).toBeLessThanOrEqual(1);
  expect(await left("[ ]")).toBeGreaterThan(margin);
});

test("the theme follows the browser's colour scheme unless it is set", async ({
  demo,
}) => {
  await demo.page.emulateMedia({ colorScheme: "light" });
  await demo.open("basics");
  const editor = demo.page.locator(".cm-editor");
  await expect(editor).toHaveClass(/sg-light/);
  await demo.page.emulateMedia({ colorScheme: "dark" });
  await expect(editor).toHaveClass(/sg-dark/);
  await demo.page.getByRole("radio", { name: "Light" }).check();
  await expect(editor).toHaveClass(/sg-light/);
  await demo.page.getByRole("radio", { name: "Dark" }).check();
  await demo.page.emulateMedia({ colorScheme: "light" });
  await expect(editor).toHaveClass(/sg-dark/);
  // The page's own bar follows the same setting.
  await expect(demo.page.locator(".bar")).toHaveCSS(
    "background-color",
    "rgb(24, 24, 24)",
  );
});

test("the margin rule runs the full height of the view", async ({ demo }) => {
  await demo.open("basics");
  await demo.setText("one line");
  const heights = await demo.page.evaluate(() => {
    const gutters = document.querySelector(".cm-gutters") as HTMLElement;
    const scroller = document.querySelector(".cm-scroller") as HTMLElement;
    return {
      gutters: gutters.getBoundingClientRect().height,
      scroller: scroller.getBoundingClientRect().height,
      image: getComputedStyle(gutters).backgroundImage,
    };
  });
  expect(heights.gutters).toBe(heights.scroller);
  expect(heights.image).toContain("linear-gradient");
});

test("nothing animates", async ({ demo }) => {
  await demo.open("changes");
  const animated = await demo.page.evaluate(
    () =>
      [...document.querySelectorAll(".cm-editor, .cm-editor *")].filter(
        (element) => {
          const style = getComputedStyle(element);
          return (
            style.animationName !== "none" ||
            style.transitionDuration
              .split(",")
              .some((duration) => Number.parseFloat(duration) > 0)
          );
        },
      ).length,
  );
  expect(animated).toBe(0);
});

test("misspellings are marked, except in code and addresses", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(
    "intro\n\nIt is teh best, `teh code`, https://example.com/teh\n",
    0,
  );
  const marks = demo.page.locator(".sg-misspelt");
  await expect(marks).toHaveCount(1);
  await expect(marks).toHaveText("teh");
});

test("a misspelling can be added to the dictionary", async ({ demo }) => {
  await demo.open("basics");
  await demo.setText("intro\n\nI recieve teh post and teh news\n", 0);
  const marks = demo.page.locator(".sg-misspelt");
  await expect(marks).toHaveCount(3);
  await marks.nth(1).click({ button: "right" });
  const item = demo.page.locator(".sg-menu-item");
  await expect(item).toHaveText("Add “teh” to dictionary");
  await item.click();
  await expect(demo.page.locator(".sg-menu")).toHaveCount(0);
  await expect(marks).toHaveCount(1);
  expect(await demo.page.evaluate(() => window.sigil.words)).toEqual(["teh"]);
});

test("the manuscript opens, scrolls and takes typing", async ({ demo }) => {
  await demo.open("manuscript");
  const length = (await demo.text()).length;
  expect(length).toBeGreaterThan(450_000);
  await demo.cursor(length);
  const started = Date.now();
  await demo.page.keyboard.type("The end of it all.");
  expect(Date.now() - started).toBeLessThan(5000);
  expect((await demo.text()).endsWith("The end of it all.")).toBe(true);
  await expect(demo.line("The end of it all.")).toBeVisible();
});

test("a note is highlighted, with both dollar signs shown off the cursor's line", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText("Intro\n\nA $Ed check this$ now\n", 0);
  const note = demo.page.locator(".sg-note");
  await expect(note).toHaveText("$Ed check this$");
  await expect(demo.page.locator(".sg-backgrounds .sg-bg-note")).toHaveCount(1);
  const highlight = await note.evaluate(() =>
    getComputedStyle(
      document.querySelector(".sg-backgrounds .sg-bg-note") as Element,
    ).getPropertyValue("background-color"),
  );
  // The space between two words of the note, where no glyph covers the highlight.
  const space = await demo.page.evaluate((text) => {
    const { view } = window.sigil.editor;
    const pos = view.state.doc.toString().indexOf(text);
    const left = view.coordsAtPos(pos, 1);
    const right = view.coordsAtPos(pos + 1, -1);
    if (!left || !right) throw new Error("The note isn't drawn.");
    return { x: (left.left + right.left) / 2, y: (left.top + left.bottom) / 2 };
  }, " this");
  expect(await demo.colourAt(space.x, space.y)).toBe(highlight);
  await demo.cursorAfter("check");
  await expect(note).toHaveText("$Ed check this$");
});
