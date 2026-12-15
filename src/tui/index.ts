export { AppShell, type AppShellProps } from "./AppShell.js";
export { ChallengeList } from "./components/ChallengeList.js";
export { DetailLines } from "./components/DetailLines.js";
export { Sidebar } from "./components/Sidebar.js";
export { StatusBar } from "./components/StatusBar.js";
export { WorkspacePanel } from "./components/WorkspacePanel.js";
export { createTuiController, type TuiControllerOptions } from "./controller.js";
export {
  challengeCounts,
  challengeDetailLines,
  challengeRow,
  challengeStatusLabel,
  difficultyLabel,
  helpLines,
  progressSummary,
  sessionRow,
  SHORTCUT_HINT,
  statusBarText,
  testSummaryLines,
  timerText,
  workspaceHeaderLines,
  type DetailLine,
  type StatusBarInput,
} from "./format.js";
export { useTerminalSize, type TerminalSize } from "./hooks/useTerminalSize.js";
export {
  clampSelection,
  initialUiState,
  moveSelection,
  reduceUiState,
  resolveTuiAction,
  selectedChallenge,
  selectedSession,
} from "./keymap.js";
export {
  contentWidth,
  isTooSmall,
  MIN_COLUMNS,
  MIN_ROWS,
  sidebarWidth,
  truncateText,
  visibleRange,
} from "./layout.js";
export { NON_INTERACTIVE_UI_MESSAGE, terminalUiHelpText } from "./messages.js";
export {
  resolveTerminalUiIo,
  runTerminalUi,
  type TerminalUiIo,
} from "./run.js";
export { buildWorkspace, challengeStatusFor, emptyWorkspace } from "./workspace.js";
export type {
  ActionResult,
  ActivationResult,
  ChallengeStatus,
  ChallengeView,
  KeyLike,
  KeymapContext,
  SessionSummary,
  TuiAction,
  TuiController,
  TuiFocus,
  TuiSnapshot,
  UiState,
  WorkspaceManifest,
  WorkspaceSnapshot,
} from "./types.js";
