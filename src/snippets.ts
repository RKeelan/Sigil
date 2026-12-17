import { isolateHistory } from "@codemirror/commands";
import {
  type EditorState,
  type Extension,
  Facet,
  Prec,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  type Command,
  type EditorView,
  keymap,
  showTooltip,
  type Tooltip,
} from "@codemirror/view";

/**
 * A snippet: text offered in place of a trigger typed before the cursor. In the text,
 * `{{cursor}}` marks where the cursor goes and `{{date}}` is replaced by today's date.
 */
export interface Snippet {
  trigger: string;
  text: string;
  /** Offer the snippet only when the trigger is the first thing on its line. */
  lineStart?: boolean;
}

export interface SnippetConfig {
  snippets: readonly Snippet[];
  /** The clock `{{date}}` reads. */
  now: () => Date;
}

const config = Facet.define<SnippetConfig, SnippetConfig>({
  combine: (values) => values[0] ?? { snippets: [], now: () => new Date() },
});

/** A snippet offered at the cursor, which replaces its trigger, from `from` to `to`. */
interface Offer {
  snippet: Snippet;
  from: number;
  to: number;
}

const dismiss = StateEffect.define<null>();

/**
 * The snippets whose triggers end at the cursor, the longest trigger first, and in the order of
 * `snippets` among triggers of a length. A trigger matches whatever its case, since a keyboard may
 * change the case of a letter, and follows the start of its line or any character but a letter, a
 * digit or `_`, so that a trigger at the end of a word isn't offered. A snippet limited to the
 * start of a line is offered only where nothing but indentation comes before its trigger.
 */
export function snippetsAt(
  state: EditorState,
  snippets: readonly Snippet[],
): Offer[] {
  const { main } = state.selection;
  if (!main.empty || state.selection.ranges.length > 1) return [];
  const line = state.doc.lineAt(main.head);
  const before = line.text.slice(0, main.head - line.from);
  const offers: Offer[] = [];
  for (const snippet of snippets) {
    const { trigger } = snippet;
    const start = before.length - trigger.length;
    if (!trigger || start < 0) continue;
    if (before.slice(start).toLowerCase() !== trigger.toLowerCase()) continue;
    const lead = before.slice(0, start);
    if (snippet.lineStart ? lead.trim() !== "" : /[\p{L}\p{N}_]$/u.test(lead))
      continue;
    offers.push({ snippet, from: main.head - trigger.length, to: main.head });
  }
  // A stable sort, so that the list's order holds among triggers of a length.
  return offers.sort(
    (a, b) => b.snippet.trigger.length - a.snippet.trigger.length,
  );
}

/**
 * The snippets on offer. They are offered when a trigger is typed, or when undoing a snippet gives
 * its trigger back, and until the cursor moves.
 */
const offer = StateField.define<readonly Offer[]>({
  create: () => [],
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(dismiss)) return [];
    if (
      tr.docChanged &&
      (tr.isUserEvent("input.type") || tr.isUserEvent("undo"))
    )
      return snippetsAt(tr.state, tr.state.facet(config).snippets);
    if (tr.docChanged || tr.selection) return [];
    return value;
  },
  provide: (field) =>
    showTooltip.from(field, (value) => (value.length ? tooltip(value) : null)),
});

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** A snippet's text with the date filled in, and where the cursor goes in it. */
export function expand(
  snippet: Snippet,
  now: Date,
): { text: string; cursor: number } {
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const filled = snippet.text.replaceAll("{{date}}", date);
  const cursor = filled.indexOf("{{cursor}}");
  const text = filled.replaceAll("{{cursor}}", "");
  return { text, cursor: cursor < 0 ? text.length : cursor };
}

/** The longest a label gets, in characters. */
const labelLength = 40;

/**
 * What the offer shows for a snippet's text: its first line that isn't blank, so that a text that
 * starts with a line break still shows something, cut short at 40 characters.
 */
export function label(text: string): string {
  const line =
    text.split("\n").find((l) => l.trim() !== "") ??
    text.replaceAll("\n", " ⏎ ");
  const chars = [...line];
  if (chars.length <= labelLength) return line;
  return `${chars.slice(0, labelLength - 1).join("")}…`;
}

/**
 * Puts an offered snippet in place of its trigger, as an undo step of its own, so that undo gives
 * the trigger back and what is typed next isn't undone with it.
 */
function take(view: EditorView, value: Offer) {
  const { text, cursor } = expand(
    value.snippet,
    view.state.facet(config).now(),
  );
  view.dispatch({
    changes: {
      from: value.from,
      to: value.to,
      insert: view.state.toText(text),
    },
    selection: { anchor: value.from + cursor },
    scrollIntoView: true,
    userEvent: "input.complete",
    annotations: isolateHistory.of("full"),
  });
}

/** Takes the first snippet on offer, whose trigger is the longest. */
const accept: Command = (view) => {
  const first = view.state.field(offer, false)?.[0];
  if (!first) return false;
  take(view, first);
  return true;
};

const cancel: Command = (view) => {
  if (!view.state.field(offer, false)?.length) return false;
  view.dispatch({ effects: dismiss.of(null) });
  return true;
};

function tooltip(offers: readonly Offer[]): Tooltip {
  const first = offers[0] as Offer;
  return {
    pos: first.from,
    end: first.to,
    above: false,
    create(view: EditorView) {
      const doc = view.dom.ownerDocument;
      const now = view.state.facet(config).now();
      const dom = doc.createElement("div");
      dom.className = "sg-snippets";
      offers.forEach((value, i) => {
        const item = dom.appendChild(doc.createElement("div"));
        item.className = "sg-snippet";
        const text = item.appendChild(doc.createElement("span"));
        text.className = "sg-snippet-text";
        text.textContent = label(expand(value.snippet, now).text);
        if (i === 0) {
          const key = item.appendChild(doc.createElement("span"));
          key.className = "sg-snippet-key";
          key.textContent = "Tab";
        }
        item.addEventListener("mousedown", (event) => {
          event.preventDefault();
          take(view, value);
        });
      });
      return { dom };
    },
  };
}

/**
 * Offers snippets as their triggers are typed. Tab or Enter takes the first offer, a click takes
 * any, and Escape turns them down until the text changes again.
 */
export function snippets(value: SnippetConfig): Extension {
  return [
    config.of(value),
    offer,
    Prec.highest(
      keymap.of([
        { key: "Tab", run: accept },
        { key: "Enter", run: accept },
        { key: "Escape", run: cancel },
      ]),
    ),
  ];
}
