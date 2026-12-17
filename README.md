# Sigil

[![CI](https://github.com/RKeelan/Sigil/actions/workflows/ci.yml/badge.svg)](https://github.com/RKeelan/Sigil/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A live-preview Markdown editor component built on CodeMirror 6: one pane, formatting rendered in place, and the raw syntax shown only where the cursor is. [`docs/design.md`](docs/design.md) says what it does and why, and the [demo site](https://rkeelan.github.io/Sigil/) lets you try it in a browser.

## Using it

Install a [released version](https://github.com/RKeelan/Sigil/releases) by its tag:

```sh
bun add github:RKeelan/Sigil#vX.Y.Z
```

The package is TypeScript source, so the host's bundler has to handle TypeScript.

The component knows nothing about the page it is on. A host creates an editor in an element and supplies whatever the editor needs from outside itself:

```ts
import "sigil/fonts.css";
import { Sigil } from "sigil";

const editor = new Sigil({
  parent: document.querySelector("#editor"),
  text: "# Hello\n",
  version: 0, // the version of the host's text
  host: {
    // Each edit, with the version of the host's text the editor knew of. The host applies it
    // only if nothing else has changed its text since then, and calls editor.confirmEdit.
    edit(changes, version) {},
    // The misspelled ranges within a piece of text.
    async checkSpelling(text) {
      return [];
    },
    addWord(word) {},
    // The index's new text, when a change is staged or unstaged.
    setIndex(text) {},
    // A link the user followed, as the document writes it, for the host to resolve against the
    // document's location and open. Without it, the page opens it.
    openLink(href) {},
    // How many changes are shown, and which of them, counted from one, the cursor is in, or
    // null, whenever either changes.
    changePosition({ count, current }) {},
    // The main selection's inclusive, 1-based source line range, on creation and when it changes.
    selection({ start, end }) {},
  },
  settings: {
    theme: "system",
    lineNumbers: true,
    measure: 90, // characters a line, or null to fill the view
    codeWrap: "margin", // or "window" or "none"; how code blocks lay out long lines
    reveal: "construct", // or "line"
    clickFollowsLinks: true, // or false to follow links on Ctrl+click and edit them on a click
    showChanges: true,
    changeView: "unstaged", // or "staged"
  },
});

editor.applyEdit(changes, version); // the host's text changed outside the editor
editor.setText(text, version); // or start again from the host's text
editor.setChanges({ index, head }); // the index and HEAD texts to show changes against
editor.setHostTheme("dark"); // what the System theme follows
editor.recheckSpelling(); // check the spelling again, as after the dictionary changes
editor.nextChange(); // move the cursor to the next change, going round after the last
editor.previousChange(); // or to the previous one
editor.back(); // go back to where the cursor was before its last jump; false if there is nowhere to go
editor.forward(); // or forward again
editor.selection(); // { start, end }, as the host's selection callback is told
editor.select({ line: 12, column: 5 }, { line: 12, column: 9 }); // select from one place to another, as for a search result
editor.changePosition; // { count, current }, as the host's changePosition is told
```

Every member of `host` is optional. The versions keep the editor's text and the host's in step when an edit crosses a change made elsewhere, as [Document sync](docs/design.md#document-sync) explains.

The editor shows the changes between the index and the document, with buttons beside the line numbers to stage each one. Right-clicking the buttons opens a menu with Stage Change and Revert Change, which puts the index's text for the change back in the document, as an edit the host is given like any other. The `changeView` setting switches to the staged changes, with buttons to unstage them. Setting `showChanges` to false hides the changes, in either view, and shows the document in the plain rendered view. The texts given to `setChanges` are kept, so setting it back to true shows the changes again. [Changes and staging](docs/design.md#changes-and-staging) gives the rules.

With `codeWrap` set to `margin`, a code block's long lines wrap at the column's edge. With `window`, a block grows past the column, as far as the view's edge, and its lines wrap there. With `none`, a block grows the same way, but its lines never wrap, and a block whose lines are wider still scrolls sideways within itself, with a scroll bar of its own; the view never scrolls sideways. A fenced block can lay out its long lines other than as `codeWrap` says, with a `wrap=` word after its language, as in `python wrap=none`. A Wrap button at the top right of the block, shown while the cursor is in it or the pointer is over it, sets the word. [Typography](docs/design.md#typography) gives the rules.

The editor's keys are `defaultKeymap`, exported with the component, which puts its own bindings, such as Ctrl+D to delete a line and Ctrl+Shift+K to select the next occurrence, in front of CodeMirror's default keymap. [Keys](docs/design.md#keys) lists them.

A fenced block of Mermaid code is drawn as its diagram. Mermaid, like the grammar of a fenced block's language, is loaded by a dynamic `import()` the first time a document needs it, so a host bundles the component with code splitting. [Diagrams](docs/design.md#diagrams) explains how they draw under a content security policy that allows styles only with the `nonce` option's nonce.

Math written as GitHub writes it, in `$$` blocks, `math` fences and `` $`…`$ ``, is typeset by KaTeX, which is loaded the same way. Single dollar signs are left to highlight notes, so `$…$` isn't math. [Math](docs/design.md#math) gives the rules.

`sigil/fonts.css` loads the fonts the editor is set in, Source Serif 4 and IBM Plex Mono, and KaTeX's styles and fonts for math. The editor's size is the font size of the element it is put in.

## Commands

```sh
bun install          # install dependencies
bun run lint         # lint with Biome
bun run lint:pkg     # check that package.json pins every dependency
bun fmt              # format; bun fmt --check checks without writing
bun check            # type check
bun test             # run the unit tests, with coverage
bun run demo         # serve the demo site at http://localhost:5850, building it again as the source changes
bun run build:demo   # build the demo site into dist/demo
bun run test:e2e     # run the end-to-end tests against the demo site
```

The end-to-end tests in `e2e` drive the demo site with Playwright, through `window.sigil`, which [`demo/api.ts`](demo/api.ts) describes. They need Playwright's browser, which `bunx playwright install chromium` installs.
