import type { ChallengeDescription } from "../assignment/types.js";
import type { ChatMessage, ChatTurnEvent } from "../chat/index.js";
import type { ManifestChallenge } from "../generation/index.js";
import type { EvaluationReport } from "../evaluation/index.js";
import type { DifficultyLevel } from "../plan/types.js";
import type {
  AssessmentSession,
  SessionState,
  SessionTestRun,
} from "../session/index.js";

export type TuiFocus = "sidebar" | "content";

/** Which panel fills the main column: the assessment workspace or the chat. */
export type TuiView = "workspace" | "chat";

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

/**
 * Candidate assistant availability and persisted history for one session. The
 * controller never returns another session's conversation here, which is what
 * keeps chat history isolated per assessment.
 */
export interface ChatSnapshot {
  available: boolean;
  /** Registry session id; changes whenever the active session changes. */
  sessionId: string | null;
  assessmentId: string | null;
  provider: string | null;
  model: string | null;
  messages: ChatMessage[];
  problem: string | null;
  /** `ChatError` code when the problem came from the assistant service. */
  problemCode: string | null;
}

/** View-only chat state: the draft, the streamed turn and the scroll offset. */
export interface ChatViewState {
  sessionId: string | null;
  messages: ChatMessage[];
  draft: string;
  /** Assistant text received so far for the turn in flight, if any. */
  pending: string | null;
  generating: boolean;
  error: string | null;
  notice: string | null;
  /** Lines scrolled back from the newest message. Zero means the latest. */
  scroll: number;
}

export interface TuiController {
  load(): TuiSnapshot;
  activate(sessionId: string): ActivationResult;
  /** Active-session assessment state, including challenges and test results. */
  workspace(): WorkspaceSnapshot;
  runTests(): ActionResult;
  submit(): ActionResult;
  inspectStatus(): ActionResult;
  /**
   * Candidate assistant state for the active session. `consent` mirrors the
   * CLI `--ai` flag for cloud providers and is never assumed.
   */
  chat(consent?: boolean): ChatSnapshot;
  /** Streams one assistant turn. Call `chat()` first so a session is open. */
  askChat(question: string): AsyncGenerator<ChatTurnEvent>;
  /** Clears the active session's persisted conversation. */
  clearChat(): ChatSnapshot;
}

export interface UiState {
  selectionIndex: number;
  challengeIndex: number;
  focus: TuiFocus;
  view: TuiView;
  helpVisible: boolean;
  message: string | null;
  /** Set while a destructive action waits for `y`/`n` confirmation. */
  pendingAction: "submit" | null;
  chat: ChatViewState;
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
  | { type: "confirm-submit" }
  | { type: "toggle-chat" }
  | { type: "close-chat" }
  | { type: "chat-insert"; text: string }
  | { type: "chat-backspace" }
  | { type: "chat-send" }
  | { type: "chat-clear" }
  | { type: "chat-scroll"; delta: number }
  | { type: "consent-chat" };

export interface KeyLike {
  upArrow?: boolean;
  downArrow?: boolean;
  leftArrow?: boolean;
  rightArrow?: boolean;
  return?: boolean;
  escape?: boolean;
  tab?: boolean;
  backspace?: boolean;
  delete?: boolean;
  pageUp?: boolean;
  pageDown?: boolean;
  ctrl?: boolean;
  shift?: boolean;
}

export interface KeymapContext {
  view: TuiView;
  focus: TuiFocus;
  selectionIndex: number;
  sessionCount: number;
  helpVisible: boolean;
  challengeCount: number;
  challengeIndex: number;
  pendingAction: "submit" | null;
  chatDraft: string;
  chatGenerating: boolean;
  chatConsentRequired: boolean;
}

/** Minimal shape needed to project plan challenges into the workspace. */
export type WorkspaceManifest = {
  challenges: ManifestChallenge[];
  difficulty?: DifficultyLevel;
};
