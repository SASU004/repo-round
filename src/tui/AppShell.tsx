import { Box, Text, useApp, useInput } from "ink";
import { useCallback, useState, type JSX } from "react";
import { ContentPanel } from "./components/ContentPanel.js";
import { Sidebar } from "./components/Sidebar.js";
import { StatusBar } from "./components/StatusBar.js";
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
import type { TuiController, UiState } from "./types.js";

export interface AppShellProps {
  controller: TuiController;
  /** Overridable so tests can observe a graceful exit without a real TTY. */
  onExit?: () => void;
}

/**
 * Persistent application shell. It owns view state only: sessions are loaded
 * and activated through the injected controller, so no filesystem or business
 * logic leaks into the components.
 */
export function AppShell({ controller, onExit }: AppShellProps): JSX.Element {
  const { exit } = useApp();
  const size = useTerminalSize();
  const [snapshot, setSnapshot] = useState(() => controller.load());
  const [state, setState] = useState<UiState>(() => initialUiState(snapshot));

  const selection = selectedSession(state, snapshot);

  const quit = useCallback(() => {
    onExit?.();
    exit();
  }, [exit, onExit]);

  useInput((input, key) => {
    const action = resolveTuiAction(input, key, {
      focus: state.focus,
      selectionIndex: state.selectionIndex,
      sessionCount: snapshot.sessions.length,
      helpVisible: state.helpVisible,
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
      setSnapshot(result.snapshot);
      setState((current) => ({
        ...current,
        message: result.message,
        selectionIndex: clampSelection(
          current.selectionIndex,
          result.snapshot.sessions.length,
        ),
      }));
      return;
    }

    if (action.type === "refresh") {
      const next = controller.load();
      setSnapshot(next);
      setState((current) => ({
        ...current,
        selectionIndex: clampSelection(current.selectionIndex, next.sessions.length),
        message: next.problem ? "Reload failed." : "Sessions reloaded.",
      }));
      return;
    }

    setState((current) =>
      reduceUiState(current, action, snapshot.sessions.length),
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
        <Text dimColor>{truncateText(" - terminal workspace", size.columns - 13)}</Text>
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
        <ContentPanel
          session={selection}
          snapshot={snapshot}
          focus={state.focus}
          helpVisible={state.helpVisible}
          width={contentWidth(size.columns)}
          height={bodyHeight}
        />
      </Box>
      <StatusBar
        snapshot={snapshot}
        focus={state.focus}
        selected={selection}
        message={state.message}
        helpVisible={state.helpVisible}
        columns={size.columns}
      />
      <Box paddingX={1}>
        <Text dimColor>{truncateText(SHORTCUT_HINT, size.columns - 2)}</Text>
      </Box>
    </Box>
  );
}
