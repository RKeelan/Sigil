import { afterEach, describe, expect, test } from "bun:test";
import { undo } from "@codemirror/commands";
import { closeSigil, openSigil } from "../testing.ts";
import { setBlockWrap, withWrap } from "./wrapControl.ts";

describe("withWrap", () => {
  test("adds a wrap= word after the info string", () => {
    expect(withWrap("python", "none")).toBe("python wrap=none");
    expect(withWrap(" python title=x", "window")).toBe(
      " python title=x wrap=window",
    );
    expect(withWrap("python  ", "margin")).toBe("python wrap=margin  ");
  });

  test("gives a fence with no info string a wrap= word alone", () => {
    expect(withWrap("", "none")).toBe("wrap=none");
    expect(withWrap("  ", "none")).toBe("wrap=none  ");
  });

  test("changes a wrap= word in place", () => {
    expect(withWrap("python wrap=none title=x", "window")).toBe(
      "python wrap=window title=x",
    );
    expect(withWrap("wrap=none", "margin")).toBe("wrap=margin");
    expect(withWrap("python wrap=sometimes", "none")).toBe("python wrap=none");
  });

  test("takes a wrap= word out for the default", () => {
    expect(withWrap("python wrap=none", null)).toBe("python");
    expect(withWrap("python wrap=none title=x", null)).toBe("python title=x");
    expect(withWrap("wrap=none", null)).toBe("");
    expect(withWrap(" wrap=none ", null)).toBe(" ");
    expect(withWrap("python", null)).toBe("python");
  });

  test("keeps only the first of several wrap= words", () => {
    expect(withWrap("js wrap=none wrap=window", "margin")).toBe(
      "js wrap=margin",
    );
    expect(withWrap("js wrap=none wrap=window", null)).toBe("js");
  });

  test("leaves words that only end in wrap= alone", () => {
    expect(withWrap("python nowrap=x", "none")).toBe(
      "python nowrap=x wrap=none",
    );
  });
});

