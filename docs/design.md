# Sigil design

Sigil is a Markdown editor component that works the way Typora and Obsidian's live preview do: one pane, formatting rendered in place, and the raw syntax shown only where the cursor is. It is for reading, reviewing and editing Markdown.

It is built on CodeMirror 6, whose decorations can hide syntax, size headings, and replace tables and images with rendered widgets. CodeMirror edits text rather than a document model, so the file contains exactly what was typed.

The component knows nothing about its host. Its first host is a VS Code extension, as a custom text editor; others, such as a desktop app built with Tauri, implement the same interface.

## Requirements

* Render Markdown in place in a single pane, revealing the syntax at the cursor (see Appearance).
* Never reformat text the user didn't edit. List markers (`*` and `-` mean different things to some authors), table alignment, line breaks and blank lines survive a save byte for byte.
* Handle CommonMark and GitHub-flavoured Markdown, including a list that directly follows a paragraph, and fenced quotes opened and closed by `>>>` on a line of its own.
* Highlight notes: a note opens with a `$` followed directly by a letter, such as `$Note check this$`, and closes at the next `$`, or runs to the end of its paragraph. It ends early before a `$` that opens another note, and before a `]` that closes a link it is in. A `$` followed by a digit or space opens nothing, so prices stay plain text. A `$` in a code span or escaped with a backslash doesn't close a note. A note also ends early before a `$` that opens inline math (see Math).
* Spell-check through the host, and add words through it, so that a host can use the dictionaries the user already has.
* Offer a theme setting of Light, Dark or System, where System follows the host.
* Show unstaged changes in the rendered view, and stage them there, a change at a time. Show staged changes in a view of their own, and unstage them there.
* Draw a fenced block of Mermaid code as its diagram (see Diagrams).
* Typeset math written as GitHub writes it (see Math).
* Follow a link on a click, through the host (see Links).

## Line numbers

* Line numbers are on by default, in rendered Markdown as much as in source, with a setting that turns them off.
* They number source lines. A wrapped line is numbered once, on its first row.
* Each number is centred vertically on its line's first row, so that a heading's number is centred on the heading and an image's on the image. A wrapped line's number stays beside the text it starts with, rather than in the middle of the paragraph. The row's height is whatever the page lays out, so the gutter measures it from the drawn text, images and rules of the row, and moves the number to its middle.
* Every source line keeps its number, which constrains rendering: a widget must not collapse several source lines into one numbered row. A table is drawn a row per source line, its delimiter row included, and front matter, if hidden, is hidden behind a fold that shows its range. CodeMirror's line-number gutter numbers one block per replaced range, so multi-line widgets need a gutter of the component's own. A line of syntax that is hidden (see Appearance) has no row, and its number is left out, so that the gap in the numbering shows where it is.
* The numbers are right-aligned, in the document's font and size, with tabular figures. While the editor has focus, the cursor's line number is in the text's colour and the others are muted.
* The gutter is at least three digits wide, widens when a line needs another digit, and never narrows when lines are deleted.
* A margin rule, two 1 px lines 2 px apart, runs the full height of the view beside the numbers and does not scroll with the text.
* When changes are shown and the document differs from the base, a second column to the left of the numbers holds the base's line numbers, each centred on its row in the same way (see Changes and staging).
* A minimap, a scaled overview of the document with its changes marked, runs down the right edge of the view beside the scroll bar. Clicking or dragging on it scrolls the document. Nothing is laid out under it: while it is shown, its width is kept clear on both sides of the view, so that the column stays centred. It is shown only when the view is wide enough for the column and its gutters with that space clear on both sides, and is hidden otherwise rather than narrowing the column or moving it off centre. Text that fills the view gives up only the minimap's width on the right.

## Typography

