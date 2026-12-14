import { randomBytes } from "crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "path";
import { findRepositoryRoot } from "../analysis/index.js";
import {
  AssessmentSession,
  CreateSessionInput,
  SessionError,
  SessionPaths,
  SessionState,
} from "./types.js";

export const SESSION_FILENAME = "session.json";
export const DEFAULT_SESSION_DIRECTORY = "repo-round-session";
export const DEFAULT_DURATION_MINUTES = 60;
export const MAX_DURATION_MINUTES = 7 * 24 * 60;
const SESSION_STATES: SessionState[] = [
  "preparing",
  "running",
  "paused",
  "submitted",
  "expired",
  "completed",
  "failed",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDateString(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    !Number.isNaN(Date.parse(value))
  );
}

function isRelativeSessionPath(value: string): boolean {
  const portable = value.replace(/\\/g, "/");
  return (
    portable.length > 0 &&
    !isAbsolute(value) &&
    !portable.startsWith("/") &&
    !portable.split("/").includes("..")
  );
}

export function validateDurationMinutes(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_DURATION_MINUTES
  ) {
    throw new SessionError(
      "invalid-option",
      `Duration must be a whole number of minutes between 1 and ${MAX_DURATION_MINUTES}.`,
    );
  }
  return value;
}

export function defaultSessionDirectory(repositoryRoot: string): string {
  return join(dirname(resolve(repositoryRoot)), DEFAULT_SESSION_DIRECTORY);
}

function fallbackSessionDirectory(startDirectory: string): string {
  const repositoryRoot = findRepositoryRoot(startDirectory);
  return defaultSessionDirectory(repositoryRoot);
}

/**
 * Finds the nearest session metadata file, walking from the current directory
 * up to the filesystem root. Returns null when no ancestor owns a session.
 */
