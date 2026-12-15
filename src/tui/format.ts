import {
  formatRemaining,
  remainingMilliseconds,
  type AssessmentSession,
} from "../session/index.js";
import { truncateText } from "./layout.js";
import type {
  ChallengeStatus,
  ChallengeView,
  SessionSummary,
  TuiFocus,
  TuiSnapshot,
  WorkspaceSnapshot,
} from "./types.js";

export type Tone = "title" | "label" | "value" | "dim" | "error" | "accent";

export interface DetailLine {
  text: string;
  tone: Tone;
}

export const SHORTCUT_HINT =
  "Tab panes - Up/Down move - t tests - i status - s submit - r reload - ? help - q quit";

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

function wrapText(text: string, width: number): string[] {
  const budget = Math.max(width, 8);
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= budget) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
    }
    current = truncateText(word, budget);
  }
  if (current) {
    lines.push(current);
  }
  return lines;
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
    `Focus ${input.focus}`,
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
    ["r", "reload sessions and assessment state"],
    ["?", "show or hide this list"],
    ["Esc", "close this list or cancel a submission"],
    ["q / Ctrl+C", "exit the workspace"],
  ];
  const lines: DetailLine[] = [{ tone: "title", text: "Keyboard shortcuts" }];
  for (const [keys, description] of entries) {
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
