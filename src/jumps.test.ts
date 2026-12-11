import { afterEach, describe, expect, test } from "bun:test";
import { cursorDocEnd, cursorDocStart } from "@codemirror/commands";
import type { Command } from "@codemirror/view";
import type { Sigil } from "./editor.ts";
import { jumping } from "./jumps.ts";
import { closeSigil, openSigil } from "./testing.ts";

afterEach(closeSigil);

/** A document of `count` lines, numbered from one. */
function lines(count: number): string {
  return Array.from({ length: count }, (_, i) => `line ${i + 1}`).join("\n");
}

/** The line the cursor is on, counted from one. */
function line(sigil: Sigil): number {
  const { doc, selection } = sigil.view.state;
  return doc.lineAt(selection.main.head).number;
}

/** Moves the cursor to the start of a line, with `userEvent` saying how. */
function moveTo(sigil: Sigil, number: number, userEvent = "select") {
  const anchor = sigil.view.state.doc.line(number).from;
  sigil.view.dispatch({ selection: { anchor }, userEvent });
}

/** A command that moves the cursor `by` lines, as a page key would. */
function page(by: number): Command {
  return (view) => {
    const { doc, selection } = view.state;
    const number = doc.lineAt(selection.main.head).number + by;
    view.dispatch({ selection: { anchor: doc.line(number).from } });
    return true;
  };
}

describe("jump history", () => {
  test("has nowhere to go until the cursor jumps", () => {
    const sigil = openSigil(lines(40));
    moveTo(sigil, 5);
    expect(sigil.back()).toBe(false);
    expect(sigil.forward()).toBe(false);
    expect(line(sigil)).toBe(5);
  });

  test("goes back and forward over a jump to the end of the document", () => {
    const sigil = openSigil(lines(40));
    moveTo(sigil, 5);
    jumping(cursorDocEnd)(sigil.view);
    expect(line(sigil)).toBe(40);
    expect(sigil.back()).toBe(true);
    expect(line(sigil)).toBe(5);
    expect(sigil.back()).toBe(false);
    expect(sigil.forward()).toBe(true);
    expect(line(sigil)).toBe(40);
    expect(sigil.forward()).toBe(false);
  });

  test("records nothing for a command that doesn't move the cursor", () => {
    const sigil = openSigil(lines(40));
    jumping(cursorDocStart)(sigil.view);
    expect(sigil.back()).toBe(false);
  });

  test("counts a click ten or more lines away as a jump, and a nearer one not", () => {
    const sigil = openSigil(lines(40));
    moveTo(sigil, 5, "select.pointer");
    moveTo(sigil, 14, "select.pointer");
    expect(sigil.back()).toBe(false);
    moveTo(sigil, 30, "select.pointer");
    expect(sigil.back()).toBe(true);
    expect(line(sigil)).toBe(14);
  });

  test("doesn't count moving by arrow keys or a selection made by dragging", () => {
    const sigil = openSigil(lines(40));
    moveTo(sigil, 30);
    const { doc } = sigil.view.state;
    sigil.view.dispatch({
      selection: { anchor: doc.line(30).from, head: doc.line(2).from },
      userEvent: "select.pointer",
    });
    expect(sigil.back()).toBe(false);
  });

  test("counts going to a change as a jump", () => {
    const text = lines(40);
    const sigil = openSigil(text.replace("line 30", "changed"));
    sigil.setChanges({ index: text });
    sigil.nextChange();
    expect(line(sigil)).toBe(30);
    expect(sigil.back()).toBe(true);
    expect(line(sigil)).toBe(1);
  });

  test("forgets where it went back from after a new jump", () => {
    const sigil = openSigil(lines(40));
    jumping(cursorDocEnd)(sigil.view);
    sigil.back();
    moveTo(sigil, 20, "select.pointer");
    expect(sigil.forward()).toBe(false);
    expect(sigil.back()).toBe(true);
    expect(line(sigil)).toBe(1);
  });

  test("records a run of page moves as one jump", () => {
    const sigil = openSigil(lines(40));
    const pageDown = jumping(page(5), true);
    pageDown(sigil.view);
    pageDown(sigil.view);
    pageDown(sigil.view);
    expect(line(sigil)).toBe(16);
    expect(sigil.back()).toBe(true);
    expect(line(sigil)).toBe(1);
    expect(sigil.back()).toBe(false);
  });

  test("skips a place on the line the cursor is on", () => {
    const sigil = openSigil(lines(40));
    jumping(cursorDocEnd)(sigil.view);
    moveTo(sigil, 1);
    expect(sigil.back()).toBe(false);
    expect(line(sigil)).toBe(1);
  });

  test("keeps its places where they are as the text is edited", () => {
    const sigil = openSigil(lines(40));
    moveTo(sigil, 3);
    jumping(cursorDocEnd)(sigil.view);
    sigil.view.dispatch({ changes: { from: 0, insert: "new\n" } });
    sigil.back();
    expect(line(sigil)).toBe(4);
    expect(
      sigil.view.state.doc.lineAt(sigil.view.state.selection.main.head).text,
    ).toBe("line 3");
  });
});
