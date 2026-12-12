import { existsSync } from "fs";
import { resolve } from "path";
import { createAiRuntime, type AiRuntime, type CredentialStore, type ResolvedProfile } from "../ai/index.js";
import { decideAiConsent } from "../ai/assessment/index.js";
import {
  DEFAULT_CHAT_LIMITS,
  ChatConversation,
  ChatError,
  ChatLimits,
  ChatStreamer,
  ChatTurnEvent,
} from "./types.js";
import { buildChatContext, readManifest } from "./context.js";
import {
  ASSISTANT_SYSTEM_PROMPT,
  buildAssistantPrompt,
  detectHintLevel,
} from "./prompts.js";
import { loadConversation, saveConversation } from "./store.js";
import {
  AssessmentSession,
  findSessionDirectory,
  loadSession,
  sessionPaths,
} from "../session/index.js";

export interface OpenAssistantOptions {
  runtime?: AiRuntime;
  streamer?: ChatStreamer;
  configDirectory?: string;
  environment?: NodeJS.ProcessEnv;
  credentialStore?: CredentialStore;
  /** Explicit consent to send candidate context to a cloud provider. */
  consent?: boolean;
  limits?: Partial<ChatLimits>;
  now?: () => Date;
}

export interface AssistantSession {
  sessionDirectory: string;
  candidateWorkspace: string;
  session: AssessmentSession;
  profile: ResolvedProfile;
  conversation: ChatConversation;
  runtime: AiRuntime;
  streamer: ChatStreamer;
  limits: ChatLimits;
  now: () => Date;
}

export function inactiveSessionError(session: AssessmentSession): ChatError {
  if (session.state === "expired") {
    return new ChatError(
      "chat-session-inactive",
      "This assessment has expired. The Candidate Assistant is no longer available.",
    );
  }
  if (session.state === "submitted") {
    return new ChatError(
      "chat-session-inactive",
      "This assessment has been submitted. The Candidate Assistant is no longer available.",
    );
  }
  return new ChatError(
    "chat-session-inactive",
    `The assessment is not running (state: ${session.state}). The Candidate Assistant is only available during an active assessment.`,
  );
}

export function createAssistantStreamer(runtime: AiRuntime): ChatStreamer {
  return async function* stream(input) {
    const prompt = buildAssistantPrompt({
      history: input.history,
      context: input.context,
      question: input.question,
      hintLevel: input.hintLevel,
      maxHistoryCharacters:
        input.historyCharacters ?? DEFAULT_CHAT_LIMITS.maxHistoryCharacters,
    });
    for await (const chunk of runtime.streamText({
      profile: "assistant",
      system: ASSISTANT_SYSTEM_PROMPT,
      prompt,
      temperature: 0.4,
      maxOutputTokens: 1_200,
      abortSignal: input.signal,
    })) {
      yield chunk;
    }
  };
}

/**
 * Opens the Candidate Assistant for the active assessment. The provider
 * profile, consent check and conversation store are resolved here so the CLI
 * can report a single actionable error before prompting.
 */
export function openAssistant(
  cwd: string,
  options: OpenAssistantOptions = {},
): AssistantSession {
  const now = options.now ?? (() => new Date());
  const limits: ChatLimits = { ...DEFAULT_CHAT_LIMITS, ...options.limits };
  const sessionDirectory = findSessionDirectory(resolve(cwd));
  if (!sessionDirectory) {
    throw new ChatError(
      "chat-session-missing",
      "No assessment session was found. Run `repo-round start` inside a Python project before using the Candidate Assistant.",
    );
  }

  const session = loadSession(sessionDirectory, now());
  if (session.state !== "running") {
    throw inactiveSessionError(session);
  }

  const paths = sessionPaths(sessionDirectory, session);
  if (!existsSync(paths.candidateWorkspace)) {
    throw new ChatError(
      "chat-session-inactive",
      `The candidate workspace is missing at ${paths.candidateWorkspace}. The Candidate Assistant cannot read it.`,
    );
  }

  const runtime =
    options.runtime ??
    createAiRuntime({
      configDirectory: options.configDirectory,
      environment: options.environment,
      credentialStore: options.credentialStore,
    });

  let profile: ResolvedProfile;
  try {
    profile = runtime.resolveProfile("assistant");
  } catch (error) {
    throw new ChatError(
      "chat-provider-error",
      (error as Error).message ||
        "The Candidate Assistant provider is not configured. Run `repo-round config`.",
    );
  }

  const consent = decideAiConsent(
    {
      provider: profile.provider,
      model: profile.model,
      baseUrl: profile.baseUrl,
    },
    options.consent === true,
  );
  if (!consent.allowed) {
    throw new ChatError(
      "chat-consent-required",
      `${consent.reason} Re-run \`repo-round chat --ai\` to consent, or configure a local provider such as Ollama.`,
    );
  }

  const conversation = loadConversation(
    sessionDirectory,
    session.assessmentId,
    now().toISOString(),
  );

  return {
    sessionDirectory,
    candidateWorkspace: paths.candidateWorkspace,
    session,
    profile,
    conversation,
    runtime,
    streamer: options.streamer ?? createAssistantStreamer(runtime),
    limits,
    now,
  };
}

