import assert from "assert";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { after, describe, it } from "node:test";

import {
  ChatError,
  DEFAULT_CHAT_LIMITS,
  conversationPath,
  emptyConversation,
  loadConversation,
  saveConversation,
  type AssistantSession,
  type ChatConversation,
} from "../src/chat/index.js";
import { runCli } from "../src/cli/commands.js";
import {
  completeSession,
  createRunningSession,
  defaultSessionRoot,
  loadSession,
  pauseSession,
  registerSession,
  resumeSession,
  sessionDirectoryFor,
  writeSessionAtomic,
  type AssessmentSession,
  type SessionTestInfo,
} from "../src/session/index.js";
import {
  applyChatSnapshot,
  beginChatTurn,
  emptyChatState,
  failChatTurn,
  finishChatTurn,
} from "../src/tui/chat.js";
import { createTuiController } from "../src/tui/controller.js";
import type { ChatSnapshot } from "../src/tui/types.js";

const temporaryDirectories: string[] = [];

after(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const NOW = (): Date => new Date("2026-03-01T09:05:00.000Z");

/** Unknown framework keeps every assessment action offline and fast. */
const TESTING: SessionTestInfo = {
  framework: "unknown",
  command: null,
  available: false,
  generatedTests: 0,
};

function createRepository(): string {
  const parent = mkdtempSync(join(tmpdir(), "repo-round-tui-integration-"));
  temporaryDirectories.push(parent);
  const repository = join(parent, "repository");
  mkdirSync(join(repository, ".git"), { recursive: true });
  writeFileSync(join(repository, "sample.py"), "def sample():\n    return 1\n", "utf8");
  return repository;
}

interface SeedOptions {
  startedAt?: string;
  durationMinutes?: number;
  titles?: string[];
}

interface SeededSession {
  directory: string;
  session: AssessmentSession;
}

/**
 * Seeds a real session exactly the way the CLI does: reserve the registry entry,
 * then write metadata, a candidate-facing manifest and the candidate workspace.
 */
function seedSession(
  root: string,
  repository: string,
  sessionId: string,
  options: SeedOptions = {},
): SeededSession {
  const startedAt = options.startedAt ?? "2026-03-01T09:00:00.000Z";
  const titles = options.titles ?? [`${sessionId} challenge`];
  registerSession(root, sessionId, startedAt, new Date(startedAt));
  const directory = sessionDirectoryFor(root, sessionId);
  mkdirSync(directory, { recursive: true });
  const session = createRunningSession({
    assessmentId: `assessment-${sessionId}`,
    durationMinutes: options.durationMinutes ?? 60,
    createdAt: startedAt,
    startedAt,
    challengeCount: titles.length,
    repositoryRoot: repository,
    testing: TESTING,
  });
  writeSessionAtomic(directory, session);
  mkdirSync(join(directory, session.candidateWorkspace), { recursive: true });
  writeFileSync(
    join(directory, session.manifestPath),
    JSON.stringify({
      schemaVersion: 1,
      challenges: titles.map((title, index) => ({
        challengeId: `${sessionId}-${index + 1}`,
        filePath: "sample.py",
        qualifiedName: `sample.challenge_${index + 1}`,
        functionName: `challenge_${index + 1}`,
        description: { title },
      })),
    }),
    "utf8",
  );
  return { directory, session };
}

function seedConversation(
  directory: string,
  assessmentId: string,
  contents: string[],
): ChatConversation {
  const at = NOW().toISOString();
  const base = emptyConversation(assessmentId, at);
  return saveConversation(directory, {
    ...base,
    messages: contents.map((content, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content,
      at,
    })),
  });
}

/**
 * Minimal assistant session backed by the real conversation store. Only the
 * fields the controller reads are meaningful; the runtime and streamer belong to
 * the real service and are never touched here.
 */
function fakeAssistant(directory: string, provider = "ollama"): AssistantSession {
  const session = loadSession(directory, NOW());
  return {
    sessionDirectory: directory,
    candidateWorkspace: join(directory, session.candidateWorkspace),
    session,
    profile: { provider, model: `${provider}-test-model` },
    conversation: loadConversation(
      directory,
      session.assessmentId,
      NOW().toISOString(),
    ),
    limits: DEFAULT_CHAT_LIMITS,
    now: NOW,
  } as unknown as AssistantSession;
}

