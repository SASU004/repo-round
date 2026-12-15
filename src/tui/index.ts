export { AppShell, type AppShellProps } from "./AppShell.js";
export {
  appendChatChunk,
  applyChatSnapshot,
  backspaceChatText,
  beginChatTurn,
  CHAT_DRAFT_LIMIT,
  chatMaxScroll,
  emptyChatState,
  errorMessage,
  failChatTurn,
  finishChatTurn,
  insertChatText,
  scrollChat,
  sliceChatLines,
} from "./chat.js";
export { ChallengeList } from "./components/ChallengeList.js";
export { ChatPanel, type ChatPanelProps } from "./components/ChatPanel.js";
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
  CHAT_HINT,
  chatFooterLines,
  chatHeaderLines,
  chatMessageLines,
  chatPanelLines,
  difficultyLabel,
  helpLines,
  progressSummary,
  sessionRow,
  SHORTCUT_HINT,
  statusBarText,
  testSummaryLines,
  timerText,
  workspaceHeaderLines,
  type ChatPanelLines,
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
  wrapText,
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
  ChatSnapshot,
  ChatViewState,
  KeyLike,
  KeymapContext,
  SessionSummary,
  TuiAction,
  TuiController,
  TuiFocus,
  TuiSnapshot,
  TuiView,
  UiState,
  WorkspaceManifest,
  WorkspaceSnapshot,
} from "./types.js";
