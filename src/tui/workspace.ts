import type { EvaluationReport } from "../evaluation/index.js";
import type { AssessmentSession } from "../session/index.js";
import type {
  ChallengeStatus,
  ChallengeView,
  SessionSummary,
  WorkspaceManifest,
  WorkspaceSnapshot,
} from "./types.js";

export interface WorkspaceInput {
  session: AssessmentSession | null;
  summary: SessionSummary | null;
  manifest: WorkspaceManifest | null;
  report: EvaluationReport | null;
  testsAvailable: boolean;
  testAvailabilityReason: string;
  workspaceExists: boolean;
  problem: string | null;
}

/** Evaluation statuses mapped onto the four statuses the workspace shows. */
const REPORT_STATUS: Record<
  EvaluationReport["challenges"][number]["status"],
  ChallengeStatus
> = {
  completed: "completed",
  partial: "in-progress",
  failed: "failed",
  blocked: "pending",
  "no-tests": "pending",
};

/**
 * Picks a challenge status. A written evaluation report is authoritative; while
 * the assessment is still running every challenge is in progress, and without a
 * report nothing can be called complete or failed.
 */
export function challengeStatusFor(
  state: AssessmentSession["state"] | null,
  evaluation: EvaluationReport["challenges"][number] | null,
): ChallengeStatus {
  if (evaluation) {
    return REPORT_STATUS[evaluation.status];
  }
  if (state === "running" || state === "paused") {
    return "in-progress";
  }
  return "pending";
}

function toChallengeView(
  challenge: WorkspaceManifest["challenges"][number],
  index: number,
  state: AssessmentSession["state"] | null,
  evaluation: EvaluationReport["challenges"][number] | null,
): ChallengeView {
  const description = challenge.description ?? null;
  return {
    challengeId: challenge.challengeId,
    index,
    title: description?.title?.trim() || challenge.functionName,
    filePath: challenge.filePath,
    qualifiedName: challenge.qualifiedName,
    functionName: challenge.functionName,
    difficulty: challenge.difficulty ?? null,
    status: challengeStatusFor(state, evaluation),
    description,
    tests: evaluation
      ? {
          total: evaluation.totalTests,
          passed: evaluation.passedTests,
          failed: evaluation.failedTests,
        }
      : null,
    notes: evaluation?.notes ?? [],
  };
}

/**
 * Projects persisted session data into the workspace view model. Pure: all
 * reads happen in the controller, which keeps components and this projection
 * free of I/O.
 */
export function buildWorkspace(input: WorkspaceInput): WorkspaceSnapshot {
  const { session, summary, manifest, report } = input;
  const evaluations = new Map(
    (report?.challenges ?? []).map((challenge) => [challenge.challengeId, challenge]),
  );
  const challenges = (manifest?.challenges ?? []).map((challenge, index) =>
    toChallengeView(
      challenge,
      index,
      session?.state ?? null,
      evaluations.get(challenge.challengeId) ?? null,
    ),
  );

  return {
    session,
    summary,
    challenges,
    report,
    lastTestRun: session?.lastTestRun ?? null,
    testsAvailable: input.testsAvailable,
    testAvailabilityReason: input.testAvailabilityReason,
    workspaceExists: input.workspaceExists,
    manifestAvailable: manifest !== null,
    problem: input.problem,
  };
}

export function emptyWorkspace(problem: string | null): WorkspaceSnapshot {
  return {
    session: null,
    summary: null,
    challenges: [],
    report: null,
    lastTestRun: null,
    testsAvailable: false,
    testAvailabilityReason: "no active session",
    workspaceExists: false,
    manifestAvailable: false,
    problem,
  };
}