/** Re-checks the persisted lifecycle state without trusting in-memory data. */
function refreshSession(session: AssistantSession): AssessmentSession {
  const current = loadSession(session.sessionDirectory, session.now());
  session.session = current;
  return current;
}

function wrapFailure(error: unknown): ChatError {
  if (error instanceof ChatError) {
    return error;
  }
  const message =
    error instanceof Error && error.message
      ? error.message
      : "The Candidate Assistant request failed.";
  return new ChatError("chat-provider-error", message);
}

/**
 * Answers one question with a bounded context request, streaming chunks back
 * to the caller. The conversation is persisted only after a complete answer,
 * and the assessment deadline is checked before and during generation.
 */
export async function* askAssistant(
  session: AssistantSession,
  question: string,
  options: { failureOutput?: string } = {},
): AsyncGenerator<ChatTurnEvent, void, unknown> {
  const trimmed = question.trim();
  if (!trimmed) {
    yield {
      kind: "failed",
      error: new ChatError("chat-usage", "Enter a question for the Candidate Assistant."),
    };
    return;
  }
  if (trimmed.length > session.limits.maxQuestionCharacters) {
    yield {
      kind: "failed",
      error: new ChatError(
        "chat-usage",
        `The question is too long (limit ${session.limits.maxQuestionCharacters} characters).`,
      ),
    };
    return;
  }

  const current = refreshSession(session);
  if (current.state !== "running") {
    yield { kind: "failed", error: inactiveSessionError(current) };
    return;
  }

  const hintLevel = detectHintLevel(trimmed, session.conversation.messages);
  let context;
  try {
    const manifest = readManifest(session.sessionDirectory);
    const retrieval = buildChatContext({
      candidateWorkspace: session.candidateWorkspace,
      sessionDirectory: session.sessionDirectory,
      question: trimmed,
      failureOutput: options.failureOutput,
      manifest,
      limits: session.limits,
    });
    context = { ...retrieval.context, hintLevel };
  } catch (error) {
    yield {
      kind: "failed",
      error: new ChatError(
        "chat-context-failed",
        `Candidate context could not be prepared: ${(error as Error).message}`,
      ),
    };
    return;
  }

  const controller = new AbortController();
  let answer = "";
  let expired = false;

  try {
    for await (const chunk of session.streamer({
      history: [...session.conversation.messages],
      context,
      question: trimmed,
      hintLevel,
      signal: controller.signal,
      historyCharacters: session.limits.maxHistoryCharacters,
    })) {
      const latest = refreshSession(session);
      if (latest.state !== "running") {
        expired = true;
        controller.abort();
        break;
      }
      answer += chunk;
      if (answer.length > session.limits.maxResponseCharacters) {
        controller.abort();
        yield {
          kind: "failed",
          error: new ChatError(
            "chat-provider-error",
            "The assistant response exceeded the configured size limit. Try a narrower question.",
          ),
        };
        return;
      }
      yield { kind: "chunk", text: chunk };
    }
  } catch (error) {
    if (!expired) {
      yield { kind: "failed", error: wrapFailure(error) };
      return;
    }
  }

  const after = refreshSession(session);
  if (expired || after.state !== "running") {
    yield { kind: "complete", conversation: session.conversation, expired: true };
    return;
  }

  if (!answer.trim()) {
    yield {
      kind: "failed",
      error: new ChatError(
        "chat-provider-error",
        "The assistant returned an empty response. Please try again.",
      ),
    };
    return;
  }

  const at = session.now().toISOString();
  try {
    session.conversation = saveConversation(
      session.sessionDirectory,
      {
        ...session.conversation,
        updatedAt: at,
        messages: [
          ...session.conversation.messages,
          { role: "user", content: trimmed, at },
          { role: "assistant", content: answer.trim(), at },
        ],
      },
      session.limits,
    );
  } catch (error) {
    yield { kind: "failed", error: wrapFailure(error) };
    return;
  }

  yield { kind: "complete", conversation: session.conversation, expired: false };
}
