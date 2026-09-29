import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, readdir, unlink } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { DESTINATION_ROLES, type DestinationRole } from "./matcher.ts";
import { toolsHome } from "./tools-home.ts";

// A captured link is private. It lives only in one owner-only record and is never printed.
// A handle is unusable once LINK_TTL_MS has passed since capture; capture time and file time both
// cap validity, so an edited stored expiry cannot extend it. Deletion is lazy: no timer runs.
// The plaintext record is removed by discard, or by the next link command or
// rules propose --url-handle that sweeps after the TTL.
// Provisional 1-hour window pending Nathan's choice; change only this constant.
export const LINK_TTL_MS = 60 * 60 * 1000;
const MAX_LIVE_LINKS = 20;
const MAX_LINK_BYTES = 8192;
const MAX_RECORD_BYTES = 16_384;
const handlePattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const recordName = /^([a-f0-9-]{36})\.json$/;
const temporaryName = /^\.[a-f0-9-]{36}\.[a-f0-9-]{36}\.tmp$/;

// `cleaned` counts files this call deleted before refusing, so the caller can report them.
export class LinkError extends Error {
  constructor(
    readonly code: string,
    readonly cleaned = 0,
  ) {
    super(code);
  }
}

export type LinkRecord = Readonly<{
  version: 1;
  handle: string;
  url: string;
  expected: DestinationRole;
  queryOrFragmentDropped: boolean;
  capturedAt: string;
  expiresAt: string;
}>;

export type ListedLink = Readonly<{
  handle: string;
  expected: DestinationRole;
  capturedAt: string;
  expiresAt: string;
}>;

type Inspection =
  | Readonly<{ kind: "live"; record: LinkRecord }>
  | Readonly<{ kind: "missing" }>
  | Readonly<{ kind: "refused"; code: "unsafe-link-record" | "link-corrupt" | "link-expired" }>;

type SweepEntry = Readonly<{ live?: ListedLink; deleted: boolean }>;

export function linkStateDir(value: string | undefined): string {
  if (value === undefined) {
    const { root } = toolsHome((code) => new LinkError(code));
    return join(root, ".local", "state", "monash-tools", "link-intake");
  }
  if (!isAbsolute(value) || value.includes("\0")) throw new LinkError("invalid-state-dir");
  return resolve(value);
}

export function validHandle(value: string | undefined): string {
  if (value === undefined || !handlePattern.test(value)) throw new LinkError("invalid-handle");
  return value;
}

export function expectedRole(value: string | undefined): DestinationRole {
  const role = DESTINATION_ROLES.find((item) => item === value);
  if (!role) throw new LinkError("invalid-expectation");
  return role;
}

// Keeps origin and path, the only parts the matcher and proposal read. Query and fragment often
// carry tokens, so they are dropped before anything is written.
export function minimizedLink(
  text: string,
): Readonly<{ url: string; queryOrFragmentDropped: boolean }> {
  if (new TextEncoder().encode(text).byteLength > MAX_LINK_BYTES) {
    throw new LinkError("link-too-large");
  }
  const trimmed = text.trim();
  if (trimmed.length === 0) throw new LinkError("empty-link");
  if (/\s/.test(trimmed)) throw new LinkError("not-a-single-link");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new LinkError("malformed-link");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new LinkError("unsupported-scheme");
  }
  if (url.username !== "" || url.password !== "") throw new LinkError("embedded-credentials");
  return {
    url: `${url.protocol}//${url.host}${url.pathname}`,
    queryOrFragmentDropped: url.search.length > 0 || url.hash.length > 0,
  };
}

// Pure: nothing is written until storeLink, so a refused diagnosis leaves no record.
export function newLinkRecord(text: string, expected: DestinationRole): LinkRecord {
  const minimized = minimizedLink(text);
  const now = Date.now();
  return {
    version: 1,
    handle: randomUUID(),
    url: minimized.url,
    expected,
    queryOrFragmentDropped: minimized.queryOrFragmentDropped,
    capturedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + LINK_TTL_MS).toISOString(),
  };
}

function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function checkOwnerOnly(info: Awaited<ReturnType<typeof lstat>>): void {
  const foreign = typeof process.getuid === "function" && info.uid !== process.getuid();
  if (!info.isDirectory() || (Number(info.mode) & 0o077) !== 0 || foreign) {
    throw new LinkError("unsafe-state-dir");
  }
}

// Read paths never create the state directory; a missing one simply holds no links.
async function existingStateDir(path: string): Promise<boolean> {
  try {
    checkOwnerOnly(await lstat(path));
    return true;
  } catch (error) {
    if (isCode(error, "ENOENT")) return false;
    throw error;
  }
}

function recordPath(stateDir: string, handle: string): string {
  return join(stateDir, `${handle}.json`);
}

async function readRecordFile(
  path: string,
): Promise<Readonly<{ bytes: Uint8Array; mtimeMs: number }> | null> {
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (isCode(error, "ENOENT")) return null;
    if (isCode(error, "ELOOP")) throw new LinkError("unsafe-link-record");
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || (info.mode & 0o077) !== 0 || info.size > MAX_RECORD_BYTES) {
      throw new LinkError("unsafe-link-record");
    }
    return { bytes: await handle.readFile(), mtimeMs: info.mtimeMs };
  } finally {
    await handle.close();
  }
}