* Markdown is set in a proportional serif, Source Serif 4, with code spans and fences in IBM Plex Mono at 0.9 of the text's size, so the two look the same size. Both are under the SIL Open Font License.
* Text is set in a column 90 characters wide by default, the upper end of the 45 to 90 characters that Butterick's *Practical Typography* recommends. Bringhurst's *The Elements of Typographic Style* sets a narrower range, 45 to 75, with 66 as ideal. A measure setting changes the width, or turns the column off so that text wraps at the width of the view. The setting counts characters of English prose, spaces included, which in Source Serif 4 average 0.48 of the font's size. CSS's `ch` unit is the width of a zero, which is wider than that, so the component works the width out in `em` instead.
* The column, with the gutters beside it, is centred in the view, and the scroller still fills the view, so its scroll bar stays at the view's edge. Code blocks, tables and images keep to the column; only a diagram drawn beside its source reaches past it (see Diagrams).
* Tab stops are four spaces apart.

## Keys

* Enter continues a list item or quote: the same bullet, the next number, an open task, with the item's indentation and `>` marks. Enter on an empty item outdents it, or removes its marker if it isn't indented. Items are never renumbered.
* Tab right after a list item's marker nests the item under its previous sibling, at that sibling's content column; Shift+Tab outdents it. A selection across lines nests or outdents every item in it. Elsewhere, Tab types a tab.
* Open line (Ctrl+Shift+Enter) breaks the line at the cursor and leaves the cursor before the break, as Emacs's C-o does.
* Undo groups typing by word and the whitespace after it, not by time, and puts the cursor back where it was before the step. Undo is Ctrl+Z, and redo is Ctrl+Y or Ctrl+Shift+Z. They belong to the editor even when there is nothing to undo or redo, so that a host never undoes the document as well.
* A key the editor handles goes no further than the editor, so a host that watches for keys on the page acts only on the keys the editor leaves alone.
* Snippets: a trigger typed before the cursor offers a snippet's text in its place. A snippet can mark where the cursor goes and where today's date goes, and can be limited to the start of a line.
* Find and replace are in a panel above the text, CodeMirror's own in the component's colours. It finds as the user types, as VS Code and browsers do: each change to the text to find, or to its options, selects the first match at or after the start of the selection, or the first in the document if there is none after it. Ctrl+F opens it to find, with the selected text to look for, and Ctrl+H opens it with the cursor in its replace field. Enter and Shift+Enter in the panel, or F3 and Shift+F3, go to the next and previous match, Ctrl+Shift+L selects every occurrence of the selection, and Escape closes the panel. Every match has a background, drawn in the same layer as the other backgrounds, and the match the panel has gone to is selected, which reveals any syntax it is in or next to, as the cursor would.
* Other editing keys come from CodeMirror's default keymap, which follows VS Code's for most of them, such as Alt+Up to move a line. The component binds Ctrl+D to select the next occurrence, as VS Code does.

## Appearance

