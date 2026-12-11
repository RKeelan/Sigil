import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import {
  type EditorState,
  type Extension,
  Facet,
  Prec,
} from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import type { SyntaxNode, Tree } from "@lezer/common";
import { jumpFrom } from "../jumps.ts";
import { setPointer } from "./reveal.ts";

/** Whether the page runs on an Apple platform, where Cmd stands in for Ctrl. */
const mac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/.test(navigator.platform);

const modifier = mac ? "Cmd" : "Ctrl";

/** The hint a link's tooltip gives where Ctrl+click follows it. */
export const followHint = `${modifier}+click to follow link`;

/** The hint a link's tooltip gives where a plain click follows it. */
export const clickHint = `Click to follow link, ${modifier}+click to edit`;

/**
 * Whether a plain click follows a link, and Ctrl+click places the cursor in it. Otherwise
 * Ctrl+click follows a link and a plain click places the cursor.
 */
export const clickFollows = Facet.define<boolean, boolean>({
  combine: (values) => values[0] ?? false,
});

/** Whether a mouse or key event has the modifier that follows a link held. */
function following(event: MouseEvent | KeyboardEvent): boolean {
  return mac ? event.metaKey : event.ctrlKey;
}

/** The text of a node, as a slice of the document. */
type Slice = (from: number, to: number) => string;

/** A link label as the document's references are matched by it: case and spacing don't count. */
export function normalLabel(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase().toUpperCase();
}

/** A link's destination as written, without angle brackets or backslash escapes. */
export function destination(url: string): string {
  const bare = /^<.*>$/s.test(url) ? url.slice(1, -1) : url;
  return bare.replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

/**
 * Where an autolink, or an address in the text, goes: an email address is a `mailto:` link, and
 * an address starting `www.` is an `http:` one, as GitHub links them.
 */
export function autolinkHref(url: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
  if (url.includes("@")) return `mailto:${url}`;
  return `http://${url}`;
}

/** The blocks that can hold other blocks, which a search for definitions or headings goes into. */
const containers =
  /^(Document|Blockquote|FencedQuote|BulletList|OrderedList|ListItem)$/;

const definitionCache = new WeakMap<Tree, Map<string, string>>();

/**
 * The destinations of the document's link reference definitions, by normalised label. Where two
 * definitions share a label, the first counts, as CommonMark has it.
 */
export function definitions(tree: Tree, slice: Slice): Map<string, string> {
  const cached = definitionCache.get(tree);
  if (cached) return cached;
  const found = new Map<string, string>();
  tree.iterate({
    enter(node) {
      if (node.name === "LinkReference") {
        const label = node.node.getChild("LinkLabel");
        const url = node.node.getChild("URL");
        if (label && url) {
          const key = normalLabel(slice(label.from + 1, label.to - 1));
          if (!found.has(key))
            found.set(key, destination(slice(url.from, url.to)));
        }
        return false;
      }
      return containers.test(node.name);
    },
  });
  definitionCache.set(tree, found);
  return found;
}

/**
 * Where a link goes: its destination, or the destination of the reference its label names. A
 * link whose label names no reference goes nowhere, and returns null.
 */
export function linkHref(
  link: SyntaxNode,
  tree: Tree,
  slice: Slice,
): string | null {
  const url = link.getChild("URL");
  if (url) return destination(slice(url.from, url.to));
  const marks = link.getChildren("LinkMark");
  const open = marks[0];
  const close = marks[1];
  const paren = marks[2];
  if (!open || !close) return null;
  // An inline link with an empty destination, `[text]()`, goes nowhere.
  if (paren && slice(paren.from, paren.to) === "(") return null;
  const label = link.getChild("LinkLabel");
  // A collapsed reference, `[text][]`, and a shortcut, `[text]`, are labelled by their text.
  const name =
    label && label.to - label.from > 2
      ? slice(label.from + 1, label.to - 1)
      : slice(open.to, close.from);
  return definitions(tree, slice).get(normalLabel(name)) ?? null;
}

/** The syntax that a heading's anchor leaves out. */
const unwritten =
  /^(HeaderMark|EmphasisMark|StrikethroughMark|CodeMark|LinkMark|LinkTitle|LinkLabel|NoteMark|HTMLTag)$/;

/** A heading's text as it reads, without its syntax. */
function headingText(node: SyntaxNode, slice: Slice): string {
  let text = "";
  let pos = node.from;
  for (let child = node.firstChild; child; child = child.nextSibling) {
    text += slice(pos, child.from);
    const parent = child.parent?.name;
    if (child.name === "Escape") text += slice(child.from + 1, child.to);
    else if (
      !unwritten.test(child.name) &&
      !(child.name === "URL" && (parent === "Link" || parent === "Image"))
    )
      text += headingText(child, slice);
    pos = child.to;
  }
  return text + slice(pos, node.to);
}

/**
 * The anchor of a heading with some text, as GitHub makes it: in lower case, with punctuation
 * taken out and each space made a hyphen.
 */
export function slug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

/**
 * The start of the heading an `#anchor` link names, or null if no heading has that anchor. A
 * heading whose anchor an earlier heading has is given a number, `-1` for the second, as GitHub
 * does.
 */
export function anchorTarget(
  state: EditorState,
  anchor: string,
): number | null {
  let wanted: string;
  try {
    wanted = decodeURIComponent(anchor).toLowerCase();
  } catch {
    wanted = anchor.toLowerCase();
  }
  const tree =
    ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);
  const slice: Slice = (from, to) => state.sliceDoc(from, to);
  const seen = new Map<string, number>();
  let target: number | null = null;
  tree.iterate({
    enter(node) {
      if (target !== null) return false;
      if (/^(ATX|Setext)Heading\d$/.test(node.name)) {
        const base = slug(headingText(node.node, slice));
        const count = seen.get(base) ?? 0;
        seen.set(base, count + 1);
        if ((count ? `${base}-${count}` : base) === wanted) target = node.from;
        return false;
      }
      return containers.test(node.name);
    },
  });
  return target;
}

