import type { ChallengeDescription } from "../assignment/types.js";
import type { ManifestChallenge } from "../generation/index.js";
import type { EvaluationReport } from "../evaluation/index.js";
import type { DifficultyLevel } from "../plan/types.js";
import type {
  AssessmentSession,
  SessionState,
  SessionTestRun,
} from "../session/index.js";

export type TuiFocus = "sidebar" | "content";

/** Coarse challenge status shown in the workspace list. */
export type ChallengeStatus = "pending" | "in-progress" | "completed" | "failed";

export interface SessionSummary {
  sessionId: string;
  state: SessionState | "unknown";
  challengeCount: number;
  remainingMs: number | null;
  isActive: boolean;
  createdAt: string;
  directory: string;
  error: string | null;
}

export interface TuiSnapshot {
  root: string;
  activeSessionId: string | null;
  sessions: SessionSummary[];
  problem: string | null;
}

/** One challenge row plus the candidate-facing detail for the selected one. */
export interface ChallengeView {
  challengeId: string;
  index: number;
  title: string;
  filePath: string;
  qualifiedName: string;
  functionName: string;
  difficulty: DifficultyLevel | null;
  status: ChallengeStatus;
  description: ChallengeDescription | null;
  /** Per-challenge test counts, available once the assessment is evaluated. */
  tests: { total: number; passed: number; failed: number } | null;
  notes: string[];
}

/**
 * Everything the assessment workspace renders for the active session. Built by
 * the controller from persisted session, manifest and report data, so the
 * components stay purely presentational.
 */
export interface WorkspaceSnapshot {
  session: AssessmentSession | null;
  summary: SessionSummary | null;
  challenges: ChallengeView[];
  report: EvaluationReport | null;
  lastTestRun: SessionTestRun | null;
  testsAvailable: boolean;
  testAvailabilityReason: string;
  workspaceExists: boolean;
  manifestAvailable: boolean;
  problem: string | null;
}

export interface ActivationResult {
  snapshot: TuiSnapshot;
  ok: boolean;
  message: string;
}

export interface ActionResult {
  snapshot: TuiSnapshot;
  workspace: WorkspaceSnapshot;
  ok: boolean;
  message: string;
}

export interface TuiController {
  load(): TuiSnapshot;
  activate(sessionId: string): ActivationResult;
  /** Active-session assessment state, including challenges and test results. */
  workspace(): WorkspaceSnapshot;
  runTests(): ActionResult;
  submit(): ActionResult;
  inspectStatus(): ActionResult;
}

export interface UiState {
  selectionIndex: number;
  challengeIndex: number;
  focus: TuiFocus;
  helpVisible: boolean;
  message: string | null;
  /** Set while a destructive action waits for `y`/`n` confirmation. */
  pendingAction: "submit" | null;
}

export type TuiAction =
  | { type: "quit" }
  | { type: "move-selection"; delta: 1 | -1 }
  | { type: "move-challenge"; delta: 1 | -1 }
  | { type: "activate-selection" }
  | { type: "toggle-focus" }
  | { type: "refresh" }
  | { type: "toggle-help" }
  | { type: "close-help" }
  | { type: "run-tests" }
  | { type: "inspect-status" }
  | { type: "request-submit" }
  | { type: "cancel-submit" }
  | { type: "confirm-submit" };

export interface KeyLike {
  upArrow?: boolean;
  downArrow?: boolean;
  return?: boolean;
  escape?: boolean;
  tab?: boolean;
  ctrl?: boolean;
  shift?: boolean;
}

export interface KeymapContext {
  focus: TuiFocus;
  selectionIndex: number;
  sessionCount: number;
  helpVisible: boolean;
  challengeCount: number;
  challengeIndex: number;
  pendingAction: "submit" | null;
}

/** Minimal shape needed to project plan challenges into the workspace. */
export type WorkspaceManifest = {
  challenges: ManifestChallenge[];
  difficulty?: DifficultyLevel;
};
