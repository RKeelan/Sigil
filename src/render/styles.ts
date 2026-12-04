/**
 * Gives the page's new style elements the nonce, and sets style attributes through the CSS object
 * model, until the returned function is called. A content security policy like a VS Code
 * webview's allows neither a style element without the nonce nor a style attribute, and reports
 * each style it blocks, but leaves the CSS object model open to scripts. A library that styles
 * what it draws in either way, such as Mermaid or KaTeX, draws under such a policy while this is
 * in force.
 */
export function patchStyles(
  doc: Document,
  nonce: string | undefined,
): () => void {
  const window = doc.defaultView;
  if (!window) return () => {};
  const prototype = window.Element.prototype;
  const setAttribute = prototype.setAttribute;
  const createElement = doc.createElement;
  // A DOM may set the attribute itself when the CSS text is set.
  let setting = false;
  prototype.setAttribute = function (this: Element, name, value) {
    if (!setting && name.toLowerCase() === "style" && "style" in this) {
      setting = true;
      try {
        (this as HTMLElement).style.cssText = String(value);
      } finally {
        setting = false;
      }
      return;
    }
    setAttribute.call(this, name, value);
  };
  doc.createElement = function (this: Document, ...args: [string]) {
    const element = createElement.apply(this, args);
    if (nonce && element.localName === "style") element.nonce = nonce;
    return element;
  } as typeof doc.createElement;
  return () => {
    prototype.setAttribute = setAttribute;
    // The document's own method was its prototype's.
    delete (doc as { createElement?: unknown }).createElement;
  };
}

/** Runs `work` with styles patched, as `patchStyles` describes, until it finishes. */
export async function withStyles<T>(
  doc: Document,
  nonce: string | undefined,
  work: () => Promise<T>,
): Promise<T> {
  const restore = patchStyles(doc, nonce);
  try {
    return await work();
  } finally {
    restore();
  }
}
