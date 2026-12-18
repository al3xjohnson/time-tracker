import type { DatabaseSync } from 'node:sqlite';
import { createBillingTables } from './billing-store';

export function hasMeetingTable(db: DatabaseSync) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='meeting_links'").get();
}

export function hasPreviewColumns(db: DatabaseSync) {
  return !!db
    .prepare("SELECT 1 FROM pragma_table_info('sessions') WHERE name IN ('billing','meeting')")
    .get();
}

// Links stay outside the session rows, like billing overrides, so existing
// backup checksums and assistant undo fingerprints are unaffected.
export function createMeetingTable(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS meeting_links(
    entryId INTEGER PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    meeting TEXT NOT NULL UNIQUE
  ) STRICT`);
}

// Development builds of calendar review kept a label and a link on each session.
// "Non-billable" becomes zero billable minutes. "Billable" uses the project's terms.
export function convertPreview(db: DatabaseSync) {
  if (!hasPreviewColumns(db)) return;
  createBillingTables(db);
  createMeetingTable(db);
  const columns = new Set(
    db
      .prepare("SELECT name FROM pragma_table_info('sessions')")
      .all()
      .map((row) => row.name),
  );
  if (columns.has('meeting'))
    db.exec(`
      INSERT OR IGNORE INTO meeting_links(entryId,meeting)
        SELECT id, meeting FROM sessions WHERE meeting IS NOT NULL;
      DROP INDEX IF EXISTS one_meeting;
      ALTER TABLE sessions DROP COLUMN meeting;
    `);
  if (columns.has('billing'))
    db.exec(`
      INSERT OR IGNORE INTO billing_overrides(entryId,minutes)
        SELECT id, 0 FROM sessions WHERE billing='non-billable' AND end IS NOT NULL;
      ALTER TABLE sessions DROP COLUMN billing;
    `);
}
