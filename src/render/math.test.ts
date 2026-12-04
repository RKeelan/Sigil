import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { fillMath, isMathFence, loadKatex, MathWidget } from "./math.ts";

beforeAll(async () => {
  await loadKatex();
});

afterEach(() => {
  document.body.innerHTML = "";
});

function span(): HTMLElement {
  return document.createElement("span");
}

describe("a fenced block of math", () => {
  test("is named math by the info string's first word, in any case", () => {
    expect(isMathFence("math")).toBe(true);
    expect(isMathFence("Math extra")).toBe(true);
    expect(isMathFence("mathematica")).toBe(false);
  });
});

describe("inline math", () => {
  test("is typeset by KaTeX", () => {
    const dom = span();
    expect(fillMath(dom, { tex: "x^2", text: "$x^2$" }, false)).toBeNull();
    expect(dom.querySelector(".katex")).not.toBeNull();
    expect(dom.querySelector(".katex-display")).toBeNull();
    expect(dom.classList.contains("sg-math-error")).toBe(false);
  });

  test("that can't be typeset shows its source with KaTeX's message", () => {
    const dom = span();
    fillMath(dom, { tex: "\\frac{1}{", text: "$\\frac{1}{$" }, false);
    expect(dom.classList.contains("sg-math-error")).toBe(true);
    expect(dom.textContent).toBe("$\\frac{1}{$");
    expect(dom.title).toContain("KaTeX parse error");
  });

  test("loses the error once it can be typeset", () => {
    const dom = span();
    fillMath(dom, { tex: "\\nope", text: "$\\nope$" }, false);
    fillMath(dom, { tex: "x", text: "$x$" }, false);
    expect(dom.classList.contains("sg-math-error")).toBe(false);
    expect(dom.title).toBe("");
  });
});

describe("display math", () => {
  test("is typeset in display style", () => {
    const dom = span();
    fillMath(dom, { tex: "\\sum_k k", text: "\\sum_k k" }, true);
    expect(dom.querySelector(".katex-display")).not.toBeNull();
  });

  test("that can't be typeset says so, with KaTeX's message", () => {
    const dom = span();
    fillMath(dom, { tex: "\\nope", text: "\\nope" }, true);
    expect(dom.classList.contains("sg-math-error")).toBe(true);
    expect(dom.querySelector(".sg-math-title")?.textContent).toBe(
      "Unable to render math",
    );
    expect(dom.querySelector(".sg-math-detail")?.textContent).toContain(
      "\\nope",
    );
  });

  test("is drawn as a block, typeset again in place when its TeX changes", () => {
    const view = new EditorView({
      state: EditorState.create(),
      parent: document.body,
    });
    const widget = new MathWidget("a");
    expect(widget.eq(new MathWidget("a"))).toBe(true);
    expect(widget.eq(new MathWidget("b"))).toBe(false);
    const dom = widget.toDOM(view);
    expect(dom.className).toBe("sg-math-block");
    expect(dom.querySelector(".katex-display")).not.toBeNull();
    expect(new MathWidget("\\nope").updateDOM(dom, view)).toBe(true);
    expect(dom.classList.contains("sg-math-error")).toBe(true);
    view.destroy();
  });

  test("keeps the styles of its MathML", () => {
    const dom = span();
    fillMath(dom, { tex: "\\fcolorbox{red}{blue}{x}", text: "" }, true);
    const styled = dom.querySelector("mpadded");
    expect(styled?.getAttribute("style")).toContain("border");
  });
});
