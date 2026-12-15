/** Shared UI copy. Kept free of Ink imports so the CLI can reuse it cheaply. */

export const NON_INTERACTIVE_UI_MESSAGE =
  "The terminal UI needs an interactive terminal. Run `repo-round ui` from a terminal, or keep using the non-interactive commands: start, sessions, test, status, submit, report and chat.";

export function terminalUiHelpText(): string {
  return `Usage:
  repo-round ui

Opens a full-screen workspace with a persistent shell, a session sidebar, a
content panel and a status bar. Requires an interactive terminal (TTY); every
command line workflow keeps working without it.

Keys:
  Up / k          Move the session cursor up
  Down / j        Move the session cursor down
  Enter           Switch to the selected session
  Tab             Toggle focus between the sidebar and the content panel
  r               Reload sessions from disk
  ?               Show or hide the shortcut list
  Esc             Close the shortcut list
  q / Ctrl+C      Exit the workspace

The workspace only reads and activates existing sessions. Create, pause,
resume and complete them with the non-interactive commands.
`;
}
