import type {
  ImportPort,
  JournalCommandPort,
  JournalPort,
  SourcePicker,
} from "../contracts";

const demoMessage =
  "Demo mode is read-only. Open personal mode to add or edit entries.";

export function selectJournalPort(
  journal: JournalPort,
  synthetic: boolean,
): JournalPort {
  if (!synthetic) return journal;
  return {
    list(query) {
      return journal.list(query);
    },
    get(id) {
      return journal.get(id);
    },
    async save() {
      throw new Error(demoMessage);
    },
  };
}

/** Select read-only ports for the explicit demo namespace at the composition boundary. */
export function selectWritePorts(
  commands: JournalCommandPort,
  importer: ImportPort,
  sourcePicker: SourcePicker,
  synthetic: boolean,
): {
  commands: JournalCommandPort;
  importer: ImportPort;
  sourcePicker: SourcePicker;
} {
  if (!synthetic) return { commands, importer, sourcePicker };
  const deny = (): never => {
    throw new Error(demoMessage);
  };
  return {
    commands: {
      async create() {
        return deny();
      },
      async updateNotes() {
        return deny();
      },
    },
    importer: {
      async preview() {
        return deny();
      },
      async commit() {
        return deny();
      },
      cancel(id) {
        importer.cancel(id);
      },
    },
    sourcePicker: {
      async pickGpx() {
        return deny();
      },
    },
  };
}
