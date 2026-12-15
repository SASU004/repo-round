import {
  backspaceChatText,
  emptyChatState,
  insertChatText,
} from "./chat.js";
import type {
  KeyLike,
  KeymapContext,
  TuiAction,
  TuiSnapshot,
  UiState,
} from "./types.js";

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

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

  if (context.view === "chat") {
    return resolveChatAction(input, key, context);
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
  if (input === "c") {
    return { type: "toggle-chat" };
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

/**
 * The chat panel is a text field, so plain letters type instead of running
 * commands. Escape returns to the workspace and quit stays on Ctrl+C.
 */
function resolveChatAction(
  input: string,
  key: KeyLike,
  context: KeymapContext,
): TuiAction | null {
  if (key.escape) {
    return { type: "close-chat" };
  }
  if (key.return) {
    if (context.chatGenerating || (context.chatDraft ?? "").trim() === "") {
      return null;
    }
    return { type: "chat-send" };
  }
  if (key.backspace || key.delete) {
    return { type: "chat-backspace" };
  }
  if (key.pageUp) {
    return { type: "chat-scroll", delta: 5 };
  }
  if (key.pageDown) {
    return { type: "chat-scroll", delta: -5 };
  }
  if (key.upArrow) {
    return { type: "chat-scroll", delta: 1 };
  }
  if (key.downArrow) {
    return { type: "chat-scroll", delta: -1 };
  }
  if (key.ctrl) {
    const lower = input.toLowerCase();
    if (lower === "l") {
      return { type: "chat-clear" };
    }
    if (lower === "u") {
      return { type: "chat-scroll", delta: 5 };
    }
    if (lower === "d") {
      return { type: "chat-scroll", delta: -5 };
    }
    if (lower === "a" && context.chatConsentRequired) {
      return { type: "consent-chat" };
    }
    return null;
  }
  if (input && !CONTROL_CHARACTERS.test(input)) {
    return { type: "chat-insert", text: input };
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
 * the first row. The challenge cursor starts on the first challenge and the
 * workspace is the initial view.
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
    view: "workspace",
    helpVisible: false,
    message: null,
    pendingAction: null,
    chat: emptyChatState(),
  };
}

/**
 * Applies a navigation action to the view state. Actions with side effects
 * (`activate-selection`, `refresh`, `quit`, assessment actions, chat turns)
 * leave the state to the shell, which owns the controller, but navigation stays
 * testable in isolation.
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
    case "toggle-chat":
      return { ...state, view: "chat", helpVisible: false, message: null };
    case "close-chat":
      return { ...state, view: "workspace" };
    case "chat-insert":
      return { ...state, chat: insertChatText(state.chat, action.text) };
    case "chat-backspace":
      return { ...state, chat: backspaceChatText(state.chat) };
    case "chat-scroll":
      return {
        ...state,
        chat: {
          ...state.chat,
          scroll: Math.max(state.chat.scroll + action.delta, 0),
        },
      };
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
