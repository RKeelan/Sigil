import { syntaxTree } from "@codemirror/language";
import {
  type EditorState,
  type Extension,
  type Range,
  StateEffect,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { blockWidth, type CodeWrap, codeWrap, infoWrap } from "./codeWrap.ts";
import { isDiagram } from "./diagram.ts";
import type { Room } from "./diagram.ts";
import { hiddenLines, measuredRoom } from "./hidden.ts";
import { isMathFence } from "./math.ts";

/** The choices the control offers, in order. Null is the default, which `codeWrap` sets. */
const choices: readonly (CodeWrap | null)[] = [
  null,
  "margin",
  "window",
  "none",
];

const names: Record<CodeWrap, string> = {
  margin: "Margin",
  window: "Window",
  none: "None",
};

/**
 * The text after a fence's marks, `rest`, with its `wrap=` word set to `mode`, or taken out when
 * `mode` is null. A word already there is changed in place, and a new one goes after the rest of
 * the info string. Any further `wrap=` words are taken out, and nothing else is changed.
 */
export function withWrap(rest: string, mode: CodeWrap | null): string {
  let found = false;
  const kept = rest.replace(/(^|\s+)wrap=\S*/g, (_word, space: string) => {
    if (mode === null || found) return "";
    found = true;
    return `${space}wrap=${mode}`;
  });
  if (mode === null || found) return kept;
  const body = kept.trimEnd();
  const trailing = kept.slice(body.length);
  return body.trim() === ""
    ? `wrap=${mode}${trailing}`
    : `${body} wrap=${mode}${trailing}`;
}

function infoOf(state: EditorState, node: SyntaxNode): string {
  const info = node.getChild("CodeInfo");
  return info ? state.doc.sliceString(info.from, info.to) : "";
}

/**
 * The fenced block of code at `pos`, if the control is offered for it: diagrams and display math
 * aren't laid out as code, so they have none.
 */
function fenceAt(state: EditorState, pos: number): SyntaxNode | null {
  let found: SyntaxNode | null = null;
  syntaxTree(state).iterate({
    from: pos,
    to: pos,
    enter(ref) {
      if (found) return false;
      if (ref.name !== "FencedCode") return;
      found = ref.node;
      return false;
    },
  });
  const node = found as SyntaxNode | null;
  if (node?.firstChild?.name !== "CodeMark") return null;
  const info = infoOf(state, node);
  return isDiagram(info) || isMathFence(info) ? null : node;
}

/**
 * Sets the `wrap=` word of the fenced block at `pos` to `mode`, or takes it out when `mode` is
 * null, as an undo step of its own. Returns false if there is no such block, or it already says so.
 */
export function setBlockWrap(
  view: EditorView,
  pos: number,
  mode: CodeWrap | null,
): boolean {
  const { state } = view;
  if (state.readOnly) return false;
  const open = fenceAt(state, pos)?.firstChild;
  if (!open) return false;
  const line = state.doc.lineAt(open.from);
  const rest = state.doc.sliceString(open.to, line.to);
  const insert = withWrap(rest, mode);
  if (insert === rest) return false;
  view.dispatch({
    changes: { from: open.to, to: line.to, insert },
    // An edit whose user event is neither typing nor deleting is an undo step of its own.
    userEvent: "wrap",
  });
  return true;
}

/**
 * How far the column's right edge is inside a block that grows past it, in ems of the text's
 * size, so that the control stays at the column's edge, clear of the gutter of Stage buttons and
 * in view when the block is wider than the view.
 */
function inset(
  node: SyntaxNode,
  state: EditorState,
  room: Room | null,
): number {
  const width = room && blockWidth(node, state, room);
  return room && width
    ? Math.max(0, Math.round((width - room.column) * 10) / 10)
    : 0;
}

/** The block under the pointer, by its start, or null when it is over none. */
const setHovered = StateEffect.define<number | null>();

/** The block whose menu is open, by its start, or null to close the menu. */
const setMenu = StateEffect.define<number | null>();

class WrapButton extends WidgetType {
  constructor(
    readonly mode: CodeWrap | null,
    readonly fallback: CodeWrap,
    readonly open: boolean,
    /** How far the column's right edge is inside the block's, in ems of the text's size. */
    readonly inset: number,
  ) {
    super();
  }

  override eq(other: WrapButton) {
    return (
      this.mode === other.mode &&
      this.fallback === other.fallback &&
      this.open === other.open &&
      this.inset === other.inset
    );
  }

  override toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument;
    const place = doc.createElement("span");
    place.className = "sg-wrap-place";
    if (this.inset > 0) place.style.right = `${this.inset}em`;
    const button = place.appendChild(doc.createElement("button"));
    button.type = "button";
    button.className = "sg-wrap";
    // The label is drawn by the style sheet, so that it isn't part of the line's text.
    button.dataset.label = `Wrap: ${this.mode ? names[this.mode] : "Default"}`;
    button.setAttribute(
      "aria-label",
      `Code wrap: ${this.mode ? names[this.mode] : `Default (${names[this.fallback]})`}`,
    );
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", String(this.open));
    // The editor keeps its focus and selection.
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", (event) =>
      view.plugin(control)?.toggle(button, event.detail === 0),
    );
    return place;
  }

  override ignoreEvent() {
    return true;
  }
}

