import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { minimapShownClass, minimapWidth } from "./minimap.ts";
import { QUOTE, TASK, TASK_GAP } from "./render/pieces.ts";

export type Palette = "light" | "dark";

/** The font Markdown is set in. */
export const serif =
  '"Source Serif 4 Variable", "Source Serif 4", "Source Serif Pro", Georgia, serif';

/** The font of code spans and fences. */
export const mono =
  '"IBM Plex Mono", ui-monospace, "Cascadia Mono", Consolas, Menlo, monospace';

/** The size of headings, by level, relative to the text. */
const headings = [1.9, 1.5, 1.25, 1.1, 1, 1];
const headingLeading = 1.25;
const headingWeight = "650";

// The component's colours are its own. Nothing here is taken from the page it is on.
const palettes: Record<Palette, Record<string, string>> = {
  light: {
    "--sg-bg": "#f2ebdc",
    "--sg-fg": "#2a201b",
    "--sg-heading": "#004674",
    "--sg-muted": "#6b5d52",
    "--sg-faint": "#7a6d61",
    "--sg-rule": "#dcd0bb",
    "--sg-code-bg": "#e9e0cc",
    "--sg-note": "#e8cf9c",
    "--sg-link": "#255a8a",
    "--sg-selection": "#c8d1e0",
    "--sg-match": "#dcc6e3",
    "--sg-match-mark": "#a466bf",
    "--sg-current-match-mark": "#d9730d",
    "--sg-misspelt": "#c8372d",
    "--sg-error": "#c8372d",
    "--sg-surface": "#f9f5ec",
    "--sg-added": "#d1e4ce",
    "--sg-added-text": "#a6d4a1",
    "--sg-added-bar": "#3a9d46",
    "--sg-removed": "#ecd6d3",
    "--sg-removed-text": "#e4aba6",
    "--sg-removed-bar": "#cf4338",
    "--sg-tok-keyword": "#8b3a74",
    "--sg-tok-literal": "#9d4b15",
    "--sg-tok-string": "#3c6e27",
    "--sg-tok-function": "#7a5410",
    "--sg-tok-type": "#106a6a",
    "--sg-tok-property": "#2a5a9a",
    "--sg-tok-deleted": "#b2352b",
  },
  dark: {
    "--sg-bg": "#1f1f1f",
    "--sg-fg": "#e4d5be",
    "--sg-heading": "#d1ab76",
    "--sg-muted": "#a6a6a6",
    "--sg-faint": "#6e6e6e",
    "--sg-rule": "#3d3d3d",
    "--sg-code-bg": "#2b2b2b",
    "--sg-note": "#5a4a1c",
    "--sg-link": "#d1ab76",
    "--sg-selection": "#645745",
    "--sg-match": "#4b3858",
    "--sg-match-mark": "#a27fbd",
    "--sg-current-match-mark": "#f28c28",
    "--sg-misspelt": "#ee6b5f",
    "--sg-error": "#ee6b5f",
    "--sg-surface": "#2b2b2b",
    "--sg-added": "#213825",
    "--sg-added-text": "#315f38",
    "--sg-added-bar": "#4fae5a",
    "--sg-removed": "#422422",
    "--sg-removed-text": "#72312d",
    "--sg-removed-bar": "#d9574b",
    "--sg-tok-keyword": "#d197c4",
    "--sg-tok-literal": "#e3a274",
    "--sg-tok-string": "#a5c98a",
    "--sg-tok-function": "#d8bd7a",
    "--sg-tok-type": "#77c2bd",
    "--sg-tok-property": "#8db4e6",
    "--sg-tok-deleted": "#e8877d",
  },
};

/**
 * A colour of a palette, by its custom property's name without the `--sg-` prefix, for what
 * can't take a custom property, such as a diagram whose colours are worked out from others.
 */
export function colour(palette: Palette, name: string): string {
  const value = palettes[palette][`--sg-${name}`];
  if (!value) throw new Error(`The ${palette} palette has no colour ${name}.`);
  return value;
}

