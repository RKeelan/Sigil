import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { EditorState } from "@codemirror/state";
import { markdownLanguage } from "../markdown/parser.ts";
import { closeSigil, openSigil, sourceOf } from "../testing.ts";
import {
  anchorTarget,
  autolinkHref,
  clickHint,
  definitions,
  destination,
  followHint,
  normalLabel,
  slug,
} from "./links.ts";

afterEach(closeSigil);

/** Clicks an element with the modifier that follows links held, or without it. */
function click(element: Element | null | undefined, follow = true): boolean {
  if (!element) throw new Error("There is nothing to click.");
  // Both modifiers are held, so that the click follows on a Mac as well as elsewhere.
  return element.dispatchEvent(
    new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      ctrlKey: follow,
      metaKey: follow,
    }),
  );
}

describe("destinations", () => {
  test("lose their angle brackets and backslash escapes", () => {
    expect(destination("<a b.md>")).toBe("a b.md");
    expect(destination("a\\(b\\).md")).toBe("a(b).md");
    expect(destination("a\\b")).toBe("a\\b");
  });

  test("of an address in the text say how it is reached", () => {
    expect(autolinkHref("https://a.b")).toBe("https://a.b");
    expect(autolinkHref("a@b.cd")).toBe("mailto:a@b.cd");
    expect(autolinkHref("mailto:a@b.cd")).toBe("mailto:a@b.cd");
    expect(autolinkHref("www.a.bc")).toBe("http://www.a.bc");
  });
});

describe("reference definitions", () => {
  test("are matched by label, whatever its case and spacing", () => {
    expect(normalLabel("  Foo   bar ")).toBe(normalLabel("foo bar"));
  });

  test("are found in quotes and lists, and the first of a label counts", () => {
    const src = sourceOf(
      "[a]: /one\n[A]: /two\n\n> [b]: /three\n\n- [c]: <four>",
    );
    const slice = (from: number, to: number) => src.doc.sliceString(from, to);
    expect([...definitions(src.tree, slice)]).toEqual([
      ["A", "/one"],
      ["B", "/three"],
      ["C", "four"],
    ]);
  });
});

describe("anchors", () => {
  test("are a heading's text in lower case, with spaces made hyphens", () => {
    expect(slug("Using it, again")).toBe("using-it-again");
    expect(slug("Héllo wörld_1")).toBe("héllo-wörld_1");
    expect(slug("A - B")).toBe("a---b");
  });

  test("name headings by the text they show, numbering repeats", () => {
    const state = EditorState.create({
      doc: "# Using *it*\n\n## Using it\n\nSetext `code`\n---\n\n### [Link](x.md) \\#1 #",
      extensions: markdownLanguage,
    });
    expect(anchorTarget(state, "using-it")).toBe(0);
    expect(anchorTarget(state, "using-it-1")).toBe(14);
    expect(anchorTarget(state, "Setext-code")).toBe(27);
    expect(anchorTarget(state, "link-1")).toBe(46);
    expect(anchorTarget(state, "missing")).toBeNull();
  });
});

