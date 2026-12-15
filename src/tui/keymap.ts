import type {
  KeyLike,
  KeymapContext,
  TuiAction,
  TuiSnapshot,
  UiState,
} from "./types.js";

/**
 * Maps a raw keypress to one shell action. Pure and terminal-independent, so
 * every shortcut is covered by fast unit tests.
 */
export function resolveTuiAction(
  input: string,
  key: KeyLike,
  context: KeymapContext,
): TuiAction | null {
  if (key.ctrl && input.toLowerCase() === "c") {
    return { type: "quit" };
  }

  // A pending submission owns the next keystroke so it cannot be confirmed by
  // accident while navigating.
  if (context.pendingAction === "submit") {
    if (input === "y") {
      return { type: "confirm-submit" };
    }
    if (input === "n" || key.escape) {
      return { type: "cancel-submit" };
    }
    if (input === "q") {
      return { type: "quit" };
    }
    return null;
  }

  if (context.helpVisible) {
    if (key.escape || input === "?") {
      return { type: "close-help" };
    }
    if (input === "q") {
      return { type: "quit" };
    }
    return null;
  }

  if (key.upArrow || input === "k") {
    return context.focus === "content"
      ? { type: "move-challenge", delta: -1 }
      : { type: "move-selection", delta: -1 };
  }
  if (key.downArrow || input === "j") {
    return context.focus === "content"
      ? { type: "move-challenge", delta: 1 }
      : { type: "move-selection", delta: 1 };
  }
  if (key.return) {
    return context.focus === "sidebar" ? { type: "activate-selection" } : null;
  }
  if (key.tab) {
    return { type: "toggle-focus" };
  }
  if (input === "t") {
    return { type: "run-tests" };
  }
  if (input === "i") {
    return { type: "inspect-status" };
  }
  if (input === "s") {
    return { type: "request-submit" };
  }
  if (input === "r") {
    return { type: "refresh" };
  }
  if (input === "?") {
    return { type: "toggle-help" };
  }
  if (input === "q") {
    return { type: "quit" };
  }
  return null;
}

/** Clamps a selection index into the current list, tolerating an empty list. */
export function clampSelection(index: number, count: number): number {
  if (count <= 0) {
    return 0;
  }
  if (index < 0) {
    return 0;
  }
  if (index >= count) {
    return count - 1;
  }
  return index;
}

/** Moves the cursor by one row without wrapping past either end. */
export function moveSelection(
  index: number,
  delta: number,
  count: number,
): number {
  return clampSelection(index + delta, count);
}

/**
 * Starting cursor position: the active session when there is one, otherwise
 * the first row. The challenge cursor starts on the first challenge.
 */
export function initialUiState(
  snapshot: TuiSnapshot,
  challengeCount = 0,
): UiState {
  const activeIndex = snapshot.sessions.findIndex((session) => session.isActive);
  return {
    selectionIndex: clampSelection(
      activeIndex === -1 ? 0 : activeIndex,
      snapshot.sessions.length,
    ),
    challengeIndex: clampSelection(0, challengeCount),
    focus: "sidebar",
    helpVisible: false,
    message: null,
    pendingAction: null,
  };
}

/**
 * Applies a navigation action to the view state. Actions with side effects
 * (`activate-selection`, `refresh`, `quit`, assessment actions) leave the state
 * to the shell, which owns the controller, but navigation stays testable in
 * isolation.
 */
export function reduceUiState(
  state: UiState,
  action: TuiAction,
  sessionCount: number,
  challengeCount = 0,
): UiState {
  switch (action.type) {
    case "move-selection":
      return {
        ...state,
        selectionIndex: moveSelection(
          state.selectionIndex,
          action.delta,
          sessionCount,
        ),
      };
    case "move-challenge":
      return {
        ...state,
        challengeIndex: moveSelection(
          state.challengeIndex,
          action.delta,
          challengeCount,
        ),
      };
    case "toggle-focus":
      return { ...state, focus: state.focus === "sidebar" ? "content" : "sidebar" };
    case "toggle-help":
      return { ...state, helpVisible: !state.helpVisible };
    case "close-help":
      return { ...state, helpVisible: false };
    case "request-submit":
      return {
        ...state,
        pendingAction: "submit",
        message: "Press y to submit and evaluate, or n to cancel.",
      };
    case "cancel-submit":
      return { ...state, pendingAction: null, message: "Submission cancelled." };
    default:
      return state;
  }
}

/** The session under the cursor, or null when the list is empty. */
export function selectedSession(
  state: UiState,
  snapshot: TuiSnapshot,
): TuiSnapshot["sessions"][number] | null {
  return snapshot.sessions[state.selectionIndex] ?? null;
}

/** The challenge under the workspace cursor, or null when there is none. */
export function selectedChallenge<T>(
  challenges: T[],
  state: UiState,
): T | null {
  return challenges[state.challengeIndex] ?? null;
}