const rule = "var(--sg-rule)";

/** The margin rule: two 1px lines, 2px apart, down the inner edge of the gutter. */
const marginRule = `linear-gradient(to right, ${rule} 0 1px, transparent 1px 3px, ${rule} 3px 4px)`;

const headingRules: Record<string, Record<string, string>> = {};
headings.forEach((size, i) => {
  headingRules[`.sg-h${i + 1}`] = { fontSize: `${size}em` };
});

const styles = EditorView.theme({
  "&": {
    color: "var(--sg-fg)",
    backgroundColor: "var(--sg-bg)",
    "--sg-pad": "1.1em",
  },
  "&.sg-light": palettes.light,
  "&.sg-dark": palettes.dark,
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: serif,
    lineHeight: "1.55",
    overflowX: "hidden",
  },
  ".cm-content": {
    padding: "1em 0 2em",
    caretColor: "var(--sg-fg)",
    tabSize: "4",
    fontVariantNumeric: "lining-nums",
  },
  ".cm-line, .sg-line": {
    padding: "0 1.4em 0 var(--sg-pad)",
    position: "relative",
  },
  ".sg-line": {
    whiteSpace: "break-spaces",
    wordBreak: "break-word",
    overflowWrap: "anywhere",
    tabSize: "4",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeft: "1.5px solid var(--sg-fg)",
  },
  ".cm-selectionBackground": { backgroundColor: "var(--sg-selection)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
    backgroundColor: "var(--sg-selection)",
  },

  // The backgrounds of code blocks, code spans, notes, search matches and changes, drawn in a layer
  // below the selection (see render/backgrounds.ts). Additions are green and removals red, in either
  // view of the changes.
  ".sg-bg-code": { backgroundColor: "var(--sg-code-bg)" },
  ".sg-bg-code-span": { borderRadius: "3px" },
  ".sg-bg-note": { backgroundColor: "var(--sg-note)" },
  ".sg-bg-match": { backgroundColor: "var(--sg-match)" },
  ".sg-bg-added": { backgroundColor: "var(--sg-added)" },
  ".sg-bg-removed": { backgroundColor: "var(--sg-removed)" },
  ".sg-bg-added-text": { backgroundColor: "var(--sg-added-text)" },
  ".sg-bg-removed-text": { backgroundColor: "var(--sg-removed-text)" },

  // The gutter.
  ".cm-gutters": {
    backgroundColor: "var(--sg-bg)",
    color: "var(--sg-faint)",
    border: "none",
  },
  ".cm-gutters.cm-gutters-before": {
    paddingRight: "4px",
    backgroundImage: marginRule,
    backgroundSize: "4px 100%",
    backgroundPosition: "right top",
    backgroundRepeat: "no-repeat",
  },
  ".cm-gutter.sg-base-numbers": {
    display: "none !important",
    fontVariantNumeric: "tabular-nums lining-nums",
  },
  "&.sg-diff-numbers .cm-gutter.sg-base-numbers": {
    display: "flex !important",
  },
  ".sg-numbers": { fontVariantNumeric: "tabular-nums lining-nums" },
  // A number is moved to the middle of its line's first row, without moving anything else.
  ".sg-number, .sg-base-number": { position: "relative" },
  ".sg-base-numbers .cm-gutterElement": {
    padding: "0 0.35em 0 0.25em",
    textAlign: "right",
    boxSizing: "border-box",
    minWidth: "100%",
  },
  ".sg-numbers .cm-gutterElement": {
    padding: "0 0.75em 0 0.25em",
    textAlign: "right",
    boxSizing: "border-box",
    minWidth: "100%",
  },
  "&.sg-diff-numbers .sg-numbers .cm-gutterElement": { paddingLeft: "0.45em" },
  ".cm-activeLineGutter": { backgroundColor: "transparent" },
  "&.cm-focused .sg-numbers .cm-activeLineGutter, &.cm-focused .sg-base-numbers .cm-activeLineGutter":
    { color: "var(--sg-fg)" },

  // Inline formatting.
  ".sg-syntax": { color: "var(--sg-faint)" },
  ".sg-em": { fontStyle: "italic" },
  ".sg-strong": { fontWeight: headingWeight },
  ".sg-strike": { textDecoration: "line-through" },
  ".sg-mono, .sg-code, .sg-html": { fontFamily: mono, fontSize: "0.9em" },
  ".sg-code": { padding: "0.08em 0.25em" },
  ".sg-html, .sg-html-line": { color: "var(--sg-muted)" },
  ".sg-link": {
    color: "var(--sg-link)",
    textDecoration: "underline",
    textDecorationThickness: "1px",
    textUnderlineOffset: "0.16em",
  },
  // Where a click follows a link, or Ctrl+click does while Ctrl is held. Where a plain click
  // follows links, Ctrl+click edits them, so holding Ctrl shows the text cursor.
  ".sg-link[data-click], .sg-follow .sg-link[data-href]": { cursor: "pointer" },
  ".sg-follow .sg-link[data-click]": { cursor: "text" },
  ".sg-done": { color: "var(--sg-muted)" },
  ".sg-image": { maxWidth: "100%", verticalAlign: "bottom" },

  // Headings.
  ".sg-h": {
    color: "var(--sg-heading)",
    fontWeight: headingWeight,
    lineHeight: String(headingLeading),
  },
  ".sg-h6": { color: "var(--sg-muted)" },
  ...headingRules,
  ".sg-rule": {
    display: "inline-block",
    width: "100%",
    height: "0",
    borderTop: `1px solid ${rule}`,
    verticalAlign: "middle",
  },

  // What comes before a line's content: quote bars, indentation and list markers.
  ".sg-box": {
    display: "inline-block",
    textIndent: "0",
    whiteSpace: "pre",
  },
  ".sg-quote": { width: `${QUOTE}em` },
  ".sg-quote::before": {
    content: '""',
    position: "absolute",
    top: "0",
    bottom: "0",
    width: "3px",
    backgroundColor: rule,
  },
  // A quote's bar stays put while the code in it scrolls.
  ".sg-scroll-line .sg-quote::before": {
    transform: "translateX(var(--sg-scroll))",
  },
  ".sg-unseen": { color: "transparent" },
  ".sg-marker": {
    textAlign: "right",
    color: "var(--sg-muted)",
  },
  ".sg-flush": { textAlign: "left" },
  ".sg-ordered": { fontVariantNumeric: "tabular-nums lining-nums" },
  ".sg-task": {
    display: "inline-block",
    position: "relative",
    boxSizing: "border-box",
    width: `${TASK}em`,
    height: `${TASK}em`,
    marginRight: `${TASK_GAP}em`,
    verticalAlign: "-0.08em",
    border: "1.5px solid var(--sg-muted)",
    borderRadius: "2px",
    cursor: "pointer",
  },
  ".sg-task-checked": { backgroundColor: "var(--sg-muted)" },
  ".sg-task-checked::after": {
    content: '""',
    position: "absolute",
    left: "0.2em",
    top: "0.02em",
    width: "0.2em",
    height: "0.42em",
    border: "solid var(--sg-bg)",
    borderWidth: "0 0.12em 0.12em 0",
    transform: "rotate(45deg)",
  },

  // Code blocks and front matter.
  ".sg-code-info": { color: "var(--sg-muted)" },
  // The tokens of a fenced block's code, by role. A monospaced font is as wide in every weight
  // and slant, so the code's columns stay lined up.
  ".sg-tok-comment": { color: "var(--sg-muted)", fontStyle: "italic" },
  ".sg-tok-keyword": { color: "var(--sg-tok-keyword)" },
  ".sg-tok-literal": { color: "var(--sg-tok-literal)" },
  ".sg-tok-string, .sg-tok-inserted": { color: "var(--sg-tok-string)" },
  ".sg-tok-function": { color: "var(--sg-tok-function)" },
  ".sg-tok-type": { color: "var(--sg-tok-type)" },
  ".sg-tok-property": { color: "var(--sg-tok-property)" },
  ".sg-tok-deleted": { color: "var(--sg-tok-deleted)" },
  ".sg-tok-heading": {
    color: "var(--sg-tok-keyword)",
    fontWeight: headingWeight,
  },
  ".sg-tok-strong": { fontWeight: headingWeight },
  ".sg-tok-em": { fontStyle: "italic" },
  ".sg-tok-link": { color: "var(--sg-link)" },
  ".sg-front-matter": { color: "var(--sg-muted)" },
  ".sg-fold": {
    fontFamily: mono,
    fontSize: "0.8em",
    color: "var(--sg-muted)",
    border: `1px solid ${rule}`,
    borderRadius: "3px",
    padding: "0.1em 0.5em",
    cursor: "pointer",
  },
  ".sg-fold-open": { marginLeft: "1em" },
  // The layers drawn under and over the text, such as the selection, are as wide as the view and
  // cut off at its edge, so that what they draw past it, such as the cursor at the end of a line
  // scrolled out of view, doesn't make the view scroll sideways. Their width follows the view's
  // without being measured.
  ".cm-scroller > .cm-layer": { width: "100%", overflowX: "clip" },
  // A code block whose lines don't wrap, and are wider than it, moves the text of the lines
  // between its fences left by its scroll. A nested line's own style subtracts the scroll from the
  // indent that hangs its boxes in its padding.
  ".sg-scroll-line": { textIndent: "calc(-1 * var(--sg-scroll, 0px))" },
  // The scroll bar under such a block, which scrolls it.
  ".sg-scrollbar": {
    boxSizing: "border-box",
    overflowX: "auto",
    overflowY: "hidden",
    backgroundColor: "var(--sg-code-bg)",
    scrollbarWidth: "thin",
    scrollbarColor: "var(--sg-muted) transparent",
  },
  ".sg-scrollbar-content": { height: "1px" },
  // The code wrap control, at the top right of a fenced block's first row, over the code.
  ".sg-wrap-place": {
    position: "absolute",
    top: "0.2em",
    right: "0",
    zIndex: "2",
    paddingRight: "0.4em",
    lineHeight: "1",
  },
  ".sg-wrap": {
    margin: "0",
    padding: "0 0.5em",
    font: "inherit",
    fontFamily: mono,
    fontSize: "0.75em",
    lineHeight: "1.6",
    whiteSpace: "nowrap",
    color: "var(--sg-muted)",
    backgroundColor: "var(--sg-surface)",
    border: `1px solid ${rule}`,
    borderRadius: "3px",
    cursor: "pointer",
  },
  ".sg-wrap::after": { content: "attr(data-label)" },
  ".sg-wrap:hover, .sg-wrap[aria-expanded=true]": { color: "var(--sg-fg)" },
  ".sg-wrap:focus-visible": {
    outline: "1px solid var(--sg-link)",
    outlineOffset: "-1px",
  },
  ".sg-wrap-menu .sg-menu-item": {
    display: "block",
    position: "relative",
    width: "100%",
    paddingLeft: "1.8em",
    textAlign: "left",
  },
  ".sg-wrap-menu .sg-menu-item[aria-checked=true]::before": {
    content: '"✓"',
    position: "absolute",
    left: "0.6em",
  },

  // Diagrams, which are drawn at their own size, centred in their part of the view, and scaled
  // down to fit. One drawn beside its source is placed to the right of its source's lines, and
  // may reach past the column into the margin, level with the top of its block; its widget, below
  // the block, takes up only as much room as the diagram reaches past the block.
  ".sg-drawing": { padding: "0.5em 1.4em 0.5em var(--sg-pad)" },
  ".sg-diagram-beside": { position: "relative" },
  ".sg-diagram-beside > .sg-drawing": {
    position: "absolute",
    boxSizing: "border-box",
  },
  ".sg-diagram": {
    textAlign: "center",
    cursor: "text",
    // Keep the editor's line-wrapping rules out of Mermaid's HTML labels, which are measured
    // outside the editor before the SVG is placed here.
    whiteSpace: "normal",
    wordBreak: "normal",
    overflowWrap: "normal",
  },
  ".sg-diagram svg": {
    display: "block",
    margin: "0 auto",
    maxWidth: "100%",
    height: "auto",
  },
  // Some diagrams give their boxes a shadow that no setting turns off.
  '.sg-diagram [filter*="drop-shadow"]': { filter: "none" },
  ".sg-diagram-error": { textAlign: "left", color: "var(--sg-muted)" },
  ".sg-diagram-detail": {
    fontFamily: mono,
    fontSize: "0.8em",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },

  // Math, typeset by KaTeX, whose own styles and fonts the host's stylesheet loads (see
  // fonts.css). KaTeX's fonts have a smaller x-height than the text's, so math is set a tenth
  // larger than the text to match it. It takes the text's colour. Inline math's own leading is
  // left out, so that math no taller than the text leaves its line the height of any other.
  ".sg-math .katex, .sg-math-block .katex": { fontSize: "1.1em" },
  ".sg-math .katex": { lineHeight: "1" },
  ".sg-math-source": { fontFamily: mono, fontSize: "0.9em" },
  ".sg-math.sg-math-error": {
    fontFamily: mono,
    fontSize: "0.9em",
    color: "var(--sg-error)",
  },
  // Display math is centred in the column, as a diagram is, and scrolls if it is wider.
  ".sg-math-block": {
    padding: "0.5em 1.4em 0.5em var(--sg-pad)",
    cursor: "text",
    overflowX: "auto",
    overflowY: "hidden",
  },
  ".sg-math-block .katex-display": { margin: "0" },
  ".sg-math-block.sg-math-error": { color: "var(--sg-muted)" },
  ".sg-math-detail": {
    fontFamily: mono,
    fontSize: "0.8em",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },

  // Tables.
  ".sg-row": {
    display: "inline-grid",
    verticalAlign: "top",
    textIndent: "0",
    whiteSpace: "normal",
  },
  ".sg-cell": {
    minWidth: "0",
    padding: "0 0.7em",
    boxSizing: "border-box",
    overflowWrap: "anywhere",
    whiteSpace: "pre-wrap",
  },
  ".sg-row-header": { fontWeight: headingWeight },
  ".sg-row-delimiter": {
    backgroundImage: `linear-gradient(${rule}, ${rule})`,
    backgroundSize: "100% 1px",
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
  },
  ".sg-row-delimiter .sg-cell::before": { content: '"\\200b"' },

  // Spelling.
  ".sg-misspelt": {
    textDecoration: "underline wavy var(--sg-misspelt)",
    textDecorationThickness: "1px",
    textDecorationSkipInk: "none",
    textUnderlineOffset: "0.2em",
  },
  ".sg-menu": {
    position: "absolute",
    zIndex: "400",
    backgroundColor: "var(--sg-surface)",
    border: `1px solid ${rule}`,
    borderRadius: "4px",
    padding: "0.25em",
    boxShadow: "0 2px 8px rgb(0 0 0 / 0.18)",
  },
  ".sg-menu-item, .sg-action, .sg-action-next, .sg-action-spacer": {
    font: "inherit",
    fontFamily: mono,
    fontSize: "0.8em",
    color: "var(--sg-fg)",
    backgroundColor: "transparent",
    border: "none",
    borderRadius: "3px",
    cursor: "pointer",
  },
  ".sg-menu-item": { padding: "0.3em 0.7em", whiteSpace: "nowrap" },
  ".sg-change-menu .sg-menu-item": {
    display: "block",
    width: "100%",
    textAlign: "left",
  },
  ".sg-menu-item:hover, .sg-menu-item:focus": {
    backgroundColor: "var(--sg-code-bg)",
    outline: "none",
  },

  // Snippets.
  ".cm-tooltip": {
    backgroundColor: "var(--sg-surface)",
    border: `1px solid ${rule}`,
    borderRadius: "4px",
    color: "var(--sg-fg)",
  },
  ".sg-snippets": {
    padding: "0.2em 0",
    fontFamily: serif,
  },
  ".sg-snippet": {
    display: "flex",
    alignItems: "baseline",
    gap: "0.9em",
    padding: "0.2em 0.6em",
    cursor: "pointer",
  },
  ".sg-snippet:hover": {
    backgroundColor: "var(--sg-code-bg)",
  },
  ".sg-snippet-text": {
    whiteSpace: "pre",
  },
  ".sg-snippet-key": {
    fontFamily: mono,
    fontSize: "0.75em",
    color: "var(--sg-muted)",
    border: `1px solid ${rule}`,
    borderRadius: "3px",
    padding: "0 0.4em",
  },

  // Find and replace. A match's background is drawn in the backgrounds layer, and the match the
  // panel has gone to is the selection.
  ".cm-searchMatch, .cm-searchMatch-selected": {
    backgroundColor: "transparent",
  },
  // The panel floats over the top right of the text, clear of the scrollbar and the minimap, as
  // VS Code's find widget does. CodeMirror keeps the text it goes to below it.
  ".cm-panels.cm-panels-top": {
    position: "absolute",
    top: "0",
    left: "auto",
    right: "16px",
    maxWidth: "calc(100% - 32px)",
    backgroundColor: "transparent",
    border: "none",
  },
  [`&:has(> .${minimapShownClass}) > .cm-panels-top`]: {
    right: `${minimapWidth + 16}px`,
  },
  ".sg-find": {
    display: "flex",
    alignItems: "stretch",
    gap: "2px",
    padding: "4px 6px 4px 2px",
    fontFamily: "system-ui, sans-serif",
    fontSize: "13px",
    lineHeight: "20px",
    color: "var(--sg-fg)",
    backgroundColor: "var(--sg-surface)",
    border: `1px solid ${rule}`,
    borderTop: "none",
    borderRadius: "0 0 6px 6px",
    boxShadow: "0 2px 8px rgba(0, 0, 0, 0.18)",
  },
  "&.sg-dark .sg-find": { boxShadow: "0 2px 8px rgba(0, 0, 0, 0.5)" },
  ".sg-find-rows": {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    minWidth: "0",
  },
  ".sg-find-row": { display: "flex", alignItems: "center", gap: "2px" },
  ".sg-find-replace-row": { display: "none" },
  ".sg-find-replacing .sg-find-replace-row": { display: "flex" },
  ".sg-find-field": {
    display: "flex",
    alignItems: "center",
    gap: "1px",
    width: "18em",
    minWidth: "8em",
    flexShrink: "1",
    height: "24px",
    boxSizing: "border-box",
    padding: "0 2px 0 6px",
    marginRight: "4px",
    backgroundColor: "var(--sg-bg)",
    border: `1px solid ${rule}`,
    borderRadius: "3px",
  },
  ".sg-find-field:focus-within": { borderColor: "var(--sg-link)" },
  ".sg-find-none .sg-find-row:first-child .sg-find-field": {
    borderColor: "var(--sg-error)",
  },
  ".sg-find-input": {
    flex: "1",
    minWidth: "0",
    padding: "0",
    border: "none",
    outline: "none",
    background: "transparent",
    color: "inherit",
    font: "inherit",
  },
  ".sg-find-input::placeholder": { color: "var(--sg-faint)" },
  ".sg-find-input::selection": { backgroundColor: "var(--sg-selection)" },
  ".sg-find-option, .sg-find-button, .sg-find-toggle": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: "0",
    padding: "0",
    margin: "0",
    color: "inherit",
    background: "transparent",
    border: "1px solid transparent",
    borderRadius: "3px",
    font: "inherit",
    cursor: "pointer",
  },
  ".sg-find-option": {
    width: "20px",
    height: "20px",
    boxSizing: "border-box",
    fontSize: "11px",
    fontWeight: "600",
    color: "var(--sg-muted)",
  },
  ".sg-find-option[name=re]": { fontFamily: mono, letterSpacing: "-0.05em" },
  ".sg-find-word": {
    textDecoration: "underline",
    textUnderlineOffset: "2px",
  },
  ".sg-find-option[aria-pressed=true]": {
    color: "var(--sg-fg)",
    backgroundColor: "var(--sg-selection)",
    borderColor: "var(--sg-link)",
  },
  ".sg-find-button": { width: "24px", height: "24px" },
  ".sg-find-toggle": { width: "18px", alignSelf: "stretch" },
  ".sg-find-option:hover, .sg-find-button:hover:not(:disabled), .sg-find-toggle:hover":
    { backgroundColor: "var(--sg-code-bg)" },
  ".sg-find-option[aria-pressed=true]:hover": {
    backgroundColor: "var(--sg-selection)",
  },
  ".sg-find-option:focus-visible, .sg-find-button:focus-visible, .sg-find-toggle:focus-visible":
    { outline: "1px solid var(--sg-link)", outlineOffset: "-1px" },
  ".sg-find-button:disabled": { opacity: "0.4", cursor: "default" },
  ".sg-find-icon": {
    width: "16px",
    height: "16px",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: "1.3",
    strokeLinecap: "round",
    strokeLinejoin: "round",
  },
  ".sg-find-replacing .sg-find-toggle .sg-find-icon": {
    transform: "rotate(90deg)",
  },
  ".sg-find-count": {
    minWidth: "6.5em",
    padding: "0 4px 0 2px",
    fontSize: "12px",
    whiteSpace: "nowrap",
    color: "var(--sg-muted)",
  },
  ".sg-find-none .sg-find-count": { color: "var(--sg-error)" },

  // Changes. Their backgrounds are drawn in the backgrounds layer.
  ".sg-deleted": { textDecoration: "line-through" },
  // Removed lines are a widget between CodeMirror's lines, where CodeMirror doesn't hide the
  // browser's own selection, so a selection across them would be painted in the browser's blue.
  ".sg-removed ::selection, .sg-removed::selection": {
    backgroundColor: "transparent",
  },
  ".sg-removed-numbers": { display: "block" },
  ".sg-removed-number": { display: "block", position: "relative" },
  ".sg-numbers .sg-gutter-added, .sg-numbers .sg-gutter-removed": {
    backgroundSize: "3px 100%",
    backgroundPosition: "right top",
    backgroundRepeat: "no-repeat",
  },
  ".sg-numbers .sg-gutter-added": {
    backgroundImage:
      "linear-gradient(var(--sg-added-bar), var(--sg-added-bar))",
  },
  ".sg-numbers .sg-gutter-removed": {
    backgroundImage:
      "linear-gradient(var(--sg-removed-bar), var(--sg-removed-bar))",
  },
  // The buttons' column is the first of the gutters, left of the line numbers.
  ".sg-actions .cm-gutterElement": { padding: "0 0.2em 0 0.6em" },
  ".sg-action-group": {
    display: "inline-flex",
    gap: "0.2em",
  },
  ".sg-action, .sg-action-next, .sg-action-spacer": {
    minWidth: "1.8em",
    padding: "0.1em 0.3em",
    border: `1px solid ${rule}`,
    lineHeight: "1.3",
    textAlign: "center",
  },
  ".sg-action-spacer": { display: "inline-block" },
  // The buttons of a change whose first row is above the top of the view are held at the top, in
  // a layer over the scroller and clipped to it, in place of the change's own.
  ".sg-action-hidden": { visibility: "hidden" },
  ".sg-actions-stuck": {
    display: "none",
    position: "absolute",
    left: "0",
    right: "0",
    overflow: "hidden",
    pointerEvents: "none",
    zIndex: "201",
  },
  ".sg-actions-stuck > .sg-action-group": {
    position: "absolute",
    // As the gutter's elements are padded (see .sg-actions .cm-gutterElement).
    marginLeft: "0.6em",
    pointerEvents: "auto",
    backgroundColor: "var(--sg-bg)",
    borderRadius: "3px",
  },
  ".sg-action:hover, .sg-action-next:hover": {
    backgroundColor: "var(--sg-code-bg)",
  },

  // Minimap docked to the right edge of the editor, to the left of the scrollbar. It is hidden
  // until the view is wide enough for it, and while shown, the scroller's padding keeps the text
  // and gutters out from under it.
  [`&:has(> .${minimapShownClass}) > .cm-scroller`]: {
    paddingRight: `${minimapWidth}px`,
  },
  ".sg-minimap": {
    display: "none",
    position: "absolute",
    top: "0",
    right: "0",
    width: `${minimapWidth}px`,
    boxSizing: "border-box",
    borderLeft: `1px solid ${rule}`,
    backgroundColor: "var(--sg-bg)",
    overflow: "hidden",
    userSelect: "none",
    cursor: "pointer",
    zIndex: "5",
  },
  [`.sg-minimap.${minimapShownClass}`]: { display: "block" },
  ".sg-minimap-canvas": {
    display: "block",
    width: "100%",
    height: "100%",
  },
  ".sg-minimap-slider": {
    position: "absolute",
    left: "0",
    right: "0",
    top: "0",
    backgroundColor: "var(--sg-fg)",
    opacity: "0.09",
    pointerEvents: "none",
  },
  ".sg-minimap:hover .sg-minimap-slider": {
    opacity: "0.16",
  },
});

