import { type DemoPage, expect, test } from "./demo.ts";

declare global {
  interface Window {
    /** The addresses the page was asked to open, while `window.open` is stubbed. */
    opened?: string[];
  }
}

/** Stands in for `window.open`, so that a followed link is recorded rather than opened. */
async function stubOpen(demo: DemoPage) {
  await demo.page.evaluate(() => {
    window.opened = [];
    window.open = (url) => {
      window.opened?.push(String(url));
      return null;
    };
  });
}

function opened(demo: DemoPage): Promise<string[] | undefined> {
  return demo.page.evaluate(() => window.opened);
}

const linked = "Top\n\nSee [the site](https://example.com/a) here.\n";

/** Has a plain click follow links, or Ctrl+click, as the demo's switch does. */
async function clickOpens(demo: DemoPage, on: boolean) {
  await demo.page.locator("#click-links").setChecked(on);
}

test("a click on a link opens it", async ({ demo }) => {
  await demo.open("basics");
  await stubOpen(demo);
  await demo.setText(linked, 0);
  const link = demo.page.locator(".sg-link", { hasText: "the site" });
  expect(await link.getAttribute("title")).toMatch(
    /^https:\/\/example\.com\/a\nClick to follow link, (Ctrl|Cmd)\+click to edit$/,
  );
  await link.click();
  expect(await opened(demo)).toEqual(["https://example.com/a"]);
  // The click follows the link and does nothing else: the cursor stays where it was.
  expect(await demo.head()).toBe(0);
});

test("Ctrl+click on a link places the cursor where it was clicked and shows its syntax", async ({
  demo,
}) => {
  await demo.open("basics");
  await stubOpen(demo);
  await demo.setText(linked, 0);
  const link = demo.page.locator(".sg-link", { hasText: "the site" });
  const box = await link.boundingBox();
  if (!box) throw new Error("The link isn't drawn.");
  // Just inside the start of the link's text, between "t" and "h".
  const at = await demo.page.evaluate(
    ([x, y]) => window.sigil.editor.view.posAtCoords({ x, y }),
    [box.x + 1, box.y + box.height / 2] as const,
  );
  await link.click({
    modifiers: ["ControlOrMeta"],
    position: { x: 1, y: box.height / 2 },
  });
  expect(await opened(demo)).toEqual([]);
  // The link's text starts at 10, after "See [".
  expect(at === 10 || at === 11).toBe(true);
  expect(await demo.head()).toBe(at);
  const ranges = await demo.page.evaluate(
    () => window.sigil.editor.view.state.selection.ranges.length,
  );
  expect(ranges).toBe(1);
  await expect(
    demo.line("See [the site](https://example.com/a)"),
  ).toBeVisible();
});

test("a link shows a pointer, and the text cursor while Ctrl is held", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.setText(linked, 0);
  const link = demo.page.locator(".sg-link", { hasText: "the site" });
  const cursor = () =>
    link.evaluate((element) => getComputedStyle(element).cursor);
  await link.hover();
  expect(await cursor()).toBe("pointer");
  await demo.page.keyboard.down("ControlOrMeta");
  await expect.poll(cursor).toBe("text");
  await demo.page.keyboard.up("ControlOrMeta");
  await expect.poll(cursor).toBe("pointer");
});

/**
 * The centre of a place the editor's text reads `text` within one element, on the page: the
 * first, or the one `nth` counts from zero.
 */
async function textCentre(
  demo: DemoPage,
  text: string,
  nth = 0,
): Promise<{ x: number; y: number }> {
  const centre = await demo.page.evaluate(
    ([wanted, skip]) => {
      const content = window.sigil.editor.view.contentDOM;
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      let left = skip;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent?.indexOf(wanted) ?? -1;
        if (at < 0 || left-- > 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + wanted.length);
        const box = range.getClientRects()[0];
        if (box) return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }
      return null;
    },
    [text, nth] as const,
  );
  if (!centre) throw new Error(`"${text}" isn't drawn.`);
  return centre;
}

/** Clicks the first place the editor's text reads `text`. */
async function clickText(demo: DemoPage, text: string, modifier = false) {
  const { x, y } = await textCentre(demo, text);
  if (modifier) await demo.page.keyboard.down("ControlOrMeta");
  await demo.page.mouse.click(x, y);
  if (modifier) await demo.page.keyboard.up("ControlOrMeta");
}

