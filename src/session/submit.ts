import {
  findSessionDirectory,
  loadSession,
  reconcileSession,
  writeSessionAtomic,
} from "./storage";
import { AssessmentSession, SessionError, SubmitOutcome, SubmitResult } from "./types";

function formatTimestamp(date: Date): string {
  return date.toISOString();
}

/**
 * Finalizes an active session. An expired session can record a late
 * submission timestamp, but it remains expired and never becomes submitted.
 */
export function submitAssessment(cwd: string, now: Date = new Date()): SubmitResult {
  const sessionDirectory = findSessionDirectory(cwd);
  if (!sessionDirectory) {
    throw new SessionError(
      "session-not-found",
      "No assessment session was found. Run `repo-round start` inside a Python project first.",
    );
  }

  let session = loadSession(sessionDirectory, now);
  if (session.state === "failed" || session.state === "preparing") {
    throw new SessionError(
      "invalid-state",
      `The assessment cannot be submitted while its state is "${session.state}".`,
    );
  }

  if (session.state === "submitted") {
    return { sessionDirectory, session, outcome: "already-submitted" };
  }

  if (session.state === "expired") {
    if (session.submittedAt) {
      return { sessionDirectory, session, outcome: "expired" };
    }
    session = {
      ...session,
      submittedAt: formatTimestamp(now),
      lateSubmission: true,
      updatedAt: formatTimestamp(now),
    };
    writeSessionAtomic(sessionDirectory, session);
    return {
      sessionDirectory,
      session,
      outcome: "late-submission-recorded",
    };
  }

  session = reconcileSession(sessionDirectory, session, now);
  if (session.state === "expired") {
    if (!session.submittedAt) {
      session = {
        ...session,
        submittedAt: formatTimestamp(now),
        lateSubmission: true,
        updatedAt: formatTimestamp(now),
      };
      writeSessionAtomic(sessionDirectory, session);
    }
    return { sessionDirectory, session, outcome: "expired" };
  }

  const submitted: AssessmentSession = {
    ...session,
    state: "submitted",
    submittedAt: formatTimestamp(now),
    lateSubmission: false,
    updatedAt: formatTimestamp(now),
  };
  writeSessionAtomic(sessionDirectory, submitted);
  return {
    sessionDirectory,
    session: submitted,
    outcome: "submitted",
  };
}

export function formatSubmitResult(result: SubmitResult): string {
  const { session, outcome } = result;
  const lines = ["Repo Round — Submission", ""];

  if (outcome === "submitted") {
    lines.push(`Assessment ${session.assessmentId} submitted.`);
    lines.push(`Submitted at: ${session.submittedAt}`);
  } else if (outcome === "already-submitted") {
    lines.push(`Assessment ${session.assessmentId} was already submitted.`);
    lines.push(`Submitted at: ${session.submittedAt}`);
  } else if (outcome === "late-submission-recorded") {
    lines.push(
      `Assessment ${session.assessmentId} had already expired. A late submission timestamp was recorded.`,
    );
    lines.push(`Recorded at: ${session.submittedAt}`);
  } else {
    lines.push(
      `Assessment ${session.assessmentId} remains expired; it was not active at submission time.`,
    );
    if (session.submittedAt) {
      lines.push(`Late submission already recorded at: ${session.submittedAt}`);
    }
  }

  lines.push(
    "",
    "Final evaluation and performance reporting are not implemented yet. Session state has been saved.",
  );
  return `${lines.join("\n")}\n`;
}

export function submitOutcomeExitCode(outcome: SubmitOutcome): number {
  return outcome === "submitted" || outcome === "already-submitted" ? 0 : 1;
}
