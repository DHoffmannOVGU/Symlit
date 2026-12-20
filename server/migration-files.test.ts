import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { MIGRATIONS_DIR } from "./db";

/*
 * `npm run db:generate` writes three things per migration: the SQL file, a
 * snapshot of the whole schema in meta/, and a journal entry. The app only
 * runs what the journal lists, and drizzle-kit diffs shared/schema.ts against
 * the newest snapshot. When two PRs each add a migration with the same number,
 * git shows a conflict only in the journal and the snapshot; the SQL files
 * have different names and merge cleanly. Resolving the conflict by keeping
 * one side leaves the other PR's SQL file unlisted, so it never runs, and a
 * hand-joined journal leaves two snapshots with one parent, so the next
 * `db:generate` diffs against the wrong one. These tests catch both. (That the schema matches the newest snapshot is checked in CI,
 * by running `db:generate`.)
 */

interface JournalEntry {
  idx: number;
  tag: string;
}
interface Snapshot {
  id: string;
  prevId: string;
}

const journal: { entries: JournalEntry[] } = JSON.parse(
  readFileSync(path.join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf8"),
);
const number = (idx: number) => String(idx).padStart(4, "0");
const readSnapshot = (idx: number): Snapshot =>
  JSON.parse(readFileSync(path.join(MIGRATIONS_DIR, "meta", `${number(idx)}_snapshot.json`), "utf8"));

test("the journal lists every migration file once, numbered in order", () => {
  journal.entries.forEach((entry, position) => {
    assert.equal(entry.idx, position, `journal entry ${entry.tag} should have idx ${position}`);
    assert.ok(entry.tag.startsWith(`${number(position)}_`), `journal entry ${entry.tag} should start with ${number(position)}_`);
  });
  const sqlFiles = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  assert.deepEqual(
    sqlFiles,
    journal.entries.map((entry) => `${entry.tag}.sql`),
    "every .sql file needs a journal entry (and every entry its file); two migrations with one number must be renumbered",
  );
  const snapshotFiles = readdirSync(path.join(MIGRATIONS_DIR, "meta"))
    .filter((file) => file.endsWith("_snapshot.json"))
    .sort();
  assert.deepEqual(snapshotFiles, journal.entries.map((entry) => `${number(entry.idx)}_snapshot.json`));
});

test("each snapshot follows the one before it", () => {
  let previous: Snapshot | undefined;
  for (const entry of journal.entries) {
    const snapshot = readSnapshot(entry.idx);
    if (previous) {
      assert.equal(snapshot.prevId, previous.id, `${entry.tag}'s snapshot should follow ${number(entry.idx - 1)}`);
    }
    previous = snapshot;
  }
});
