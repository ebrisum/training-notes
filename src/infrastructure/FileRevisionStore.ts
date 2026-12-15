import { RevisionConflictError, type FileStore } from "../contracts";

/** Persists one immutable aggregate per directory through a single active writer. */
export class FileRevisionStore<T extends { readonly revision: number }> {
  private pending: Promise<void> = Promise.resolve();

  constructor(
    private readonly files: FileStore,
    private readonly initial: () => T | Promise<T>,
    private readonly parse: (value: unknown) => T,
  ) {}

  async load(): Promise<T> {
    await this.pending;
    return this.readLatest();
  }

  async save(snapshot: T, expectedRevision: number): Promise<void> {
    const next = this.parse(JSON.parse(JSON.stringify(snapshot)));
    const operation = this.pending.then(async () => {
      const current = await this.readLatest();
      if (
        current.revision !== expectedRevision ||
        !Number.isSafeInteger(next.revision) ||
        next.revision !== expectedRevision + 1
      ) {
        throw new RevisionConflictError(
          "Configuration changed. Reload the latest version before saving.",
        );
      }
      await this.files.writeAtomic(
        this.name(next.revision),
        JSON.stringify(next) + "\n",
      );
    });
    this.pending = operation.catch(() => undefined);
    return operation;
  }

  private async readLatest(): Promise<T> {
    let latest = 0;
    for (const name of await this.files.list()) {
      const match = /^config\.r([1-9][0-9]*)\.json$/.exec(name);
      if (!match) continue;
      const revision = Number(match[1]);
      if (!Number.isSafeInteger(revision))
        throw new Error("Invalid configuration filename");
      latest = Math.max(latest, revision);
    }
    if (!latest) {
      const initial = this.parse(await this.initial());
      if (initial.revision !== 0)
        throw new Error("Initial configuration must have revision zero");
      return initial;
    }
    const snapshot = this.parse(
      JSON.parse(await this.files.read(this.name(latest))),
    );
    if (snapshot.revision !== latest)
      throw new Error("Configuration revision does not match its filename");
    return snapshot;
  }

  private name(revision: number): string {
    return `config.r${revision}.json`;
  }
}
