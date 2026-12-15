import assert from "assert";
import { mkdirSync, mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { after, describe, it } from "node:test";
import { render } from "ink-testing-library";

import {
  ChatError,
  DEFAULT_CHAT_LIMITS,
  type AssistantSession,
  type ChatConversation,
  type ChatMessage,
  type ChatTurnEvent,
} from "../src/chat/index.js";
import {
  createRunningSession,
  defaultSessionRoot,
  pauseSession,
  registerSession,
  sessionDirectoryFor,
  writeSessionAtomic,
  type SessionTestInfo,
} from "../src/session/index.js";
import { AppShell } from "../src/tui/AppShell.js";
import {
  appendChatChunk,
  applyChatSnapshot,
  backspaceChatText,
  beginChatTurn,
  chatMaxScroll,
  CHAT_DRAFT_LIMIT,
  emptyChatState,
  failChatTurn,
  finishChatTurn,
  insertChatText,
  scrollChat,
  sliceChatLines,
} from "../src/tui/chat.js";
import { createTuiController } from "../src/tui/controller.js";
import { chatPanelLines } from "../src/tui/format.js";
import { initialUiState, reduceUiState, resolveTuiAction } from "../src/tui/keymap.js";
import type {
  ChatSnapshot,
  ChatViewState,
  KeymapContext,
  TuiController,
  TuiSnapshot,
  WorkspaceSnapshot,
} from "../src/tui/types.js";
import { emptyWorkspace } from "../src/tui/workspace.js";

const temporaryDirectories: string[] = [];

after(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const NOW = (): Date => new Date("2026-03-01T09:05:00.000Z");

const TESTING: SessionTestInfo = {
  framework: "unittest",
  command: null,
  available: false,
  generatedTests: 0,
};

function createRepository(): string {
  const parent = mkdtempSync(join(tmpdir(), "repo-round-chat-tui-"));
  temporaryDirectories.push(parent);
  // Sessions live beside the assessed repository, so each fixture gets its own
  // parent directory and session root.
  const repository = join(parent, "repository");
  mkdirSync(join(repository, ".git"), { recursive: true });
  return repository;
}

function seedSession(root: string, repository: string, sessionId = "alpha"): string {
  const startedAt = "2026-03-01T09:00:00.000Z";
  registerSession(root, sessionId, startedAt, new Date(startedAt));
  const directory = sessionDirectoryFor(root, sessionId);
  mkdirSync(directory, { recursive: true });
  writeSessionAtomic(
    directory,
    createRunningSession({
      assessmentId: `assessment-${sessionId}`,
      durationMinutes: 60,
      createdAt: startedAt,
      startedAt,
      challengeCount: 2,
      repositoryRoot: repository,
      testing: TESTING,
    }),
  );
  return directory;
}

const AT = (): string => NOW().toISOString();

function message(role: "user" | "assistant", content: string): ChatMessage {
  return { role, content, at: AT() };
}

function conversation(messages: ChatMessage[]): ChatConversation {
  return {
    schemaVersion: 1,
    assessmentId: "assessment-alpha",
    createdAt: AT(),
    updatedAt: AT(),
    messages,
  };
}

function availableChat(messages: ChatMessage[] = []): ChatSnapshot {
  return {
    available: true,
    sessionId: "alpha",
    assessmentId: "assessment-alpha",
    provider: "ollama",
    model: "llama3",
    messages,
    problem: null,
    problemCode: null,
  };
}

function chatView(overrides: Partial<ChatViewState> = {}): ChatViewState {
  return { ...emptyChatState(), sessionId: "alpha", ...overrides };
}

function chatContext(overrides: Partial<KeymapContext> = {}): KeymapContext {
  return {
    view: "chat",
    focus: "sidebar",
    selectionIndex: 0,
    sessionCount: 1,
    helpVisible: false,
    challengeCount: 1,
    challengeIndex: 0,
    pendingAction: null,
    chatDraft: "",
    chatGenerating: false,
    chatConsentRequired: false,
    ...overrides,
  };
}

describe("tui chat reducers", () => {
  it("types text, ignores control characters and caps the draft", () => {
    let state = insertChatText(chatView(), "explain\u0007 this");
    assert.strictEqual(state.draft, "explain this");

    state = insertChatText(state, "!");
    assert.strictEqual(state.draft, "explain this!");

    const long = insertChatText(chatView(), "x".repeat(CHAT_DRAFT_LIMIT + 25));
    assert.strictEqual(Array.from(long.draft).length, CHAT_DRAFT_LIMIT);

    assert.strictEqual(insertChatText(chatView(), "\u0000").draft, "");
  });

  it("backspaces by code point and stops at an empty draft", () => {
    const typed = insertChatText(chatView(), "héllo");
    const trimmed = backspaceChatText(typed);
    assert.strictEqual(trimmed.draft, "héll");
    assert.deepStrictEqual(backspaceChatText(chatView()), chatView());
  });

  it("streams a turn from question to persisted conversation", () => {
    let state: ChatViewState = chatView();
    state = beginChatTurn(state, "what is broken?", AT());
    assert.deepStrictEqual(state.messages, [message("user", "what is broken?")]);
    assert.strictEqual(state.generating, true);
    assert.strictEqual(state.pending, "");
    assert.strictEqual(state.draft, "");

    state = appendChatChunk(state, "Your ");
    state = appendChatChunk(state, "loop is off by one.");
    assert.strictEqual(state.pending, "Your loop is off by one.");

    const persisted = conversation([
      message("user", "what is broken?"),
      message("assistant", "Your loop is off by one."),
    ]);
    state = finishChatTurn(state, persisted);
    assert.strictEqual(state.generating, false);
    assert.strictEqual(state.pending, null);
    assert.deepStrictEqual(state.messages, persisted.messages);
  });

  it("records failures without losing the question", () => {
    const state = failChatTurn(
      beginChatTurn(chatView(), "help", AT()),
      "The provider rejected the request.",
    );
    assert.strictEqual(state.generating, false);
    assert.strictEqual(state.pending, null);
    assert.strictEqual(state.error, "The provider rejected the request.");
    assert.strictEqual(state.messages.length, 1);
  });

  it("keeps drafts only for the same session and resets on a switch", () => {
    const typed = insertChatText(
      beginChatTurn(chatView({ messages: [message("user", "hi")] }), "next", AT()),
      " half typed",
    );

    const same = applyChatSnapshot(typed, availableChat(typed.messages));
    assert.strictEqual(same.draft, " half typed");
    assert.strictEqual(same.generating, true);
    assert.strictEqual(same.sessionId, "alpha");

    const other = applyChatSnapshot(typed, {
      ...availableChat([message("assistant", "different assessment")]),
      sessionId: "beta",
      assessmentId: "assessment-beta",
    });
    assert.strictEqual(other.sessionId, "beta");
    assert.strictEqual(other.draft, "");
    assert.strictEqual(other.pending, null);
    assert.strictEqual(other.generating, false);
    assert.strictEqual(other.scroll, 0);
    assert.deepStrictEqual(other.messages, [message("assistant", "different assessment")]);
  });

  it("surfaces unavailable snapshots as chat errors", () => {
    const state = applyChatSnapshot(chatView(), {
      ...availableChat(),
      available: false,
      provider: null,
      model: null,
      problem: "The assessment is submitted.",
      problemCode: "chat-session-inactive",
    });
    assert.strictEqual(state.error, "The assessment is submitted.");
  });

  it("clamps scrolling to the rendered history", () => {
    assert.strictEqual(chatMaxScroll(40, 10), 30);
    assert.strictEqual(chatMaxScroll(4, 10), 0);
    assert.deepStrictEqual(sliceChatLines([1, 2, 3, 4, 5], 2, 0), [4, 5]);
    assert.deepStrictEqual(sliceChatLines([1, 2, 3, 4, 5], 2, 2), [2, 3]);
    assert.deepStrictEqual(sliceChatLines([1, 2, 3, 4, 5], 2, 99), [1, 2]);
    assert.deepStrictEqual(sliceChatLines([1, 2, 3], 0, 0), []);

    const scrolled = scrollChat(chatView(), 4, 3);
    assert.strictEqual(scrolled.scroll, 3);
    assert.strictEqual(scrollChat(scrolled, 5, 3).scroll, 3);
    assert.strictEqual(scrollChat(scrolled, -9, 3).scroll, 0);
  });

  it("wraps long messages inside the panel width", () => {
    const long = "word ".repeat(200).trim();
    const panel = chatPanelLines(
      availableChat(),
      chatView({ messages: [message("assistant", long)] }),
      60,
      16,
    );
    assert.strictEqual(panel.header.length > 0, true);
    assert.strictEqual(panel.body.length > 0, true);
    for (const line of panel.body) {
      assert.strictEqual(Array.from(line.text).length <= 56, true);
    }
    assert.strictEqual(panel.scrollMax > 0, true);
  });
});

describe("tui chat keymap", () => {
  it("opens the chat from the workspace", () => {
    assert.deepStrictEqual(
      resolveTuiAction("c", {}, chatContext({ view: "workspace" })),
      { type: "toggle-chat" },
    );
  });

  it("types instead of navigating while chat is open", () => {
    assert.deepStrictEqual(resolveTuiAction("h", {}, chatContext()), {
      type: "chat-insert",
      text: "h",
    });
    assert.deepStrictEqual(resolveTuiAction("q", {}, chatContext()), {
      type: "chat-insert",
      text: "q",
    });
    assert.deepStrictEqual(resolveTuiAction("", { backspace: true }, chatContext()), {
      type: "chat-backspace",
    });
    assert.deepStrictEqual(resolveTuiAction("", { escape: true }, chatContext()), {
      type: "close-chat",
    });
  });

  it("sends only a non-empty draft while idle", () => {
    assert.deepStrictEqual(
      resolveTuiAction("", { return: true }, chatContext({ chatDraft: "why?" })),
      { type: "chat-send" },
    );
    assert.strictEqual(
      resolveTuiAction("", { return: true }, chatContext({ chatDraft: "   " })),
      null,
    );
    assert.strictEqual(
      resolveTuiAction(
        "",
        { return: true },
        chatContext({ chatDraft: "why?", chatGenerating: true }),
      ),
      null,
    );
  });

  it("scrolls, clears and consents with control keys", () => {
    assert.deepStrictEqual(resolveTuiAction("", { pageUp: true }, chatContext()), {
      type: "chat-scroll",
      delta: 5,
    });
    assert.deepStrictEqual(resolveTuiAction("", { downArrow: true }, chatContext()), {
      type: "chat-scroll",
      delta: -1,
    });
    assert.deepStrictEqual(resolveTuiAction("l", { ctrl: true }, chatContext()), {
      type: "chat-clear",
    });
    assert.strictEqual(resolveTuiAction("a", { ctrl: true }, chatContext()), null);
    assert.deepStrictEqual(
      resolveTuiAction(
        "a",
        { ctrl: true },
        chatContext({ chatConsentRequired: true }),
      ),
      { type: "consent-chat" },
    );
    assert.deepStrictEqual(resolveTuiAction("c", { ctrl: true }, chatContext()), {
      type: "quit",
    });
  });

  it("applies chat state transitions", () => {
    const opened = reduceUiState(
      initialUiState({ root: "C:/tmp", activeSessionId: null, sessions: [], problem: null }),
      { type: "toggle-chat" },
      0,
    );
    assert.strictEqual(opened.view, "chat");

    const typed = reduceUiState(opened, { type: "chat-insert", text: "hi" }, 0);
    assert.strictEqual(typed.chat.draft, "hi");

    const scrolled = reduceUiState(typed, { type: "chat-scroll", delta: -5 }, 0);
    assert.strictEqual(scrolled.chat.scroll, 0);

    const closed = reduceUiState(scrolled, { type: "close-chat" }, 0);
    assert.strictEqual(closed.view, "workspace");
    assert.strictEqual(closed.chat.draft, "hi");
  });
});

describe("tui chat controller", () => {
  function fakeAssistant(
    directory: string,
    messages: ChatMessage[] = [],
  ): AssistantSession {
    return {
      sessionDirectory: directory,
      candidateWorkspace: join(directory, "workspace"),
      session: { assessmentId: "assessment-alpha", state: "running" },
      profile: { provider: "ollama", model: "llama3" },
      conversation: conversation(messages),
      runtime: {},
      streamer: null,
      limits: DEFAULT_CHAT_LIMITS,
      now: NOW,
    } as unknown as AssistantSession;
  }

  it("opens the assistant for the active session and reuses it", () => {
    const repository = createRepository();
    const directory = seedSession(defaultSessionRoot(repository), repository);
    const calls: boolean[] = [];
    const controller = createTuiController({
      cwd: repository,
      now: NOW,
      openChat: (sessionDirectory, consent) => {
        assert.strictEqual(sessionDirectory, directory);
        calls.push(consent);
        return fakeAssistant(sessionDirectory, [message("assistant", "Earlier")]);
      },
    });

    const first = controller.chat();
    assert.strictEqual(first.available, true);
    assert.strictEqual(first.sessionId, "alpha");
    assert.strictEqual(first.provider, "ollama");
    assert.strictEqual(first.model, "llama3");
    assert.deepStrictEqual(first.messages, [message("assistant", "Earlier")]);

    controller.chat();
    assert.deepStrictEqual(calls, [false]);
  });

  it("passes an explicit consent through and reports the error code", () => {
    const repository = createRepository();
    seedSession(defaultSessionRoot(repository), repository);
    const consents: boolean[] = [];
    const controller = createTuiController({
      cwd: repository,
      now: NOW,
      openChat: (_directory, consent) => {
        consents.push(consent);
        if (!consent) {
          throw new ChatError(
            "chat-consent-required",
            "Sending context to a cloud provider needs consent.",
          );
        }
        return fakeAssistant(_directory);
      },
    });

    const blocked = controller.chat();
    assert.strictEqual(blocked.available, false);
    assert.strictEqual(blocked.problemCode, "chat-consent-required");

    const allowed = controller.chat(true);
    assert.strictEqual(allowed.available, true);
    assert.deepStrictEqual(consents, [false, true]);
  });

  it("refuses a missing or finished session without opening a provider", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    let opened = 0;
    const controller = createTuiController({
      cwd: repository,
      now: NOW,
      openChat: (directory) => {
        opened += 1;
        return fakeAssistant(directory);
      },
    });

    const missing = controller.chat();
    assert.strictEqual(missing.available, false);
    assert.strictEqual(missing.problemCode, "chat-session-missing");
    assert.strictEqual(opened, 0);

    const directory = seedSession(root, repository);
    pauseSession(directory, NOW());
    const inactive = controller.chat();
    assert.strictEqual(inactive.available, false);
    assert.strictEqual(inactive.problemCode, "chat-session-inactive");
    assert.strictEqual(opened, 0);
  });

  it("clears the active session's stored conversation", () => {
    const repository = createRepository();
    seedSession(defaultSessionRoot(repository), repository);
    const controller = createTuiController({
      cwd: repository,
      now: NOW,
      openChat: (directory, _consent) =>
        fakeAssistant(directory, [message("assistant", "Old answer")]),
    });

    assert.strictEqual(controller.chat().messages.length, 1);
    const cleared = controller.clearChat();
    assert.strictEqual(cleared.available, true);
    assert.deepStrictEqual(cleared.messages, []);
  });

  it("reports a missing assistant instead of throwing", () => {
    const controller = createTuiController({ cwd: createRepository(), now: NOW });
    assert.throws(() => controller.askChat("hello"), ChatError);
  });
});

describe("tui chat shell", () => {
  function shellSnapshot(): TuiSnapshot {
    return {
      root: "C:/tmp/repo-round-sessions",
      activeSessionId: "alpha",
      problem: null,
      sessions: [
        {
          sessionId: "alpha",
          state: "running",
          challengeCount: 2,
          remainingMs: 55 * 60_000,
          isActive: true,
          createdAt: "2026-03-01T09:00:00.000Z",
          directory: "C:/tmp/repo-round-sessions/alpha",
          error: null,
        },
      ],
    };
  }

  interface ChatStub extends TuiController {
    asked: string[];
    cleared: number;
  }

  function createChatStub(
    options: { fail?: string; consentRequired?: boolean } = {},
  ): ChatStub {
    const runner: ChatStub = {
      asked: [],
      cleared: 0,
      load: shellSnapshot,
      activate: () => ({ snapshot: shellSnapshot(), ok: true, message: "already active" }),
      workspace: (): WorkspaceSnapshot => emptyWorkspace(null),
      runTests: () => ({ snapshot: shellSnapshot(), workspace: emptyWorkspace(null), ok: true, message: "Tests passed." }),
      submit: () => ({ snapshot: shellSnapshot(), workspace: emptyWorkspace(null), ok: true, message: "Submitted." }),
      inspectStatus: () => ({ snapshot: shellSnapshot(), workspace: emptyWorkspace(null), ok: true, message: "Running." }),
      chat: (): ChatSnapshot =>
        options.consentRequired
          ? {
              ...availableChat(),
              available: false,
              provider: null,
              model: null,
              problem: "Cloud providers need consent.",
              problemCode: "chat-consent-required",
            }
          : availableChat(),
      async *askChat(question: string): AsyncGenerator<ChatTurnEvent> {
        runner.asked.push(question);
        yield { kind: "chunk", text: "Check " };
        yield { kind: "chunk", text: "the loop bound." };
        if (options.fail) {
          yield {
            kind: "failed",
            error: new ChatError("chat-provider-error", options.fail),
          };
          return;
        }
        yield {
          kind: "complete",
          conversation: conversation([
            message("user", question),
            message("assistant", "Check the loop bound."),
          ]),
          expired: false,
        };
      },
      clearChat: (): ChatSnapshot => {
        runner.cleared += 1;
        return availableChat();
      },
    };
    return runner;
  }

  async function waitForFrame(
    instance: { lastFrame: () => string | undefined },
    predicate: (frame: string) => boolean,
    attempts = 120,
  ): Promise<string> {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const frame = instance.lastFrame() ?? "";
      if (predicate(frame)) {
        return frame;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`frame never matched. Last frame:\n${instance.lastFrame() ?? ""}`);
  }

  it("opens the chat panel and returns to the workspace", async () => {
    const controller = createChatStub();
    const instance = render(<AppShell controller={controller} />);
    await waitForFrame(instance, (text) => text.includes("assessment workspace"));

    instance.stdin.write("c");
    let frame = await waitForFrame(instance, (text) => text.includes("Candidate Assistant"));
    assert.match(frame, /ollama \/ llama3/);
    assert.match(frame, /Enter send/);

    instance.stdin.write("\u001B");
    frame = await waitForFrame(instance, (text) => text.includes("assessment workspace"));
    assert(!frame.includes("Candidate Assistant"));
    instance.unmount();
  });

  it("sends a typed question and shows the streamed answer", async () => {
    const controller = createChatStub();
    const instance = render(<AppShell controller={controller} />);
    await waitForFrame(instance, (text) => text.includes("assessment workspace"));

    instance.stdin.write("c");
    await waitForFrame(instance, (text) => text.includes("you>"));
    instance.stdin.write("why");
    await waitForFrame(instance, (text) => text.includes("you> why"));

    instance.stdin.write("\r");
    const frame = await waitForFrame(instance, (text) =>
      text.includes("the loop bound"),
    );
    assert.match(frame, /why/);
    assert.deepStrictEqual(controller.asked, ["why"]);
    assert.match(frame, /2 message\(s\)/);
    instance.unmount();
  });

  it("shows a provider failure and keeps the panel usable", async () => {
    const controller = createChatStub({ fail: "The provider returned 500." });
    const instance = render(<AppShell controller={controller} />);
    await waitForFrame(instance, (text) => text.includes("assessment workspace"));

    instance.stdin.write("c");
    await waitForFrame(instance, (text) => text.includes("you>"));
    instance.stdin.write("hi");
    await waitForFrame(instance, (text) => text.includes("you> hi"));
    instance.stdin.write("\r");

    const frame = await waitForFrame(instance, (text) =>
      text.includes("The provider returned 500."),
    );
    assert.match(frame, /why|hi/);
    instance.unmount();
  });

  it("explains how to consent when the provider needs it", async () => {
    const controller = createChatStub({ consentRequired: true });
    const instance = render(<AppShell controller={controller} />);
    await waitForFrame(instance, (text) => text.includes("assessment workspace"));

    instance.stdin.write("c");
    const frame = await waitForFrame(instance, (text) =>
      text.includes("Cloud providers need consent."),
    );
    assert.match(frame, /Ctrl\+A to consent/);
    instance.unmount();
  });

  it("clears the conversation with Ctrl+L", async () => {
    const controller = createChatStub();
    const instance = render(<AppShell controller={controller} />);
    await waitForFrame(instance, (text) => text.includes("assessment workspace"));

    instance.stdin.write("c");
    await waitForFrame(instance, (text) => text.includes("Candidate Assistant"));
    instance.stdin.write("\u000C");
    const frame = await waitForFrame(instance, (text) =>
      text.includes("Conversation cleared."),
    );
    assert.strictEqual(controller.cleared, 1);
    assert.match(frame, /0 message\(s\)/);
    instance.unmount();
  });
});
