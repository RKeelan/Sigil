import {
  type EditorState,
  type Extension,
  Facet,
  StateField,
} from "@codemirror/state";
import {
  EditorView,
  GutterMarker,
  gutter,
  highlightActiveLineGutter,
  ViewPlugin,
  type WidgetType,
} from "@codemirror/view";

/**
 * Supplies line numbers from a base document when a diff is shown: a key whose identity changes
 * whenever the mapping changes, the base's line count, the 1-based base line number for a 1-based
 * document line (or null when added), and the 1-based base line numbers for a block widget (or
 * null when it has none).
 */
export interface BaseLineNumbers {
  readonly key: unknown;
  readonly lines: number;
  lineNumber(docLine: number): number | null;
  widgetNumbers(widget: WidgetType): readonly number[] | null;
}

/**
 * Provides base-document line numbers when changes are shown, or null when there are no
 * differences to display.
 */
export const baseLineNumbers =
  Facet.define<(state: EditorState) => BaseLineNumbers | null>();

function provideBase(state: EditorState): BaseLineNumbers | null {
  for (const provide of state.facet(baseLineNumbers)) {
    const info = provide(state);
    if (info) return info;
  }
  return null;
}

/**
 * The base-document line numbers for the state, asked of the providers once per transaction
 * rather than once per line the gutter draws.
 */
const activeBase = StateField.define<BaseLineNumbers | null>({
  create: provideBase,
  update: (_value, tr) => provideBase(tr.state),
});

class NumberMarker extends GutterMarker {
  constructor(readonly text: string) {
    super();
  }

  override eq(other: NumberMarker) {
    return this.text === other.text;
  }

  override toDOM(view: EditorView) {
    const dom = view.dom.ownerDocument.createElement("span");
    dom.className = "sg-number";
    dom.textContent = this.text;
    return dom;
  }
}

class BaseNumberMarker extends GutterMarker {
  constructor(
    readonly text: string,
    readonly docLine: number | null,
  ) {
    super();
  }

  override eq(other: BaseNumberMarker) {
    return this.text === other.text && this.docLine === other.docLine;
  }

  override toDOM(view: EditorView) {
    const dom = view.dom.ownerDocument.createElement("span");
    dom.className = "sg-base-number";
    dom.textContent = this.text;
    if (this.docLine !== null) dom.dataset.docLine = String(this.docLine);
    return dom;
  }
}

class RemovedNumbersMarker extends GutterMarker {
  constructor(readonly numbers: readonly number[]) {
    super();
  }

  override eq(other: RemovedNumbersMarker) {
    return (
      this.numbers.length === other.numbers.length &&
      this.numbers.every((num, index) => num === other.numbers[index])
    );
  }

  override toDOM(view: EditorView) {
    const doc = view.dom.ownerDocument;
    const dom = doc.createElement("span");
    dom.className = "sg-removed-numbers";
    for (const num of this.numbers) {
      const span = dom.appendChild(doc.createElement("span"));
      span.className = "sg-removed-number";
      span.textContent = String(num);
    }
    return dom;
  }
}

/**
 * How many digits the gutter has room for: at least three, and as many as the longest line
 * number the document has had, so that the gutter widens when it must and never narrows.
 */
const digits = StateField.define<number>({
  create: (state) => Math.max(3, String(state.doc.lines).length),
  update: (value, tr) => Math.max(value, String(tr.state.doc.lines).length),
});

/**
 * How many digits the base-document gutter has room for while differences are shown, or 0 when
 * there are no differences and the column is hidden.
 */
const baseDigits = StateField.define<number>({
  create: (state) => {
    const base = state.field(activeBase);
    return base ? Math.max(3, String(base.lines).length) : 0;
  },
  update(value, tr) {
    const base = tr.state.field(activeBase);
    if (!base) return 0;
    return Math.max(value, 3, String(base.lines).length);
  },
});

interface Span {
  top: number;
  bottom: number;
}

const middle = (span: Span) => (span.top + span.bottom) / 2;

/** Whether two boxes are on the same row: the middle of one lies within the other. */
const sameRow = (a: Span, b: Span) =>
  (middle(a) >= b.top && middle(a) <= b.bottom) ||
  (middle(b) >= a.top && middle(b) <= a.bottom);

/**
 * The vertical extent of what is drawn on a line's first row: its text, images and rules. Text
 * counts by the height of its font, not its leading, as the number's own text does. Returns
 * null for a line with nothing drawn on it.
 */
export function firstRow(line: HTMLElement): Span | null {
  const doc = line.ownerDocument;
  const boxes: Span[] = [];
  // 0x5 shows elements and text.
  const walker = doc.createTreeWalker(line, 0x5);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === 3) {
      const range = doc.createRange();
      range.selectNodeContents(node);
      boxes.push(...(range.getClientRects?.() ?? []));
    } else if ((node as Element).matches(".sg-image, .sg-rule")) {
      boxes.push((node as Element).getBoundingClientRect());
    }
  }
  const drawn = boxes.filter((box) => box.bottom > box.top);
  const first = drawn[0];
  if (!first) return null;
  const row = drawn.filter((box) => sameRow(box, first));
  return {
    top: Math.min(...row.map((box) => box.top)),
    bottom: Math.max(...row.map((box) => box.bottom)),
  };
}

