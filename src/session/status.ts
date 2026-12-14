import { existsSync } from "fs";
import { join } from "path";
import {
  formatRemaining,
  loadSession,
  remainingMilliseconds,
  sessionPaths,
} from "./storage.js";
import { resolveSessionDirectory } from "./registry.js";
import { AssessmentSession, SessionError } from "./types.js";

export interface SessionStatus {
  sessionDirectory: string;
  session: AssessmentSession;
  workspaceExists: boolean;
  manifestExists: boolean;
  testsAvailable: boolean;
  testAvailabilityReason: string;
  reportAvailable: boolean;
}

export function getSessionStatus(cwd: string, now: Date): SessionStatus {
  const sessionDirectory = resolveSessionDirectory(cwd);
  if (!sessionDirectory) {
    throw new SessionError(
      "session-not-found",
      "No assessment session was found. Run `repo-round start` inside a Python project to begin.",
    );
  }

  const session = loadSession(sessionDirectory, now);
  const paths = sessionPaths(sessionDirectory, session);
  const workspaceExists = existsSync(paths.candidateWorkspace);
  const manifestExists = existsSync(paths.manifestPath);
  const reportAvailable = existsSync(
    join(sessionDirectory, "results", "report.json"),
  );

  let testsAvailable = false;
  let testAvailabilityReason: string;
  if (session.state !== "running") {
    testAvailabilityReason = `session is ${session.state}`;
  } else if (!workspaceExists) {
    testAvailabilityReason = "candidate workspace is missing";
  } else if (!manifestExists) {
    testAvailabilityReason = "assessment manifest is missing";
  } else if (!session.testing.available) {
    testAvailabilityReason = "no supported test framework was detected";
  } else {
    testsAvailable = true;
    testAvailabilityReason = "ready";
  }

  return {
    sessionDirectory,
    session,
    workspaceExists,
    manifestExists,
    testsAvailable,
    testAvailabilityReason,
    reportAvailable,
  };
}

function stateLabel(state: AssessmentSession["state"]): string {
  return state.charAt(0).toUpperCase() + state.slice(1);
}

export function formatStatus(status: SessionStatus, now: Date): string {
  const { session } = status;
  const remaining = formatRemaining(remainingMilliseconds(session, now));
  const tests = status.testsAvailable
    ? `available (${session.testing.framework}${
        session.testing.generatedTests > 0
          ? `, ${session.testing.generatedTests} generated test(s)`
          : ""
      })`
    : `unavailable — ${status.testAvailabilityReason}`;

  const lines = [
    "Repo Round — Assessment status",
    "",
    `Assessment: ${session.assessmentId}`,
    `State: ${stateLabel(session.state)}`,
    `Configured duration: ${session.durationMinutes} minute(s)`,
  ];

  if (session.startedAt) {
    lines.push(`Started: ${session.startedAt}`);
  }
  if (session.deadline) {
    lines.push(`Deadline: ${session.deadline}`);
  }
  lines.push(`Remaining: ${remaining}`);
  lines.push(`Challenges: ${session.challengeCount}`);
  lines.push(`Tests: ${tests}`);
  lines.push(
    `Report: ${
      status.reportAvailable
        ? "available in results/report.json and results/report.md"
        : "not generated"
    }`,
  );
  lines.push(
    `Candidate workspace: ${status.workspaceExists ? session.candidateWorkspace : `${session.candidateWorkspace} (missing)`}`,
  );
  lines.push(`Session directory: ${status.sessionDirectory}`);

  if (session.lastTestRun) {
    lines.push(
      `Last test run: ${session.lastTestRun.passed ? "passed" : "failed"}${
        session.lastTestRun.timedOut ? " (timed out)" : ""
      } at ${session.lastTestRun.finishedAt}`,
    );
  }
  if (session.submittedAt) {
    lines.push(
      `Submitted: ${session.submittedAt}${session.lateSubmission ? " (late; deadline had passed)" : ""}`,
    );
  }
  if (session.state === "expired") {
    lines.push("");
    lines.push(
      "The assessment time limit has passed. Submission can record a late timestamp, but the round remains expired.",
    );
  }
  if (session.state === "paused") {
    lines.push("");
    lines.push(
      `The timer is paused with ${remaining} left. Resume it with \`repo-round sessions resume\`.`,
    );
  }
  if (session.state === "completed") {
    lines.push("");
    lines.push(
      "This session is completed. Its state, timer and chat history are preserved.",
    );
  }
  if (session.state === "submitted") {
    lines.push("");
    lines.push(
      "This assessment has been submitted. Start a new assessment from another project when ready.",
    );
  }

  return `${lines.join("\n")}\n`;
}
