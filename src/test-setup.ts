import { mock } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { MermaidConfig } from "mermaid";

// The unit tests run against a DOM that has no layout: text has no size and nothing is painted.
// What a browser has to be asked is left to the end-to-end tests, which drive the demo page.
GlobalRegistrator.register();

// This DOM doesn't say what mode the page is in. KaTeX won't typeset in quirks mode, and a page
// with a doctype, as the editor's always are, is in standards mode.
Object.defineProperty(document, "compatMode", { value: "CSS1Compat" });

// This DOM reports a change of selection while the selection is being set, where a browser
// reports it afterwards. CodeMirror sets the selection in the middle of an update and can't be
// called back until the update is over, so it is never told.
const listen = document.addEventListener.bind(document);
document.addEventListener = ((type: string, ...rest: unknown[]) => {
  if (type !== "selectionchange")
    (listen as (type: string, ...rest: unknown[]) => void)(type, ...rest);
}) as typeof document.addEventListener;

/**
 * What the stand-in for Mermaid has been asked to do: the settings it was given, the sources it
 * drew, and the nonce of a style element made while it drew each one.
 */
export const mermaidCalls = {
  configs: [] as MermaidConfig[],
  sources: [] as string[],
  nonces: [] as string[],
};

// Mermaid lays a diagram out on the page, which this DOM can't do, so a stand-in draws each
// diagram as its source, and fails on one that starts with "bad". It is put in place here, before
// any test file is loaded, because the editor loads Mermaid once and keeps it: a test that drew a
// diagram before a test file put a stand-in in place would leave the real Mermaid to every test
// after it.
mock.module("mermaid", () => ({
  default: {
    initialize: (config: MermaidConfig) => mermaidCalls.configs.push(config),
    render: async (id: string, source: string) => {
      mermaidCalls.sources.push(source);
      mermaidCalls.nonces.push(document.createElement("style").nonce ?? "");
      if (source.startsWith("bad")) throw new Error("Parse error on line 1");
      return {
        svg: `<svg id="${id}" style="max-width: 100px;"><text>${source}</text></svg>`,
      };
    },
  },
}));