/**
 * The average width of a character of English prose set in Source Serif 4, spaces included, as a
 * fraction of the font's size. `ch` is the width of a zero, which is wider than the average letter,
 * so a measure given in `ch` would set lines about a tenth longer than it says.
 */
const characterWidth = 0.48;

/**
 * The width of a character of code, as a fraction of the text's size: IBM Plex Mono's characters
 * are 0.6 of its size wide, and code is set at 0.9 of the text's size.
 */
export const codeCharacterWidth = 0.54;

/** The padding on either side of a line's text: `--sg-pad` before it and 1.4em after. */
export const linePadding = 2.5;

/** The width, in ems, of a line that holds `characters` characters of prose, padding included. */
export function proseWidth(characters: number): number {
  return characters * characterWidth + linePadding;
}

/**
 * Limits the text to a column `measure` characters wide, centred in the view with the gutters
 * beside it, or lets it fill the view when `measure` is null. The scroller still fills the view, so
 * the scroll bar stays at its edge.
 */
export function measureTheme(measure: number | null): Extension {
  if (measure === null) return [];
  // The free space beside the column goes to auto margins: on its left, on the gutters, or on the
  // content when there are none, and on its right, on the content.
  return EditorView.theme({
    ".cm-content": {
      maxWidth: `${proseWidth(measure)}em`,
      marginRight: "auto",
    },
    ".cm-gutters.cm-gutters-before": { marginLeft: "auto" },
    ".cm-scroller:not(:has(> .cm-gutters-before)) > .cm-content": {
      marginLeft: "auto",
    },
    // The minimap's width is kept clear on the left too, so that the column stays centred.
    [`&:has(> .${minimapShownClass}) > .cm-scroller`]: {
      paddingLeft: `${minimapWidth}px`,
    },
  });
}

/** The component's fixed styles. Colours come from the palette that `paletteTheme` selects. */
export function baseTheme(): Extension {
  return styles;
}

/** Selects the light or dark palette. */
export function paletteTheme(palette: Palette): Extension {
  return [
    EditorView.editorAttributes.of({ class: `sg-${palette}` }),
    EditorView.darkTheme.of(palette === "dark"),
  ];
}