* Nothing animates. Nothing on screen moves as state changes, except where live preview reveals syntax at the cursor, which it can't avoid.
* A reveal scope setting says how much syntax the cursor reveals: the syntax on every source line the selection touches (line scope, the default), or only the syntax of the constructs the selection touches (construct scope; see Revealing constructs). Line scope is the steadier of the two. A source line is usually a paragraph or a list item, so moving the cursor within one never moves text, and moving between them shifts only the line left and the line entered. Construct scope shows less raw source, but moves text each time the cursor enters or leaves a construct, which is worse while typing. In either scope, a table, fenced block, block of display math or setext heading is revealed whole.
* A line that holds nothing but syntax takes up no room while its construct's source isn't shown: a fenced block's closing fence, its opening fence when that names no language, a setext heading's underline, and a fenced quote's `>>>` lines. The opening fence of a block that names a language keeps its row, which shows the language and is where it is edited; an empty block keeps its opening fence too, so that it still has a row. A fenced quote's opening `>>>` can carry nothing else, so it is hidden like a fence that names no language, but is kept when the quote is empty, and when the quote is never closed, since the quote then runs to the end of the document and the fence is what says so. Each of a fenced quote's `>>>` lines is a construct of its own, in either scope, rather than part of the quote, because a quote can run for pages and entering it shouldn't move lines far from the cursor. Such a line comes back when the cursor or a selection enters its construct, or while a change on or next to it is waiting to be reviewed. Up and Down stop on a hidden line rather than pass it: the cursor moves onto the line, which shows it, so the text moves as the cursor arrives rather than after, and the next Up or Down goes on into the construct. The cursor lands at the end of the line's syntax coming from below and at its start coming from above, and keeps the column it had, so that a run of Up or Down presses comes back to that column on the far side. An edit made from outside the construct that would change a hidden line, join another line to it or move a line past it, as Backspace at the start of the line below a closing fence would, isn't made; the cursor moves onto the line instead, to the same place Up or Down would put it, which shows it, and the same key then acts in view.
* Headings are larger than the text, and keep their size whether or not the cursor is on them. A row's height changes only when a line becomes or stops being a heading.
* The component has light and dark palettes of its own, and never takes its colours from the host.
* A selection shows the same over code and changes as over plain text. CodeMirror draws the selection in a layer behind the text, where the backgrounds of the text's own elements would hide it, so the backgrounds of code blocks, code spans, notes, changes and search matches are drawn in a layer of their own below the selection's.
* Code in a fenced block is highlighted in the language its info string names, if CodeMirror's catalogue of languages has it. A language's grammar is loaded the first time a fence names it, so that a document pays only for the languages it uses; until it arrives, the block is shown uncoloured. Markdown in a fenced block is highlighted as code, not rendered.

## Revealing constructs

In construct scope, each piece of syntax belongs to one construct, and is shown as typed while the selection touches that construct. A selection touches a construct when the two overlap or meet, so a cursor just before a construct's first character or just after its last touches it, which lets the user step into a construct's marks from either side and delete them.

* A note's dollar signs, opening and closing, are always shown, as part of the note.
* An emphasis, strong emphasis, strikethrough or code span mark belongs to the span it opens or closes, from the opening mark to the closing one. Spans nest, and the cursor reveals every span around it but none beside it: in `**a *b* c**`, a cursor in `c` shows the `**` marks and hides the `*` marks, and a cursor in `b` shows both.
* A link's brackets, destination and title belong to the whole link, from `[` to the closing `)` or `]`. An image's source belongs to the whole image, and an autolink's angle brackets to the whole autolink.
* A backslash escape is a construct of its own: the backslash and the character it escapes.
* An ATX heading's `#` marks, opening and closing, belong to the whole heading, so the cursor anywhere in a heading shows them. Syntax inside a heading, such as emphasis, belongs to its own construct as usual.
* A list item's marker, with the space after it, is a construct of its own, and so is a task's box (`[ ]`), each `>` of a quote with the space after it, a fenced quote's `>>>` line and a thematic break. The cursor anywhere else in a list item or quote leaves its marks rendered. These marks sit in boxes of fixed width, so showing them changes a glyph but never moves text.
* Inline math is a construct of its own, from its opening delimiter to its closing one.
* A table, a fenced block or a block of display math is one construct: the cursor anywhere in it shows all of its source.
* A setext heading's underline, while it isn't hidden (see Appearance), a link reference definition, a hard break's backslash and HTML are always shown as typed, in either scope.

Plain text has no syntax, so a cursor in a plain word reveals nothing.

## Links

A link is a way to somewhere else, and also text to be edited. What is a link on the page depends on whether the link's syntax is shown, and which click follows it depends on a setting.

