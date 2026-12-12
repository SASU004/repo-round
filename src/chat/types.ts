import { z } from "zod";
import type { AssessmentManifest } from "../generation/index.js";

export const chatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(48_000),
  at: z.string().min(1),
});

export const chatConversationSchema = z.object({
  schemaVersion: z.literal(1),
  assessmentId: z.string().min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  messages: z.array(chatMessageSchema).max(200),
});

export type ChatMessage = z.infer<typeof chatMessageSchema>;
export type ChatConversation = z.infer<typeof chatConversationSchema>;

export const CHAT_HINT_LEVELS = [1, 2, 3, 4] as const;
export type ChatHintLevel = (typeof CHAT_HINT_LEVELS)[number];

export interface ChatLimits {
  /** Total characters of repository-derived context sent to the model. */
  maxContextCharacters: number;
  /** Characters included from a single source excerpt. */
  maxFileCharacters: number;
  /** Maximum number of candidate source excerpts in one request. */
  maxFiles: number;
  /** Maximum candidate question length accepted by the CLI. */
  maxQuestionCharacters: number;
  /** Maximum stored assistant answer length. */
  maxResponseCharacters: number;
  /** Maximum conversation messages retained on disk. */
  maxConversationMessages: number;
  /** Maximum characters of prior conversation rendered into the prompt. */
  maxHistoryCharacters: number;
}

export const DEFAULT_CHAT_LIMITS: ChatLimits = {
  maxContextCharacters: 16_000,
  maxFileCharacters: 6_000,
  maxFiles: 4,
  maxQuestionCharacters: 2_000,
  maxResponseCharacters: 24_000,
  maxConversationMessages: 40,
  maxHistoryCharacters: 12_000,
};

export type ChatContextSectionKind =
  | "challenge"
  | "file"
  | "readme"
  | "failure";

export interface ChatContextSection {
  kind: ChatContextSectionKind;
  /** Human-readable label shown to the model. */
  label: string;
  /** Candidate-workspace-relative path when the section comes from a file. */
  path?: string;
  startLine?: number | null;
  endLine?: number | null;
  text: string;
}

export interface ChatContext {
  question: string;
  hintLevel: ChatHintLevel;
  sections: ChatContextSection[];
  /** Total characters of all rendered section text. */
  characters: number;
  truncated: boolean;
}

export interface ChatRetrievalInput {
  candidateWorkspace: string;
  sessionDirectory: string;
  question: string;
  /** Candidate-pasted failure output, treated as untrusted data. */
  failureOutput?: string;
  manifest?: AssessmentManifest | null;
  limits?: Partial<ChatLimits>;
}

export interface ChatRetrievalResult {
  context: ChatContext;
  truncated: boolean;
}

export interface ChatStreamRequest {
  history: ChatMessage[];
  context: ChatContext;
  question: string;
  hintLevel: ChatHintLevel;
  signal?: AbortSignal;
  /** Character budget for prior conversation in the rendered prompt. */
  historyCharacters?: number;
}

export type ChatStreamer = (
  input: ChatStreamRequest,
) => AsyncGenerator<string, void, unknown>;

export type ChatTurnEvent =
  | { kind: "chunk"; text: string }
  | { kind: "complete"; conversation: ChatConversation; expired: boolean }
  | { kind: "failed"; error: ChatError };

export type ChatErrorCode =
  | "chat-session-missing"
  | "chat-session-inactive"
  | "chat-consent-required"
  | "chat-provider-error"
  | "chat-context-failed"
  | "chat-store-failed"
  | "chat-unsafe-path"
  | "chat-usage";

export class ChatError extends Error {
  constructor(
    readonly code: ChatErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ChatError";
  }
}
