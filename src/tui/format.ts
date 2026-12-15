import { formatRemaining } from "../session/index.js";
import { truncateText } from "./layout.js";
import type { SessionSummary, TuiFocus, TuiSnapshot } from "./types.js";

export type Tone = "title" | "label" | "value" | "dim" | "error" | "accent";

export interface DetailLine {
  text: string;
  tone: Tone;
}

export const SHORTCUT_HINT =
  "Up/Down move - Enter switch - Tab focus - r reload - ? help - q quit";

/** Short vertical size of a session row plus its state, fitted to the sidebar. */
export function sessionRow(session: SessionSummary, width: number): string {
  const marker = session.isActive ? "*" : " ";
  return truncateText(`${marker} ${session.sessionId}  ${session.state}`, width);
}

/** Everything shown in the main panel for the selected session. */
export function sessionDetailLines(
  session: SessionSummary | null,
  snapshot: TuiSnapshot,
  width: number,
): DetailLine[] {
  const fit = (text: string): DetailLine["text"] => truncateText(text, width);

  if (snapshot.problem) {
    return [
      { tone: "title", text: fit("Session registry unavailable") },
      { tone: "error", text: fit(snapshot.problem) },
      { tone: "dim", text: fit("Fix registry.json or remove the session root, then press r.") },
    ];
  }

  if (!session) {
    return [
      { tone: "title", text: fit("No session selected") },
      { tone: "dim", text: fit("No sessions were found in this workspace.") },
      { tone: "dim", text: fit("Create one with: repo-round start --session <id>") },
    ];
  }

  const lines: DetailLine[] = [
    { tone: "title", text: fit(`${session.sessionId}${session.isActive ? " (active)" : ""}`) },
    { tone: "value", text: fit(`State        ${session.state}`) },
    {
      tone: "value",
      text: fit(`Remaining    ${formatRemaining(session.remainingMs)}`),
    },
    { tone: "value", text: fit(`Challenges   ${session.challengeCount}`) },
    { tone: "value", text: fit(`Created      ${session.createdAt}`) },
    { tone: "value", text: fit(`Directory    ${session.directory}`) },
  ];

  if (session.error) {
    lines.push({ tone: "error", text: fit(session.error) });
  }

  lines.push({ tone: "dim", text: "" });
  lines.push({ tone: "title", text: fit("Workspace") });
  lines.push({
    tone: "dim",
    text: fit("Challenge, test, report and chat screens belong to later milestones."),
  });
  lines.push({
    tone: "dim",
    text: fit("Exit with q and use the CLI for those flows."),
  });
  return lines;
}

export interface StatusBarInput {
  snapshot: TuiSnapshot;
  focus: TuiFocus;
  selected: SessionSummary | null;
  message: string | null;
  columns: number;
  helpVisible: boolean;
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
  if (input.helpVisible) {
    parts.push("Help open");
  }
  if (input.selected && input.selected.sessionId !== input.snapshot.activeSessionId) {
    parts.push(`Selected ${input.selected.sessionId}`);
  }
  if (input.message) {
    parts.push(input.message);
  }
  return truncateText(parts.join("  |  "), Math.max(width, 1));
}

/** Shortcut reference shown in place of the session panel. */
export function helpLines(width: number): DetailLine[] {
  const entries: Array<[string, string]> = [
    ["Up / k", "move the session cursor up"],
    ["Down / j", "move the session cursor down"],
    ["Enter", "switch to the selected session"],
    ["Tab", "toggle focus between sidebar and panel"],
    ["r", "reload sessions from disk"],
    ["?", "show or hide this list"],
    ["Esc", "close this list"],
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
    text: truncateText("The workspace reads and activates sessions only.", width),
  });
  return lines;
}