/** Follows an `#anchor` link: puts the cursor on the heading it names, and scrolls to it. */
function goToAnchor(view: EditorView, anchor: string) {
  const target = anchorTarget(view.state, anchor);
  if (target === null) return;
  view.dispatch({
    selection: { anchor: target },
    effects: [
      jumpFrom(view.state),
      EditorView.scrollIntoView(target, { y: "start", yMargin: 24 }),
    ],
  });
  view.focus();
}

/**
 * Opens a link in a new tab, as a plain web page would, resolving a relative link against the
 * page's address. Only web and email links are opened, so that a document can't run a
 * `javascript:` link.
 */
export function openInBrowser(href: string, window: Window) {
  let url: URL;
  try {
    url = new URL(href, window.document.baseURI);
  } catch {
    return;
  }
  if (!/^(https?|mailto):$/.test(url.protocol)) return;
  window.open(url.href, "_blank", "noopener,noreferrer");
}

/** Shows a pointer over links while the modifier that follows them is held. */
const pointerOverLinks = ViewPlugin.define((view) => {
  const doc = view.dom.ownerDocument;
  const win = doc.defaultView;
  const set = (held: boolean) =>
    view.scrollDOM.classList.toggle("sg-follow", held);
  const key = (event: KeyboardEvent) => set(following(event));
  const move = (event: MouseEvent) => set(following(event));
  const blur = () => set(false);
  doc.addEventListener("keydown", key, true);
  doc.addEventListener("keyup", key, true);
  view.dom.addEventListener("mousemove", move);
  win?.addEventListener("blur", blur);
  return {
    destroy() {
      doc.removeEventListener("keydown", key, true);
      doc.removeEventListener("keyup", key, true);
      view.dom.removeEventListener("mousemove", move);
      win?.removeEventListener("blur", blur);
    },
  };
});

/** Whether a mouse event is a click with no modifier held. */
function plain(event: MouseEvent): boolean {
  return !(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey);
}

/** Whether a mouse event is a click with the modifier that follows a link, and no other, held. */
function modified(event: MouseEvent): boolean {
  return following(event) && !event.shiftKey && !event.altKey;
}

/**
 * Puts a single cursor where a link was clicked, as a plain click on text would, rather than
 * adding a cursor as CodeMirror's Ctrl+click does. A link in a rendered table row is left to the
 * row, which puts the cursor in the cell.
 */
function placeCursor(view: EditorView, event: MouseEvent, link: HTMLElement) {
  if (link.closest(".sg-row")) return false;
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
  if (pos === null) return false;
  event.preventDefault();
  // The reveal waits for the button to come up, as it does after a plain click.
  view.dispatch({ selection: { anchor: pos }, effects: setPointer.of(true) });
  view.focus();
  return true;
}

/** Whether a mouse event is over a link's source: its text, its syntax or its destination. */
function inLink(view: EditorView, event: MouseEvent): boolean {
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
  if (pos === null) return false;
  for (
    let node: SyntaxNode | null = syntaxTree(view.state).resolveInner(pos, 1);
    node;
    node = node.parent
  )
    if (/^(Link|Autolink|LinkReference)$/.test(node.name)) return true;
  return false;
}

/**
 * Follows a link on a click. Where a plain click follows links (see `clickFollows`), Ctrl+click,
 * or Cmd+click on a Mac, places the cursor in one; elsewhere, Ctrl+click follows a link and a
 * plain click places the cursor. What is a link depends on whether the link's syntax is shown
 * (see `link` in pieces.ts): its text while the syntax is hidden, its destination once it is
 * shown, and an address in the text or a definition's address always. An `#anchor` link
 * goes to its heading in the document; any other link is given to `open`, as written, for the
 * host to resolve and open.
 */
export function followLinks(open: (href: string) => void): Extension {
  return [
    pointerOverLinks,
    Prec.high(
      EditorView.domEventHandlers({
        mousedown(event, view) {
          if (event.button !== 0) return false;
          const target = event.target as HTMLElement;
          const link = target.closest?.<HTMLElement>(".sg-link[data-href]");
          if (!link || !view.dom.contains(link)) {
            // Where a click follows links, Ctrl+click anywhere in one, such as on the text of a
            // link whose syntax is shown, places a single cursor there, as it does on the link.
            if (
              view.state.facet(clickFollows) &&
              modified(event) &&
              view.contentDOM.contains(target) &&
              inLink(view, event)
            )
              return placeCursor(view, event, target);
            return false;
          }
          const byClick = link.dataset.click !== undefined;
          // Where a click follows links, Ctrl+click edits them; elsewhere a plain click does,
          // which is CodeMirror's to handle.
          if (byClick && modified(event)) return placeCursor(view, event, link);
          if (!(byClick ? plain(event) : modified(event))) return false;
          event.preventDefault();
          const href = link.dataset.href ?? "";
          if (href.startsWith("#")) goToAnchor(view, href.slice(1));
          else open(href);
          return true;
        },
      }),
    ),
  ];
}