* While a link's syntax is hidden, its text stands for the link and is the link. Once the syntax is shown, the text is text like any other, and the destination, such as the `https://example.com` in `[text](https://example.com)`, is the link. A reference link's syntax names its definition rather than a destination, so while it is shown nothing in it is a link. An autolink, an address in the text, and the address in a link reference definition are always links.
* By default, a plain click on a link follows it, as in Obsidian, and Ctrl+click, or Cmd+click on a Mac, places a single cursor where it was clicked, which reveals the link's syntax so the user can edit it. Ctrl+click anywhere else in a link's source, such as on the text of a link whose syntax is shown, places a single cursor too.
* A setting swaps the two, as in VS Code, Typora and Word: a plain click places the cursor, and Ctrl+click follows a link. This suits a document that is mostly edited rather than read.
* Either way, the same click follows every link, whether its syntax is shown or not, so the user never has to move the cursor away from a link to follow it.
* A link is coloured and underlined. The pointer over it is a hand where the click it would make follows it, and the text cursor where it would place the cursor, so holding Ctrl changes it. Its tooltip gives where it goes, and how to follow it: "Click to follow link, Ctrl+click to edit" by default, and "Ctrl+click to follow link" with the setting that has Ctrl+click follow links, with Cmd for Ctrl on a Mac.
* CodeMirror adds a cursor on Ctrl+click (Cmd+click on a Mac). On a link, Ctrl+click follows it or places a single cursor, as above, so it never adds a cursor there, and by default it doesn't anywhere else in a link's source either; Ctrl+D, which selects the next occurrence, still can. Elsewhere, Ctrl+click adds a cursor as usual.
* A reference link, full (`[text][label]`), collapsed (`[label][]`) or shortcut (`[label]`), is a link only if the document defines its label, as CommonMark has it, and goes where the definition says. Labels match whatever their case and spacing, and the first definition of a label counts. A bracketed phrase that names no definition, such as `[sic]`, is left as text.
* An autolink or address that is an email address goes to `mailto:` it, and an address that starts `www.` goes to `http://` it, as GitHub links them.
* A link to `#anchor` goes to the heading in the document whose anchor that is, puts the cursor at its start and scrolls it to the top of the view. Anchors are made as GitHub makes them: the heading's text as it reads, without its syntax, in lower case, with punctuation left out and spaces made hyphens, and a heading whose anchor an earlier one has gets `-1`, `-2` and so on. An anchor that names no heading does nothing.
* Any other link is given to the host, with its destination as written, without angle brackets or backslash escapes. A relative link is relative to the document, whose location only the host knows, so the host resolves it and decides how to open it. A host that doesn't open links leaves them to the page, which opens web and email links in a new tab, resolving a relative one against the page's address. The page opens nothing else, so a document can't run a `javascript:` link.
* A link in a rendered table cell is followed the same way.

## Diagrams

A fenced block whose info string names `mermaid` is drawn as the diagram its code describes, by Mermaid, the library GitHub and VS Code's Markdown preview use.

