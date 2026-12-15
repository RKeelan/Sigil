import { describe, expect, test } from "bun:test";
import { indentUnit } from "@codemirror/language";
import { EditorState, type StateCommand } from "@codemirror/state";
import { run as runWith } from "../testing.ts";
import { indentBlock, indentOrTab, outdentBlock } from "./indent.ts";

/** Runs a command with the editor's indent unit of four spaces. */
function run(command: StateCommand, text: string): string | null {
  return runWith(command, text, indentUnit.of("    "));
}

describe("Tab", () => {
  test("nests an item under the one above it, at its content column", () => {
    expect(run(indentOrTab, "- one\n- ¦two")).toBe("- one\n  - ¦two");
    expect(run(indentOrTab, "1. one\n2. ¦two")).toBe("1. one\n   2. ¦two");
    expect(run(indentOrTab, "10. one\n11. ¦")).toBe("10. one\n    11. ¦");
    expect(run(indentOrTab, "- [ ] one\n- [ ] ¦two")).toBe(
      "- [ ] one\n  - [ ] ¦two",
    );
  });

  test("moves the item's other lines and nested items with it", () => {
    expect(run(indentOrTab, "- one\n- ¦two\n  more\n  - three\n- four")).toBe(
      "- one\n  - ¦two\n    more\n    - three\n- four",
    );
  });

  test("nests inside a quote", () => {
    expect(run(indentOrTab, "> - one\n> - ¦two")).toBe("> - one\n>   - ¦two");
  });

  test("nests a list that starts right after another under its last item", () => {
    expect(run(indentOrTab, "- one\n1. ¦two\n2. three")).toBe(
      "- one\n  1. ¦two\n  2. three",
    );
  });

  test("types spaces to the next tab stop anywhere else", () => {
    expect(run(indentOrTab, "- one\n- tw¦o")).toBe("- one\n- tw    ¦o");
    expect(run(indentOrTab, "plain¦")).toBe("plain   ¦");
    expect(run(indentOrTab, "- ¦only")).toBe("-   ¦only");
    expect(run(indentOrTab, "a «b» c")).toBe("a   ¦ c");
    expect(run(indentOrTab, "```\nco¦de\n```")).toBe("```\nco  ¦de\n```");
  });

  test("types a tab when the indent unit is a tab", () => {
    expect(runWith(indentOrTab, "plain¦", indentUnit.of("\t"))).toBe(
      "plain\t¦",
    );
  });

  test("indents every line a selection across lines touches", () => {
    expect(run(indentOrTab, "«one\n\ntw»o\nthree")).toBe(
      "    «one\n\n    tw»o\nthree",
    );
    expect(run(indentOrTab, "- one\n- «two\n- thr»ee\n- four")).toBe(
      "- one\n    - «two\n    - thr»ee\n- four",
    );
    expect(run(indentOrTab, "```\n«one\ntw»o\nthree\n```")).toBe(
      "```\n    «one\n    tw»o\nthree\n```",
    );
  });

  test("indents after a line's quote marks", () => {
    expect(run(indentOrTab, "> «one\n> tw»o")).toBe(">     «one\n>     tw»o");
  });

  test("leaves out a line the selection only reaches the start of", () => {
    expect(run(indentOrTab, "- one\n«- two\n»- three")).toBe(
      "- one\n    «- two\n»- three",
    );
  });

  test("does nothing in a read-only editor", () => {
    expect(
      runWith(indentOrTab, "- one\n- ¦two", EditorState.readOnly.of(true)),
    ).toBeNull();
  });
});

