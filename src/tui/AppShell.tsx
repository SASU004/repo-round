import { Box, Text, useApp, useInput } from "ink";
import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { remainingMilliseconds } from "../session/index.js";
import { Sidebar } from "./components/Sidebar.js";
import { StatusBar } from "./components/StatusBar.js";
import { WorkspacePanel } from "./components/WorkspacePanel.js";
import { SHORTCUT_HINT } from "./format.js";
import { useTerminalSize } from "./hooks/useTerminalSize.js";
import {
  clampSelection,
  initialUiState,
  reduceUiState,
  resolveTuiAction,
  selectedSession,
} from "./keymap.js";
import {
  contentWidth,
  isTooSmall,
  sidebarWidth,
  truncateText,
} from "./layout.js";
import type { ActionResult, TuiController, UiState } from "./types.js";

export interface AppShellProps {
  controller: TuiController;
  /** Overridable so tests can observe a graceful exit without a real TTY. */
  onExit?: () => void;
}

/**
 * Persistent application shell. It owns view state only: sessions, challenges
 * and assessment actions go through the injected controller, so no filesystem
 * or business logic leaks into the components.
 */
export function AppShell({ controller, onExit }: AppShellProps): JSX.Element {
  const { exit } = useApp();
  const size = useTerminalSize();
  const [snapshot, setSnapshot] = useState(() => controller.load());
  const [workspace, setWorkspace] = useState(() => controller.workspace());
  const [state, setState] = useState<UiState>(() =>
    initialUiState(snapshot, workspace.challenges.length),
  );
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const reconciledDeadline = useRef<string | null>(null);

  const selection = selectedSession(state, snapshot);

  const quit = useCallback(() => {
    onExit?.();
    exit();
  }, [exit, onExit]);

  const reload = useCallback(
    (message: string) => {
      const nextSnapshot = controller.load();
      const nextWorkspace = controller.workspace();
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
      }));
    },
    [controller],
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
      setBusy(label);
      setState((current) => ({ ...current, message: label, pendingAction: null }));
      setTimeout(() => {
        const result = run();
        setBusy(null);
        apply(result);
      }, 20);
    },
    [apply],
  );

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
      focus: state.focus,
      selectionIndex: state.selectionIndex,
      sessionCount: snapshot.sessions.length,
      helpVisible: state.helpVisible,
      challengeCount: workspace.challenges.length,
      challengeIndex: state.challengeIndex,
      pendingAction: state.pendingAction,
    });
    if (!action) {
      return;
    }

    if (action.type === "quit") {
      quit();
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

  const bodyHeight = Math.max(size.rows - 3, 4);
  const sideWidth = sidebarWidth(size.columns);

  return (
    <Box flexDirection="column" width={size.columns} height={size.rows}>
      <Box paddingX={1}>
        <Text bold color="cyan">
          Repo Round
        </Text>
        <Text dimColor>{truncateText(" - assessment workspace", size.columns - 13)}</Text>
      </Box>
      <Box flexDirection="row" height={bodyHeight}>
        <Sidebar
          sessions={snapshot.sessions}
          selectionIndex={state.selectionIndex}
          activeSessionId={snapshot.activeSessionId}
          focus={state.focus}
          width={sideWidth}
          height={bodyHeight}
        />
        <WorkspacePanel
          workspace={workspace}
          challengeIndex={state.challengeIndex}
          focus={state.focus}
          helpVisible={state.helpVisible}
          width={contentWidth(size.columns)}
          height={bodyHeight}
          now={new Date(now)}
        />
      </Box>
      <StatusBar
        snapshot={snapshot}
        focus={state.focus}
        selected={selection}
        message={busy ?? state.message}
        helpVisible={state.helpVisible}
        columns={size.columns}
        pendingAction={state.pendingAction}
      />
      <Box paddingX={1}>
        <Text dimColor>{truncateText(SHORTCUT_HINT, size.columns - 2)}</Text>
      </Box>
    </Box>
  );
}