* The diagram is drawn in place of the block's lines, fences included, while the block's source isn't shown. Those lines are hidden as lines of syntax are (see Appearance): they have no row and no number, Up and Down stop on them, and an edit from outside the block that would change one moves the cursor onto it instead. The block is one construct, as any fenced block is, so the cursor anywhere in it shows the source, and so does a click on the diagram, which puts the cursor at the start of the code. A change in the block that is waiting to be reviewed keeps the source shown, so that the change can be read.
* While the source is shown, the diagram is drawn beside it when the view has room for both, and below it otherwise, and drawn again as the code changes. Beside the source, the source's lines are as wide as the longest of them needs, with one character to spare for the cursor, but no wider than the column. The diagram takes the rest of the column and the margin to its right, as far as the view's right edge, short of the minimap and the scroll bar. The source's width is counted in characters of code, which are 0.54 of the text's size wide, so a line with wider characters, such as Chinese, wraps where the source's lines end. The diagram's part must be at least as wide as the narrowest measure text is set in, 45 characters, since its labels are set in the document's font and size. So at the default measure, in a window wide enough to show the minimap, most diagrams are drawn beside their source. The layout changes as the editor is resized, and when a line of the code grows too long for both.
* A diagram beside its source passes under the gutter of Stage buttons after the column, rather than starting past it. That gutter is as wide as its widest buttons whether or not any are shown, which at the default measure is most of the margin, and beside a diagram's block it can only hold buttons for changes in the block itself. The gutter has no background, so the diagram shows through it, and its buttons are drawn over the diagram and take clicks there.
* A diagram that grows or shrinks as the code is typed never moves the line being typed on. Beside the source, its top is level with the top of the block, and it reaches as far below the block as it needs, with the text after the block moved down to clear it. Below the source, it moves only the text after it. Each drawing stays until the next is ready, so the diagram doesn't flicker.
* Code that Mermaid can't draw is shown as "Unable to render diagram", with Mermaid's message.
* Only a closed block at the top level of the document is drawn. A block in a list item or quote is shown as code, since its lines carry the item's indentation or the quote's marks, which a diagram drawn in their place would lose.
* A diagram is drawn in the document's font, at the size of its text, in colours from the editor's palette, and drawn again when the palette changes. It is flat, like the rest of the document, and drawn at its own size, centred in its part of the view, and scaled down to fit.
* Mermaid is loaded the first time a document has a diagram to draw, as a grammar is, so that a document without one doesn't pay for it.
* Mermaid lays a diagram out on the page, measuring its text as it goes, and styles it with a style element and style attributes. A content security policy like a VS Code webview's allows neither, and would leave the text to be measured unstyled. So while Mermaid draws, the component stands in for the page's `createElement` and `setAttribute`: a new style element gets the nonce the editor was given, and a style attribute is set through the CSS object model, which a policy leaves open to scripts. The finished SVG's styles are put on the page the same way, so a host needn't loosen its policy for diagrams.

## Math

Math is written as GitHub writes it, and typeset by KaTeX.

* Display math is a block between two lines that hold nothing but `$$`, a line that starts and ends with `$$` with TeX between, or a fenced block whose info string names `math`. A `$$` line can be indented by up to three spaces and can interrupt a paragraph, as a fence can. A block opened by `$$` and never closed runs to the end of its container, as a fenced block does.
* Inline math is `` $`…`$ ``: a `$`, a run of backticks, the TeX, a run of as many backticks and a `$`, all on one line. It can hold any TeX. Single dollar signs belong to notes, so `$…$` is never math: `$Note check this$` and `$RK x=1$` are notes, and `$5` and `$5 and $10` are plain text.
* A note ends before a `$` that opens inline math, as it does before one that opens another note, rather than taking that `$` as its closing one. So in `` $RK see $`x^2`$ `` the note is `$RK see `, followed by the math.
* Display math is typeset in place of its lines while its source isn't shown, as a diagram is drawn (see Diagrams), and follows the same rules: its lines are hidden, with no rows or numbers, Up and Down stop on them, an edit from outside the block that would change one moves the cursor onto it, a click on the typeset math puts the cursor at the start of the TeX, and a change in the block that is waiting to be reviewed keeps the source shown. While the source is shown, the math is typeset below it, and again as the TeX changes, and the source is set as code, with its `$$` muted. Only a closed block at the top level of the document, with TeX in it, is typeset; one in a list item or quote is shown as source.
* Inline math is typeset in place of its source while its source isn't shown. Its source is shown as code, with its delimiters muted, and without the typeset math beside it, since inline math sits in the text and anything beside it would move the text after it.
* TeX that KaTeX can't typeset is shown as "Unable to render math", with KaTeX's message, in display math. Inline, its source is shown as typed, in the error colour, with KaTeX's message as its tooltip.
* Math is set in KaTeX's fonts, a tenth larger than the text, since their x-height is smaller than Source Serif 4's, and in the text's colour. Display math is centred in the column, and scrolls sideways if it is wider than the column. Math is left out of spell-checking.
* KaTeX is loaded the first time a document has math to typeset, as Mermaid is, so that a document without any doesn't pay for it. Until it arrives, inline math shows its source.
* KaTeX styles what it draws through the CSS object model, which a content security policy leaves open to scripts, except for a few style attributes on its MathML, which the component sets through the CSS object model as it does for Mermaid. KaTeX's stylesheet and fonts are in `sigil/fonts.css`, which the host serves from its own files along with the editor's other fonts, so a policy that allows the host's own styles and fonts allows them. A browser fetches a font only when a page uses it, so a document without math fetches none of KaTeX's.

