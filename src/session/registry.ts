import { randomBytes } from "crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "fs";
import { dirname, join, resolve } from "path";
import { findRepositoryRoot } from "../analysis/index.js";
import {
  findLocalSessionDirectory,
  findSessionDirectory,
  formatRemaining,
  reconcileSession,
  remainingMilliseconds,
  SESSION_FILENAME,
  tryReadSession,
} from "./storage.js";
import { AssessmentSession, SessionError } from "./types.js";

export const REGISTRY_FILENAME = "registry.json";
export const DEFAULT_SESSION_ROOT = "repo-round-sessions";

/** Session identifiers become directory names, so they are validated strictly. */
const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export interface SessionRegistryEntry {
  sessionId: string;
  createdAt: string;
}

export interface SessionRegistry {
  schemaVersion: 1;
  activeSessionId: string | null;
  updatedAt: string;
  sessions: SessionRegistryEntry[];
}

export interface SessionListingEntry {
  sessionId: string;
  createdAt: string;
  directory: string;
  session: AssessmentSession | null;
  error: SessionError | null;
  isActive: boolean;
  remainingMs: number | null;
}

export interface SessionListing {
  root: string;
  activeSessionId: string | null;
  sessions: SessionListingEntry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function registryPath(root: string): string {
  return join(resolve(root), REGISTRY_FILENAME);
}

export function validateSessionId(value: unknown): string {
  if (
    typeof value !== "string" ||
    !SESSION_ID_PATTERN.test(value) ||
    value === "." ||
    value === ".."
  ) {
    throw new SessionError(
      "invalid-option",
      "Session identifiers must start with a letter or number and may only contain letters, numbers, dots, dashes and underscores (up to 64 characters).",
    );
  }
  return value;
}

export function sessionDirectoryFor(root: string, sessionId: string): string {
  return join(resolve(root), validateSessionId(sessionId));
}

/** Sessions live beside the assessed repository, never inside it. */
export function defaultSessionRoot(startDirectory: string): string {
  return join(dirname(resolve(findRepositoryRoot(startDirectory))), DEFAULT_SESSION_ROOT);
}

export function findSessionRoot(startDirectory: string): string | null {
  let current = resolve(startDirectory);
  for (;;) {
    if (existsSync(join(current, REGISTRY_FILENAME))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  const fallback = defaultSessionRoot(startDirectory);
  return existsSync(fallback) ? fallback : null;
}

function emptyRegistry(): SessionRegistry {
  return {
    schemaVersion: 1,
    activeSessionId: null,
    updatedAt: new Date(0).toISOString(),
    sessions: [],
  };
}

function validateRegistry(value: unknown, root: string): SessionRegistry {
  const fail = (reason: string): SessionError =>
    new SessionError(
      "corrupted-session",
      `Session registry at ${registryPath(root)} is invalid (${reason}). ` +
        "Restore a valid registry.json or remove the session root before continuing.",
    );
  if (!isRecord(value)) {
    throw fail("expected a JSON object");
  }
  if (value.schemaVersion !== 1) {
    throw fail("unsupported schema version");
  }
  if (typeof value.updatedAt !== "string" || Number.isNaN(Date.parse(value.updatedAt))) {
    throw fail("invalid update timestamp");
  }
  if (!Array.isArray(value.sessions)) {
    throw fail("missing session list");
  }
  const seen = new Set<string>();
  const sessions: SessionRegistryEntry[] = [];
  for (const entry of value.sessions) {
    if (!isRecord(entry)) {
      throw fail("invalid session entry");
    }
    let sessionId: string;
    try {
      sessionId = validateSessionId(entry.sessionId);
    } catch {
      throw fail("invalid session identifier");
    }
    if (seen.has(sessionId)) {
      throw fail(`duplicate session identifier ${sessionId}`);
    }
    seen.add(sessionId);
    if (
      typeof entry.createdAt !== "string" ||
      Number.isNaN(Date.parse(entry.createdAt))
    ) {
      throw fail(`invalid creation timestamp for ${sessionId}`);
    }
    sessions.push({ sessionId, createdAt: entry.createdAt });
  }
  if (
    value.activeSessionId !== null &&
    (typeof value.activeSessionId !== "string" ||
      !seen.has(value.activeSessionId))
  ) {
    throw fail("active session is not registered");
  }
  return {
    schemaVersion: 1,
    activeSessionId: value.activeSessionId as string | null,
    updatedAt: value.updatedAt,
    sessions,
  };
}

export function readRegistry(root: string): SessionRegistry {
  const path = registryPath(root);
  if (!existsSync(path)) {
    return emptyRegistry();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new SessionError(
      "corrupted-session",
      `Session registry at ${path} is not valid JSON. Restore a valid registry.json before continuing.`,
    );
  }
  return validateRegistry(parsed, root);
}

export function writeRegistryAtomic(root: string, registry: SessionRegistry): void {
  const directory = resolve(root);
  mkdirSync(directory, { recursive: true });
  const target = registryPath(directory);
  const temporary = join(
    directory,
    `.registry.${process.pid}.${randomBytes(4).toString("hex")}.tmp`,
  );
  try {
    writeFileSync(temporary, `${JSON.stringify(registry, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    const message = error instanceof Error ? error.message : String(error);
    throw new SessionError(
      "write-failed",
      `Could not save the session registry at ${target}: ${message}`,
    );
  }
}

function saveRegistry(root: string, registry: SessionRegistry, now: Date): SessionRegistry {
  const updated: SessionRegistry = {
    ...registry,
    updatedAt: now.toISOString(),
  };
  writeRegistryAtomic(root, updated);
  return updated;
}

/**
 * Registers a new session directory. The new session becomes the active one.
 * An identifier may not be reused, and a stray session directory with the same
 * name is rejected rather than silently overwritten.
 */
export function assertSessionAvailable(root: string, sessionId: string): string {
  const id = validateSessionId(sessionId);
  const registry = readRegistry(root);
  if (registry.sessions.some((entry) => entry.sessionId === id)) {
    throw new SessionError(
      "session-exists",
      `A session named "${id}" already exists. Choose another identifier or remove the existing session first.`,
    );
  }
  const directory = sessionDirectoryFor(root, id);
  if (existsSync(join(directory, SESSION_FILENAME))) {
    throw new SessionError(
      "session-exists",
      `A session directory already exists at ${directory}. Move it aside before reusing the identifier "${id}".`,
    );
  }
  return id;
}

export function registerSession(
  root: string,
  sessionId: string,
  createdAt: string,
  now: Date = new Date(),
): SessionRegistry {
  const id = assertSessionAvailable(root, sessionId);
  const registry = readRegistry(root);
  return saveRegistry(
    root,
    {
      ...registry,
      activeSessionId: id,
      sessions: [...registry.sessions, { sessionId: id, createdAt }],
    },
    now,
  );
}

export function activateSession(
  root: string,
  sessionId: string,
  now: Date = new Date(),
): SessionRegistry {
  const id = validateSessionId(sessionId);
  const registry = readRegistry(root);
  if (!registry.sessions.some((entry) => entry.sessionId === id)) {
    throw new SessionError(
      "session-not-found",
      `No session named "${id}" is registered. Run \`repo-round sessions list\` to see available sessions.`,
    );
  }
  const directory = sessionDirectoryFor(root, id);
  const { session } = tryReadSession(directory);
  if (!session) {
    throw new SessionError(
      "session-not-found",
      `Session "${id}" is registered but its metadata is missing or unreadable at ${directory}.`,
    );
  }
  return saveRegistry(root, { ...registry, activeSessionId: id }, now);
}

export function activeSessionDirectory(root: string): string | null {
  const registry = readRegistry(root);
  if (!registry.activeSessionId) {
    return null;
  }
  const directory = sessionDirectoryFor(root, registry.activeSessionId);
  return existsSync(join(directory, SESSION_FILENAME)) ? directory : null;
}

/**
 * Resolves the session used by non-start commands. A session directory that
 * encloses the working directory always wins, which keeps the single-session
 * workflow working. Otherwise the active registry entry is used, and the
 * legacy sibling directory remains the final fallback.
 */
export function resolveSessionDirectory(startDirectory: string): string | null {
  const local = findLocalSessionDirectory(startDirectory);
  if (local) {
    return local;
  }
  try {
    const root = findSessionRoot(startDirectory);
    if (root) {
      const active = activeSessionDirectory(root);
      if (active) {
        return active;
      }
    }
  } catch (error) {
    if (!(error instanceof SessionError) || error.code !== "corrupted-session") {
      throw error;
    }
    // A corrupt registry must not hide a usable legacy session directory.
  }
  return findSessionDirectory(startDirectory);
}

function discoverSessionDirectories(root: string): string[] {
  if (!existsSync(root)) {
    return [];
  }
  let entries: Array<{ name: string; isDirectory(): boolean }>;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const discovered: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) {
      continue;
    }
    try {
      validateSessionId(entry.name);
    } catch {
      continue;
    }
    if (existsSync(join(root, entry.name, SESSION_FILENAME))) {
      discovered.push(entry.name);
    }
  }
  return discovered;
}

/**
 * Lists registered sessions plus any valid session directory that exists on
 * disk but is missing from the registry, so a lost registry never makes an
 * assessment unreachable. Broken sessions are reported, not thrown.
 */
export function listSessions(root: string, now: Date): SessionListing {
  const registry = readRegistry(root);
  const entries = new Map<string, SessionRegistryEntry>();
  for (const entry of registry.sessions) {
    entries.set(entry.sessionId, entry);
  }
  for (const sessionId of discoverSessionDirectories(root)) {
    if (entries.has(sessionId)) {
      continue;
    }
    const { session } = tryReadSession(sessionDirectoryFor(root, sessionId));
    entries.set(sessionId, {
      sessionId,
      createdAt: session?.createdAt ?? new Date(0).toISOString(),
    });
  }

  const sessions: SessionListingEntry[] = [];
  for (const entry of entries.values()) {
    const directory = sessionDirectoryFor(root, entry.sessionId);
    const { session, error } = tryReadSession(directory);
    let resolvedSession = session;
    let resolvedError = error;
    if (session) {
      try {
        resolvedSession = reconcileSession(directory, session, now);
      } catch (reconcileError) {
        resolvedSession = null;
        resolvedError =
          reconcileError instanceof SessionError
            ? reconcileError
            : new SessionError(
                "corrupted-session",
                reconcileError instanceof Error
                  ? reconcileError.message
                  : String(reconcileError),
              );
      }
    }
    sessions.push({
      sessionId: entry.sessionId,
      createdAt: entry.createdAt,
      directory,
      session: resolvedSession,
      error: resolvedError,
      isActive: registry.activeSessionId === entry.sessionId,
      remainingMs: resolvedSession
        ? remainingMilliseconds(resolvedSession, now)
        : null,
    });
  }

  sessions.sort(
    (left, right) =>
      left.createdAt.localeCompare(right.createdAt) ||
      left.sessionId.localeCompare(right.sessionId),
  );
  return {
    root: resolve(root),
    activeSessionId: registry.activeSessionId,
    sessions,
  };
}

export function formatSessionList(listing: SessionListing, now: Date): string {
  const lines: string[] = ["Repo Round — Sessions", ""];
  if (listing.sessions.length === 0) {
    lines.push("No sessions have been created yet.");
    lines.push("Run `repo-round start --session <id>` inside a Python project to create one.");
    lines.push(`Session root: ${listing.root}`);
    return `${lines.join("\n")}\n`;
  }
  lines.push(`Session root: ${listing.root}`);
  lines.push("");
  for (const entry of listing.sessions) {
    const marker = entry.isActive ? "*" : " ";
    const state = entry.session?.state ?? "unreadable";
    const parts = [`${marker} ${entry.sessionId}`, state];
    if (entry.session) {
      parts.push(`${entry.session.challengeCount} challenge(s)`);
      parts.push(`remaining ${formatRemaining(remainingMilliseconds(entry.session, now))}`);
    } else if (entry.error) {
      parts.push(entry.error.message);
    }
    lines.push(parts.join("  —  "));
  }
  lines.push("");
  lines.push("* marks the active session. Switch with `repo-round sessions switch <id>`.");
  return `${lines.join("\n")}\n`;
}
