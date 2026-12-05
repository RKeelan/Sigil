import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test as base, expect, type Page } from "@playwright/test";
import type {} from "../demo/api.ts";

/** The directory that holds the demo's sample documents. */
export const samples = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "demo",
  "samples",
);

/** The demo page with one sample loaded, and the things the tests do to it. */
export class DemoPage {
  readonly errors: string[] = [];

  constructor(readonly page: Page) {
    page.on("pageerror", (error) => this.errors.push(String(error)));
    page.on("console", (message) => {
      if (message.type() === "error") this.errors.push(message.text());
    });
  }

  /** Opens the page on a sample document, as a user would. */
  async open(sample: string) {
    await this.page.goto(`/#${sample}`);
    await this.page.locator(".cm-content").waitFor();
  }

  /** Chooses how much source the cursor reveals, with the Reveal control. */
  async reveal(scope: "Line" | "Construct") {
    await this.page.getByRole("radio", { name: scope, exact: true }).check();
  }

  /** The document's text, byte for byte. */
  text(): Promise<string> {
    return this.page.evaluate(() => window.sigil.text);
  }

  /** Replaces the document with the given text and puts the cursor at an offset in it. */
  async setText(text: string, cursor = text.length) {
    await this.page.evaluate(
      ([value, at]) => {
        const { editor } = window.sigil;
        window.sigil.setFile(value);
        editor.setChanges({ index: value });
        editor.view.dispatch({ selection: { anchor: at } });
        editor.view.focus();
      },
      [text, cursor] as const,
    );
  }

  /** Puts the cursor at an offset in the document. */
  async cursor(at: number) {
    await this.page.evaluate((anchor) => {
      const { view } = window.sigil.editor;
      view.dispatch({ selection: { anchor } });
      view.focus();
    }, at);
  }

  /** Puts the cursor at the end of the first occurrence of some text. */
  async cursorAfter(text: string) {
    const doc = await this.text();
    const at = doc.indexOf(text);
    if (at < 0) throw new Error(`The document doesn't contain "${text}".`);
    await this.cursor(at + text.length);
  }

  /** Where the cursor is in the document. */
  head(): Promise<number> {
    return this.page.evaluate(
      () => window.sigil.editor.view.state.selection.main.head,
    );
  }

  /** The number of the line the cursor is on. */
  cursorLine(): Promise<number> {
    return this.page.evaluate(() => {
      const { state } = window.sigil.editor.view;
      return state.doc.lineAt(state.selection.main.head).number;
    });
  }

  /** The line numbers the gutter shows, without its spacer. */
  async numbers(): Promise<string[]> {
    const shown = await this.page
      .locator(".sg-numbers .cm-gutterElement")
      .allTextContents();
    return shown.slice(1).filter((text) => text !== "");
  }

  /** The rendered line that holds some text. */
  line(text: string) {
    return this.page.locator(".cm-line", { hasText: text }).first();
  }

  /**
   * The pixels of a screenshot, four bytes (red, green, blue, alpha) to a pixel, row by row. The
   * image is decoded in a blank page of its own, so that the demo page's content security policy
   * doesn't apply to it.
   */
  async pixels(
    png: Buffer,
  ): Promise<{ width: number; height: number; data: number[] }> {
    const blank = await this.page.context().newPage();
    try {
      return await blank.evaluate(async (base64) => {
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(
          new Blob([bytes], { type: "image/png" }),
        );
        const { width, height } = bitmap;
        const context = new OffscreenCanvas(width, height).getContext("2d");
        context?.drawImage(bitmap, 0, 0);
        const data = context?.getImageData(0, 0, width, height).data ?? [];
        return { width, height, data: [...data] };
      }, png.toString("base64"));
    } finally {
      await blank.close();
    }
  }

  /** The colour painted at a point of the page, as `rgb(r, g, b)`. */
  async colourAt(x: number, y: number): Promise<string> {
    const png = await this.page.screenshot({
      clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 },
    });
    const [r, g, b] = (await this.pixels(png)).data;
    return `rgb(${r}, ${g}, ${b})`;
  }

  /** Fails if the page logged an error or broke its content security policy. */
  async expectClean() {
    expect(await this.page.evaluate(() => window.sigil.violations)).toEqual([]);
    expect(this.errors).toEqual([]);
  }
}

export const test = base.extend<{ demo: DemoPage }>({
  demo: async ({ page: tab }, use) => {
    const demo = new DemoPage(tab);
    await use(demo);
    await demo.expectClean();
  },
});

export { expect };
