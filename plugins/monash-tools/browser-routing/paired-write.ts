// Writes a rule file and its fixture additions as one guarded change. Two renames cannot be atomic,
// so a journal beside the fixture file exists for the whole write. Any failure after the journal is
// created leaves it in place, and every rules command that reads fixtures refuses until
// `rules recover` settles one of three exact states. Anything else stays refused for manual repair.
import { randomUUID } from "node:crypto";
import { lstat, open, readFile, rename, unlink } from "node:fs/promises";
import { RuleDocumentError } from "./rule-document.ts";
import { sourceRevision } from "./rule-management.ts";

function errorCode(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
}

// The rule file's lock, shared by every rules CLI write so a single-file edit and a paired write
// exclude each other.
export async function withSourceLock<T>(
  sourcePath: string,
  expectedRevision: string,
  body: () => Promise<T>,
): Promise<T> {
  const lockPath = `${sourcePath}.lock`;
  let lock: Awaited<ReturnType<typeof open>>;
  try {
    lock = await open(lockPath, "wx", 0o600);
  } catch (error) {
    if (errorCode(error) === "EEXIST") throw new RuleDocumentError("source-locked");
    throw error;
  }
  try {
    await lock.writeFile(`${JSON.stringify({ pid: process.pid, revision: expectedRevision })}\n`);
    await lock.sync();
    return await body();
  } finally {
    await lock.close();
    await unlink(lockPath).catch(() => {});
  }
}

async function writeNew(path: string, text: string): Promise<void> {
  const file = await open(path, "wx", 0o600);
  try {
    await file.writeFile(text);
    await file.sync();
  } finally {
    await file.close();
  }
}

// Temp file then rename, so a reader never sees a half-written file.
export async function replaceFile(path: string, text: string): Promise<void> {
  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeNew(temporaryPath, text);
    await rename(temporaryPath, path);
  } finally {
    await unlink(temporaryPath).catch(() => {});
  }
}

const journalPath = (fixturesPath: string) => `${fixturesPath}.pending`;

type Journal = Readonly<{
  version: 1;
  rulesBefore: string;
  rulesAfter: string;
  fixturesBefore: string;
  fixturesAfter: string;
  fixturesBeforeText: string;
}>;

export async function assertNoPendingWrite(fixturesPath: string): Promise<void> {
  try {
    await lstat(journalPath(fixturesPath));
  } catch (error) {
    if (errorCode(error) === "ENOENT") return;
    throw error;
  }
  throw new RuleDocumentError("fixture-write-interrupted");
}

export type PairedTexts = Readonly<{
  rulesBefore: string;
  rulesAfter: string;
  fixturesBefore: string;
  fixturesAfter: string;
}>;

// Call inside withSourceLock. Both files must still hold the texts the candidate was built from.
export async function writePair(
  rulesPath: string,
  fixturesPath: string,
  texts: PairedTexts,
): Promise<void> {
  await assertNoPendingWrite(fixturesPath);
  if ((await readFile(rulesPath, "utf8")) !== texts.rulesBefore) {
    throw new RuleDocumentError("stale-source-revision");
  }
  if ((await readFile(fixturesPath, "utf8")) !== texts.fixturesBefore) {
    throw new RuleDocumentError("candidate-changed");
  }
  const journal: Journal = {
    version: 1,
    rulesBefore: sourceRevision(texts.rulesBefore),
    rulesAfter: sourceRevision(texts.rulesAfter),
    fixturesBefore: sourceRevision(texts.fixturesBefore),
    fixturesAfter: sourceRevision(texts.fixturesAfter),
    fixturesBeforeText: texts.fixturesBefore,
  };
  await writeNew(journalPath(fixturesPath), `${JSON.stringify(journal)}\n`);
  // From here a failure leaves the journal, so the next command refuses until recover runs.
  // Fixtures go first: fixtures for a rule that is not yet written fail every validation closed.
  await replaceFile(fixturesPath, texts.fixturesAfter);
  await replaceFile(rulesPath, texts.rulesAfter);
  await unlink(journalPath(fixturesPath));
}

function parseJournal(text: string): Journal {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new RuleDocumentError("fixture-write-unrecognized");
  }
  const journal = value as Partial<Journal> | null;
  const hashes = [
    journal?.rulesBefore,
    journal?.rulesAfter,
    journal?.fixturesBefore,
    journal?.fixturesAfter,
  ];
  if (
    journal?.version !== 1 ||
    !hashes.every((hash) => typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash)) ||
    typeof journal.fixturesBeforeText !== "string" ||
    sourceRevision(journal.fixturesBeforeText) !== journal.fixturesBefore
  ) {
    throw new RuleDocumentError("fixture-write-unrecognized");
  }
  return journal as Journal;
}

export type RecoveryState = "clean" | "not-applied" | "rolled-back" | "completed";

async function settle(journal: Journal, rulesPath: string, fixturesPath: string) {
  const rules = sourceRevision(await readFile(rulesPath, "utf8"));
  const fixtures = sourceRevision(await readFile(fixturesPath, "utf8"));
  if (rules === journal.rulesBefore && fixtures === journal.fixturesBefore) return "not-applied";
  if (rules === journal.rulesAfter && fixtures === journal.fixturesAfter) return "completed";
  if (rules === journal.rulesBefore && fixtures === journal.fixturesAfter) {
    // Only the fixtures landed. Restore them rather than finish: the approved write did not happen.
    await replaceFile(fixturesPath, journal.fixturesBeforeText);
    return "rolled-back";
  }
  throw new RuleDocumentError("fixture-write-unrecognized");
}

// Settles an interrupted paired write. The journal is removed only after a recognized state.
export async function recoverPair(rulesPath: string, fixturesPath: string): Promise<RecoveryState> {
  const path = journalPath(fixturesPath);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return "clean";
    throw error;
  }
  const journal = parseJournal(text);
  const rulesRevision = sourceRevision(await readFile(rulesPath, "utf8"));
  return withSourceLock(rulesPath, rulesRevision, async () => {
    const state = await settle(journal, rulesPath, fixturesPath);
    await unlink(path);
    return state;
  });
}