/**
 * Moves each line's number to the middle of the line's first row. A heading or an image makes
 * its row taller than the gutter's, and only the page knows by how much. A wrapped line keeps
 * its number on its first row, beside the text it starts with.
 */
const centre = ViewPlugin.fromClass(
  class {
    constructor(readonly view: EditorView) {
      this.schedule();
    }

    update() {
      this.schedule();
    }

    schedule() {
      this.view.requestMeasure({
        key: this,
        read: (view) => this.read(view),
        write: (moves) => {
          for (const [number, offset] of moves)
            number.style.top = offset ? `${offset}px` : "";
        },
      });
    }

    read(view: EditorView): [HTMLElement, number][] {
      const lines = new Map<number, HTMLElement>();
      for (const line of view.contentDOM.querySelectorAll<HTMLElement>(
        ":scope > .cm-line",
      )) {
        const at = view.posAtDOM(line, 0);
        lines.set(view.state.doc.lineAt(at).number, line);
      }
      const moves: [HTMLElement, number][] = [];
      const align = (
        number: HTMLElement,
        line: HTMLElement | undefined,
        fallbackBox: boolean,
      ) => {
        const row =
          (line && firstRow(line)) ||
          (fallbackBox && line ? line.getBoundingClientRect() : null);
        const current = Number.parseFloat(number.style.top) || 0;
        let offset = 0;
        if (row && row.bottom > row.top) {
          // Where the number would be unmoved, less where it is now, gives how far to move it.
          const box = number.getBoundingClientRect();
          offset = Math.round((middle(row) - middle(box) + current) * 2) / 2;
        }
        if (offset !== current) moves.push([number, offset]);
      };
      for (const number of view.dom.querySelectorAll<HTMLElement>(
        ".sg-numbers .sg-number",
      ))
        align(number, lines.get(Number(number.textContent)), false);
      for (const number of view.dom.querySelectorAll<HTMLElement>(
        ".sg-base-numbers .sg-base-number[data-doc-line]",
      ))
        align(number, lines.get(Number(number.dataset.docLine)), false);
      const removed = new Map<number, HTMLElement>();
      for (const line of view.contentDOM.querySelectorAll<HTMLElement>(
        ".sg-removed .sg-line[data-line]",
      ))
        removed.set(Number(line.dataset.line), line);
      for (const number of view.dom.querySelectorAll<HTMLElement>(
        ".sg-base-numbers .sg-removed-number",
      ))
        align(number, removed.get(Number(number.textContent)), true);
      return moves;
    }
  },
);

const diffNumbersClass = EditorView.editorAttributes.of((view) =>
  view.state.field(baseDigits) > 0 ? { class: "sg-diff-numbers" } : null,
);

/**
 * A gutter that numbers source lines. A wrapped line is numbered once, on its first row, which
 * CodeMirror's own line-number gutter has no way to arrange, and each number is centred on that
 * row, however tall the row is. When differences are shown, a second column on the left holds the
 * base document's line numbers.
 */
export function lineNumbers(): Extension {
  return [
    activeBase,
    digits,
    baseDigits,
    diffNumbersClass,
    gutter({
      class: "sg-base-numbers",
      lineMarker(view, line) {
        const base = view.state.field(activeBase);
        if (!base) return null;
        const docLine = view.state.doc.lineAt(line.from).number;
        const baseLine = base.lineNumber(docLine);
        return baseLine === null
          ? null
          : new BaseNumberMarker(String(baseLine), docLine);
      },
      lineMarkerChange(update) {
        return (
          update.startState.field(activeBase)?.key !==
          update.state.field(activeBase)?.key
        );
      },
      widgetMarker(view, widget) {
        const numbers = view.state.field(activeBase)?.widgetNumbers(widget);
        return numbers?.length ? new RemovedNumbersMarker(numbers) : null;
      },
      initialSpacer: (view) =>
        new BaseNumberMarker("0".repeat(view.state.field(baseDigits)), null),
      updateSpacer: (spacer, update) =>
        update.startState.field(baseDigits) === update.state.field(baseDigits)
          ? spacer
          : new BaseNumberMarker(
              "0".repeat(update.state.field(baseDigits)),
              null,
            ),
    }),
    gutter({
      class: "sg-numbers",
      lineMarker(view, line) {
        return new NumberMarker(
          String(view.state.doc.lineAt(line.from).number),
        );
      },
      initialSpacer: (view) =>
        new NumberMarker("0".repeat(view.state.field(digits))),
      updateSpacer: (spacer, update) =>
        update.startState.field(digits) === update.state.field(digits)
          ? spacer
          : new NumberMarker("0".repeat(update.state.field(digits))),
    }),
    highlightActiveLineGutter(),
    centre,
  ];
}