## Host interface

The host supplies everything outside the editor:

* Document sync: the host sends the initial text and outside changes, and the component reports each edit (see Document sync).
* Spell-checking: the host is given text and returns misspelled ranges, and is told when the user adds a word.
* Theme: the host says whether it is light or dark, which System follows. A host that says nothing leaves System to the page's `prefers-color-scheme`.
* Changes: the host supplies the index text and `HEAD`'s text, and is given the new index text when the user stages or unstages a change.
* Links: the host is given each link the user follows, other than an `#anchor`, and opens it (see Links).

## Document sync

The host owns the document, and the editor's text is a copy of it. Edits and outside changes travel as messages, so they can cross: the user can type while a change made elsewhere, such as an undo in the host or another program writing the file, is on its way. Each side applies the other's changes to text that has moved on, and without a way to tell, an edit lands a few characters from where it was made, and the two copies drift further apart with each edit after it.

* The host's text has a version, which goes up by one with each change to it, whoever made it.
* The editor sends each edit with the latest version it has heard of, from an outside change or from the host confirming one of its edits. The edit's offsets allow for the editor's earlier edits that the host hasn't confirmed yet.
* The host applies an edit only if nothing but the editor has changed its text since that version, and confirms each edit it applies. It ignores any other edit.
* The host sends an outside change as the change it made, with its version, rather than as the whole text. The editor fits it in around its unconfirmed edits, the way CodeMirror's collaborative editing does, and sends those edits again with the new version. Where both put text at the same place, the outside change's comes first.
* An outside change moves the undo history along with the text, so undo still undoes the user's own edits where they now are.
* A host that falls out of step, or can't say what changed, sends the whole text with its version. The editor takes it as it is, and drops the edits the host hasn't confirmed.
* The editor counts every line break as one character, and keeps how each is written, as `\n`, `\r\n` or a lone `\r`, so that the host's text keeps them as they were. A break the user types is written with the text's commoner line ending. The exception is a lone `\r` that an edit brings directly before a break written `\n`: the host would read the two as one `\r\n` break, and its text would have a line fewer than the editor's, so the edit also rewrites the `\r` with the line ending. Rewriting the `\r` keeps the editor's lines as the user left them, where joining the two breaks would take out a line the user didn't delete. Where a change from outside brings a `\r` and a `\n` together, or cuts into a `\r\n`, the editor's lines follow the host's text. The index that staging hands the host is written the same way.

## Changes and staging

Staging can mark changes as reviewed: changes someone else made, such as a coding agent, are read, and each is staged once it has been checked. Doing that in the rendered view means reviewing prose as it reads rather than as source.

