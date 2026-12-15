import { formatRemaining, remainingMilliseconds, type AssessmentSession } from "../session/index.js";
import { chatMaxScroll, sliceChatLines } from "./chat.js";
import { truncateText, wrapText } from "./layout.js";
import type {
  ChallengeStatus,
  ChallengeView,
  ChatSnapshot,
  ChatViewState,
  SessionSummary,
  TuiFocus,
  TuiSnapshot,
  TuiView,
  WorkspaceSnapshot,
} from "./types.js";

export type Tone = "title" | "label" | "value" | "dim" | "error" | "accent";

export interface DetailLine {
  text: string;
  tone: Tone;
}

export const SHORTCUT_HINT =
  "Tab panes - Up/Down move - t tests - i status - s submit - c chat - r reload - ? help - q quit";

/** Footer for the chat view, where plain letters type instead of navigating. */
export const CHAT_HINT =
  "Enter send - Up/Down or PgUp/PgDn scroll - Ctrl+L clear - Esc workspace - Ctrl+C quit";

/** Short vertical size of a session row plus its state, fitted to the sidebar. */
export function sessionRow(session: SessionSummary, width: number): string {
  const marker = session.isActive ? "*" : " ";
  return truncateText(`${marker} ${session.sessionId}  ${session.state}`, width);
}

export function challengeStatusLabel(status: ChallengeStatus): string {
  return status === "in-progress" ? "in progress" : status;
}

/** Live countdown derived from the persisted deadline, never from a snapshot. */
export function timerText(
  session: AssessmentSession | null,
  now: Date,
): string {
  if (!session) {
    return "no session";
  }
  if (session.state === "paused") {
    return `${formatRemaining(session.pausedRemainingMs ?? null)} (paused)`;
  }
  if (session.state === "submitted" || session.state === "completed") {
    return "submitted";
  }
  const remaining = remainingMilliseconds(session, now);
  if (remaining === null) {
    return "not running";
  }
  return remaining <= 0 ? "time expired" : `${formatRemaining(remaining)} left`;
}

export function difficultyLabel(session: AssessmentSession | null): string {
  if (!session?.difficulty) {
    return "not set";
  }
  return session.difficulty;
}

/** Completed, in-progress and failed challenge counts for a snapshot. */
export function challengeCounts(workspace: WorkspaceSnapshot): {
  total: number;
  completed: number;
  inProgress: number;
  failed: number;
  pending: number;
} {
  const counts = {
    total: workspace.challenges.length,
    completed: 0,
    inProgress: 0,
    failed: 0,
    pending: 0,
  };
  for (const challenge of workspace.challenges) {
    if (challenge.status === "completed") {
      counts.completed += 1;
    } else if (challenge.status === "in-progress") {
      counts.inProgress += 1;
    } else if (challenge.status === "failed") {
      counts.failed += 1;
    } else {
      counts.pending += 1;
    }
  }
  return counts;
}

export function progressSummary(workspace: WorkspaceSnapshot): string {
  const counts = challengeCounts(workspace);
  const parts = [
    `completed ${counts.completed}/${counts.total}`,
    `in progress ${counts.inProgress}`,
    `failed ${counts.failed}`,
  ];
  if (counts.pending > 0) {
    parts.push(`pending ${counts.pending}`);
  }
  parts.push(workspace.testsAvailable ? "tests ready" : "tests unavailable");
  return parts.join("  -  ");
}

/** Assessment header: active session, difficulty, live timer and progress. */
export function workspaceHeaderLines(
  workspace: WorkspaceSnapshot,
  now: Date,
  width: number,
): DetailLine[] {
  const fit = (text: string): string => truncateText(text, width);
  const session = workspace.session;

  if (workspace.problem) {
    return [
      { tone: "title", text: fit("Assessment unavailable") },
      { tone: "error", text: fit(workspace.problem) },
      { tone: "dim", text: fit("Press r to reload, or fix the session registry.") },
    ];
  }

  if (!session) {
    return [
      { tone: "title", text: fit("No active session") },
      { tone: "dim", text: fit("Create one with: repo-round start --session <id>") },
    ];
  }

  return [
    {
      tone: "title",
      text: fit(
        `${workspace.summary?.sessionId ?? session.assessmentId}  -  ${session.state}  -  ${difficultyLabel(
          session,
        )}  -  ${timerText(session, now)}`,
      ),
    },
    { tone: "label", text: fit(progressSummary(workspace)) },
  ];
}

