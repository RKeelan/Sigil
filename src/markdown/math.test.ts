import { describe, expect, test } from "bun:test";
import { markdownParser } from "./parser.ts";

/** The math and notes a text parses to, each as its name and its text. */
function found(text: string): string[] {
  const out: string[] = [];
  markdownParser.parse(text).iterate({
    enter(node) {
      if (/^(InlineMath|MathBlock|Note)$/.test(node.name))
        out.push(`${node.name} ${text.slice(node.from, node.to)}`);
    },
  });
  return out;
}

/** The math marks a text parses to, with their extents. */
function marks(text: string): string[] {
  const out: string[] = [];
  markdownParser.parse(text).iterate({
    enter(node) {
      if (node.name === "MathMark") out.push(`${node.from}-${node.to}`);
    },
  });
  return out;
}

describe("inline math", () => {
  test("is $`…`$, whatever it holds", () => {
    expect(found("a $`x y z`$ b")).toEqual(["InlineMath $`x y z`$"]);
    expect(marks("a $`x`$")).toEqual(["2-4", "5-7"]);
    expect(marks("a $``x`y``$")).toEqual(["2-5", "8-11"]);
  });

  test("needs as many backticks to close as opened it, a $ after them, and TeX between", () => {
    expect(found("a $`x` b")).toEqual([]);
    expect(found("a $``x`$")).toEqual([]);
    expect(found("a $``$")).toEqual([]);
  });

  test("stays on one line", () => {
    expect(found("a $`x\ny`$")).toEqual([]);
  });

  test("isn't found in a code span or after an escaped $", () => {
    expect(found("`$`x`$`")).toEqual([]);
    expect(found("\\$`x`$")).toEqual([]);
  });

  test("ends a note it would otherwise close, rather than being part of it", () => {
    expect(found("$RK see $`x^2`$ here")).toEqual([
      "Note $RK see ",
      "InlineMath $`x^2`$",
    ]);
  });

  test("leaves $…$ to notes and plain text", () => {
    expect(found("a $Note check this$ b")).toEqual(["Note $Note check this$"]);
    expect(found("$RK x=1$")).toEqual(["Note $RK x=1$"]);
    expect(found("so $x$ and $a^2$")).toEqual(["Note $x$", "Note $a^2$"]);
    expect(found("$\\alpha$")).toEqual([]);
    expect(found("costs $5 and $10, or $5$")).toEqual([]);
  });
});

describe("display math", () => {
  test("is the lines between lines of $$", () => {
    const text = "a\n\n$$\nx^2\n$$\n\nb";
    expect(found(text)).toEqual(["MathBlock $$\nx^2\n$$"]);
    expect(marks(text)).toEqual(["3-5", "10-12"]);
  });

  test("is a line that starts and ends with $$", () => {
    expect(found("$$x^2$$")).toEqual(["MathBlock $$x^2$$"]);
    expect(found("  $$ x $$  ")).toEqual(["MathBlock $$ x $$"]);
    expect(found("$$$$")).toEqual([]);
    // Not a block, so its dollar signs are read as they are anywhere else in a paragraph.
    expect(found("$$x$$ and $$y$$")).toEqual(["Note $x$", "Note $y$"]);
  });

  test("interrupts a paragraph", () => {
    expect(found("Text\n$$x^2$$\nmore")).toEqual(["MathBlock $$x^2$$"]);
    expect(found("Text\n$$\nx\n$$")).toEqual(["MathBlock $$\nx\n$$"]);
  });

  test("runs to the end of its container when it isn't closed", () => {
    expect(found("$$\nx\n\ny")).toEqual(["MathBlock $$\nx\n\ny"]);
    expect(found("> $$\n> x\n\ny")).toEqual(["MathBlock $$\n> x"]);
  });

  test("can be in a list item or quote", () => {
    expect(found("- a\n\n  $$\n  x\n  $$")).toEqual([
      "MathBlock $$\n  x\n  $$",
    ]);
    expect(found("> $$\n> x\n> $$")).toEqual(["MathBlock $$\n> x\n> $$"]);
  });

  test("isn't a line of $$ indented as code, or with text after it", () => {
    expect(found("    $$\n    x\n    $$")).toEqual([]);
    expect(found("$$5 million")).toEqual([]);
  });
});
