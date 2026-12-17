import { afterEach, describe, expect, test } from "bun:test";
import { history, undo } from "@codemirror/commands";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import {
  expand,
  label,
  type Snippet,
  snippetsAt,
  snippets,
} from "./snippets.ts";
import { stateOf } from "./testing.ts";

const list: Snippet[] = [
  { trigger: ";date", text: "{{date}}" },
  { trigger: "todo", text: "- [ ] {{cursor}} (due {{date}})", lineStart: true },
  { trigger: "sig", text: "Regards" },
  { trigger: ";;sig", text: "Yours" },
];
const now = () => new Date(2026, 0, 5, 12);

describe("snippetsAt", () => {
  const at = (text: string) =>
    snippetsAt(stateOf(text), list).map((offer) => offer.snippet.trigger);

  test("finds the trigger that ends at the cursor", () => {
    expect(at("on ;date¦")).toEqual([";date"]);
    expect(at("on ;date ¦")).toEqual([]);
    expect(at("on ;da¦")).toEqual([]);
  });

  test("offers every trigger that ends at the cursor, the longest first", () => {
    expect(at("so ;;sig¦")).toEqual([";;sig", "sig"]);
    expect(at("so sig¦")).toEqual(["sig"]);
  });

  test("keeps the list's order among triggers of a length", () => {
    const same: Snippet[] = [
      { trigger: "#ab", text: "first" },
      { trigger: "ab", text: "short" },
      { trigger: "#AB", text: "second" },
    ];
    expect(
      snippetsAt(stateOf("#ab¦"), same).map((offer) => offer.snippet.text),
    ).toEqual(["first", "second", "short"]);
  });

  test("matches a trigger whatever its case", () => {
    expect(at("on ;DATE¦")).toEqual([";date"]);
    expect(at("Todo¦")).toEqual(["todo"]);
  });

  test("doesn't find a trigger at the end of a word", () => {
    expect(at("design sig¦")).toEqual(["sig"]);
    expect(at("desig¦")).toEqual([]);
    expect(at("on;date¦")).toEqual([]);
    expect(at("café;date¦")).toEqual([]);
    expect(at("2;date¦")).toEqual([]);
    expect(at("x_;date¦")).toEqual([]);
    expect(at("(;date¦")).toEqual([";date"]);
  });

  test("keeps a trigger limited to the start of a line there", () => {
    expect(at("todo¦")).toEqual(["todo"]);
    expect(at("  todo¦")).toEqual(["todo"]);
    expect(at("a\ntodo¦")).toEqual(["todo"]);
    expect(at("a todo¦")).toEqual([]);
  });

  test("finds nothing for a selection", () => {
    expect(at("«;date»")).toEqual([]);
    expect(at(";date¦ and ;date¦")).toEqual([]);
  });

  test("gives the extent of each trigger", () => {
    expect(snippetsAt(stateOf("so ;;sig¦"), list)).toMatchObject([
      { from: 3, to: 8 },
      { from: 5, to: 8 },
    ]);
  });
});

describe("label", () => {
  test("is the text when it is one short line", () => {
    expect(label("Regards")).toBe("Regards");
  });

  test("is the first line that isn't blank", () => {
    expect(label("\n  \nRegards,\nName\n")).toBe("Regards,");
  });

  test("marks the line breaks of a text that is only blank lines", () => {
    expect(label("\n\n")).toBe(" ⏎  ⏎ ");
  });

  test("is cut short at 40 characters", () => {
    expect(label("x".repeat(40))).toBe("x".repeat(40));
    expect(label("x".repeat(41))).toBe(`${"x".repeat(39)}…`);
    expect(label("😀".repeat(41))).toBe(`${"😀".repeat(39)}…`);
  });
});

describe("expand", () => {
  test("fills in the date and finds the cursor", () => {
    expect(expand(list[1] as Snippet, now())).toEqual({
      text: "- [ ]  (due 2026-01-05)",
      cursor: 6,
    });
  });

  test("puts the cursor at the end when the snippet doesn't say", () => {
    expect(expand(list[0] as Snippet, now())).toEqual({
      text: "2026-01-05",
      cursor: 10,
    });
  });
});

