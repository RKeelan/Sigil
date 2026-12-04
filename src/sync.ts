import type { ChangeSet, Text } from "@codemirror/state";
import { type Break, keepApart, type Lines, mapOdd } from "./eol.ts";

/** An edit the host has yet to confirm, as it is sent. */
export interface Unconfirmed {
  changes: ChangeSet;
  /** The text the changes apply to. */
  doc: Text;
  /** The line breaks in `doc` written other than with the line ending. */
  odd: readonly Break[];
  /** The version of the host's text that the editor knew of when it made the edit. */
  version: number;
}

/** An edit the host has yet to confirm. */
interface Pending {
  /** The edit as the user made it. */
  edit: ChangeSet;
  /** The edit as it is sent, which may also rewrite line breaks that it brings together. */
  sent: ChangeSet;
}

/**
 * Keeps the editor's text in step with the host's. The host's text has a version, which goes up
 * by one with each change to it. The editor's text is the host's text at the last version the
 * editor knows of, with the user's edits that the host hasn't confirmed yet applied on top.
 *
 * Each edit is sent with the version the editor knows of. The host applies it only if nothing but
 * the editor has changed its text since that version, so that the edit's offsets, which allow for
 * the editor's earlier edits, still hold; it confirms each edit it applies. An edit the editor
 * sent before it heard of a change from outside is ignored. The editor fits that change in
 * around its unconfirmed edits, as CodeMirror's collaborative editing does, and sends them again
 * with the new version.
 *
 * Beside each text are its line breaks written other than with the line ending, which move with
 * every change to it. An edit that would leave a lone `"\r"` break directly before a `"\n"` one
 * also rewrites the `"\r"` with the line ending (see `keepApart`), so that the host's text has
 * the editor's lines.
 */
export class Sync {
  private synced: Text;
  private syncedOdd: readonly Break[];
  /** The text with every unconfirmed edit applied, which is the editor's text. */
  private latest: Text;
  private latestOdd: readonly Break[];
  private pending: Pending[] = [];
  /** The line ending of the host's text. */
  eol: string;

  constructor(
    { text, eol, odd }: Lines,
    /** The version of the host's text that the editor knows of. */
    public version: number,
  ) {
    this.synced = text;
    this.latest = text;
    this.eol = eol;
    this.syncedOdd = odd;
    this.latestOdd = odd;
  }

  /** Records an edit the user made, which the host is sent, and returns it as sent. */
  local(edit: ChangeSet): Unconfirmed {
    const doc = this.latest;
    const odd = this.latestOdd;
    const sent = keepApart(edit, doc, this.eol, odd);
    this.latest = edit.apply(doc);
    this.latestOdd = mapOdd(odd, sent);
    this.pending.push({ edit, sent });
    return { changes: sent, doc, odd, version: this.version };
  }

  /**
   * Records an edit the user made for a host that isn't sent edits. Such a host's text is taken
   * to be the editor's, so the edit needs no confirmation.
   */
  unsent(edit: ChangeSet) {
    const sent = keepApart(edit, this.synced, this.eol, this.syncedOdd);
    this.synced = edit.apply(this.synced);
    this.syncedOdd = mapOdd(this.syncedOdd, sent);
    this.latest = this.synced;
    this.latestOdd = this.syncedOdd;
  }

  /**
   * The host applied the oldest edit it was sent, which made its text `version`. Returns false
   * for a confirmation the editor doesn't expect, which it ignores.
   */
  confirm(version: number): boolean {
    const first = this.pending[0];
    if (!first || version !== this.version + 1) return false;
    this.synced = first.edit.apply(this.synced);
    this.syncedOdd = mapOdd(this.syncedOdd, first.sent);
    this.pending.shift();
    this.version = version;
    return true;
  }

  /** The host's text at the version the editor knows of. */
  get doc(): Text {
    return this.synced;
  }

  /** The line breaks in `doc` written other than with the line ending. */
  get odd(): readonly Break[] {
    return this.syncedOdd;
  }

  /** The line breaks in the editor's text written other than with the line ending. */
  get editorOdd(): readonly Break[] {
    return this.latestOdd;
  }

  /**
   * The host's text changed outside the editor, by `changes` to the text the editor knows of,
   * which made it `version`. `inserted` is the line breaks the changes put in that are written
   * other than with the line ending, at their places in the new text. Returns the changes to
   * make to the editor's text, and the edits to send the host again, or null if the change isn't
   * the next version, which the editor ignores.
   */
  remote(
    changes: ChangeSet,
    version: number,
    inserted: readonly Break[] = [],
  ): { changes: ChangeSet; resend: Unconfirmed[] } | null {
    if (version !== this.version + 1) return null;
    let outside = changes;
    const rebased: ChangeSet[] = [];
    // The host ignores the edits still pending, so they are rebased as the user made them, and
    // the line breaks they bring together in the new text are found again as they are resent.
    for (const { edit } of this.pending) {
      // Text inserted at the same place by both goes in the host's order: outside first.
      const moved = edit.map(outside);
      outside = outside.map(edit, true);
      if (!moved.empty) rebased.push(moved);
    }
    this.synced = changes.apply(this.synced);
    this.syncedOdd = [...mapOdd(this.syncedOdd, changes), ...inserted].sort(
      (a, b) => a.at - b.at,
    );
    this.latest = this.synced;
    this.latestOdd = this.syncedOdd;
    this.version = version;
    this.pending = [];
    return {
      changes: outside,
      resend: rebased.map((edit) => this.local(edit)),
    };
  }

  /** Starts again from the host's text at `version`, dropping the edits it hasn't confirmed. */
  reset({ text, eol, odd }: Lines, version: number) {
    this.synced = text;
    this.latest = text;
    this.eol = eol;
    this.syncedOdd = odd;
    this.latestOdd = odd;
    this.pending = [];
    this.version = version;
  }
}