test("once a link's syntax is shown, its text looks like the text around it, with or without Ctrl held", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.reveal("Line");
  // The cursor in the first CodeMirror link shows the syntax of both links to CodeMirror.
  await demo.cursorAfter("A link looks like [Code");
  await expect(
    demo.page.locator(".cm-line .sg-link", { hasText: /^CodeMirror$/ }),
  ).toHaveCount(0);
  for (const nth of [0, 1]) {
    const { x, y } = await textCentre(demo, "CodeMirror", nth);
    for (const held of [false, true]) {
      if (held) await demo.page.keyboard.down("ControlOrMeta");
      await demo.page.mouse.move(x, y);
      // Every element under the pointer, up to its line, looks like the line's text or its
      // syntax: nothing says it is a link.
      const looks = await demo.page.evaluate(
        ([px, py]) => {
          const found: string[] = [];
          for (
            let element = document.elementFromPoint(px, py);
            element && !element.classList.contains("cm-line");
            element = element.parentElement
          ) {
            const style = getComputedStyle(element);
            if (style.cursor === "pointer") found.push("pointer");
            if (style.textDecorationLine !== "none") found.push("underline");
            if (element.classList.contains("sg-link")) found.push("link");
            if (element.hasAttribute("title")) found.push("tooltip");
          }
          return found;
        },
        [x, y] as const,
      );
      expect(looks, held ? "with Ctrl held" : "without Ctrl").toEqual([]);
      if (held) await demo.page.keyboard.up("ControlOrMeta");
    }
  }
});

test("once a link's syntax is shown, its destination is the link", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.reveal("Line");
  await stubOpen(demo);
  await demo.setText(`${linked}\n[ref]: https://example.com/r\n`, 5);
  const destination = demo.page.locator(".sg-link", {
    hasText: "https://example.com/a",
  });
  expect(await destination.getAttribute("title")).toMatch(
    /^https:\/\/example\.com\/a\nClick to follow link, (Ctrl|Cmd)\+click to edit$/,
  );
  // A definition's address is always a link.
  await expect(
    demo.page.locator(".sg-link", { hasText: "https://example.com/r" }),
  ).toHaveCount(1);
  await destination.click({ modifiers: ["ControlOrMeta"] });
  expect(await opened(demo)).toEqual([]);
  const head = await demo.head();
  expect(head).toBeGreaterThan(18);
  expect(head).toBeLessThan(40);
  await destination.click();
  expect(await opened(demo)).toEqual(["https://example.com/a"]);
  expect(await demo.head()).toBe(head);
});

test("once a link's syntax is shown, a click on its text edits it", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.reveal("Line");
  await stubOpen(demo);
  await demo.setText(linked, 5);
  await clickText(demo, "the site");
  expect(await opened(demo)).toEqual([]);
  const head = await demo.head();
  expect(head).toBeGreaterThan(9);
  expect(head).toBeLessThan(18);
});

test("Ctrl+click into a rendered link, then Ctrl+click on its text, moves the cursor without following it", async ({
  demo,
}) => {
  await demo.open("basics");
  await stubOpen(demo);
  await demo.setText(linked, 0);
  const link = demo.page.locator(".sg-link", { hasText: "the site" });
  const start = await link.boundingBox();
  if (!start) throw new Error("The link isn't drawn.");
  await link.click({
    modifiers: ["ControlOrMeta"],
    position: { x: 1, y: start.height / 2 },
  });
  await expect(
    demo.line("See [the site](https://example.com/a)"),
  ).toBeVisible();
  const first = await demo.head();
  expect(first === 10 || first === 11).toBe(true);
  // The link's text is now text, and has moved, now that its syntax is shown.
  await clickText(demo, "site", true);
  expect(await opened(demo)).toEqual([]);
  const second = await demo.head();
  expect(second >= 14 && second <= 18).toBe(true);
  const ranges = await demo.page.evaluate(
    () => window.sigil.editor.view.state.selection.ranges.length,
  );
  expect(ranges).toBe(1);
});

test("with Open links on click off, once a link's syntax is shown, Ctrl+click on its destination opens it", async ({
  demo,
}) => {
  await demo.open("basics");
  await demo.reveal("Line");
  await clickOpens(demo, false);
  await stubOpen(demo);
  await demo.setText(linked, 5);
  const destination = demo.page.locator(".sg-link", {
    hasText: "https://example.com/a",
  });
  await destination.click();
  expect(await opened(demo)).toEqual([]);
  await clickText(demo, "the site", true);
  expect(await opened(demo)).toEqual([]);
  await destination.click({ modifiers: ["ControlOrMeta"] });
  expect(await opened(demo)).toEqual(["https://example.com/a"]);
});

