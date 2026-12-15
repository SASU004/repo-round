import { existsSync, readFileSync } from "fs";
import { join } from "path";
import {
  activateSession,
  defaultSessionRoot,
  findSessionRoot,
  formatRemaining,
  getSessionStatus,
  listSessions,
  loadSession,
  remainingMilliseconds,
  runSessionTests,
} from "../session/index.js";
import { readEvaluationReport, submitAndEvaluate } from "../evaluation/index.js";
import type {
  ActionResult,
  ActivationResult,
  SessionSummary,
  TuiController,
  TuiSnapshot,
  WorkspaceManifest,
  WorkspaceSnapshot,
} from "./types.js";
import { buildWorkspace, emptyWorkspace } from "./workspace.js";

export interface TuiControllerOptions {
  cwd: string;
  now?: () => Date;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function emptySnapshot(root: string, problem: string | null): TuiSnapshot {
  return { root, activeSessionId: null, sessions: [], problem };
}

function isManifestChallenge(value: unknown): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.challengeId === "string" &&
    typeof record.filePath === "string" &&
    typeof record.qualifiedName === "string" &&
    typeof record.functionName === "string"
  );
}

/**
 * Reads only the candidate-safe manifest fields the workspace needs. A missing
 * or malformed manifest is reported as null rather than failing the shell.
 */
function readWorkspaceManifest(path: string): WorkspaceManifest | null {
  if (!existsSync(path)) {
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as {
      challenges?: unknown;
      difficulty?: unknown;
    };
    if (!Array.isArray(parsed.challenges)) {
      return null;
    }
    const challenges = parsed.challenges.filter(isManifestChallenge);
    if (challenges.length === 0) {
      return null;
    }
    return {
      challenges: challenges as WorkspaceManifest["challenges"],
      difficulty:
        parsed.difficulty === "easy" ||
        parsed.difficulty === "medium" ||
        parsed.difficulty === "hard"
          ? parsed.difficulty
          : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Bridges the session, assessment and evaluation services and the shell. All
 * filesystem access and every assessment action lives here so components only
 * ever receive plain data.
 */
export function createTuiController(options: TuiControllerOptions): TuiController {
  const { cwd } = options;
  const now = options.now ?? (() => new Date());

  const sessionRoot = (): string =>
    findSessionRoot(cwd) ?? defaultSessionRoot(cwd);

  const load = (): TuiSnapshot => {
    const root = sessionRoot();
    try {
      const listing = listSessions(root, now());
      const sessions: SessionSummary[] = listing.sessions.map((entry) => ({
        sessionId: entry.sessionId,
        state: entry.session?.state ?? "unknown",
        challengeCount: entry.session?.challengeCount ?? 0,
        remainingMs: entry.remainingMs,
        isActive: entry.isActive,
        createdAt: entry.createdAt,
        directory: entry.directory,
        error: entry.error ? entry.error.message : null,
      }));
      return {
        root: listing.root,
        activeSessionId: listing.activeSessionId,
        sessions,
        problem: null,
      };
    } catch (error) {
      return emptySnapshot(root, messageOf(error));
    }
  };

  const activate = (sessionId: string): ActivationResult => {
    try {
      activateSession(sessionRoot(), sessionId, now());
    } catch (error) {
      return { snapshot: load(), ok: false, message: messageOf(error) };
    }
    return {
      snapshot: load(),
      ok: true,
      message: `Switched to "${sessionId}".`,
    };
  };

  const workspace = (): WorkspaceSnapshot => {
    const snapshot = load();
    if (snapshot.problem) {
      return emptyWorkspace(snapshot.problem);
    }
    const summary = snapshot.sessions.find((session) => session.isActive) ?? null;
    if (!summary) {
      return emptyWorkspace(null);
    }
    try {
      const session = loadSession(summary.directory, now());
      const manifest = readWorkspaceManifest(
        join(summary.directory, session.manifestPath),
      );
      let report = null;
      try {
        report = readEvaluationReport(summary.directory);
      } catch {
        report = null;
      }

      let testsAvailable = session.testing.available;
      let testAvailabilityReason = session.testing.available
        ? "ready"
        : "no supported test framework was detected";
      let workspaceExists = existsSync(join(summary.directory, session.candidateWorkspace));
      try {
        const status = getSessionStatus(cwd, now());
        testsAvailable = status.testsAvailable;
        testAvailabilityReason = status.testAvailabilityReason;
        workspaceExists = status.workspaceExists;
      } catch {
        // The active registry entry may not resolve from this working directory;
        // the persisted session facts above still describe the workspace.
      }

      return buildWorkspace({
        session,
        summary,
        manifest,
        report,
        testsAvailable,
        testAvailabilityReason,
        workspaceExists,
        problem: null,
      });
    } catch (error) {
      return emptyWorkspace(messageOf(error));
    }
  };

  const result = (ok: boolean, message: string): ActionResult => ({
    snapshot: load(),
    workspace: workspace(),
    ok,
    message,
  });

  const runTests = (): ActionResult => {
    try {
      const outcome = runSessionTests(cwd, { now });
      return result(
        outcome.run.passed,
        outcome.run.passed
          ? "Tests passed."
          : "Tests failed; press i for the assessment status.",
      );
    } catch (error) {
      return result(false, messageOf(error));
    }
  };

  const submit = (): ActionResult => {
    try {
      const outcome = submitAndEvaluate(cwd, { now });
      const message =
        outcome.outcome === "already-submitted"
          ? "Assessment was already submitted."
          : outcome.outcome === "expired"
            ? "The assessment had expired; its evaluation was recorded."
            : outcome.outcome === "late-submission-recorded"
              ? "Submitted after the deadline; evaluation recorded."
              : "Assessment submitted and evaluated.";
      return result(true, message);
    } catch (error) {
      return result(false, messageOf(error));
    }
  };

  const inspectStatus = (): ActionResult => {
    try {
      const status = getSessionStatus(cwd, now());
      const remaining = formatRemaining(
        remainingMilliseconds(status.session, now()),
      );
      const parts = [
        `State ${status.session.state}`,
        `remaining ${remaining}`,
        status.testsAvailable
          ? "tests ready"
          : `tests unavailable (${status.testAvailabilityReason})`,
        status.workspaceExists ? "workspace present" : "workspace missing",
        status.reportAvailable ? "report available" : "no report yet",
      ];
      return result(true, parts.join(" - "));
    } catch (error) {
      return result(false, messageOf(error));
    }
  };

  return { load, activate, workspace, runTests, submit, inspectStatus };
}