class WrapControl {
  decorations: DecorationSet;
  /** The block under the pointer, by its start. */
  private hovered: number | null = null;
  /** The block whose menu is open, by its start. */
  private menuFor: number | null = null;
  private menu: HTMLElement | null = null;
  /** Whether the menu was opened from the keyboard, and so takes the focus. */
  private byKey = false;

  constructor(private readonly view: EditorView) {
    this.decorations = this.build();
    view.contentDOM.addEventListener("mousemove", this.onMove);
    view.contentDOM.addEventListener("mouseleave", this.onLeave);
  }

  update(update: ViewUpdate) {
    let changed = false;
    let menuFor = this.menuFor;
    if (update.docChanged) {
      // An edit anywhere closes the menu, since the block it was for may have moved or gone.
      menuFor = null;
      if (this.hovered !== null)
        this.hovered = update.changes.mapPos(this.hovered, 1);
    }
    for (const tr of update.transactions)
      for (const effect of tr.effects) {
        if (effect.is(setHovered)) {
          this.hovered = effect.value;
          changed = true;
        } else if (effect.is(setMenu)) menuFor = effect.value;
      }
    if (menuFor !== this.menuFor) {
      this.menuFor = menuFor;
      this.removeMenu();
      changed = true;
      if (menuFor !== null) {
        // The menu is placed once the button for its block has been drawn.
        update.view.requestMeasure({
          read: () => null,
          write: () => this.showMenu(),
        });
      }
    }
    if (
      changed ||
      update.docChanged ||
      update.selectionSet ||
      update.viewportChanged ||
      update.startState.facet(codeWrap) !== update.state.facet(codeWrap) ||
      measuredRoom(update.startState) !== measuredRoom(update.state) ||
      hiddenLines(update.startState) !== hiddenLines(update.state) ||
      syntaxTree(update.startState) !== syntaxTree(update.state)
    )
      this.decorations = this.build();
  }

  /** The control for the cursor's block, the pointer's, and the one whose menu is open. */
  private build(): DecorationSet {
    const { state } = this.view;
    if (state.readOnly) return Decoration.none;
    const blocks = new Map<number, SyntaxNode>();
    for (const pos of [state.selection.main.head, this.hovered, this.menuFor]) {
      if (pos === null || pos > state.doc.length) continue;
      const node = fenceAt(state, pos);
      if (node) blocks.set(node.from, node);
    }
    const hidden = new Set(hiddenLines(state).map((line) => line.from));
    const fallback = state.facet(codeWrap);
    const room = measuredRoom(state);
    const out: Range<Decoration>[] = [];
    for (const node of blocks.values()) {
      // The control sits on the block's first row, which is its opening fence unless that is
      // hidden.
      let line = state.doc.lineAt(node.from);
      while (hidden.has(line.from) && line.to < node.to)
        line = state.doc.line(line.number + 1);
      const widget = new WrapButton(
        infoWrap(infoOf(state, node)),
        fallback,
        this.menuFor === node.from,
        inset(node, state, room),
      );
      out.push(Decoration.widget({ widget, side: -1 }).range(line.from));
    }
    return Decoration.set(out, true);
  }

  private readonly onMove = (event: MouseEvent) => {
    const line = (event.target as Element | null)?.closest?.(".cm-line");
    let block: number | null = null;
    if (line && this.view.contentDOM.contains(line))
      block = fenceAt(this.view.state, this.view.posAtDOM(line))?.from ?? null;
    if (block !== this.hovered)
      this.view.dispatch({ effects: setHovered.of(block) });
  };

  private readonly onLeave = () => {
    if (this.hovered !== null)
      this.view.dispatch({ effects: setHovered.of(null) });
  };