export function findLocalSessionDirectory(
  startDirectory: string,
): string | null {
  let current = resolve(startDirectory);
  for (;;) {
    if (existsSync(join(current, SESSION_FILENAME))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return null;
}

/**
 * Finds the nearest session metadata file, walking from the current directory
 * up to the filesystem root. If no malicious ancestor contains session.json,
 * the default sibling location for the current repository is also checked.
 */
export function findSessionDirectory(startDirectory: string): string | null {
  const local = findLocalSessionDirectory(startDirectory);
  if (local) {
    return local;
  }

  const fallback = fallbackSessionDirectory(startDirectory);
  return existsSync(fallback) ? fallback : null;
}

function validateTesting(value: unknown, sessionDirectory: string): void {
  if (!isRecord(value)) {
    throw corrupted(sessionDirectory, "missing testing metadata");
  }
  const frameworks = ["pytest", "unittest", "django", "unknown"];
  if (
    typeof value.framework !== "string" ||
    !frameworks.includes(value.framework)
  ) {
    throw corrupted(sessionDirectory, "invalid testing framework");
  }
  if (value.command !== null && typeof value.command !== "string") {
    throw corrupted(sessionDirectory, "invalid testing command");
  }
  if (typeof value.available !== "boolean") {
    throw corrupted(sessionDirectory, "invalid test availability");
  }
  if (
    typeof value.generatedTests !== "number" ||
    !Number.isInteger(value.generatedTests) ||
    value.generatedTests < 0
  ) {
    throw corrupted(sessionDirectory, "invalid generated test count");
  }
}

function validateTestRun(value: unknown, sessionDirectory: string): void {
  if (value === null) {
    return;
  }
  if (!isRecord(value)) {
    throw corrupted(sessionDirectory, "invalid last test run");
  }
  if (!isDateString(value.startedAt) || !isDateString(value.finishedAt)) {
    throw corrupted(sessionDirectory, "invalid last test run timestamps");
  }
  if (typeof value.framework !== "string") {
    throw corrupted(sessionDirectory, "invalid last test run framework");
  }
  if (
    !Array.isArray(value.command) ||
    value.command.some((part) => typeof part !== "string")
  ) {
    throw corrupted(sessionDirectory, "invalid last test run command");
  }
  if (
    value.exitCode !== null &&
    (typeof value.exitCode !== "number" || !Number.isInteger(value.exitCode))
  ) {
    throw corrupted(sessionDirectory, "invalid last test run exit code");
  }
  if (
    typeof value.timedOut !== "boolean" ||
    typeof value.passed !== "boolean" ||
    typeof value.durationMs !== "number"
  ) {
    throw corrupted(sessionDirectory, "invalid last test run result");
  }
}

function corrupted(directory: string, reason: string): SessionError {
  return new SessionError(
    "corrupted-session",
    `Session metadata in ${join(directory, SESSION_FILENAME)} is invalid (${reason}). ` +
      "Restore a valid session.json or move the session directory aside before starting again.",
  );
}

export function validateSession(
  value: unknown,
  sessionDirectory: string,
): AssessmentSession {
  if (!isRecord(value)) {
    throw corrupted(sessionDirectory, "expected a JSON object");
  }
  if (value.schemaVersion !== 1) {
    throw corrupted(sessionDirectory, "unsupported schema version");
  }
  if (typeof value.assessmentId !== "string" || value.assessmentId.length === 0) {
    throw corrupted(sessionDirectory, "missing assessment ID");
  }
  if (
    typeof value.state !== "string" ||
    !SESSION_STATES.includes(value.state as SessionState)
  ) {
    throw corrupted(sessionDirectory, "unknown lifecycle state");
  }
  if (!isDateString(value.createdAt) || !isDateString(value.updatedAt)) {
    throw corrupted(sessionDirectory, "invalid created/updated timestamps");
  }
  if (value.startedAt !== null && !isDateString(value.startedAt)) {
    throw corrupted(sessionDirectory, "invalid start timestamp");
  }
  if (value.deadline !== null && !isDateString(value.deadline)) {
    throw corrupted(sessionDirectory, "invalid deadline");
  }
  if (
    typeof value.durationMinutes !== "number" ||
    !Number.isInteger(value.durationMinutes) ||
    value.durationMinutes < 1 ||
    value.durationMinutes > MAX_DURATION_MINUTES
  ) {
    throw corrupted(sessionDirectory, "invalid duration");
  }
  if (value.submittedAt !== null && !isDateString(value.submittedAt)) {
    throw corrupted(sessionDirectory, "invalid submission timestamp");
  }
  if (value.expiredAt !== null && !isDateString(value.expiredAt)) {
    throw corrupted(sessionDirectory, "invalid expiration timestamp");
  }
  if (
    value.pausedAt !== undefined &&
    value.pausedAt !== null &&
    !isDateString(value.pausedAt)
  ) {
    throw corrupted(sessionDirectory, "invalid pause timestamp");
  }
  if (
    value.pausedRemainingMs !== undefined &&
    value.pausedRemainingMs !== null &&
    (typeof value.pausedRemainingMs !== "number" ||
      !Number.isInteger(value.pausedRemainingMs) ||
      value.pausedRemainingMs < 0)
  ) {
    throw corrupted(sessionDirectory, "invalid paused timer");
  }
  if (
    value.completedAt !== undefined &&
    value.completedAt !== null &&
    !isDateString(value.completedAt)
  ) {
    throw corrupted(sessionDirectory, "invalid completion timestamp");
  }
  if (typeof value.lateSubmission !== "boolean") {
    throw corrupted(sessionDirectory, "invalid late-submission flag");
  }
  if (value.failureMessage !== null && typeof value.failureMessage !== "string") {
    throw corrupted(sessionDirectory, "invalid failure message");
  }
  if (value.repositoryRoot !== null && typeof value.repositoryRoot !== "string") {
    throw corrupted(sessionDirectory, "invalid repository root");
  }
  if (
    typeof value.candidateWorkspace !== "string" ||
    !isRelativeSessionPath(value.candidateWorkspace) ||
    basename(value.candidateWorkspace.replace(/\\/g, "/")) !== "candidate-workspace"
  ) {
    throw corrupted(sessionDirectory, "invalid candidate workspace path");
  }
  if (
    typeof value.manifestPath !== "string" ||
    !isRelativeSessionPath(value.manifestPath)
  ) {
    throw corrupted(sessionDirectory, "invalid manifest path");
  }
  if (
    typeof value.challengeCount !== "number" ||
    !Number.isInteger(value.challengeCount) ||
    value.challengeCount < 0
  ) {
    throw corrupted(sessionDirectory, "invalid challenge count");
  }
  validateTesting(value.testing, sessionDirectory);
  validateTestRun(value.lastTestRun, sessionDirectory);

  if (
    value.startedAt !== null &&
    value.deadline !== null &&
    Date.parse(value.deadline) < Date.parse(value.startedAt)
  ) {
    throw corrupted(sessionDirectory, "deadline is before the start time");
  }
  if (value.state === "running" && (!value.startedAt || !value.deadline)) {
    throw corrupted(sessionDirectory, "running session has no timer");
  }
  if (value.state === "submitted" && !value.submittedAt) {
    throw corrupted(sessionDirectory, "submitted session has no submission time");
  }
  if (
    value.state === "paused" &&
    (!value.pausedAt || typeof value.pausedRemainingMs !== "number")
  ) {
    throw corrupted(sessionDirectory, "paused session has no frozen timer");
  }
  if (value.state === "completed" && !value.completedAt) {
    throw corrupted(sessionDirectory, "completed session has no completion time");
  }

  return value as unknown as AssessmentSession;
}

export function readSession(sessionDirectory: string): AssessmentSession {
  const metadataPath = join(sessionDirectory, SESSION_FILENAME);
  if (!existsSync(metadataPath)) {
    throw new SessionError(
      "missing-metadata",
      `Session metadata is missing at ${metadataPath}. The session may be incomplete; ` +
        "move the session directory aside and run `repo-round start` again.",
    );
  }

  let text: string;
  try {
    text = readFileSync(metadataPath, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new SessionError(
      "corrupted-session",
      `Could not read session metadata at ${metadataPath}: ${message}`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw corrupted(sessionDirectory, "invalid JSON");
  }
  return validateSession(parsed, sessionDirectory);
}

export function tryReadSession(
  sessionDirectory: string,
): { session: AssessmentSession | null; error: SessionError | null } {
  try {
    return { session: readSession(sessionDirectory), error: null };
  } catch (error) {
    if (error instanceof SessionError) {
      return { session: null, error };
    }
    return {
      session: null,
      error: new SessionError(
        "corrupted-session",
        error instanceof Error ? error.message : String(error),
      ),
    };
  }
}

export function sessionPaths(
  sessionDirectory: string,
  session: AssessmentSession,
): SessionPaths {
  const directory = resolve(sessionDirectory);
  const candidateWorkspace = resolve(directory, session.candidateWorkspace);
  const manifestPath = resolve(directory, session.manifestPath);
  if (
    !isPathInside(directory, candidateWorkspace) ||
    basename(candidateWorkspace) !== "candidate-workspace"
  ) {
    throw new SessionError(
      "corrupted-session",
      "Session metadata points outside the session directory for the candidate workspace.",
    );
  }
  if (!isPathInside(directory, manifestPath)) {
    throw new SessionError(
      "corrupted-session",
      "Session metadata points outside the session directory for the assessment manifest.",
    );
  }
  return {
    directory,
    metadataPath: join(directory, SESSION_FILENAME),
    manifestPath,
    candidateWorkspace,
  };
}

export function isPathInside(parent: string, child: string): boolean {
  const relativePath = relative(resolve(parent), resolve(child));
  return (
    relativePath.length > 0 &&
    relativePath !== ".." &&
    !relativePath.startsWith(`..${sep}`) &&
    !isAbsolute(relativePath)
  );
}

export function writeSessionAtomic(
  sessionDirectory: string,
  session: AssessmentSession,
): void {
  mkdirSync(sessionDirectory, { recursive: true });
  const target = join(sessionDirectory, SESSION_FILENAME);
  const temporary = join(
    sessionDirectory,
    `.session.${process.pid}.${randomBytes(4).toString("hex")}.tmp`,
  );
  try {
    writeFileSync(temporary, `${JSON.stringify(session, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    const message = error instanceof Error ? error.message : String(error);
    throw new SessionError(
      "write-failed",
      `Could not save session metadata at ${target}: ${message}`,
    );
  }
}

export function createRunningSession(
  input: CreateSessionInput,
): AssessmentSession {
  const startedAt = Date.parse(input.startedAt);
  if (Number.isNaN(startedAt)) {
    throw new SessionError("invalid-option", "Invalid session start timestamp.");
  }
  const durationMinutes = validateDurationMinutes(input.durationMinutes);
  const deadline = new Date(
    startedAt + durationMinutes * 60_000,
  ).toISOString();
  return {
    schemaVersion: 1,
    assessmentId: input.assessmentId,
    state: "running",
    createdAt: input.createdAt,
    startedAt: input.startedAt,
    deadline,
    durationMinutes,
    updatedAt: input.startedAt,
    submittedAt: null,
    expiredAt: null,
    lateSubmission: false,
    failureMessage: null,
    repositoryRoot: input.repositoryRoot,
    candidateWorkspace: "candidate-workspace",
    manifestPath: "assessment-manifest.json",
    challengeCount: input.challengeCount,
    testing: input.testing,
    lastTestRun: null,
    pausedAt: null,
    pausedRemainingMs: null,
    completedAt: null,
    ...(input.difficulty ? { difficulty: input.difficulty } : {}),
    ...(input.budget ? { budget: input.budget } : {}),
  };
}

export function remainingMilliseconds(
  session: AssessmentSession,
  now: Date,
): number | null {
  if (session.state === "expired") {
    return 0;
  }
  if (session.state === "paused") {
    return session.pausedRemainingMs ?? null;
  }
  if (session.state !== "running" || !session.deadline) {
    return null;
  }
  return Math.max(0, Date.parse(session.deadline) - now.getTime());
}

export function formatRemaining(milliseconds: number | null): string {
  if (milliseconds === null) {
    return "not running";
  }
  if (milliseconds <= 0) {
    return "expired";
  }
  const totalSeconds = Math.ceil(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  }
  return `${seconds}s`;
}

export function reconcileSession(
  sessionDirectory: string,
  session: AssessmentSession,
  now: Date,
): AssessmentSession {
  if (
    session.state === "running" &&
    session.deadline !== null &&
    now.getTime() >= Date.parse(session.deadline)
  ) {
    const updated: AssessmentSession = {
      ...session,
      state: "expired",
      expiredAt: session.deadline,
      updatedAt: now.toISOString(),
    };
    writeSessionAtomic(sessionDirectory, updated);
    return updated;
  }
  return session;
}

export function loadSession(sessionDirectory: string, now: Date): AssessmentSession {
  return reconcileSession(sessionDirectory, readSession(sessionDirectory), now);
}
