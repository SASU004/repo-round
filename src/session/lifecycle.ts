import {
  loadSession,
  remainingMilliseconds,
  writeSessionAtomic,
} from "./storage.js";
import { AssessmentSession, SessionError } from "./types.js";

export type PauseOutcome = "paused" | "already-paused";
export type ResumeOutcome = "resumed" | "already-running";
export type CompleteOutcome = "completed" | "already-completed";

export interface LifecycleResult<TOutcome extends string> {
  sessionDirectory: string;
  session: AssessmentSession;
  outcome: TOutcome;
}

function invalidState(action: string, session: AssessmentSession): SessionError {
  return new SessionError(
    "invalid-state",
    `The session cannot ${action} while its state is "${session.state}".`,
  );
}

/**
 * Freezes the timer. The remaining time is stored on the session itself, so a
 * paused assessment survives a CLI restart without losing elapsed time.
 */
export function pauseSession(
  sessionDirectory: string,
  now: Date,
): LifecycleResult<PauseOutcome> {
  const session = loadSession(sessionDirectory, now);
  if (session.state === "paused") {
    return { sessionDirectory, session, outcome: "already-paused" };
  }
  if (session.state !== "running") {
    throw invalidState("be paused", session);
  }
  const remaining = remainingMilliseconds(session, now);
  if (remaining === null) {
    throw invalidState("be paused", session);
  }
  const paused: AssessmentSession = {
    ...session,
    state: "paused",
    pausedAt: now.toISOString(),
    pausedRemainingMs: remaining,
    updatedAt: now.toISOString(),
  };
  writeSessionAtomic(sessionDirectory, paused);
  return { sessionDirectory, session: paused, outcome: "paused" };
}

/** Restarts a paused timer from the exact remaining time it was frozen at. */
export function resumeSession(
  sessionDirectory: string,
  now: Date,
): LifecycleResult<ResumeOutcome> {
  const session = loadSession(sessionDirectory, now);
  if (session.state === "running") {
    return { sessionDirectory, session, outcome: "already-running" };
  }
  if (session.state !== "paused") {
    throw invalidState("be resumed", session);
  }
  const remaining = session.pausedRemainingMs ?? 0;
  const resumed: AssessmentSession = {
    ...session,
    state: "running",
    deadline: new Date(now.getTime() + remaining).toISOString(),
    pausedAt: null,
    pausedRemainingMs: null,
    updatedAt: now.toISOString(),
  };
  writeSessionAtomic(sessionDirectory, resumed);
  return { sessionDirectory, session: resumed, outcome: "resumed" };
}

/**
 * Closes a session. Completing is allowed after submission or expiry as well,
 * so a candidate can retire a finished assessment without deleting its state.
 */
export function completeSession(
  sessionDirectory: string,
  now: Date,
): LifecycleResult<CompleteOutcome> {
  const session = loadSession(sessionDirectory, now);
  if (session.state === "completed") {
    return { sessionDirectory, session, outcome: "already-completed" };
  }
  if (
    session.state !== "running" &&
    session.state !== "paused" &&
    session.state !== "submitted" &&
    session.state !== "expired"
  ) {
    throw invalidState("be completed", session);
  }
  const completed: AssessmentSession = {
    ...session,
    state: "completed",
    completedAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  writeSessionAtomic(sessionDirectory, completed);
  return { sessionDirectory, session: completed, outcome: "completed" };
}

export function formatLifecycleResult(
  action: string,
  result: LifecycleResult<string>,
): string {
  const { session } = result;
  const lines = [
    `Repo Round — ${action}`,
    "",
    `Session: ${result.sessionDirectory}`,
    `Assessment: ${session.assessmentId}`,
    `State: ${session.state}`,
  ];
  if (result.outcome.startsWith("already-")) {
    lines.push(`Note: the session was already ${result.outcome.slice("already-".length)}.`);
  }
  return `${lines.join("\n")}\n`;
}