function controllerFor(
  repository: string,
  openChat: (directory: string) => AssistantSession = (directory) =>
    fakeAssistant(directory),
) {
  return createTuiController({
    cwd: repository,
    now: NOW,
    openChat: (directory) => openChat(directory),
  });
}

function sessionState(directory: string): AssessmentSession {
  return loadSession(directory, NOW());
}

describe("tui multi-session integration", () => {
  it("lists coexisting sessions without mixing their challenges", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    seedSession(root, repository, "alpha", {
      titles: ["Alpha one", "Alpha two"],
    });
    const beta = seedSession(root, repository, "beta", { titles: ["Beta one"] });
    const controller = controllerFor(repository);

    // The most recently registered session is active.
    const initial = controller.load();
    assert.strictEqual(initial.sessions.length, 2);
    assert.strictEqual(initial.activeSessionId, "beta");
    assert.strictEqual(controller.workspace().challenges[0].title, "Beta one");

    assert.strictEqual(controller.activate("alpha").ok, true);
    const alphaWorkspace = controller.workspace();
    assert.strictEqual(alphaWorkspace.summary?.sessionId, "alpha");
    assert.strictEqual(alphaWorkspace.session?.assessmentId, "assessment-alpha");
    assert.deepStrictEqual(
      alphaWorkspace.challenges.map((challenge) => challenge.title),
      ["Alpha one", "Alpha two"],
    );

    assert.strictEqual(controller.activate("beta").ok, true);
    const betaWorkspace = controller.workspace();
    assert.strictEqual(betaWorkspace.summary?.sessionId, "beta");
    assert.deepStrictEqual(
      betaWorkspace.challenges.map((challenge) => challenge.title),
      ["Beta one"],
    );
    assert.strictEqual(sessionState(beta.directory).state, "running");
  });

  it("restores challenges and the timer when switching back", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    seedSession(root, repository, "alpha", {
      startedAt: "2026-03-01T09:00:00.000Z",
      durationMinutes: 60,
      titles: ["Alpha one"],
    });
    seedSession(root, repository, "beta", {
      startedAt: "2026-03-01T09:20:00.000Z",
      durationMinutes: 30,
      titles: ["Beta one"],
    });
    const controller = controllerFor(repository);

    controller.activate("alpha");
    const alpha = controller.workspace();
    assert.strictEqual(alpha.summary?.remainingMs, 55 * 60_000);
    assert.deepStrictEqual(
      alpha.challenges.map((challenge) => challenge.title),
      ["Alpha one"],
    );

    controller.activate("beta");
    const beta = controller.workspace();
    assert.strictEqual(beta.summary?.remainingMs, 45 * 60_000);
    assert.deepStrictEqual(
      beta.challenges.map((challenge) => challenge.title),
      ["Beta one"],
    );

    controller.activate("alpha");
    const restored = controller.workspace();
    assert.strictEqual(restored.summary?.remainingMs, 55 * 60_000);
    assert.deepStrictEqual(
      restored.challenges.map((challenge) => challenge.title),
      ["Alpha one"],
    );
  });

  it("applies assessment actions to the active session only", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    const alpha = seedSession(root, repository, "alpha", {
      startedAt: "2026-03-01T09:00:00.000Z",
      titles: ["Alpha one"],
    });
    const beta = seedSession(root, repository, "beta", {
      startedAt: "2026-03-01T09:20:00.000Z",
      durationMinutes: 30,
      titles: ["Beta one"],
    });
    const controller = controllerFor(repository);

    controller.activate("alpha");
    const alphaStatus = controller.inspectStatus();
    assert.strictEqual(alphaStatus.ok, true);
    assert.match(alphaStatus.message, /State running/);
    assert.match(alphaStatus.message, /remaining 55m/);

    const betaBefore = readFileSync(
      join(beta.directory, "session.json"),
      "utf8",
    );
    const tests = controller.runTests();
    assert.strictEqual(tests.ok, false);
    assert.match(tests.message, /test framework/i);
    assert.strictEqual(
      readFileSync(join(beta.directory, "session.json"), "utf8"),
      betaBefore,
      "an action on alpha must not rewrite beta's metadata",
    );

    controller.activate("beta");
    const betaStatus = controller.inspectStatus();
    assert.match(betaStatus.message, /remaining 45m/);
    assert.strictEqual(sessionState(alpha.directory).state, "running");
    assert.strictEqual(sessionState(beta.directory).state, "running");
  });

  it("keeps chat conversations isolated per session", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    const alpha = seedSession(root, repository, "alpha");
    const beta = seedSession(root, repository, "beta");
    seedConversation(alpha.directory, "assessment-alpha", [
      "alpha question",
      "alpha answer",
    ]);
    seedConversation(beta.directory, "assessment-beta", ["beta question"]);
    const controller = controllerFor(repository);

    controller.activate("alpha");
    const alphaChat = controller.chat();
    assert.strictEqual(alphaChat.available, true);
    assert.strictEqual(alphaChat.sessionId, "alpha");
    assert.deepStrictEqual(
      alphaChat.messages.map((message) => message.content),
      ["alpha question", "alpha answer"],
    );
    assert.strictEqual(alphaChat.provider, "ollama");

    controller.activate("beta");
    const betaChat = controller.chat();
    assert.strictEqual(betaChat.sessionId, "beta");
    assert.deepStrictEqual(
      betaChat.messages.map((message) => message.content),
      ["beta question"],
    );

    controller.activate("alpha");
    assert.deepStrictEqual(
      controller.chat().messages.map((message) => message.content),
      ["alpha question", "alpha answer"],
    );

    controller.activate("beta");
    const cleared = controller.clearChat();
    assert.strictEqual(cleared.available, true);
    assert.deepStrictEqual(cleared.messages, []);
    assert.strictEqual(
      loadConversation(beta.directory, "assessment-beta", NOW().toISOString())
        .messages.length,
      0,
    );
    assert.strictEqual(
      loadConversation(alpha.directory, "assessment-alpha", NOW().toISOString())
        .messages.length,
      2,
      "clearing beta must not touch alpha's conversation",
    );
    assert.strictEqual(
      readFileSync(conversationPath(alpha.directory), "utf8").includes("alpha question"),
      true,
    );
  });

  it("reports chat as unavailable for paused, expired and completed sessions", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    const running = seedSession(root, repository, "alpha");
    const paused = seedSession(root, repository, "beta");
    const expired = seedSession(root, repository, "gamma", {
      startedAt: "2026-03-01T08:00:00.000Z",
      durationMinutes: 30,
    });
    const completed = seedSession(root, repository, "delta");
    completeSession(completed.directory, NOW());
    const controller = controllerFor(repository);

    controller.activate("beta");
    pauseSession(paused.directory, NOW());
    const pausedChat = controller.chat();
    assert.strictEqual(pausedChat.available, false);
    assert.strictEqual(pausedChat.problemCode, "chat-session-inactive");
    assert.match(pausedChat.problem ?? "", /paused/);

    resumeSession(paused.directory, NOW());
    const resumedChat = controller.chat();
    assert.strictEqual(resumedChat.available, true);
    assert.strictEqual(resumedChat.sessionId, "beta");

    controller.activate("gamma");
    const expiredChat = controller.chat();
    assert.strictEqual(expiredChat.available, false);
    assert.strictEqual(expiredChat.problemCode, "chat-session-inactive");
    assert.match(expiredChat.problem ?? "", /expired/);
    const expiredWorkspace = controller.workspace();
    assert.strictEqual(expiredWorkspace.session?.state, "expired");
    assert.strictEqual(expiredWorkspace.challenges[0].status, "pending");

    controller.activate("delta");
    const completedChat = controller.chat();
    assert.strictEqual(completedChat.available, false);
    assert.match(completedChat.problem ?? "", /completed/);
    assert.strictEqual(controller.workspace().session?.state, "completed");

    // The running session is still usable after visiting the inactive ones.
    controller.activate("alpha");
    const runningChat = controller.chat();
    assert.strictEqual(runningChat.available, true);
    assert.strictEqual(runningChat.sessionId, "alpha");
    assert.strictEqual(sessionState(running.directory).state, "running");
  });

  it("leaves session state intact when the provider fails", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    const alpha = seedSession(root, repository, "alpha", {
      titles: ["Alpha one"],
    });
    const controller = controllerFor(repository, () => {
      throw new ChatError(
        "chat-provider-error",
        "Could not reach the configured provider at http://localhost:11434.",
      );
    });

    controller.activate("alpha");
    const before = readFileSync(join(alpha.directory, "session.json"), "utf8");
    const chat = controller.chat();
    assert.strictEqual(chat.available, false);
    assert.strictEqual(chat.problemCode, "chat-provider-error");
    assert.match(chat.problem ?? "", /Could not reach/);
    assert.deepStrictEqual(chat.messages, []);

    assert.strictEqual(
      readFileSync(join(alpha.directory, "session.json"), "utf8"),
      before,
      "a provider failure must not rewrite session metadata",
    );
    const workspace = controller.workspace();
    assert.strictEqual(workspace.session?.state, "running");
    assert.deepStrictEqual(
      workspace.challenges.map((challenge) => challenge.title),
      ["Alpha one"],
    );
  });

  it("drops a late assistant turn after the session switches", () => {
    const started = beginChatTurn(
      emptyChatState(),
      "alpha question",
      NOW().toISOString(),
    );
    const alphaConversation: ChatConversation = {
      schemaVersion: 1,
      assessmentId: "assessment-alpha",
      createdAt: NOW().toISOString(),
      updatedAt: NOW().toISOString(),
      messages: [
        { role: "user", content: "alpha question", at: NOW().toISOString() },
        { role: "assistant", content: "alpha answer", at: NOW().toISOString() },
      ],
    };
    const switched = applyChatSnapshot(started, {
      available: true,
      sessionId: "beta",
      assessmentId: "assessment-beta",
      provider: "ollama",
      model: "test-model",
      messages: [
        { role: "user", content: "beta question", at: NOW().toISOString() },
      ],
      problem: null,
      problemCode: null,
    } satisfies ChatSnapshot);

    assert.deepStrictEqual(
      switched.messages.map((message) => message.content),
      ["beta question"],
    );
    assert.strictEqual(switched.generating, false);
    assert.strictEqual(switched.draft, "");

    assert.strictEqual(
      finishChatTurn(switched, alphaConversation),
      switched,
      "a completed turn from the previous session must be ignored",
    );
    assert.strictEqual(failChatTurn(switched, "provider failed"), switched);
    assert.deepStrictEqual(
      switched.messages.map((message) => message.content),
      ["beta question"],
    );

    // The same turn still completes normally while its session is current.
    const finished = finishChatTurn(started, alphaConversation);
    assert.strictEqual(finished.generating, false);
    assert.deepStrictEqual(
      finished.messages.map((message) => message.content),
      ["alpha question", "alpha answer"],
    );
  });

  it("keeps CLI session commands working after TUI activity", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    seedSession(root, repository, "alpha", { titles: ["Alpha one"] });
    seedSession(root, repository, "beta", { titles: ["Beta one"] });
    const controller = controllerFor(repository);

    controller.activate("alpha");
    controller.workspace();
    controller.chat();
    controller.activate("beta");
    controller.workspace();

    const writes: string[] = [];
    const write = (text: string): void => {
      writes.push(text);
    };
    const runtime = { cwd: repository, now: NOW };

    assert.strictEqual(runCli(["sessions"], write, runtime), 0);
    const listing = writes.join("");
    assert.match(listing, /alpha/);
    assert.match(listing, /beta/);
    assert.match(listing, /\* beta/);

    writes.length = 0;
    assert.strictEqual(runCli(["sessions", "switch", "alpha"], write, runtime), 0);
    assert.strictEqual(controller.load().activeSessionId, "alpha");

    writes.length = 0;
    assert.strictEqual(runCli(["status"], write, runtime), 0);
    assert.match(writes.join(""), /running/i);
  });
});