/** One challenge list row: cursor, number, title, status and test counts. */
export function challengeRow(
  challenge: ChallengeView,
  selected: boolean,
  width: number,
): string {
  const marker = selected ? ">" : " ";
  const tests = challenge.tests
    ? `  ${challenge.tests.passed}/${challenge.tests.total} tests`
    : "";
  return truncateText(
    `${marker} ${challenge.index + 1}. ${challenge.title}  [${challengeStatusLabel(
      challenge.status,
    )}]${tests}`,
    width,
  );
}

function appendWrapped(
  lines: DetailLine[],
  label: string,
  text: string,
  width: number,
  tone: Tone = "value",
): void {
  const content = text.trim();
  if (!content) {
    return;
  }
  for (const line of wrapText(content, width - 14)) {
    lines.push({
      tone,
      text: truncateText(`${label.padEnd(12)} ${line}`, width),
    });
    label = "";
  }
}

/** Candidate-facing detail for the selected challenge, including instructions. */
export function challengeDetailLines(
  challenge: ChallengeView | null,
  width: number,
): DetailLine[] {
  const fit = (text: string): string => truncateText(text, width);
  if (!challenge) {
    return [
      { tone: "title", text: fit("No challenges available") },
      {
        tone: "dim",
        text: fit(
          "The assessment manifest is missing or has no challenges. Press r to reload.",
        ),
      },
    ];
  }

  const lines: DetailLine[] = [
    { tone: "title", text: fit(challenge.title) },
    { tone: "dim", text: fit(`${challenge.filePath}::${challenge.functionName}`) },
    {
      tone: "label",
      text: fit(
        `Status       ${challengeStatusLabel(challenge.status)}  -  difficulty ${
          challenge.difficulty ?? "not set"
        }`,
      ),
    },
  ];

  const description = challenge.description;
  if (!description) {
    lines.push({
      tone: "dim",
      text: fit("No candidate-facing description is recorded for this challenge."),
    });
  } else {
    appendWrapped(
      lines,
      "Documented",
      description.documentedBehavior ?? "",
      width,
    );
    appendWrapped(lines, "Overview", description.ai?.overview ?? "", width);
    appendWrapped(
      lines,
      "Problem",
      description.ai?.problemDescription ?? "",
      width,
    );
    if (description.implementationRequirements.length > 0) {
      description.implementationRequirements.forEach((requirement, index) => {
        appendWrapped(lines, index === 0 ? "Requirements" : "", requirement, width);
      });
    }
    for (const requirement of description.ai?.requirements ?? []) {
      appendWrapped(lines, "", requirement, width);
    }
    for (const related of description.relatedTests.slice(0, 3)) {
      appendWrapped(
        lines,
        "Tests",
        `${related.name} (${related.filePath}:${related.startLine})`,
        width,
        "dim",
      );
    }
    appendWrapped(lines, "Note", description.informationNote, width, "dim");
  }

  if (challenge.tests) {
    lines.push({
      tone: "label",
      text: fit(
        `Results      ${challenge.tests.passed}/${challenge.tests.total} tests passed, ${challenge.tests.failed} failed`,
      ),
    });
  }
  for (const note of challenge.notes) {
    appendWrapped(lines, "", note, width, "dim");
  }

  return lines;
}

