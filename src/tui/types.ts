import type { SessionState } from "../session/index.js";

/** Panels the shell can focus; the shell keeps both visible at all times. */
export type TuiFocus = "sidebar" | "content";

/** One row in the sidebar, derived from persisted session metadata. */
export interface SessionSummary {
  sessionId: string;
  state: SessionState | "unknown";
  challengeCount: number;
  remainingMs: number | null;
  isActive: boolean;
  createdAt: string;
  directory: string;
  /** Populated when the session directory could not be read; never thrown. */
  error: string | null;
}

/** Everything the shell needs to draw one frame. */
export interface TuiSnapshot {
  root: string;
  activeSessionId: string | null;
  sessions: SessionSummary[];
  /** Set when the session registry itself could not be read. */
  problem: string | null;
}

export interface ActivationResult {
  snapshot: TuiSnapshot;
  ok: boolean;
  message: string;
}

/**
 * The shell never touches the filesystem. Every read or write of session state
 * goes through this interface so components stay presentational.
 */
export interface TuiController {
  load(): TuiSnapshot;
  activate(sessionId: string): ActivationResult;
}

/** Pure, serialisable view state so navigation can be tested without Ink. */
export interface UiState {
  selectionIndex: number;
  focus: TuiFocus;
  helpVisible: boolean;
  message: string | null;
}

export type TuiAction =
  | { type: "quit" }
  | { type: "move-selection"; delta: 1 | -1 }
  | { type: "activate-selection" }
  | { type: "toggle-focus" }
  | { type: "refresh" }
  | { type: "toggle-help" }
  | { type: "close-help" };

/** The subset of Ink's key object the keymap needs. */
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
}
