export {
  type ChangeBases,
  type ChangeView,
  defaultSettings,
  type Host,
  type LineRange,
  type Options,
  type Settings,
  Sigil,
  type SourcePosition,
  type TextChange,
} from "./editor.ts";
export type { ChangePosition } from "./changes/view.ts";
export type { CodeWrap } from "./render/codeWrap.ts";
export type { RevealScope } from "./render/preview.ts";
export type { Snippet } from "./snippets.ts";
export type { Misspelling } from "./spell.ts";
export { mono, type Palette, serif } from "./theme.ts";
export { defaultKeymap } from "./keys/keymap.ts";

/** The version of Sigil, kept in step with package.json. */
export const version = "0.15.0";