function parseRecord(bytes: Uint8Array, handle: string): LinkRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const valid =
    record.version === 1 &&
    record.handle === handle &&
    typeof record.url === "string" &&
    DESTINATION_ROLES.some((role) => role === record.expected) &&
    typeof record.queryOrFragmentDropped === "boolean" &&
    Number.isFinite(Date.parse(String(record.capturedAt))) &&
    Number.isFinite(Date.parse(String(record.expiresAt)));
  return valid ? (record as LinkRecord) : null;
}

// A stored expiresAt can only shorten validity: capture time and file time both cap it at TTL.
function effectiveExpiry(record: LinkRecord, mtimeMs: number): number {
  return Math.min(
    Date.parse(record.expiresAt),
    Date.parse(record.capturedAt) + LINK_TTL_MS,
    mtimeMs + LINK_TTL_MS,
  );
}

async function inspectRecord(path: string, handle: string, now: number): Promise<Inspection> {
  let file: Awaited<ReturnType<typeof readRecordFile>>;
  try {
    file = await readRecordFile(path);
  } catch (error) {
    if (error instanceof LinkError) return { kind: "refused", code: "unsafe-link-record" };
    throw error;
  }
  if (!file) return { kind: "missing" };
  const record = parseRecord(file.bytes, handle);
  if (!record) return { kind: "refused", code: "link-corrupt" };
  const expiry = effectiveExpiry(record, file.mtimeMs);
  if (expiry <= now) return { kind: "refused", code: "link-expired" };
  return { kind: "live", record: { ...record, expiresAt: new Date(expiry).toISOString() } };
}

async function remove(path: string): Promise<boolean> {
  try {
    await unlink(path);
    return true;
  } catch (error) {
    if (isCode(error, "ENOENT")) return false;
    throw error;
  }
}

async function sweepRecord(path: string, handle: string, now: number): Promise<SweepEntry> {
  const inspection = await inspectRecord(path, handle, now).catch(() => null);
  if (inspection?.kind === "live") {
    const { expected, capturedAt, expiresAt } = inspection.record;
    return { live: { handle, expected, capturedAt, expiresAt }, deleted: false };
  }
  if (inspection?.kind !== "refused") return { deleted: false };
  return { deleted: await remove(path).catch(() => false) };
}

async function sweepEntry(stateDir: string, name: string, now: number): Promise<SweepEntry> {
  const path = join(stateDir, name);
  const handle = recordName.exec(name)?.[1];
  if (handle) return sweepRecord(path, handle, now);
  if (!temporaryName.test(name)) return { deleted: false };
  const info = await lstat(path).catch(() => null);
  const stale = info !== null && info.mtimeMs + LINK_TTL_MS <= now;
  return { deleted: stale && (await remove(path).catch(() => false)) };
}

// Deletes expired, unreadable and unsafe records, and temporaries older than the TTL. Returns
// the live records, value-free, and how many files it deleted.
async function sweepLinks(
  stateDir: string,
): Promise<Readonly<{ live: ListedLink[]; deleted: number }>> {
  if (!(await existingStateDir(stateDir))) return { live: [], deleted: 0 };
  const now = Date.now();
  const live: ListedLink[] = [];
  let deleted = 0;
  for (const name of (await readdir(stateDir)).sort()) {
    const entry = await sweepEntry(stateDir, name, now);
    if (entry.live) live.push(entry.live);
    if (entry.deleted) deleted += 1;
  }
  return { live, deleted };
}

// The only path that creates the state directory. Returns how many files its sweep deleted.
export async function storeLink(stateDir: string, record: LinkRecord): Promise<number> {
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  checkOwnerOnly(await lstat(stateDir));
  const sweep = await sweepLinks(stateDir);
  if (sweep.live.length >= MAX_LIVE_LINKS) throw new LinkError("too-many-links", sweep.deleted);
  const temporary = join(stateDir, `.${record.handle}.${randomUUID()}.tmp`);
  try {
    const file = await open(temporary, "wx", 0o600);
    try {
      await file.writeFile(`${JSON.stringify(record)}\n`);
      await file.sync();
    } finally {
      await file.close();
    }
    await link(temporary, recordPath(stateDir, record.handle));
  } finally {
    await remove(temporary);
  }
  return sweep.deleted;
}

// Reports the named record's own refusal cause, deletes that refused record, then sweeps.
export async function readLink(
  stateDir: string,
  handle: string,
): Promise<Readonly<{ record: LinkRecord; cleaned: number }>> {
  const valid = validHandle(handle);
  if (!(await existingStateDir(stateDir))) throw new LinkError("link-missing");
  const path = recordPath(stateDir, valid);
  const inspection = await inspectRecord(path, valid, Date.now());
  const named = inspection.kind === "refused" && (await remove(path)) ? 1 : 0;
  const swept = (await sweepLinks(stateDir)).deleted;
  if (inspection.kind === "live") return { record: inspection.record, cleaned: swept };
  const code = inspection.kind === "missing" ? "link-missing" : inspection.code;
  throw new LinkError(code, named + swept);
}

export async function discardLink(
  stateDir: string,
  handle: string,
): Promise<Readonly<{ discarded: boolean; cleaned: number }>> {
  const valid = validHandle(handle);
  if (!(await existingStateDir(stateDir))) return { discarded: false, cleaned: 0 };
  const discarded = await remove(recordPath(stateDir, valid));
  return { discarded, cleaned: (await sweepLinks(stateDir)).deleted };
}

export async function listLinks(
  stateDir: string,
): Promise<Readonly<{ links: ListedLink[]; cleaned: number }>> {
  const sweep = await sweepLinks(stateDir);
  return { links: sweep.live, cleaned: sweep.deleted };
}