describe("the wrap control", () => {
  afterEach(closeSigil);

  const text =
    "Text.\n\n```python\nx = 1\n```\n\n```\nplain\n```\n\n    indented\n\n```mermaid\ngraph TD\n```\n\n> ```js wrap=none\n> y = 2\n> ```\n";

  const buttons = (sigil: ReturnType<typeof openSigil>) =>
    [...sigil.view.contentDOM.querySelectorAll<HTMLElement>(".sg-wrap")].map(
      (button) => button.getAttribute("aria-label"),
    );

  test("is shown for the fenced block the cursor is in", () => {
    const sigil = openSigil(text);
    expect(buttons(sigil)).toEqual([]);
    sigil.view.dispatch({ selection: { anchor: text.indexOf("x = 1") } });
    expect(buttons(sigil)).toEqual(["Code wrap: Default (Margin)"]);
    sigil.view.dispatch({ selection: { anchor: text.indexOf("y = 2") } });
    expect(buttons(sigil)).toEqual(["Code wrap: None"]);
  });

  test("names the default the settings give", () => {
    const sigil = openSigil(text, { settings: { codeWrap: "window" } });
    sigil.view.dispatch({ selection: { anchor: text.indexOf("plain") } });
    expect(buttons(sigil)).toEqual(["Code wrap: Default (Window)"]);
  });

  test("isn't offered for indented code, diagrams or the read-only Staged view", () => {
    const sigil = openSigil(text);
    sigil.view.dispatch({ selection: { anchor: text.indexOf("indented") } });
    expect(buttons(sigil)).toEqual([]);
    sigil.view.dispatch({ selection: { anchor: text.indexOf("graph TD") } });
    expect(buttons(sigil)).toEqual([]);
    expect(setBlockWrap(sigil.view, text.indexOf("graph TD"), "none")).toBe(
      false,
    );
    sigil.setChanges({ index: text, head: text });
    sigil.setSettings({ changeView: "staged" });
    sigil.view.dispatch({ selection: { anchor: text.indexOf("x = 1") } });
    expect(buttons(sigil)).toEqual([]);
    expect(setBlockWrap(sigil.view, text.indexOf("x = 1"), "none")).toBe(false);
  });

  test("sets the wrap= word from its menu, as an undo step of its own", async () => {
    const sigil = openSigil(text);
    sigil.view.dispatch({ selection: { anchor: text.indexOf("x = 1") } });
    const button = sigil.view.contentDOM.querySelector(
      ".sg-wrap",
    ) as HTMLElement;
    button.click();
    // The menu is put on the page in the view's next measure.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const items = [
      ...sigil.view.dom.querySelectorAll<HTMLElement>(
        ".sg-wrap-menu [role=menuitemradio]",
      ),
    ];
    expect(items.map((item) => item.textContent)).toEqual([
      "Default (Margin)",
      "Margin",
      "Window",
      "None",
    ]);
    expect(items[0]?.getAttribute("aria-checked")).toBe("true");
    items[3]?.click();
    expect(sigil.view.state.doc.toString()).toBe(
      text.replace("```python\n", "```python wrap=none\n"),
    );
    expect(sigil.view.dom.querySelector(".sg-wrap-menu")).toBeNull();
    setBlockWrap(sigil.view, text.indexOf("x = 1"), "window");
    undo(sigil.view);
    expect(sigil.view.state.doc.toString()).toBe(
      text.replace("```python\n", "```python wrap=none\n"),
    );
    undo(sigil.view);
    expect(sigil.view.state.doc.toString()).toBe(text);
  });

  test("edits a fence inside a quote, and takes the word out for the default", () => {
    const sigil = openSigil(text);
    const at = text.indexOf("y = 2");
    expect(setBlockWrap(sigil.view, at, null)).toBe(true);
    expect(sigil.view.state.doc.toString()).toBe(
      text.replace("```js wrap=none", "```js"),
    );
    expect(setBlockWrap(sigil.view, at, null)).toBe(false);
  });

  test("gives a fence with no language a wrap= word", () => {
    const sigil = openSigil(text);
    expect(setBlockWrap(sigil.view, text.indexOf("plain"), "window")).toBe(
      true,
    );
    expect(sigil.view.state.doc.toString()).toBe(
      text.replace("```\nplain", "```wrap=window\nplain"),
    );
  });

  test("is shown while the pointer is over a block", () => {
    const sigil = openSigil(text);
    const line = [
      ...sigil.view.contentDOM.querySelectorAll<HTMLElement>(".cm-line"),
    ].find((element) => element.textContent === "plain") as HTMLElement;
    line.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    expect(buttons(sigil)).toEqual(["Code wrap: Default (Margin)"]);
    sigil.view.contentDOM.dispatchEvent(new MouseEvent("mouseleave"));
    expect(buttons(sigil)).toEqual([]);
  });

  test("opened from the keyboard, moves through its menu with the arrows, Home and End, and closes with Escape", async () => {
    const sigil = openSigil(text);
    sigil.view.dispatch({ selection: { anchor: text.indexOf("x = 1") } });
    const button = sigil.view.contentDOM.querySelector(
      ".sg-wrap",
    ) as HTMLElement;
    // A click with no detail is one from the keyboard, which gives the menu the focus.
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const menu = sigil.view.dom.querySelector(".sg-wrap-menu") as HTMLElement;
    const focused = () => document.activeElement?.textContent;
    expect(focused()).toBe("Default (Margin)");
    const press = (key: string) =>
      menu.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    press("ArrowDown");
    expect(focused()).toBe("Margin");
    press("ArrowUp");
    press("ArrowUp");
    expect(focused()).toBe("None");
    press("Home");
    expect(focused()).toBe("Default (Margin)");
    press("End");
    expect(focused()).toBe("None");
    press("Escape");
    expect(sigil.view.dom.querySelector(".sg-wrap-menu")).toBeNull();
    expect(sigil.view.state.doc.toString()).toBe(text);
  });

  test("closes its menu on a click outside it, and on a second click of its button", async () => {
    const sigil = openSigil(text);
    sigil.view.dispatch({ selection: { anchor: text.indexOf("x = 1") } });
    const button = () =>
      sigil.view.contentDOM.querySelector(".sg-wrap") as HTMLElement;
    const frame = () =>
      new Promise((resolve) => requestAnimationFrame(resolve));
    const menu = () => sigil.view.dom.querySelector(".sg-wrap-menu");
    button().click();
    await frame();
    expect(menu()).not.toBeNull();
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(menu()).toBeNull();
    button().click();
    await frame();
    expect(menu()).not.toBeNull();
    button().click();
    expect(menu()).toBeNull();
  });
});
