import { Box, Text, useApp, useInput } from "ink";
import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { remainingMilliseconds } from "../session/index.js";
import { ChatPanel } from "./components/ChatPanel.js";
import { Sidebar } from "./components/Sidebar.js";
import { StatusBar } from "./components/StatusBar.js";
import { WorkspacePanel } from "./components/WorkspacePanel.js";
import {
  appendChatChunk,
  applyChatSnapshot,
  beginChatTurn,
  errorMessage,
  failChatTurn,
  finishChatTurn,
  scrollChat,
} from "./chat.js";
import { CHAT_HINT, SHORTCUT_HINT, chatPanelLines } from "./format.js";
import { useTerminalSize } from "./hooks/useTerminalSize.js";
import {
  clampSelection,
  initialUiState,
  reduceUiState,
  resolveTuiAction,
  selectedSession,
} from "./keymap.js";
import { contentWidth, isTooSmall, sidebarWidth, truncateText } from "./layout.js";
import type {
  ActionResult,
  ChatSnapshot,
  TuiController,
  UiState,
} from "./types.js";

export interface AppShellProps {
  controller: TuiController;
  /** Overridable so tests can observe a graceful exit without a real TTY. */
  onExit?: () => void;
}

function emptyChatSnapshot(): ChatSnapshot {
  return {
    available: false,
    sessionId: null,
    assessmentId: null,
    provider: null,
    model: null,
    messages: [],
    problem: null,
    problemCode: null,
  };
}

/**
 * Persistent application shell. It owns view state only: sessions, challenges,
 * assessment actions and the candidate assistant go through the injected
 * controller, so no filesystem or assistant logic leaks into the components.
 */