/** Test availability, last run and written evaluation summary. */
export function testSummaryLines(
  workspace: WorkspaceSnapshot,
  width: number,
): DetailLine[] {
  const fit = (text: string): string => truncateText(text, width);
  const lines: DetailLine[] = [];
  const session = workspace.session;

  if (!session) {
    return lines;
  }

  lines.push({
    tone: workspace.testsAvailable ? "label" : "dim",
    text: fit(
      workspace.testsAvailable
        ? `Tests        ${session.testing.framework} - ready to run with t`
        : `Tests        unavailable - ${workspace.testAvailabilityReason}`,
    ),
  });

  const run = workspace.lastTestRun;
  if (run) {
    lines.push({
      tone: run.passed ? "accent" : "error",
      text: fit(
        `Last run     ${run.passed ? "passed" : "failed"} - exit ${
          run.exitCode ?? "none"
        }${run.timedOut ? " (timed out)" : ""} - ${Math.max(
          0,
          Math.round(run.durationMs / 1000),
        )}s`,
      ),
    });
  } else {
    lines.push({ tone: "dim", text: fit("Last run     no tests run yet") });
  }

  const report = workspace.report;
  if (report) {
    lines.push({
      tone: report.overallStatus === "completed" ? "accent" : "value",
      text: fit(
        `Report       ${report.overallStatus} - ${report.summary.completedChallenges}/${report.summary.totalChallenges} challenges complete`,
      ),
    });
  } else {
    lines.push({
      tone: "dim",
      text: fit("Report       not written yet - submit with s to evaluate"),
    });
  }

  return lines;
}

export interface StatusBarInput {
  snapshot: TuiSnapshot;
  focus: TuiFocus;
  selected: SessionSummary | null;
  message: string | null;
  columns: number;
  helpVisible: boolean;
  view?: TuiView;
  progress?: string;
  pendingAction?: "submit" | null;
}

/** Single status line: active session, focus, selection and last message. */
export function statusBarText(input: StatusBarInput, width: number): string {
  const state = input.snapshot.problem ? "unavailable" : "ready";
  const parts = [
    `State ${state}`,
    `Sessions ${input.snapshot.sessions.length}`,
    `Active ${input.snapshot.activeSessionId ?? "none"}`,
    input.view === "chat" ? "View chat" : `Focus ${input.focus}`,
  ];
  if (input.progress) {
    parts.push(input.progress);
  }
  if (input.helpVisible) {
    parts.push("Help open");
  }
  if (input.pendingAction === "submit") {
    parts.push("Confirm submit (y/n)");
  }
  if (input.selected && input.selected.sessionId !== input.snapshot.activeSessionId) {
    parts.push(`Selected ${input.selected.sessionId}`);
  }
  if (input.message) {
    parts.push(input.message);
  }
  return truncateText(parts.join("  |  "), Math.max(width, 1));
}

/** Shortcut reference shown in place of the workspace panel. */
export function helpLines(width: number): DetailLine[] {
  const entries: Array<[string, string]> = [
    ["Up / k", "move the session cursor, or the challenge cursor"],
    ["Down / j", "move down in the focused pane"],
    ["Enter", "switch to the selected session"],
    ["Tab", "toggle focus between sessions and challenges"],
    ["t", "run the assessment tests"],
    ["i", "inspect assessment status"],
    ["s, then y", "submit and evaluate the assessment"],
    ["c", "open the Candidate Assistant chat"],
    ["r", "reload sessions and assessment state"],
    ["?", "show or hide this list"],
    ["Esc", "close this list, cancel a submission, leave chat"],
    ["q / Ctrl+C", "exit the workspace"],
    ["", "In chat"],
    ["Enter", "send the message"],
    ["Up / Down", "scroll the conversation (PgUp/PgDn by five)"],
    ["Ctrl+L", "clear this session's conversation"],
    ["Ctrl+A", "consent to sending context to a cloud provider"],
  ];
  const lines: DetailLine[] = [{ tone: "title", text: "Keyboard shortcuts" }];
  for (const [keys, description] of entries) {
    if (!keys) {
      lines.push({ tone: "dim", text: "" });
      lines.push({ tone: "title", text: truncateText(description, width) });
      continue;
    }
    lines.push({
      tone: "value",
      text: truncateText(`${keys.padEnd(12)} ${description}`, width),
    });
  }
  lines.push({ tone: "dim", text: "" });
  lines.push({
    tone: "dim",
    text: truncateText(
      "Assessment actions use the same services as the CLI commands.",
      width,
    ),
  });
  return lines;
}

const EMPTY_CHAT_HINT =
  "Ask about a challenge, your own code or a failing test. The assistant explains your workspace and never reveals reference solutions or hidden tests.";

function consentHint(info: ChatSnapshot): string {
  if (info.problemCode === "chat-consent-required") {
    return "Press Ctrl+A to consent to sending candidate context to this provider.";
  }
  return "Chat needs a running session and a configured assistant provider. Press Esc to go back.";
}

