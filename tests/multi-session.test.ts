import assert from "assert";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { after, describe, it } from "node:test";

import { conversationPath } from "../src/chat/index.js";
import { runCli } from "../src/cli/commands.js";
import {
  SESSION_FILENAME,
  SessionError,
  activateSession,
  completeSession,
  createRunningSession,
  defaultSessionRoot,
  findSessionDirectory,
  findSessionRoot,
  listSessions,
  loadSession,
  pauseSession,
  readRegistry,
  registerSession,
  remainingMilliseconds,
  resolveSessionDirectory,
  resumeSession,
  sessionDirectoryFor,
  validateSessionId,
  writeSessionAtomic,
  type SessionTestInfo,
} from "../src/session/index.js";

const temporaryDirectories: string[] = [];

after(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function createTempDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

function createRepository(): string {
  // Each repository gets its own parent directory so the sibling session root
  // (and any legacy session directory) is exclusive to that test case.
  const parent = createTempDirectory("repo-round-ms-case-");
  const repository = join(parent, "repository");
  mkdirSync(join(repository, ".git"), { recursive: true });
  writeFileSync(
    join(repository, "sample.py"),
    "def sample():\n    return 1\n",
    "utf8",
  );
  return repository;
}

const TESTING: SessionTestInfo = {
  framework: "unittest",
  command: null,
  available: false,
  generatedTests: 0,
};

interface SeedOptions {
  durationMinutes?: number;
  startedAt?: string;
  challengeCount?: number;
}

/**
 * Registers a session and writes its metadata, mirroring the order the CLI uses
 * (reserve the identifier first, then create the session directory contents).
 */
function seedSession(
  root: string,
  repository: string,
  sessionId: string,
  options: SeedOptions = {},
): string {
  const startedAt = options.startedAt ?? "2026-03-01T09:00:00.000Z";
  const at = new Date(startedAt);
  registerSession(root, sessionId, startedAt, at);
  const directory = sessionDirectoryFor(root, sessionId);
  mkdirSync(directory, { recursive: true });
  writeSessionAtomic(
    directory,
    createRunningSession({
      assessmentId: `assessment-${sessionId}`,
      durationMinutes: options.durationMinutes ?? 60,
      createdAt: startedAt,
      startedAt,
      challengeCount: options.challengeCount ?? 2,
      repositoryRoot: repository,
      testing: TESTING,
    }),
  );
  return directory;
}

function isSessionError(code: string) {
  return (error: unknown): boolean =>
    error instanceof SessionError && error.code === code;
}

const MINUTE = 60_000;

describe("multi-session management", () => {
  it("persists the session registry across restarts", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    const alpha = seedSession(root, repository, "alpha");
    const beta = seedSession(root, repository, "beta");

    const first = readRegistry(root);
    const second = readRegistry(root);
    assert.deepStrictEqual(second, first);
    assert.deepStrictEqual(
      first.sessions.map((entry) => entry.sessionId),
      ["alpha", "beta"],
    );
    assert.strictEqual(first.activeSessionId, "beta");

    assert(existsSync(join(alpha, SESSION_FILENAME)));
    assert(existsSync(join(beta, SESSION_FILENAME)));
    assert.strictEqual(findSessionRoot(repository), root);

    const listing = listSessions(root, new Date("2026-03-01T09:01:00.000Z"));
    assert.strictEqual(listing.sessions.length, 2);
    assert.strictEqual(listing.activeSessionId, "beta");
    assert.strictEqual(
      listing.sessions[0].session?.assessmentId,
      "assessment-alpha",
    );
    assert.strictEqual(
      listing.sessions[1].session?.assessmentId,
      "assessment-beta",
    );
    assert.strictEqual(listing.sessions[0].error, null);
  });

  it("tracks independent timers and progress per session", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    seedSession(root, repository, "alpha", {
      durationMinutes: 60,
      startedAt: "2026-03-01T09:00:00.000Z",
      challengeCount: 3,
    });
    seedSession(root, repository, "beta", {
      durationMinutes: 30,
      startedAt: "2026-03-01T09:10:00.000Z",
      challengeCount: 1,
    });

    const at = new Date("2026-03-01T09:20:00.000Z");
    const byId = new Map(
      listSessions(root, at).sessions.map((entry) => [entry.sessionId, entry]),
    );

    const alpha = byId.get("alpha")!;
    const beta = byId.get("beta")!;
    assert.strictEqual(alpha.remainingMs, 40 * MINUTE);
    assert.strictEqual(beta.remainingMs, 20 * MINUTE);
    assert.strictEqual(alpha.session?.challengeCount, 3);
    assert.strictEqual(beta.session?.challengeCount, 1);
    assert.strictEqual(alpha.session?.state, "running");
    assert.strictEqual(beta.session?.state, "running");
  });

  it("switches the active session without shadowing an explicit session directory", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    const alpha = seedSession(root, repository, "alpha");
    const beta = seedSession(root, repository, "beta");

    activateSession(root, "alpha", new Date("2026-03-01T09:02:00.000Z"));
    assert.strictEqual(resolveSessionDirectory(repository), alpha);

    activateSession(root, "beta", new Date("2026-03-01T09:03:00.000Z"));
    assert.strictEqual(resolveSessionDirectory(repository), beta);

    // A directory that already contains a session still resolves to itself, so
    // running a command inside an assessment directory is unaffected by the
    // registry's active selection.
    const embedded = join(repository, "nested");
    mkdirSync(embedded, { recursive: true });
    writeSessionAtomic(
      embedded,
      createRunningSession({
        assessmentId: "assessment-nested",
        durationMinutes: 15,
        createdAt: "2026-03-01T09:04:00.000Z",
        startedAt: "2026-03-01T09:04:00.000Z",
        challengeCount: 1,
        repositoryRoot: repository,
        testing: TESTING,
      }),
    );
    assert.strictEqual(resolveSessionDirectory(embedded), embedded);
    assert.strictEqual(resolveSessionDirectory(repository), beta);
  });

  it("isolates lifecycle changes between sessions", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    const alpha = seedSession(root, repository, "alpha", {
      startedAt: "2026-03-01T09:00:00.000Z",
    });
    const beta = seedSession(root, repository, "beta", {
      startedAt: "2026-03-01T09:00:00.000Z",
    });

    const paused = pauseSession(alpha, new Date("2026-03-01T09:05:00.000Z"));
    assert.strictEqual(paused.outcome, "paused");
    assert.strictEqual(paused.session.state, "paused");
    assert.strictEqual(paused.session.pausedAt, "2026-03-01T09:05:00.000Z");
    assert.strictEqual(paused.session.pausedRemainingMs, 55 * MINUTE);

    const untouched = loadSession(beta, new Date("2026-03-01T09:05:00.000Z"));
    assert.strictEqual(untouched.state, "running");
    assert.strictEqual(untouched.pausedAt ?? null, null);

    // The paused timer stays frozen no matter how long the session stays paused.
    const muchLater = new Date("2026-03-01T15:00:00.000Z");
    const frozen = loadSession(alpha, muchLater);
    assert.strictEqual(frozen.state, "paused");
    assert.strictEqual(remainingMilliseconds(frozen, muchLater), 55 * MINUTE);

    const resumed = resumeSession(alpha, muchLater);
    assert.strictEqual(resumed.outcome, "resumed");
    assert.strictEqual(resumed.session.state, "running");
    assert.strictEqual(resumed.session.pausedAt, null);
    assert.strictEqual(resumed.session.pausedRemainingMs, null);
    assert.strictEqual(resumed.session.deadline, "2026-03-01T15:55:00.000Z");

    const completed = completeSession(beta, muchLater);
    assert.strictEqual(completed.outcome, "completed");
    assert.strictEqual(completed.session.state, "completed");
    assert.strictEqual(
      loadSession(alpha, muchLater).state,
      "running",
      "completing one session must not touch another",
    );

    // Chat history is per session directory, so every session keeps its own log.
    assert.notStrictEqual(conversationPath(alpha), conversationPath(beta));
    assert(conversationPath(alpha).startsWith(alpha));
    assert(conversationPath(beta).startsWith(beta));
  });

  it("rejects invalid, missing and duplicate session operations", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    const running = seedSession(root, repository, "alpha");

    assert.throws(
      () => registerSession(root, "alpha", "2026-03-01T09:00:00.000Z"),
      isSessionError("session-exists"),
    );
    assert.throws(
      () => activateSession(root, "ghost"),
      isSessionError("session-not-found"),
    );
    assert.throws(
      () => validateSessionId("../escape"),
      isSessionError("invalid-option"),
    );
    assert.throws(
      () => validateSessionId(""),
      isSessionError("invalid-option"),
    );

    assert.strictEqual(
      resumeSession(running, new Date("2026-03-01T09:01:00.000Z")).outcome,
      "already-running",
    );
    assert.strictEqual(
      completeSession(running, new Date("2026-03-01T09:01:00.000Z")).outcome,
      "completed",
    );
    assert.strictEqual(
      completeSession(running, new Date("2026-03-01T09:02:00.000Z")).outcome,
      "already-completed",
    );
    assert.throws(
      () => pauseSession(running, new Date("2026-03-01T09:03:00.000Z")),
      isSessionError("invalid-state"),
    );

    const submitted = seedSession(root, repository, "submitted");
    const submittedSession = loadSession(
      submitted,
      new Date("2026-03-01T09:04:00.000Z"),
    );
    writeSessionAtomic(submitted, {
      ...submittedSession,
      state: "submitted",
      submittedAt: "2026-03-01T09:04:00.000Z",
    });
    assert.throws(
      () => pauseSession(submitted, new Date("2026-03-01T09:05:00.000Z")),
      isSessionError("invalid-state"),
    );

    const brokenRoot = defaultSessionRoot(createRepository());
    mkdirSync(brokenRoot, { recursive: true });
    writeFileSync(join(brokenRoot, "registry.json"), "{ not json", "utf8");
    assert.throws(
      () => readRegistry(brokenRoot),
      isSessionError("corrupted-session"),
    );
  });

  it("keeps single-session discovery working", () => {
    const repository = createRepository();
    const legacy = join(dirname(repository), "repo-round-session");
    mkdirSync(legacy, { recursive: true });
    writeSessionAtomic(
      legacy,
      createRunningSession({
        assessmentId: "assessment-legacy",
        durationMinutes: 45,
        createdAt: "2026-03-01T09:00:00.000Z",
        startedAt: "2026-03-01T09:00:00.000Z",
        challengeCount: 2,
        repositoryRoot: repository,
        testing: TESTING,
      }),
    );

    assert.strictEqual(findSessionDirectory(repository), legacy);
    assert.strictEqual(resolveSessionDirectory(repository), legacy);
    assert.strictEqual(
      loadSession(legacy, new Date("2026-03-01T09:01:00.000Z")).assessmentId,
      "assessment-legacy",
    );
  });

  it("manages sessions through the CLI", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    const alpha = seedSession(root, repository, "alpha");
    const writes: string[] = [];
    const write = (text: string): void => {
      writes.push(text);
    };
    const runtime = {
      cwd: repository,
      now: () => new Date("2026-03-01T09:05:00.000Z"),
    };
    const output = (): string => writes.join("");

    assert.strictEqual(runCli(["sessions"], write, runtime), 0);
    assert.match(output(), /Sessions/);
    assert.match(output(), /alpha/);
    assert.match(output(), /\* alpha/);

    writes.length = 0;
    assert.strictEqual(runCli(["sessions", "pause", "alpha"], write, runtime), 0);
    assert.match(output(), /paused/i);
    assert.strictEqual(
      loadSession(alpha, runtime.now()).state,
      "paused",
    );

    writes.length = 0;
    assert.strictEqual(runCli(["sessions", "resume"], write, runtime), 0);
    assert.match(output(), /State: running/i);
    assert.strictEqual(
      loadSession(alpha, runtime.now()).state,
      "running",
    );

    writes.length = 0;
    assert.strictEqual(runCli(["sessions", "complete", "alpha"], write, runtime), 0);
    assert.strictEqual(
      loadSession(alpha, runtime.now()).state,
      "completed",
    );

    writes.length = 0;
    assert.strictEqual(runCli(["sessions", "pause"], write, runtime), 1);
    assert.match(output(), /Session command failed/);
    assert.match(output(), /"completed"/);

    writes.length = 0;
    assert.strictEqual(runCli(["sessions", "switch", "ghost"], write, runtime), 1);
    assert.match(output(), /No session named "ghost"/);

    writes.length = 0;
    assert.strictEqual(runCli(["sessions", "unknown"], write, runtime), 1);
    assert.match(output(), /Unknown sessions subcommand/);

    writes.length = 0;
    assert.strictEqual(
      runCli(["start", "--session", "../escape"], write, runtime),
      1,
    );
    assert.match(output(), /Session identifiers/);

    const emptyRepository = createRepository();
    writes.length = 0;
    assert.strictEqual(
      runCli(["sessions"], write, { cwd: emptyRepository, now: runtime.now }),
      0,
    );
    assert.match(output(), /No sessions have been created yet/);
  });
});
