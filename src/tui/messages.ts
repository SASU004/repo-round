/** Shared UI copy. Kept free of Ink imports so the CLI can reuse it cheaply. */

export const NON_INTERACTIVE_UI_MESSAGE =
  "The terminal UI needs an interactive terminal. Run `repo-round ui` from a terminal, or keep using the non-interactive commands: start, sessions, test, status, submit, report and chat.";

export function terminalUiHelpText(): string {
  return `Usage:
  repo-round ui

Opens the assessment workspace: a persistent shell with a session sidebar, a
challenge list with statuses, the selected challenge's instructions, a live
countdown, test results and a status bar. Requires an interactive terminal
(TTY); every command line workflow keeps working without it.

Keys:
  Up / k          Move the session cursor, or the challenge cursor
  Down / j        Move down in the focused pane
  Enter           Switch to the selected session
  Tab             Toggle focus between sessions and challenges
  t               Run the assessment tests
  i               Inspect assessment status
  s, then y       Submit and evaluate the assessment
  r               Reload sessions and assessment state
  ?               Show or hide the shortcut list
  Esc             Close the shortcut list or cancel a submission
  q / Ctrl+C      Exit the workspace

Assessment actions call the same services as the CLI commands. The AI chat
interface is not part of this workspace yet.
`;
}