* The host gives the component the file as it is in the index, and as it is in `HEAD`. A file that isn't in the index has an empty index, so every line of it is a change, and it can be staged a line at a time as any other change can; one that isn't in `HEAD` has an empty `HEAD`. The component compares the document with it and shows the differences inline, rendered like the rest of the text: added text marked in the gutter and on its background, and removed text shown as a rendered widget where it was. The comparison uses `diff` and `presentableDiff` from CodeMirror's merge package, `@codemirror/merge`.
* A line that keeps most of its text is shown as an edit to it, as VS Code shows one: the words taken out struck through where they were, and the words put in marked. Within a change, each line taken out is paired with a line put in that keeps most of its text, so a line edited beside lines put in or taken out is still shown as an edit. Pairs keep their order on both sides and are chosen to keep the most text; the lines left over are shown as lines taken out and lines put in. A paragraph is one long line, so pairing is kept cheap: lines that share few runs of three characters aren't compared character by character, and the comparisons within a change stop once they have covered one and a half times its text. An edit inside a table row is shown as the old row above the new, since a table is drawn as a whole.
* Each change between the index and the document is unstaged, and has two buttons: Stage, and Stage and Go To Next, drawn as an arrow, which stages the change and then moves the cursor to the start of the change that followed it, going round to the first after the last, and scrolls it into view. A staged change is in the index, so it isn't a change from the index: it looks like the rest of the text, with no background, gutter bar or button, and lines it removed aren't shown. This is how VS Code's diff view of the working tree shows a file, and it leaves in view only what is still to be reviewed.
* There are two views, as in every Git client: Unstaged, which shows the document against the index and stages changes, and Staged, which shows the index against `HEAD` and unstages them. The Staged view needs `HEAD`'s text; without it, the Unstaged view is shown. The setting that picks the view belongs to the host, which offers the switch, as VS Code offers its working-tree and index diffs from the Source Control view.
* The Staged view shows the index's text, read-only, rendered like the document. Each staged change has Unstage and Unstage and Go To Next, which work as Stage and Stage and Go To Next do, the other way round: a selection that takes part of a change unstages only that part, by the same rules, so a selected line put in is taken back out of the index, the lines taken out where it was go back in, and a selected edited line gets its old text back. The document stays the host's while the index is shown: its changes are applied to it, set aside, and the user goes back to it, where it was, in the Unstaged view, which shows what was unstaged as unstaged changes again.
* When changes are shown and the document differs from the base, the line-number gutter shows two columns: the base's line numbers on the left and the document's on the right. Added lines leave the left column blank, removed lines leave the right column blank, and when changes are hidden or there are no differences, only the document's column is shown.
* When the selection takes part of a change, either button stages only that part, as VS Code's staging of selected ranges does. Only the document's lines can be selected, so the lines taken out go with the lines that took their place, a rule that follows the way changes are drawn. A line shown as an edit is staged as edited when it is selected, and otherwise keeps its old text in the index. Elsewhere in the change, each selected line that was put in is staged, and the lines taken out where it was are staged with it. Lines taken out with nothing put in their place are staged when the selection runs across them. What isn't staged stays a change: lines put in stay out of the index, and lines taken out stay in it. A selection that takes none of the change, or a bare cursor, stages all of it.
* Stage and Unstage are worked out as text: the component computes what the index should hold, the index text with that change, or the selected part of it, applied or taken back, and gives it to the host. A host using the `git` CLI writes it with `git hash-object -w --stdin` and `git update-index --cacheinfo`, which avoids building a patch for `git apply --cached`.
* The changes are worked out in whole when the host gives the index, which for a book-length document with every paragraph changed takes most of a second. After that they are kept, and an edit works them out again only where it fell, together with the changes it touches, while the changes after it move with the lines it put in or took out. Staging a change drops it, or works out again only what is left of it, and moves the ones after it in the index. So typing costs the same however many changes the document has.
* Showing changes is a mode that can be turned off, leaving the plain rendered view.

## Demo page

The repository holds a demo page: a plain web page that hosts the component in a browser, with a host of its own.

