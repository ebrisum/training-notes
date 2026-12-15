import test from "node:test";
import assert from "node:assert/strict";
import { JournalService } from "../src/application";
import type { JournalEntry, SessionRepository } from "../src/contracts";
import { developmentEntries } from "../src/composition/developmentData";

test("journal service can replace storage through its interface and propagates persistence failures", async () => {
  const calls: string[] = [];
  const entry = developmentEntries[0]!;
  const repository: SessionRepository = {
    async initialize() {},
    async list() {
      return developmentEntries;
    },
    async getById(id) {
      calls.push(id);
      return id === entry.id ? entry : null;
    },
    async save(_entry, revision) {
      calls.push(`save:${revision}`);
      throw new Error("Local disk full");
    },
  };
  const journal = new JournalService(repository);
  assert.equal(
    (await journal.list("COLD MORNING"))[0]?.title,
    "Morning easy run",
  );
  assert.equal(await journal.get(entry.id), entry);
  await assert.rejects(journal.save(entry, 0), /Local disk full/);
  assert.deepEqual(calls, [entry.id, "save:0"]);
  await assert.rejects(
    journal.save({ ...entry, title: "" } as JournalEntry),
    /Invalid title/,
  );
  assert.equal(calls.length, 2, "Invalid records never reach storage");
});
