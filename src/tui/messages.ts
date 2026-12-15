/** Shared UI copy. Kept free of Ink imports so the CLI can reuse it cheaply. */

export const NON_INTERACTIVE_UI_MESSAGE =
  "The terminal UI needs an interactive terminal. Run `repo-round ui` from a terminal, or keep using the non-interactive commands: start, sessions, test, status, submit, report and chat.";

export function terminalUiHelpText(): string {
  return `Usage:
  repo-round ui

Opens the assessment workspace: a persistent shell with a session sidebar, a
challenge list with statuses, the selected challenge's instructions, a live
countdown, test results and a status bar. Press c to open the Candidate
Assistant in the same shell. Requires an interactive terminal (TTY); every
command line workflow keeps working without it.

Keys:
  Up / k          Move the session cursor, or the challenge cursor
  Down / j        Move down in the focused pane
  Enter           Switch to the selected session
  Tab             Toggle focus between sessions and challenges
  t               Run the assessment tests
  i               Inspect assessment status
  s, then y       Submit and evaluate the assessment
  c               Open the Candidate Assistant chat
  r               Reload sessions and assessment state
  ?               Show or hide the shortcut list
  Esc             Close the shortcut list, cancel a submission, leave chat
  q / Ctrl+C      Exit the workspace

In the chat panel:
  letters         Type a message (commands need the workspace view)
  Enter           Send the message
  Up / Down       Scroll the conversation; PgUp/PgDn scroll five lines
  Ctrl+L          Clear this session's conversation
  Ctrl+A          Consent to sending candidate context to a cloud provider
  Esc             Return to the workspace

Assessment actions call the same services as the CLI commands. The chat panel
reuses the Candidate Assistant service, keeps history per session and never
shows reference solutions or private tests. Cloud providers need the same
explicit consent as \`repo-round chat --ai\`.
`;
}
