import { DetectedTestFramework } from "../assignment/types.js";
import type { DifficultyLevel } from "../plan/types.js";

export type SessionState =
  | "preparing"
  | "running"
  | "paused"
  | "submitted"
  | "expired"
  | "completed"
  | "failed";

export interface SessionTestInfo {
  framework: DetectedTestFramework;
  command: string | null;
  available: boolean;
  generatedTests: number;
}

export interface SessionTestRun {
  startedAt: string;
  finishedAt: string;
  framework: DetectedTestFramework;
  command: string[];
  exitCode: number | null;
  timedOut: boolean;
  passed: boolean;
  durationMs: number;
}

export interface AssessmentSession {
  schemaVersion: 1;
  assessmentId: string;
  state: SessionState;
  createdAt: string;
  startedAt: string | null;
  deadline: string | null;
  durationMinutes: number;
  updatedAt: string;
  submittedAt: string | null;
  expiredAt: string | null;
  lateSubmission: boolean;
  failureMessage: string | null;
  repositoryRoot: string | null;
  /** Session-relative path to the candidate workspace. */
  candidateWorkspace: string;
  /** Session-relative path to the candidate-facing manifest. */
  manifestPath: string;
  challengeCount: number;
  testing: SessionTestInfo;
  lastTestRun: SessionTestRun | null;
  /** Set while the assessment timer is paused; absent for legacy sessions. */
  pausedAt?: string | null;
  /** Frozen remaining milliseconds captured when the session was paused. */
  pausedRemainingMs?: number | null;
  /** Set once the candidate explicitly closes the session. */
  completedAt?: string | null;
  /** Difficulty band of a plan-driven assessment; absent for legacy sessions. */
  difficulty?: DifficultyLevel;
  /** Difficulty-derived budget; absent for legacy sessions. */
  budget?: SessionBudget;
}

export interface SessionBudget {
  derivedMinutes: number;
  overrideMinutes: number | null;
  appliedMinutes: number;
  cappedBy: "none" | "minimum" | "maximum" | "override";
}

export type SessionErrorCode =
  | "session-not-found"
  | "session-exists"
  | "missing-metadata"
  | "corrupted-session"
  | "invalid-state"
  | "invalid-option"
  | "missing-workspace"
  | "python-unavailable"
  | "test-framework-unavailable"
  | "test-execution-failed"
  | "preparation-failed"
  | "session-expired"
  | "submission-expired"
  | "write-failed";

export class SessionError extends Error {
  constructor(
    readonly code: SessionErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "SessionError";
  }
}

export interface SessionPaths {
  directory: string;
  metadataPath: string;
  manifestPath: string;
  candidateWorkspace: string;
}

export interface CreateSessionInput {
  assessmentId: string;
  durationMinutes: number;
  createdAt: string;
  startedAt: string;
  challengeCount: number;
  repositoryRoot: string | null;
  testing: SessionTestInfo;
  difficulty?: DifficultyLevel;
  budget?: SessionBudget;
}

export interface SessionTestRunOutcome {
  session: AssessmentSession;
  run: SessionTestRun;
  output: string;
}

export type SubmitOutcome =
  | "submitted"
  | "already-submitted"
  | "expired"
  | "late-submission-recorded";

export interface SubmitResult {
  sessionDirectory: string;
  session: AssessmentSession;
  outcome: SubmitOutcome;
}