describe("in the editor", () => {
  let view: EditorView | null = null;

  afterEach(() => {
    view?.destroy();
    view = null;
  });

  function open(text: string): EditorView {
    const state = stateOf(text, [history(), snippets({ snippets: list, now })]);
    view = new EditorView({ state, parent: document.body });
    return view;
  }

  function type(editor: EditorView, text: string) {
    for (const ch of text) {
      const { head } = editor.state.selection.main;
      editor.dispatch({
        changes: { from: head, insert: ch },
        selection: { anchor: head + 1 },
        userEvent: "input.type",
      });
    }
  }

  function press(editor: EditorView, key: string): boolean {
    return runScopeHandlers(
      editor,
      new KeyboardEvent("keydown", { key }),
      "editor",
    );
  }

  test("a snippet is offered when its trigger is typed, and taken with Tab", () => {
    const editor = open("on ¦");
    expect(press(editor, "Tab")).toBe(false);
    type(editor, ";date");
    expect(press(editor, "Tab")).toBe(true);
    expect(editor.state.doc.toString()).toBe("on 2026-01-05");
    expect(editor.state.selection.main.head).toBe(13);
    expect(press(editor, "Tab")).toBe(false);
  });

  test("the cursor goes where the snippet says", () => {
    const editor = open("¦");
    type(editor, "todo");
    press(editor, "Tab");
    expect(editor.state.doc.toString()).toBe("- [ ]  (due 2026-01-05)");
    expect(editor.state.selection.main.head).toBe(6);
  });

  test("Enter takes the offer too, and does nothing of its own without one", () => {
    const editor = open("on ¦");
    expect(press(editor, "Enter")).toBe(false);
    type(editor, ";date");
    expect(press(editor, "Enter")).toBe(true);
    expect(editor.state.doc.toString()).toBe("on 2026-01-05");
    expect(press(editor, "Enter")).toBe(false);
  });

  test("an offer turned down stays down until the text changes", () => {
    const editor = open("¦");
    type(editor, ";;si");
    press(editor, "Escape");
    expect(press(editor, "Enter")).toBe(false);
    type(editor, "g");
    expect(press(editor, "Enter")).toBe(true);
    expect(editor.state.doc.toString()).toBe("Yours");
  });

  test("Escape turns the offer down", () => {
    const editor = open("¦");
    expect(press(editor, "Escape")).toBe(false);
    type(editor, ";date");
    expect(press(editor, "Escape")).toBe(true);
    expect(press(editor, "Tab")).toBe(false);
    expect(editor.state.doc.toString()).toBe(";date");
  });

  test("the offer goes when the cursor moves", () => {
    const editor = open("¦");
    type(editor, ";date");
    editor.dispatch({ selection: { anchor: 0 } });
    expect(press(editor, "Tab")).toBe(false);
  });

  test("the offer shows the text and the key that takes it", () => {
    const editor = open("¦");
    type(editor, ";date");
    const offer = editor.dom.ownerDocument.querySelector(".sg-snippet");
    expect(offer?.querySelector(".sg-snippet-text")?.textContent).toBe(
      "2026-01-05",
    );
    expect(offer?.querySelector(".sg-snippet-key")?.textContent).toBe("Tab");
    offer?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(editor.state.doc.toString()).toBe("2026-01-05");
  });

  test("every offer is listed, and only the first shows the key", () => {
    const editor = open("so ¦");
    type(editor, ";;sig");
    const items = [...editor.dom.ownerDocument.querySelectorAll(".sg-snippet")];
    expect(
      items.map((item) => item.querySelector(".sg-snippet-text")?.textContent),
    ).toEqual(["Yours", "Regards"]);
    expect(
      items.map((item) => item.querySelector(".sg-snippet-key") !== null),
    ).toEqual([true, false]);
  });

  test("Tab takes the longest trigger, and a click takes any offer", () => {
    const editor = open("so ¦");
    type(editor, ";;sig");
    press(editor, "Tab");
    expect(editor.state.doc.toString()).toBe("so Yours");
    editor.dispatch({ changes: { from: 0, to: 8, insert: "" } });
    type(editor, "so ;;sig");
    const second = editor.dom.ownerDocument.querySelectorAll(".sg-snippet")[1];
    second?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(editor.state.doc.toString()).toBe("so ;;Regards");
  });

  test("undo gives back the trigger and the offer", () => {
    const editor = open("¦");
    type(editor, "on ;date");
    press(editor, "Tab");
    type(editor, "x");
    undo(editor);
    expect(editor.state.doc.toString()).toBe("on 2026-01-05");
    undo(editor);
    expect(editor.state.doc.toString()).toBe("on ;date");
    expect(editor.state.selection.main.head).toBe(8);
    expect(press(editor, "Tab")).toBe(true);
    expect(editor.state.doc.toString()).toBe("on 2026-01-05");
  });
});
