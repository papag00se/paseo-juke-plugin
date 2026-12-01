import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Ask } from "./judge";

const MaxLedgerItems = 60;
const directory = () => join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "plugin-data");
async function read(name: string) {
  try { return JSON.parse(await readFile(join(directory(), name), "utf8")); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; return undefined; }
}

/** Import only the asks from 0.5.2. Never reopen its judges or overwrite its rollback data. */
export class AskLedgers {
  private data = new Map<string, Ask[]>();
  private loading?: Promise<void>;
  private writing = Promise.resolve();
  load() {
    return this.loading ??= (async () => {
      const current = await read("juke-ledgers.json");
      if (current !== undefined) this.data = new Map(Object.entries(current));
      else for (const [id, record] of Object.entries(await read("juke-sessions.json") ?? {})) {
        const asks = (record as { ledger?: Ask[] })?.ledger;
        if (Array.isArray(asks)) this.data.set(id, asks);
      }
    })().catch(error => { this.loading = undefined; throw error; });
  }
  get(id: string): Ask[] { return this.data.get(id) ?? []; }
  put(id: string, ledger: Ask[]) {
    this.data.set(id, ledger);
    const directoryPath = directory();
    const write = this.writing.then(async () => {
      await mkdir(directoryPath, { recursive: true });
      const path = join(directoryPath, "juke-ledgers.json"), temp = `${path}.${randomUUID()}`;
      await writeFile(temp, JSON.stringify(Object.fromEntries(this.data)), { mode: 0o600 });
      await rename(temp, path);
    });
    this.writing = write.catch(() => {});
    return write;
  }
}

/** Keep open requests that disappeared from the model's response. */
export function mergeLedger(previous: readonly Ask[], next: readonly Ask[] | undefined): Ask[] {
  if (!next) return [...previous];
  const seen = new Set(next.map(ask => ask.item.toLowerCase()));
  const kept = previous.filter(ask => ask.status === "open" && !seen.has(ask.item.toLowerCase()));
  return [...kept, ...next].slice(0, MaxLedgerItems);
}
