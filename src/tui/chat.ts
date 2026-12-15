import type { ChatConversation, ChatMessage } from "../chat/index.js";
import type { ChatSnapshot, ChatViewState } from "./types.js";

/** Matches the assistant service question limit so drafts cannot outgrow it. */
export const CHAT_DRAFT_LIMIT = 2_000;

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;

export function emptyChatState(): ChatViewState {
  return {
    sessionId: null,
    messages: [],
    draft: "",
    pending: null,
    generating: false,
    error: null,
    notice: null,
    scroll: 0,
  };
}

/**
 * Replaces the chat view from the controller. A different session id resets the
 * conversation, draft and scroll so nothing can leak between assessments; the
 * same session keeps whatever the candidate was typing.
 */
export function applyChatSnapshot(
  state: ChatViewState,
  snapshot: ChatSnapshot,
): ChatViewState {
  const sameSession =
    state.sessionId !== null && state.sessionId === snapshot.sessionId;
  return {
    sessionId: snapshot.sessionId,
    messages:
      sameSession && state.generating ? state.messages : snapshot.messages,
    draft: sameSession ? state.draft : "",
    pending: sameSession ? state.pending : null,
    generating: sameSession ? state.generating : false,
    error: snapshot.available ? null : snapshot.problem,
    notice: sameSession ? state.notice : null,
    scroll: sameSession ? state.scroll : 0,
  };
}

/** Appends typed or pasted text to the draft, ignoring control characters. */
export function insertChatText(
  state: ChatViewState,
  text: string,
): ChatViewState {
  const filtered = text.replace(CONTROL_CHARACTERS, "");
  if (!filtered) {
    return state;
  }
  const draft = Array.from(state.draft + filtered)
    .slice(0, CHAT_DRAFT_LIMIT)
    .join("");
  return { ...state, draft, notice: null };
}

/** Removes the last typed character, iterating by code point. */
export function backspaceChatText(state: ChatViewState): ChatViewState {
  if (!state.draft) {
    return state;
  }
  const draft = Array.from(state.draft).slice(0, -1).join("");
  return { ...state, draft };
}

/** Shows the question immediately and marks the assistant as generating. */
export function beginChatTurn(
  state: ChatViewState,
  question: string,
  at: string,
): ChatViewState {
  const message: ChatMessage = { role: "user", content: question, at };
  return {
    ...state,
    messages: [...state.messages, message],
    draft: "",
    pending: "",
    generating: true,
    error: null,
    notice: null,
    scroll: 0,
  };
}

export function appendChatChunk(
  state: ChatViewState,
  text: string,
): ChatViewState {
  if (!state.generating || !text) {
    return state;
  }
  return { ...state, pending: (state.pending ?? "") + text, scroll: 0 };
}

/**
 * Replaces the optimistic turn with the conversation the service persisted.
 * Ignored when no turn is in flight, which is how a late result from a
 * previously active session is dropped instead of overwriting the new one.
 */
export function finishChatTurn(
  state: ChatViewState,
  conversation: ChatConversation,
  notice: string | null = null,
): ChatViewState {
  if (!state.generating) {
    return state;
  }
  return {
    ...state,
    messages: conversation.messages,
    pending: null,
    generating: false,
    error: null,
    notice,
    scroll: 0,
  };
}

export function failChatTurn(
  state: ChatViewState,
  message: string,
): ChatViewState {
  if (!state.generating) {
    return state;
  }
  return {
    ...state,
    pending: null,
    generating: false,
    error: message,
    scroll: 0,
  };
}

/** Positive deltas scroll back through history, negative deltas move forward. */
export function scrollChat(
  state: ChatViewState,
  delta: number,
  maxScroll: number,
): ChatViewState {
  const limit = Math.max(maxScroll, 0);
  const scroll = Math.min(Math.max(state.scroll + delta, 0), limit);
  return scroll === state.scroll ? state : { ...state, scroll };
}

/** Highest useful scroll offset for a rendered line count and visible rows. */
export function chatMaxScroll(lineCount: number, capacity: number): number {
  return Math.max(lineCount - Math.max(capacity, 0), 0);
}

/** Rows visible at the given scroll offset, newest lines last. */
export function sliceChatLines<T>(
  lines: T[],
  capacity: number,
  scroll: number,
): T[] {
  const size = Math.max(capacity, 0);
  if (size === 0) {
    return [];
  }
  const maxScroll = chatMaxScroll(lines.length, size);
  const offset = Math.min(Math.max(scroll, 0), maxScroll);
  const end = lines.length - offset;
  const start = Math.max(end - size, 0);
  return lines.slice(start, end);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
