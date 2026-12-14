import { DetectedTestFramework } from "../assignment/types.js";
import { AssessmentManifest } from "../generation/index.js";
import type { CandidatePlanSummary } from "../plan/artifacts.js";
import { TestRecord } from "../testprep/index.js";

export type ChallengeCompletionStatus =
  | "completed"
  | "partial"
  | "failed"
  | "no-tests"
  /**
   * The challenge's own tests may pass, but a required prerequisite challenge is
   * not complete, so the dependent change cannot be considered done yet.
   */
  | "blocked";

export type IndividualTestStatus =
  | "passed"
  | "failed"
  | "error"
  | "timeout"
  | "skipped";

export interface TestCategoryStats {
  available: number;
  executed: number;
  passed: number;
  failed: number;
  executionErrors: number;
  timeouts: number;
  skipped: number;
}

export interface ChallengeTestBreakdown {
  existing: TestCategoryStats;
  candidateVisibleGenerated: TestCategoryStats;
  privateAssessment: TestCategoryStats;
}

export interface ChallengeEvaluation {
  challengeId: string;
  filePath: string;
  qualifiedName: string;
  functionName: string;
  parentClass: string | null;
  status: ChallengeCompletionStatus;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  executionErrors: number;
  timeouts: number;
  skippedTests: number;
  successPercentage: number | null;
  testBreakdown: ChallengeTestBreakdown;
  notes: string[];
}

export interface EvaluationSummary {
  totalChallenges: number;
  challengesWithTests: number;
  completedChallenges: number;
  partialChallenges: number;
  failedChallenges: number;
  challengesWithoutTests: number;
  /** Challenges whose required prerequisites are not complete. */
  blockedChallenges: number;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  executionErrors: number;
  timeouts: number;
  skippedTests: number;
  overallSuccessPercentage: number | null;
  challengeCompletionPercentage: number | null;
}

export interface ScoringBreakdown {
  method: "equal-test-weighting";
  weightPerTest: 1;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  executionErrors: number;
  timeouts: number;
  skippedTests: number;
  overallSuccessPercentage: number | null;
  challengesCompleted: number;
  totalChallenges: number;
  challengeCompletionPercentage: number | null;
  note: string;
}

export interface TimeMetrics {
  startedAt: string | null;
  submittedAt: string;
  configuredDurationMinutes: number;
  elapsedMs: number;
  elapsedMinutes: number;
  expired: boolean;
  finalState: string;
}

export interface EvaluationExecutionError {
  challengeId: string | null;
  scope: string;
  message: string;
}

export interface EvaluationReport {
  schemaVersion: 1;
  generatedAt: string;
  assessmentId: string;
  projectTitle: string;
  overallStatus: "completed" | "partial" | "failed" | "no-tests";
  testReportAvailable: boolean;
  testFramework: DetectedTestFramework;
  session: {
    finalState: string;
    startedAt: string | null;
    submittedAt: string;
    deadline: string | null;
    durationMinutes: number;
    expired: boolean;
  };
  time: TimeMetrics;
  summary: EvaluationSummary;
  scoring: ScoringBreakdown;
  challenges: ChallengeEvaluation[];
  executionErrors: EvaluationExecutionError[];
  limitations: string[];
  /** Candidate-safe plan summary for plan-driven assessments. */
  plan?: CandidatePlanSummary;
  /** Unique tests, counted once even when several challenges share them. */
  uniqueTests?: {
    totalTests: number;
    passedTests: number;
    failedTests: number;
  };
}

export interface EvaluationCore {
  challenges: ChallengeEvaluation[];
  summary: EvaluationSummary;
  executionErrors: EvaluationExecutionError[];
  limitations: string[];
  manifest: AssessmentManifest;
  testReportAvailable: boolean;
  testFramework: DetectedTestFramework;
}

export type EvaluationErrorCode =
  | "invalid-metadata"
  | "missing-workspace"
  | "python-unavailable"
  | "report-not-found"
  | "report-write-failed"
  | "evaluation-failed";

export class EvaluationError extends Error {
  constructor(
    readonly code: EvaluationErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "EvaluationError";
  }
}

export interface EvaluateSessionInput {
  sessionDirectory: string;
  session: import("../session/index.js").AssessmentSession;
  submissionAt: string;
  timeoutMs?: number;
  pythonPath?: string;
  now?: () => Date;
}

export interface SubmitEvaluationOptions {
  timeoutMs?: number;
  pythonPath?: string;
  now?: () => Date;
}

export interface EvaluationSubmissionResult {
  sessionDirectory: string;
  session: import("../session/index.js").AssessmentSession;
  outcome: import("../session/index.js").SubmitOutcome;
  evaluation: EvaluationReport;
  reportJsonPath: string;
  reportMarkdownPath: string;
  reportCreated: boolean;
}

export interface ReportLocation {
  sessionDirectory: string;
  reportJsonPath: string;
  reportMarkdownPath: string;
  report: EvaluationReport | null;
}

export interface TestExecutionOutcome {
  status: IndividualTestStatus;
  message: string | null;
}

export interface GeneratedFileExecution {
  outcomes: Map<number, IndividualTestStatus>;
  message: string | null;
}

export interface RecordInput {
  record: TestRecord;
}
