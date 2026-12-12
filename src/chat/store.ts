import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "fs";
import { join } from "path";
import {
  ChatConversation,
  ChatLimits,
  ChatError,
  DEFAULT_CHAT_LIMITS,
  chatConversationSchema,
} from "./types.js";

export const CONVERSATIONS_DIRECTORY = "conversations";
export const CONVERSATION_FILENAME = "assistant.json";

export function conversationDirectory(sessionDirectory: string): string {
  return join(sessionDirectory, CONVERSATIONS_DIRECTORY);
}

export function conversationPath(sessionDirectory: string): string {
  return join(conversationDirectory(sessionDirectory), CONVERSATION_FILENAME);
}

export function emptyConversation(
  assessmentId: string,
  at: string,
): ChatConversation {
  return {
    schemaVersion: 1,
    assessmentId,
    createdAt: at,
    updatedAt: at,
    messages: [],
  };
}

function safeId(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 80) || "unknown";
}

function archiveConversation(
  sessionDirectory: string,
  reason: "corrupt" | "previous-assessment",
  at: string,
): void {
  const path = conversationPath(sessionDirectory);
  const stamp = at.replace(/[^0-9]/g, "").slice(0, 14);
  const target = join(
    conversationDirectory(sessionDirectory),
    reason === "corrupt"
      ? `assistant.corrupt-${stamp || "unknown"}.json`
      : `assistant.previous-${stamp || "unknown"}.json`,
  );
  renameSync(path, target);
}

/**
 * Loads the persisted Candidate Assistant conversation for this assessment.
 * Corrupted or mismatched files are archived instead of failing the session,
 * so a damaged file never blocks the candidate.
 */
export function loadConversation(
  sessionDirectory: string,
  assessmentId: string,
  at: string,
): ChatConversation {
  const path = conversationPath(sessionDirectory);
  if (!existsSync(path)) {
    return emptyConversation(assessmentId, at);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    archiveConversation(sessionDirectory, "corrupt", at);
    return emptyConversation(assessmentId, at);
  }

  const validated = chatConversationSchema.safeParse(parsed);
  if (!validated.success) {
    archiveConversation(sessionDirectory, "corrupt", at);
    return emptyConversation(assessmentId, at);
  }

  if (validated.data.assessmentId !== assessmentId) {
    archiveConversation(sessionDirectory, "previous-assessment", at);
    return emptyConversation(assessmentId, at);
  }

  return validated.data;
}

/**
 * Persists a conversation atomically with owner-only permissions. Only the
 * conversation itself is written; assessment metadata is never touched.
 */
export function saveConversation(
  sessionDirectory: string,
  conversation: ChatConversation,
  limits: Partial<ChatLimits> = {},
): ChatConversation {
  const resolved: ChatLimits = { ...DEFAULT_CHAT_LIMITS, ...limits };
  const messages = conversation.messages
    .slice(-resolved.maxConversationMessages)
    .map((message) => ({
      ...message,
      content: message.content.slice(0, resolved.maxResponseCharacters),
    }));
  const next: ChatConversation = { ...conversation, messages };

  try {
    mkdirSync(conversationDirectory(sessionDirectory), { recursive: true });
    const path = conversationPath(sessionDirectory);
    const temporary = `${path}.tmp-${process.pid}`;
    writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    renameSync(temporary, path);
    return next;
  } catch (error) {
    throw new ChatError(
      "chat-store-failed",
      `The Candidate Assistant could not save the conversation: ${(error as Error).message}`,
    );
  }
}

export function clearConversation(
  sessionDirectory: string,
  assessmentId: string,
  at: string,
  limits: Partial<ChatLimits> = {},
): ChatConversation {
  const conversation = emptyConversation(assessmentId, at);
  saveConversation(sessionDirectory, conversation, limits);
  return conversation;
}

export function removeConversation(sessionDirectory: string): void {
  rmSync(conversationPath(sessionDirectory), { force: true });
}

export function conversationExists(sessionDirectory: string): boolean {
  return existsSync(conversationPath(sessionDirectory));
}