describe("following a link", () => {
  test("the tooltip says how", () => {
    expect(followHint).toMatch(/^(Ctrl|Cmd)\+click to follow link$/);
    expect(clickHint).toMatch(
      /^Click to follow link, (Ctrl|Cmd)\+click to edit$/,
    );
  });

  test("a followed link reaches the host as written", () => {
    const openLink = mock((_href: string) => {});
    // The cursor starts on the first line, away from the links, so their syntax is hidden.
    const sigil = openSigil(
      "x\n\n[a](../b.md) [c] <d@e.fg>\n\n[c]: https://c.d",
      {
        host: { openLink },
        settings: { clickFollowsLinks: false },
      },
    );
    const links = sigil.view.contentDOM.querySelectorAll(".sg-link");
    for (const link of links) expect(click(link)).toBe(false);
    expect(openLink.mock.calls).toEqual([
      ["../b.md"],
      ["https://c.d"],
      ["mailto:d@e.fg"],
      ["https://c.d"],
    ]);
  });

  test("a plain click follows a link whose syntax is hidden", () => {
    const openLink = mock((_href: string) => {});
    const sigil = openSigil("text\n\n[a](b.md) www.c.de", {
      host: { openLink },
    });
    const links = sigil.view.contentDOM.querySelectorAll(".sg-link");
    expect(links[0]?.getAttribute("title")).toBe(`b.md\n${clickHint}`);
    for (const link of links) click(link, false);
    expect(openLink.mock.calls).toEqual([["b.md"], ["http://www.c.de"]]);
  });

  test("a modified click on a link whose syntax is hidden doesn't follow it", () => {
    const openLink = mock((_href: string) => {});
    const sigil = openSigil("text\n\n[a](b.md) www.c.de", {
      host: { openLink },
    });
    for (const link of sigil.view.contentDOM.querySelectorAll(".sg-link"))
      click(link);
    expect(openLink).not.toHaveBeenCalled();
    expect(sigil.view.state.selection.ranges).toHaveLength(1);
  });

  test("once a link's syntax is shown, its destination is the link and not its text", () => {
    const openLink = mock((_href: string) => {});
    const sigil = openSigil("text\n\n[a](b.md) www.c.de", {
      host: { openLink },
    });
    sigil.view.dispatch({ selection: { anchor: 6 } });
    const links = [...sigil.view.contentDOM.querySelectorAll(".sg-link")];
    expect(links.map((link) => link.textContent)).toEqual(["b.md", "www.c.de"]);
    expect(links[0]?.getAttribute("title")).toBe(`b.md\n${clickHint}`);
    for (const link of links) click(link);
    expect(openLink).not.toHaveBeenCalled();
    expect(sigil.view.state.selection.ranges).toHaveLength(1);
    for (const link of links) click(link, false);
    expect(openLink.mock.calls).toEqual([["b.md"], ["http://www.c.de"]]);
  });

  test("with the setting off, only a modified click follows a link", () => {
    const openLink = mock((_href: string) => {});
    const sigil = openSigil("text\n\n[a](b.md)", {
      host: { openLink },
      settings: { clickFollowsLinks: false },
    });
    const link = () => sigil.view.contentDOM.querySelector(".sg-link");
    expect(link()?.getAttribute("title")).toBe(`b.md\n${followHint}`);
    click(link(), false);
    expect(openLink).not.toHaveBeenCalled();
    click(link());
    expect(openLink.mock.calls).toEqual([["b.md"]]);
    sigil.setSettings({ clickFollowsLinks: true });
    expect(link()?.getAttribute("title")).toBe(`b.md\n${clickHint}`);
  });

  test("an anchor goes to its heading, and not to the host", () => {
    const openLink = mock((_href: string) => {});
    const sigil = openSigil(
      "x\n\n[Down](#second-part)\n\n# First\n\n# Second part",
      {
        host: { openLink },
      },
    );
    click(sigil.view.contentDOM.querySelector(".sg-link"), false);
    expect(openLink).not.toHaveBeenCalled();
    expect(sigil.view.state.selection.main.head).toBe(34);
  });

  test("a link in a table cell is followed", () => {
    const openLink = mock((_href: string) => {});
    const sigil = openSigil("x\n\n| a |\n| - |\n| [b](c.md) |", {
      host: { openLink },
    });
    const link = () => sigil.view.contentDOM.querySelector(".sg-row .sg-link");
    click(link(), false);
    expect(openLink.mock.calls).toEqual([["c.md"]]);
    // A modified click puts the cursor in the cell, as a click on a cell does.
    click(link());
    expect(openLink.mock.calls).toHaveLength(1);
    expect(sigil.view.state.selection.main.head).toBe(17);
  });

  test("without a host to open it, opens a web link in a new tab", () => {
    const open = spyOn(window, "open").mockImplementation(() => null);
    try {
      const sigil = openSigil(
        "x\n\n[a](https://a.b/) [c](javascript:alert(1))",
      );
      for (const link of sigil.view.contentDOM.querySelectorAll(".sg-link"))
        click(link, false);
      expect(open.mock.calls).toEqual([
        ["https://a.b/", "_blank", "noopener,noreferrer"],
      ]);
    } finally {
      open.mockRestore();
    }
  });

  test("holding the modifier shows a pointer over links", () => {
    const sigil = openSigil("[a](b.md)");
    const follow = () => sigil.view.scrollDOM.classList.contains("sg-follow");
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Control",
        ctrlKey: true,
        metaKey: true,
      }),
    );
    expect(follow()).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }));
    expect(follow()).toBe(false);
    sigil.view.dom.dispatchEvent(
      new MouseEvent("mousemove", { ctrlKey: true, metaKey: true }),
    );
    expect(follow()).toBe(true);
    window.dispatchEvent(new Event("blur"));
    expect(follow()).toBe(false);
  });
});