  /** Opens the menu of the block whose button this is, or closes it if it is open. */
  toggle(button: HTMLElement, byKey: boolean) {
    const block = fenceAt(this.view.state, this.view.posAtDOM(button));
    if (!block) return;
    if (this.menuFor === block.from) {
      this.close(true);
      return;
    }
    this.byKey = byKey;
    this.view.dispatch({ effects: setMenu.of(block.from) });
  }

  /** Closes the menu, and gives the editor its focus back if `refocus`. */
  private close(refocus: boolean) {
    if (this.menuFor !== null)
      this.view.dispatch({ effects: setMenu.of(null) });
    if (refocus) this.view.focus();
  }

  /** Puts the open block's menu on the page, below its button. */
  private showMenu() {
    const at = this.menuFor;
    if (at === null || this.menu) return;
    const { state, dom } = this.view;
    const block = fenceAt(state, at);
    const button = [...dom.querySelectorAll<HTMLElement>(".sg-wrap")].find(
      (element) => fenceAt(state, this.view.posAtDOM(element))?.from === at,
    );
    if (!block || !button) return;
    const doc = dom.ownerDocument;
    const current = infoWrap(infoOf(state, block));
    const fallback = state.facet(codeWrap);
    const menu = doc.createElement("div");
    menu.className = "sg-menu sg-wrap-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "Code wrap");
    const items = choices.map((mode) => {
      const item = menu.appendChild(doc.createElement("button"));
      item.type = "button";
      item.className = "sg-menu-item";
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(mode === current));
      item.tabIndex = -1;
      item.textContent = mode ? names[mode] : `Default (${names[fallback]})`;
      item.addEventListener("mousedown", (event) => event.preventDefault());
      item.addEventListener("click", () => {
        this.close(true);
        setBlockWrap(this.view, at, mode);
      });
      return item;
    });
    menu.addEventListener("keydown", (event) => {
      const index = items.indexOf(doc.activeElement as HTMLButtonElement);
      let next: number;
      if (event.key === "ArrowDown") next = (index + 1) % items.length;
      else if (event.key === "ArrowUp")
        next = (index - 1 + items.length) % items.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = items.length - 1;
      else return;
      event.preventDefault();
      items[next]?.focus();
    });
    // The menu is placed within the editor, below the button with its right edge at the button's,
    // and kept inside the editor's edges. Positions are divided by the editor's scale in case the
    // page is zoomed.
    dom.appendChild(menu);
    const box = dom.getBoundingClientRect();
    const anchor = button.getBoundingClientRect();
    const left =
      (anchor.right - box.left) / (this.view.scaleX || 1) - menu.offsetWidth;
    const top = (anchor.bottom - box.top) / (this.view.scaleY || 1) + 2;
    const maxLeft = dom.clientWidth - menu.offsetWidth - 4;
    const maxTop = dom.clientHeight - menu.offsetHeight - 4;
    menu.style.left = `${Math.max(0, Math.min(left, maxLeft))}px`;
    menu.style.top = `${Math.max(0, Math.min(top, maxTop))}px`;
    this.menu = menu;
    if (this.byKey) (items[choices.indexOf(current)] ?? items[0])?.focus();
    doc.addEventListener("mousedown", this.onOutside, true);
    doc.addEventListener("keydown", this.onKey, true);
    this.view.scrollDOM.addEventListener("scroll", this.onScroll);
  }

  private readonly onOutside = (event: Event) => {
    const target = event.target as Element | null;
    if (this.menu?.contains(target)) return;
    // The button closes its own menu.
    if (target?.closest?.(".sg-wrap")) return;
    this.close(false);
  };

  private readonly onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" && event.key !== "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    this.close(true);
  };

  private readonly onScroll = () => this.close(false);

  private removeMenu() {
    if (!this.menu) return;
    this.menu.remove();
    this.menu = null;
    const doc = this.view.dom.ownerDocument;
    doc.removeEventListener("mousedown", this.onOutside, true);
    doc.removeEventListener("keydown", this.onKey, true);
    this.view.scrollDOM.removeEventListener("scroll", this.onScroll);
  }

  destroy() {
    this.removeMenu();
    this.view.contentDOM.removeEventListener("mousemove", this.onMove);
    this.view.contentDOM.removeEventListener("mouseleave", this.onLeave);
  }
}

const control = ViewPlugin.fromClass(WrapControl, {
  decorations: (plugin) => plugin.decorations,
});

/**
 * A control at the top right of a fenced block of code, shown while the cursor is in the block or
 * the pointer is over it, that sets the block's `wrap=` word. The file is the only place a block's
 * layout is kept, so choosing one edits the block's opening fence.
 */
export function wrapControl(): Extension {
  return control;
}