test("with Open links on click off, Ctrl+click on a link opens it", async ({
  demo,
}) => {
  await demo.open("basics");
  await clickOpens(demo, false);
  await stubOpen(demo);
  await demo.setText(linked, 0);
  await demo.page
    .locator(".sg-link", { hasText: "the site" })
    .click({ modifiers: ["ControlOrMeta"] });
  expect(await opened(demo)).toEqual(["https://example.com/a"]);
  expect(await demo.head()).toBe(0);
});

test("with Open links on click off, a click on a link places the cursor and shows its syntax", async ({
  demo,
}) => {
  await demo.open("basics");
  await clickOpens(demo, false);
  await stubOpen(demo);
  await demo.setText(linked, 0);
  await demo.page.locator(".sg-link", { hasText: "the site" }).click();
  expect(await opened(demo)).toEqual([]);
  await expect(
    demo.line("See [the site](https://example.com/a)"),
  ).toBeVisible();
  const head = await demo.head();
  expect(head).toBeGreaterThan(9);
  expect(head).toBeLessThan(18);
});

test("with Open links on click off, a link shows a pointer while Ctrl is held", async ({
  demo,
}) => {
  await demo.open("basics");
  await clickOpens(demo, false);
  await demo.setText(linked, 0);
  const link = demo.page.locator(".sg-link", { hasText: "the site" });
  const cursor = () =>
    link.evaluate((element) => getComputedStyle(element).cursor);
  await link.hover();
  expect(await cursor()).not.toBe("pointer");
  await demo.page.keyboard.down("ControlOrMeta");
  await expect.poll(cursor).toBe("pointer");
  await demo.page.keyboard.up("ControlOrMeta");
  await expect.poll(cursor).not.toBe("pointer");
  expect(await link.getAttribute("title")).toMatch(
    /^https:\/\/example\.com\/a\n(Ctrl|Cmd)\+click to follow link$/,
  );
});

test("a click on a link to a heading goes to the heading", async ({ demo }) => {
  await demo.open("basics");
  await demo.cursor(0);
  await demo.page.locator(".sg-link", { hasText: /^Code$/ }).click();
  const line = await demo.page.evaluate(() => {
    const { state } = window.sigil.editor.view;
    return state.doc.lineAt(state.selection.main.head).text;
  });
  expect(line).toBe("## Code");
  await expect(demo.line("## Code")).toBeInViewport();
  // The demo's host is never asked to open it, so the page keeps its address.
  expect(new URL(demo.page.url()).hash).toBe("#basics");
});

test("a click on a relative link has the host open it", async ({ demo }) => {
  await demo.open("basics");
  await demo.page.locator(".sg-link", { hasText: "the lists sample" }).click();
  await expect(demo.page.locator("#sample")).toHaveValue("lists");
});

test("a click on a link in a table opens it, and Ctrl+click enters its cell", async ({
  demo,
}) => {
  await demo.open("basics");
  await stubOpen(demo);
  const text = "Top\n\n| Site |\n| --- |\n| [one](https://example.com/1) |\n";
  await demo.setText(text, 0);
  const link = demo.page.locator(".sg-row .sg-link", { hasText: "one" });
  await link.click();
  expect(await opened(demo)).toEqual(["https://example.com/1"]);
  expect(await demo.head()).toBe(0);
  await link.click({ modifiers: ["ControlOrMeta"] });
  expect(await opened(demo)).toHaveLength(1);
  expect(await demo.head()).toBe(text.indexOf("[one]"));
});

test("with Open links on click off, Ctrl+click on a link in a table opens it", async ({
  demo,
}) => {
  await demo.open("basics");
  await clickOpens(demo, false);
  await stubOpen(demo);
  await demo.setText(
    "Top\n\n| Site |\n| --- |\n| [one](https://example.com/1) |\n",
    0,
  );
  await demo.page
    .locator(".sg-row .sg-link", { hasText: "one" })
    .click({ modifiers: ["ControlOrMeta"] });
  expect(await opened(demo)).toEqual(["https://example.com/1"]);
  expect(await demo.head()).toBe(0);
});