describe("Shift+Tab", () => {
  test("moves an item out to where its parent starts, from anywhere in it", () => {
    expect(run(outdentBlock, "- one\n  - tw¦o")).toBe("- one\n- tw¦o");
    expect(run(outdentBlock, "1. one\n   - ¦two\n     more")).toBe(
      "1. one\n- ¦two\n  more",
    );
    expect(run(outdentBlock, "- one\n  - two\n    mo¦re")).toBe(
      "- one\n- two\n  mo¦re",
    );
  });

  test("moves a later block of an item out of the item", () => {
    expect(run(outdentBlock, "- one\n\n  pa¦ra")).toBe("- one\n\npa¦ra");
    expect(run(outdentBlock, "- one\n  - two\n\n    pa¦ra\n    more")).toBe(
      "- one\n  - two\n\n  pa¦ra\n  more",
    );
    expect(run(outdentBlock, "> 1. one\n>\n>    pa¦ra")).toBe(
      "> 1. one\n>\n> pa¦ra",
    );
    expect(run(outdentBlock, "- one\n\n      co¦de")).toBe(
      "- one\n\n    co¦de",
    );
  });

  test("moves a quote whose first block the cursor is in", () => {
    expect(run(outdentBlock, "- one\n\n  > quo¦te\n  > more")).toBe(
      "- one\n\n> quo¦te\n> more",
    );
  });

  test("outdents the cursor's line anywhere else", () => {
    expect(run(outdentBlock, "      pla¦in")).toBe("  pla¦in");
    expect(run(outdentBlock, "pla¦in")).toBe("pla¦in");
    expect(run(outdentBlock, "- on¦e")).toBe("- on¦e");
    expect(run(outdentBlock, ">   quo¦te")).toBe("> quo¦te");
  });

  test("outdents every line a selection across lines touches", () => {
    expect(run(outdentBlock, "- one\n  - «two\n  - thr»ee")).toBe(
      "- one\n- «two\n- thr»ee",
    );
    expect(run(outdentBlock, "    «one\n  two\n\tthr»ee")).toBe(
      "«one\ntwo\nthr»ee",
    );
  });

  test("outdents a line of code at a time, by up to one indent unit", () => {
    expect(run(outdentBlock, "```\n      tw¦o\n```")).toBe("```\n  tw¦o\n```");
    expect(run(outdentBlock, "- one\n\n  ```\n    co¦de\n  ```")).toBe(
      "- one\n\n  ```\n  co¦de\n  ```",
    );
  });

  test("moves an item once when two cursors are in it", () => {
    expect(run(outdentBlock, "- a\n  - ¦b\n    - ¦c")).toBe(
      "- a\n- ¦b\n  - ¦c",
    );
  });
});

describe("Indent", () => {
  test("nests the item the cursor is anywhere in", () => {
    expect(run(indentBlock, "- one\n- tw¦o")).toBe("- one\n  - tw¦o");
    expect(run(indentBlock, "- one\n- two\n  mo¦re")).toBe(
      "- one\n  - two\n    mo¦re",
    );
  });

  test("moves a block into the last item of the list just before it", () => {
    expect(run(indentBlock, "- one\n- two\n\npa¦ra")).toBe(
      "- one\n- two\n\n  pa¦ra",
    );
    expect(run(indentBlock, "1. one\n\n¦para\nmore")).toBe(
      "1. one\n\n   ¦para\n   more",
    );
    expect(run(indentBlock, "- one\n\n> quo¦te")).toBe("- one\n\n  > quo¦te");
    expect(run(indentBlock, "- one\n\n```\ncode\n¦```")).toBe(
      "- one\n\n  ```\n  code\n  ¦```",
    );
    expect(run(indentBlock, "- one\n  - two\n\n  pa¦ra")).toBe(
      "- one\n  - two\n\n    pa¦ra",
    );
    expect(run(indentBlock, "> - one\n>\n> pa¦ra")).toBe(
      "> - one\n>\n>   pa¦ra",
    );
  });

  test("indents the cursor's line where no block can move", () => {
    expect(run(indentBlock, "one\n\ntw¦o")).toBe("one\n\n    tw¦o");
    expect(run(indentBlock, "- ¦one")).toBe("    - ¦one");
  });

  test("indents a line of code at a time", () => {
    expect(run(indentBlock, "```\none\ntw¦o\n```")).toBe(
      "```\none\n    tw¦o\n```",
    );
    expect(run(indentBlock, "$$\n¦x\n$$")).toBe("$$\n    ¦x\n$$");
    expect(run(indentBlock, "- one\n\n  ```\n  co¦de\n  ```")).toBe(
      "- one\n\n  ```\n      co¦de\n  ```",
    );
    expect(run(indentBlock, "> ```\n> co¦de\n> ```")).toBe(
      "> ```\n>     co¦de\n> ```",
    );
  });

  test("handles several cursors at once", () => {
    expect(run(indentBlock, "- a\n- ¦b\n\n- c\n- ¦d")).toBe(
      "- a\n  - ¦b\n\n- c\n  - ¦d",
    );
  });
});