/** Provider, model and message count, or why the assistant is unavailable. */
export function chatHeaderLines(
  info: ChatSnapshot,
  view: ChatViewState,
  width: number,
): DetailLine[] {
  const fit = (text: string): string => truncateText(text, width);
  if (!info.available) {
    return [
      {
        tone: "error",
        text: fit(info.problem ?? "The Candidate Assistant is unavailable."),
      },
      { tone: "dim", text: fit(consentHint(info)) },
    ];
  }
  return [
    {
      tone: "label",
      text: fit(
        `${info.provider ?? "provider"} / ${info.model ?? "model"}  -  ${
          view.messages.length
        } message(s)`,
      ),
    },
    {
      tone: "dim",
      text: fit("Candidate Assistant - read-only, scoped to your workspace."),
    },
  ];
}

/**
 * Conversation rows. User and assistant turns use different labels and tones so
 * they stay visually distinct even in a monochrome terminal.
 */
export function chatMessageLines(
  view: ChatViewState,
  width: number,
): DetailLine[] {
  const lines: DetailLine[] = [];
  const bodyWidth = Math.max(width - 2, 8);

  if (view.messages.length === 0 && view.pending === null) {
    for (const line of wrapText(EMPTY_CHAT_HINT, width)) {
      lines.push({ tone: "dim", text: line });
    }
    return lines;
  }

  for (const message of view.messages) {
    const mine = message.role === "user";
    lines.push({ tone: mine ? "accent" : "title", text: mine ? "you" : "assistant" });
    for (const line of wrapText(message.content, bodyWidth)) {
      lines.push({ tone: "value", text: line ? `  ${line}` : "" });
    }
    lines.push({ tone: "dim", text: "" });
  }

  if (view.pending !== null) {
    lines.push({ tone: "title", text: "assistant" });
    const pending = view.pending.trim() === "" ? "thinking..." : view.pending;
    for (const line of wrapText(pending, bodyWidth)) {
      lines.push({ tone: "value", text: line ? `  ${line}` : "" });
    }
  }

  return lines;
}

/** Notice, error and the message input line under the conversation. */
export function chatFooterLines(
  view: ChatViewState,
  width: number,
): DetailLine[] {
  const lines: DetailLine[] = [];
  if (view.notice) {
    lines.push({ tone: "accent", text: truncateText(view.notice, width) });
  }
  if (view.error) {
    lines.push({ tone: "error", text: truncateText(view.error, width) });
  }
  if (view.generating) {
    lines.push({
      tone: "dim",
      text: truncateText("you> waiting for the assistant...", width),
    });
    return lines;
  }
  const budget = Math.max(width - 5, 1);
  const characters = Array.from(view.draft);
  const visible =
    characters.length > budget
      ? `…${characters.slice(-(budget - 1)).join("")}`
      : view.draft;
  lines.push({ tone: "accent", text: truncateText(`you> ${visible}`, width) });
  return lines;
}

export interface ChatPanelLines {
  title: string;
  header: DetailLine[];
  body: DetailLine[];
  footer: DetailLine[];
  /** Highest useful scroll offset, so the shell can clamp scroll keys. */
  scrollMax: number;
}

/**
 * Everything the chat panel renders, sized to its outer box. The shell uses the
 * same call for scroll clamping so the panel and keys never disagree.
 */
export function chatPanelLines(
  info: ChatSnapshot,
  view: ChatViewState,
  width: number,
  height: number,
): ChatPanelLines {
  const innerWidth = Math.max(width - 4, 8);
  const header = chatHeaderLines(info, view, innerWidth);
  const footer = chatFooterLines(view, innerWidth);
  const capacity = Math.max(height - 2 - header.length - footer.length, 1);
  const conversation = chatMessageLines(view, innerWidth);
  return {
    title: truncateText(
      view.sessionId
        ? `Candidate Assistant - ${view.sessionId}`
        : "Candidate Assistant",
      innerWidth,
    ),
    header,
    body: sliceChatLines(conversation, capacity, view.scroll),
    footer,
    scrollMax: chatMaxScroll(conversation.length, capacity),
  };
}
