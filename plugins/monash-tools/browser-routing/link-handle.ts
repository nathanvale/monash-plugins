import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, readdir, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { DESTINATION_ROLES, type DestinationRole } from "./matcher.ts";

// A captured link is private. It lives only in one owner-only record, is never printed, and is
// deleted on discard, on expiry, or by the sweep every link command runs first.
export const LINK_TTL_MS = 8 * 60 * 60 * 1000;
const MAX_LIVE_LINKS = 20;
const MAX_LINK_BYTES = 8192;
const MAX_RECORD_BYTES = 16_384;
const handlePattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const recordName = /^([a-f0-9-]{36})\.json$/;
const temporaryName = /^\.([a-f0-9-]{36})\.[a-f0-9-]{36}\.tmp$/;

const linkStateDefault = join(homedir(), ".local", "state", "monash-tools", "link-intake");

export class LinkError extends Error {
  constructor(readonly code: string) {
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

export function linkStateDir(value: string | undefined): string {
  if (value === undefined) return linkStateDefault;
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

async function ownerOnlyDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);
  const foreign = typeof process.getuid === "function" && info.uid !== process.getuid();
  if (!info.isDirectory() || (info.mode & 0o077) !== 0 || foreign) {
    throw new LinkError("unsafe-state-dir");
  }
}

function recordPath(stateDir: string, handle: string): string {
  return join(stateDir, `${handle}.json`);
}

function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

async function readRecordBytes(path: string): Promise<Uint8Array | null> {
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
    return await handle.readFile();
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
    typeof record.capturedAt === "string" &&
    typeof record.expiresAt === "string" &&
    Number.isFinite(Date.parse(record.expiresAt));
  return valid ? (record as LinkRecord) : null;
}

function expired(record: LinkRecord, now: number): boolean {
  return Date.parse(record.expiresAt) <= now;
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

async function sweepEntry(stateDir: string, name: string, now: number): Promise<boolean> {
  const path = join(stateDir, name);
  const handle = recordName.exec(name)?.[1];
  if (handle) {
    const bytes = await readRecordBytes(path).catch(() => null);
    const record = bytes ? parseRecord(bytes, handle) : null;
    if (record && !expired(record, now)) return true;
    await remove(path);
    return false;
  }
  if (temporaryName.test(name)) {
    const info = await lstat(path).catch(() => null);
    if (info && info.mtimeMs + LINK_TTL_MS <= now) await remove(path);
  }
  return false;
}

// Deletes expired and unreadable records, and temporaries older than the TTL. Returns the live
// record count so capture can bound how many private links exist at once.
export async function sweepLinks(stateDir: string, now = Date.now()): Promise<number> {
  await ownerOnlyDirectory(stateDir);
  let live = 0;
  for (const name of await readdir(stateDir)) {
    if (await sweepEntry(stateDir, name, now)) live += 1;
  }
  return live;
}

export async function captureLink(
  stateDir: string,
  text: string,
  expected: DestinationRole,
): Promise<LinkRecord> {
  const minimized = minimizedLink(text);
  if ((await sweepLinks(stateDir)) >= MAX_LIVE_LINKS) throw new LinkError("too-many-links");
  const now = Date.now();
  const handle = randomUUID();
  const record: LinkRecord = {
    version: 1,
    handle,
    url: minimized.url,
    expected,
    queryOrFragmentDropped: minimized.queryOrFragmentDropped,
    capturedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + LINK_TTL_MS).toISOString(),
  };
  const temporary = join(stateDir, `.${handle}.${randomUUID()}.tmp`);
  try {
    const file = await open(temporary, "wx", 0o600);
    try {
      await file.writeFile(`${JSON.stringify(record)}\n`);
      await file.sync();
    } finally {
      await file.close();
    }
    await link(temporary, recordPath(stateDir, handle));
  } finally {
    await remove(temporary);
  }
  return record;
}

export async function readLink(stateDir: string, handle: string): Promise<LinkRecord> {
  await ownerOnlyDirectory(stateDir);
  const path = recordPath(stateDir, validHandle(handle));
  const bytes = await readRecordBytes(path);
  if (!bytes) throw new LinkError("link-missing");
  const record = parseRecord(bytes, handle);
  if (!record) {
    await remove(path);
    throw new LinkError("link-corrupt");
  }
  if (expired(record, Date.now())) {
    await remove(path);
    throw new LinkError("link-expired");
  }
  return record;
}

export async function discardLink(stateDir: string, handle: string): Promise<boolean> {
  await ownerOnlyDirectory(stateDir);
  return remove(recordPath(stateDir, validHandle(handle)));
}