* It loads sample documents chosen to exercise the hard cases: tables, nested lists, fences, diagrams, math, front matter, long lines and a long manuscript.
* Its spell-checker is a stub with a fixed word list.
* Its host takes a document to be a sample's file, beside the others, so a relative link to another sample opens that sample. It opens web and email links in a new tab. Its Open links on click switch chooses whether a plain click or Ctrl+click follows a link.
* Its Line length control offers measures from 45 to 90 characters, and the full width of the view.
* It holds the index and `HEAD` in memory, switches between the Unstaged and Staged views, and has an Unstage all button that puts `HEAD`'s text back in the index, standing in for a host's own way of unstaging a whole file. One sample is a file that isn't in the index.
* Its host never says whether it is light or dark, so the System theme follows the browser's `prefers-color-scheme`. The page's own colours are the editor's, and follow the same setting.
* It exposes the editor and the document's text on `window`, so a test, or an agent driving a browser, can type into the page and then check the source text byte for byte.
* It applies the same content security policy as a VS Code webview, so code that would fail in VS Code fails here first.
* It is a static site, published to GitHub Pages. Each language's grammar is a file of its own, fetched when a fence first names the language, as a VS Code extension's would be. Locally, a script serves the site and builds it again as the source changes.

The same page is what Playwright drives in CI.

## The VS Code host

The VS Code extension is a thin wrapper: a `CustomTextEditorProvider` that shows the component in a webview, applies its edits to the `TextDocument` as `WorkspaceEdit`s, runs spell-checking and Git, and reports the theme. VS Code keeps owning the document, so save, undo and Git behave normally.

* Editor extensions, such as Code Spell Checker, don't apply inside the webview, so the extension provides spell-checking.
* Keys reach the page first. VS Code's webviews pass on the keys a page doesn't handle, so workbench shortcuts (the command palette, Quick Open, the terminal, switching tabs, saving) keep working. Shortcuts bound to VS Code's text editor don't, and the component's keymap provides them instead. Shortcuts the user has customised in VS Code don't carry over, because VS Code has no API that exposes them.
* VS Code owns the document, and has an undo stack of its own. The editor's undo keys stop at the editor, so they undo by the editor's steps; Undo in VS Code's Edit menu undoes the document by VS Code's, and reaches the editor as an outside change.
* Since VS Code 1.129, a custom editor registered with `"priority": "default"` stays out of diff and merge views unless it opts in ([issue #324791](https://github.com/microsoft/vscode/issues/324791)). The extension requires 1.129 or later and doesn't opt in, so VS Code's own diff view, merge editor and text editor stay available for Markdown files.
* VS Code's Git extension has no public API for staging part of a file, so the extension runs `git` itself. It watches `.git/index` and `HEAD` so that staging done elsewhere reaches the view.
* Staging requires the document to be saved, as the extension's own hunk staging does. Stage in a document with unsaved edits is refused, and the extension sends the index back so that the change is shown again. Unstaging works on the index and `HEAD` alone, so it needs no save.
* Spell-checking runs `cspell-lib`, the engine Code Spell Checker is built on, in the extension host. It reads `cspell.json` files itself, and the extension passes in VS Code's `cSpell.*` settings (`cSpell.language`, `cSpell.import`, `cSpell.customDictionaries` with `${workspaceFolder}` resolved, `cSpell.userWords`) as overrides. "Add to dictionary" writes where Code Spell Checker would, so a word added in either editor is known to both.
* The webview's content security policy allows scripts, styles and fonts from the extension's own files (`webview.cspSource`), so that a language's grammar, Mermaid or KaTeX can be loaded when a document first needs it, and KaTeX's fonts when math first uses them.
* A webview can't navigate or open windows of its own, so the extension opens the links the user follows. It resolves a relative link against the document's URI and opens it in VS Code, as following a link in VS Code's text editor does, and opens a web or email link with `vscode.env.openExternal`.
* The extension reports VS Code's theme as light or dark, from the `vscode-light` and `vscode-dark` classes on the webview's body, so System follows VS Code, which can itself follow the operating system.

## Open questions

* Whether `cspell-lib`, used directly, resolves URL imports the way Code Spell Checker does.
* Whether Code Spell Checker exposes an API another extension can call, which would avoid bundling a second copy of the engine.
* Performance on long documents, such as a novel manuscript in one file.
