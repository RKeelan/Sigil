import { describe, expect, test } from "bun:test";
import { run } from "../testing.ts";
import { continueMarkup } from "./lists.ts";

describe("Enter", () => {
  test("continues a bullet with the same marker", () => {
    expect(run(continueMarkup, "- one¦")).toBe("- one\n- ¦");
    expect(run(continueMarkup, "* one¦")).toBe("* one\n* ¦");
    expect(run(continueMarkup, "+ one¦")).toBe("+ one\n+ ¦");
  });

  test("continues a numbered item with the next number", () => {
    expect(run(continueMarkup, "1. one¦")).toBe("1. one\n2. ¦");
    expect(run(continueMarkup, "9) nine¦")).toBe("9) nine\n10) ¦");
  });

  test("never renumbers the items that follow", () => {
    expect(run(continueMarkup, "1. one¦\n2. two\n3. three")).toBe(
      "1. one\n2. ¦\n2. two\n3. three",
    );
  });

  test("continues a task with an open task", () => {
    expect(run(continueMarkup, "- [x] done¦")).toBe("- [x] done\n- [ ] ¦");
  });

  test("keeps the item's indentation and quote marks", () => {
    expect(run(continueMarkup, "- one\n  - two¦")).toBe(
      "- one\n  - two\n  - ¦",
    );
    expect(run(continueMarkup, "> - one¦")).toBe("> - one\n> - ¦");
    expect(run(continueMarkup, "> 1. one\n>    - two¦")).toBe(
      "> 1. one\n>    - two\n>    - ¦",
    );
  });

  test("carries the text after the cursor into the new item", () => {
    expect(run(continueMarkup, "- one ¦two")).toBe("- one \n- ¦two");
    expect(run(continueMarkup, "- one¦ two")).toBe("- one\n- ¦two");
  });

  test("continues from a wrapped line of the item's first paragraph", () => {
    expect(run(continueMarkup, "- one\n  two¦")).toBe("- one\n  two\n- ¦");
  });

  test("leaves a later paragraph of an item to the default", () => {
    expect(run(continueMarkup, "- one\n\n  two¦")).toBeNull();
  });

  test("outdents an empty nested item", () => {
    expect(run(continueMarkup, "- one\n  - ¦")).toBe("- one\n- ¦");
    expect(run(continueMarkup, "1. one\n   - two\n   - ¦")).toBe(
      "1. one\n   - two\n- ¦",
    );
  });

  test("takes the marker off an empty item that isn't nested", () => {
    expect(run(continueMarkup, "- one\n- ¦")).toBe("- one\n¦");
    expect(run(continueMarkup, "- [ ] ¦")).toBe("¦");
    expect(run(continueMarkup, "> - ¦")).toBe("> ¦");
  });

  test("continues a quote", () => {
    expect(run(continueMarkup, "> one¦")).toBe("> one\n> ¦");
    expect(run(continueMarkup, "> > one¦")).toBe("> > one\n> > ¦");
    expect(run(continueMarkup, "- > one¦")).toBe("- > one\n  > ¦");
  });

  test("keeps one empty quoted line and ends the quote on a second", () => {
    expect(run(continueMarkup, "> one\n> ¦")).toBe("> one\n> \n> ¦");
    expect(run(continueMarkup, "> one\n> \n> ¦")).toBe("> one\n\n¦");
  });

  test("declines outside lists and quotes", () => {
    expect(run(continueMarkup, "plain¦")).toBeNull();
    expect(run(continueMarkup, "```\n- code¦\n```")).toBeNull();
    expect(run(continueMarkup, "- «one»")).toBeNull();
    expect(run(continueMarkup, "¦- one")).toBeNull();
  });

  test("handles several cursors at once", () => {
    expect(run(continueMarkup, "- a¦\n\n1. b¦")).toBe("- a\n- ¦\n\n1. b\n2. ¦");
  });
});