export function AppShell({ controller, onExit }: AppShellProps): JSX.Element {
  const { exit } = useApp();
  const size = useTerminalSize();
  const [snapshot, setSnapshot] = useState(() => controller.load());
  const [workspace, setWorkspace] = useState(() => controller.workspace());
  const [chatInfo, setChatInfo] = useState<ChatSnapshot>(emptyChatSnapshot);
  const [state, setState] = useState<UiState>(() =>
    initialUiState(snapshot, workspace.challenges.length),
  );
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const reconciledDeadline = useRef<string | null>(null);
  const viewRef = useRef<UiState["view"]>("workspace");
  const turn = useRef(0);

  const selection = selectedSession(state, snapshot);
  const bodyHeight = Math.max(size.rows - 3, 4);
  const panelWidth = contentWidth(size.columns);
  const chatPanel = chatPanelLines(chatInfo, state.chat, panelWidth, bodyHeight);

  useEffect(() => {
    viewRef.current = state.view;
  }, [state.view]);

  const quit = useCallback(() => {
    onExit?.();
    exit();
  }, [exit, onExit]);

  const reload = useCallback(
    (message: string) => {
      const nextSnapshot = controller.load();
      const nextWorkspace = controller.workspace();
      const nextChat =
        viewRef.current === "chat" ? controller.chat(consent) : null;
      if (nextChat) {
        setChatInfo(nextChat);
      }
      setSnapshot(nextSnapshot);
      setWorkspace(nextWorkspace);
      setState((current) => ({
        ...current,
        selectionIndex: clampSelection(
          current.selectionIndex,
          nextSnapshot.sessions.length,
        ),
        challengeIndex: clampSelection(
          current.challengeIndex,
          nextWorkspace.challenges.length,
        ),
        message,
        chat: nextChat
          ? applyChatSnapshot(current.chat, nextChat)
          : current.chat,
      }));
    },
    [consent, controller],
  );

  const apply = useCallback((result: ActionResult) => {
    setSnapshot(result.snapshot);
    setWorkspace(result.workspace);
    setState((current) => ({
      ...current,
      selectionIndex: clampSelection(
        current.selectionIndex,
        result.snapshot.sessions.length,
      ),
      challengeIndex: clampSelection(
        current.challengeIndex,
        result.workspace.challenges.length,
      ),
      message: result.message,
      pendingAction: null,
    }));
  }, []);

  /**
   * Synchronous assessment services can block the render loop, so the busy
   * message is painted first and the work runs on the next tick.
   */
  const startTask = useCallback(
    (label: string, run: () => ActionResult) => {
      // Captured now so a session switch during the deferred tick cannot make
      // the action run against a different assessment than the one on screen.
      const target = snapshot.activeSessionId;
      setBusy(label);
      setState((current) => ({ ...current, message: label, pendingAction: null }));
      setTimeout(() => {
        if (controller.load().activeSessionId !== target) {
          setBusy(null);
          setState((current) => ({
            ...current,
            message:
              "The active session changed, so that action was cancelled. Run it again.",
            pendingAction: null,
          }));
          return;
        }
        const result = run();
        setBusy(null);
        apply(result);
      }, 20);
    },
    [apply, controller, snapshot.activeSessionId],
  );

  /** Opens (or reloads) the chat panel for the active session. */
  const openChat = useCallback(() => {
    const info = controller.chat(consent);
    setChatInfo(info);
    setState((current) => ({
      ...current,
      view: "chat",
      helpVisible: false,
      message: info.available ? null : (info.problem ?? current.message),
      chat: applyChatSnapshot(current.chat, info),
    }));
  }, [consent, controller]);

  /** Streams one assistant turn into the panel, chunk by chunk. */
  const sendChat = useCallback(() => {
    if (state.chat.generating) {
      return;
    }
    const question = state.chat.draft.trim();
    if (!question) {
      return;
    }
    if (!chatInfo.available) {
      setState((current) => ({
        ...current,
        chat: {
          ...current.chat,
          error: chatInfo.problem ?? "The Candidate Assistant is unavailable.",
        },
      }));
      return;
    }

    const id = turn.current + 1;
    turn.current = id;
    setState((current) => ({
      ...current,
      chat: beginChatTurn(current.chat, question, new Date().toISOString()),
    }));

    void (async () => {
      try {
        for await (const event of controller.askChat(question)) {
          if (turn.current !== id) {
            return;
          }
          if (event.kind === "chunk") {
            setState((current) => ({
              ...current,
              chat: appendChatChunk(current.chat, event.text),
            }));
          } else if (event.kind === "complete") {
            setState((current) => ({
              ...current,
              chat: finishChatTurn(current.chat, event.conversation),
            }));
          } else {
            setState((current) => ({
              ...current,
              chat: failChatTurn(current.chat, event.error.message),
            }));
            return;
          }
        }
      } catch (error) {
        if (turn.current !== id) {
          return;
        }
        setState((current) => ({
          ...current,
          chat: failChatTurn(current.chat, errorMessage(error)),
        }));
      }
    })();
  }, [chatInfo, controller, state.chat]);

  const clearChat = useCallback(() => {
    if (state.chat.generating) {
      setState((current) => ({
        ...current,
        chat: { ...current.chat, notice: "Wait for the assistant to finish." },
      }));
      return;
    }
    turn.current += 1;
    const info = controller.clearChat();
    setChatInfo(info);
    setState((current) => {
      const chat = applyChatSnapshot(current.chat, info);
      return {
        ...current,
        chat: info.available
          ? { ...chat, notice: "Conversation cleared." }
          : chat,
      };
    });
  }, [controller, state.chat.generating]);

  /** Explicit, per-run consent for sending context to a cloud provider. */
  const consentChat = useCallback(() => {
    setConsent(true);
    const info = controller.chat(true);
    setChatInfo(info);
    setState((current) => ({
      ...current,
      chat: applyChatSnapshot(current.chat, info),
    }));
  }, [controller]);

  // Live countdown: re-render once a second while the session is running.
  useEffect(() => {
    if (workspace.session?.state !== "running") {
      return;
    }
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [workspace.session?.state, workspace.session?.deadline]);

  // Reconcile once when the deadline passes so the shell shows the expired state.
  useEffect(() => {
    const session = workspace.session;
    if (!session || session.state !== "running") {
      return;
    }
    const remaining = remainingMilliseconds(session, new Date(now));
    if (remaining !== null && remaining > 0) {
      return;
    }
    const key = session.deadline ?? session.assessmentId;
    if (reconciledDeadline.current === key) {
      return;
    }
    reconciledDeadline.current = key;
    reload("The timer expired; the session state was re-checked.");
  }, [now, reload, workspace.session]);

  useInput((input, key) => {
    const action = resolveTuiAction(input, key, {
      view: state.view,
      focus: state.focus,
      selectionIndex: state.selectionIndex,
      sessionCount: snapshot.sessions.length,
      helpVisible: state.helpVisible,
      challengeCount: workspace.challenges.length,
      challengeIndex: state.challengeIndex,
      pendingAction: state.pendingAction,
      chatDraft: state.chat.draft,
      chatGenerating: state.chat.generating,
      chatConsentRequired: chatInfo.problemCode === "chat-consent-required",
    });
    if (!action) {
      return;
    }

    if (action.type === "quit") {
      quit();
      return;
    }

    if (action.type === "toggle-chat") {
      openChat();
      return;
    }

    if (action.type === "chat-send") {
      sendChat();
      return;
    }

    if (action.type === "chat-clear") {
      clearChat();
      return;
    }

    if (action.type === "consent-chat") {
      consentChat();
      return;
    }

    if (action.type === "chat-scroll") {
      setState((current) => {
        const panel = chatPanelLines(
          chatInfo,
          current.chat,
          panelWidth,
          bodyHeight,
        );
        return {
          ...current,
          chat: scrollChat(current.chat, action.delta, panel.scrollMax),
        };
      });
      return;
    }

    if (action.type === "activate-selection") {
      const target = snapshot.sessions[state.selectionIndex];
      if (!target) {
        setState((current) => ({
          ...current,
          message: "No session to switch to yet.",
        }));
        return;
      }
      const result = controller.activate(target.sessionId);
      const nextWorkspace = controller.workspace();
      // A different session invalidates any assistant turn still streaming for
      // the previous one; its late events must never land in this view.
      const switched = result.snapshot.activeSessionId !== snapshot.activeSessionId;
      if (switched) {
        turn.current += 1;
      }
      const resetChat: ChatSnapshot = {
        ...emptyChatSnapshot(),
        sessionId: result.snapshot.activeSessionId,
      };
      if (switched) {
        setChatInfo(resetChat);
      }
      setSnapshot(result.snapshot);
      setWorkspace(nextWorkspace);
      setState((current) => ({
        ...current,
        message: result.message,
        selectionIndex: clampSelection(
          current.selectionIndex,
          result.snapshot.sessions.length,
        ),
        challengeIndex: clampSelection(
          current.challengeIndex,
          nextWorkspace.challenges.length,
        ),
        chat: switched ? applyChatSnapshot(current.chat, resetChat) : current.chat,
      }));
      return;
    }

    if (action.type === "refresh") {
      reload("Assessment reloaded.");
      return;
    }

    if (
      action.type === "run-tests" ||
      action.type === "inspect-status" ||
      action.type === "confirm-submit"
    ) {
      if (!workspace.session) {
        setState((current) => ({
          ...current,
          message: "No active session. Create one with repo-round start.",
          pendingAction: null,
        }));
        return;
      }
      if (action.type === "run-tests") {
        startTask("Running the assessment tests...", () => controller.runTests());
      } else if (action.type === "inspect-status") {
        startTask("Reading assessment status...", () => controller.inspectStatus());
      } else {
        startTask("Submitting and evaluating...", () => controller.submit());
      }
      return;
    }

    setState((current) =>
      reduceUiState(
        current,
        action,
        snapshot.sessions.length,
        workspace.challenges.length,
      ),
    );
  });

  if (isTooSmall(size.columns, size.rows)) {
    return (
      <Box paddingX={1} flexDirection="column">
        <Text color="yellow">Terminal too small</Text>
        <Text dimColor>
          Resize to at least 40 columns by 12 rows, or press q to exit.
        </Text>
      </Box>
    );
  }

  const chatView = state.view === "chat";
  const sideWidth = sidebarWidth(size.columns);

  return (
    <Box flexDirection="column" width={size.columns} height={size.rows}>
      <Box paddingX={1}>
        <Text bold color="cyan">
          Repo Round
        </Text>
        <Text dimColor>
          {truncateText(
            chatView ? " - candidate assistant" : " - assessment workspace",
            size.columns - 13,
          )}
        </Text>
      </Box>
      <Box flexDirection="row" height={bodyHeight}>
        <Sidebar
          sessions={snapshot.sessions}
          selectionIndex={state.selectionIndex}
          activeSessionId={snapshot.activeSessionId}
          focus={chatView ? "content" : state.focus}
          width={sideWidth}
          height={bodyHeight}
        />
        {chatView ? (
          <ChatPanel lines={chatPanel} width={panelWidth} height={bodyHeight} />
        ) : (
          <WorkspacePanel
            workspace={workspace}
            challengeIndex={state.challengeIndex}
            focus={state.focus}
            helpVisible={state.helpVisible}
            width={panelWidth}
            height={bodyHeight}
            now={new Date(now)}
          />
        )}
      </Box>
      <StatusBar
        snapshot={snapshot}
        focus={state.focus}
        selected={selection}
        message={busy ?? state.message}
        helpVisible={state.helpVisible}
        columns={size.columns}
        view={state.view}
        pendingAction={state.pendingAction}
      />
      <Box paddingX={1}>
        <Text dimColor>
          {truncateText(chatView ? CHAT_HINT : SHORTCUT_HINT, size.columns - 2)}
        </Text>
      </Box>
    </Box>
  );
}
