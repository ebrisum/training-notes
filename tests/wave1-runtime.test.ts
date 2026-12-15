import assert from "node:assert/strict";
import test from "node:test";
import { resolveStorageConfiguration } from "../src/composition/runtimeOptions";
import {
  selectJournalPort,
  selectWritePorts,
} from "../src/composition/writeGuards";
import type {
  ImportPort,
  JournalCommandPort,
  NewEntryInput,
  SourcePicker,
} from "../src/contracts";

test("personal storage remains the default in development and standalone builds", () => {
  const personal = resolveStorageConfiguration(false, false);
  assert.equal(personal.synthetic, false);
  assert.deepEqual(resolveStorageConfiguration(true, false), personal);
  assert.deepEqual(
    resolveStorageConfiguration(false, true),
    personal,
    "A release cannot activate demo data",
  );
  const demo = resolveStorageConfiguration(true, true);
  assert.equal(demo.synthetic, true);
  assert.notEqual(demo.namespace, personal.namespace);
  assert.notEqual(demo.databaseName, personal.databaseName);
});

test("demo mode prevents writes and file selection before invoking their adapters", async () => {
  let invoked = 0;
  const unexpected = async (): Promise<never> => {
    invoked++;
    throw new Error("Adapter called");
  };
  const commands: JournalCommandPort = {
    create: unexpected,
    updateNotes: unexpected,
  };
  const importer: ImportPort = {
    preview: unexpected,
    commit: unexpected,
    cancel() {},
  };
  const sourcePicker: SourcePicker = { pickGpx: unexpected };
  const demo = selectWritePorts(commands, importer, sourcePicker, true);
  const input: NewEntryInput = {
    kind: "note",
    title: "Private note",
    notes: "",
    tags: [],
    timeZone: "UTC",
  };
  await assert.rejects(demo.commands.create(input), /Demo mode is read-only/);
  await assert.rejects(
    demo.commands.updateNotes("demo", 1, "private"),
    /Demo mode is read-only/,
  );
  await assert.rejects(
    demo.importer.preview(
      { name: "private.gpx", content: "", byteLength: 0 },
      { sport: "run", timeZone: "UTC" },
    ),
    /Demo mode is read-only/,
  );
  await assert.rejects(demo.importer.commit("draft"), /Demo mode is read-only/);
  await assert.rejects(demo.sourcePicker.pickGpx(), /Demo mode is read-only/);
  assert.equal(invoked, 0);
  assert.deepEqual(selectWritePorts(commands, importer, sourcePicker, false), {
    commands,
    importer,
    sourcePicker,
  });
  const journal = selectJournalPort(
    {
      async list() {
        return [];
      },
      async get() {
        return null;
      },
      save: unexpected,
    },
    true,
  );
  assert.deepEqual(await journal.list(), []);
  await assert.rejects(journal.save({} as never), /Demo mode is read-only/);
  assert.equal(invoked, 0);
});
