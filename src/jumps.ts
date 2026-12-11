import {
  type ChangeDesc,
  type EditorSelection,
  type EditorState,
  StateEffect,
  StateField,
  type Transaction,
} from "@codemirror/state";
import { type Command, EditorView } from "@codemirror/view";

/**
 * How many lines a click or a match found has to move the cursor to count as a jump, as in VS
 * Code's text editor.
 */
const jumpLines = 10;

/** How many places each direction of the history keeps. */
const limit = 50;

/**
 * Where the cursor was before a jump, whether the jump was by a page, and whether it carries on
 * from where the last jump by a page left the cursor.
 */
interface Jump {
  from: EditorSelection;
  page: boolean;
  continues: boolean;
}

interface Jumps {
  back: readonly EditorSelection[];
  forward: readonly EditorSelection[];
  /** Where the last jump by a page left the cursor, so that a run of them is one jump. */
  pageEnd: EditorSelection | null;
}

/** Records a jump from `from`, in the transaction's start state. */
const recordJump = StateEffect.define<Jump>({
  map: (jump, changes) => ({ ...jump, from: jump.from.map(changes) }),
});

/** Goes back or forward, replacing the history with the one after the move. */
const travel = StateEffect.define<Jumps>();

function mapAll(
  selections: readonly EditorSelection[],
  changes: ChangeDesc,
): EditorSelection[] {
  return selections.map((selection) => selection.map(changes));
}

function push(
  stack: readonly EditorSelection[],
  selection: EditorSelection,
): EditorSelection[] {
  return [...stack, selection].slice(-limit);
}

/**
 * Whether a transaction that didn't say it jumps moved the cursor far enough to count as one: a
 * click that leaves a single cursor, or going to a match found, that moves it `jumpLines` or more.
 */
function farMove(tr: Transaction): boolean {
  if (!tr.selection) return false;
  const pointer = tr.isUserEvent("select.pointer") && tr.selection.main.empty;
  if (!pointer && !tr.isUserEvent("select.search")) return false;
  const before = tr.startState.doc.lineAt(tr.startState.selection.main.head);
  const after = tr.newDoc.lineAt(tr.selection.main.head);
  return Math.abs(after.number - before.number) >= jumpLines;
}

const jumps = StateField.define<Jumps>({
  create: () => ({ back: [], forward: [], pageEnd: null }),
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(travel)) return effect.value;
    }
    let { back, forward, pageEnd } = value;
    if (tr.docChanged) {
      back = mapAll(back, tr.changes);
      forward = mapAll(forward, tr.changes);
      pageEnd = pageEnd?.map(tr.changes) ?? null;
    }
    const jump = tr.effects.find((effect) => effect.is(recordJump))?.value as
      Jump | undefined;
    if (jump) {
      if (!jump.continues) {
        back = push(back, jump.from.map(tr.changes));
        forward = [];
      }
      pageEnd = jump.page ? tr.state.selection : null;
    } else if (farMove(tr)) {
      back = push(back, tr.startState.selection.map(tr.changes));
      forward = [];
      pageEnd = null;
    }
    return { back, forward, pageEnd };
  },
});

/**
 * The effect that makes a transaction a jump, for a transaction that moves the cursor somewhere
 * else in the document, such as to a heading or a change. `state` is the state it starts from.
 */
export function jumpFrom(state: EditorState): StateEffect<Jump> {
  return recordJump.of({
    from: state.selection,
    page: false,
    continues: false,
  });
}

/**
 * A command that runs `command` and, if it moved the selection, records the move as a jump. A
 * run of jumps by a page records one jump, from where the first started.
 */
export function jumping(command: Command, page = false): Command {
  return (view) => {
    const from = view.state.selection;
    // Paging on from where the last page left the cursor carries on the same jump.
    const pageEnd = view.state.field(jumps, false)?.pageEnd;
    const continues = page && pageEnd?.main.head === from.main.head;
    if (!command(view)) return false;
    if (!view.state.selection.eq(from))
      view.dispatch({ effects: recordJump.of({ from, page, continues }) });
    return true;
  };
}

/** Goes to the last place in `direction` that is on a different line from the cursor. */
function go(view: EditorView, direction: "back" | "forward"): boolean {
  const value = view.state.field(jumps, false);
  if (!value) return false;
  const { doc, selection } = view.state;
  const line = doc.lineAt(selection.main.head).number;
  const from = [...value[direction]];
  let target: EditorSelection | undefined;
  while (from.length) {
    const next = from.pop() as EditorSelection;
    if (doc.lineAt(next.main.head).number !== line) {
      target = next;
      break;
    }
  }
  if (!target) return false;
  const next: Jumps =
    direction === "back"
      ? { back: from, forward: push(value.forward, selection), pageEnd: null }
      : { back: push(value.back, selection), forward: from, pageEnd: null };
  view.dispatch({
    selection: target,
    effects: [
      travel.of(next),
      EditorView.scrollIntoView(target.main.head, { y: "center" }),
    ],
    userEvent: "select",
  });
  return true;
}

/** Goes back to where the cursor was before the last jump. Returns false if there is nowhere to go. */
export function goBack(view: EditorView): boolean {
  return go(view, "back");
}

/** Goes forward to where the cursor was before going back. Returns false if there is nowhere to go. */
export function goForward(view: EditorView): boolean {
  return go(view, "forward");
}

/** The history of the cursor's jumps, which `goBack` and `goForward` move through. */
export function jumpHistory() {
  return jumps;
}
