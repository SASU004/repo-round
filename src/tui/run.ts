import { render } from "ink";
import { createElement } from "react";
import { AppShell } from "./AppShell.js";
import { createTuiController } from "./controller.js";
import { NON_INTERACTIVE_UI_MESSAGE, terminalUiHelpText } from "./messages.js";

export interface TerminalUiIo {
  cwd: string;
  now: () => Date;
  isInteractive: boolean;
  write: (text: string) => void;
  stdin: NodeJS.ReadStream;
  stdout: NodeJS.WriteStream;
  stderr: NodeJS.WriteStream;
}

/** Real process streams, with the TTY check isolated for testability. */
export function resolveTerminalUiIo(): TerminalUiIo {
  return {
    cwd: process.cwd(),
    now: () => new Date(),
    isInteractive: Boolean(
      process.stdin.isTTY &&
        process.stdout.isTTY &&
        typeof process.stdin.setRawMode === "function",
    ),
    write: (text) => {
      process.stdout.write(text);
    },
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
  };
}

/**
 * Entry point for `repo-round ui`. Refuses to start without a TTY so that
 * piped or CI invocations never hang, then blocks until the shell exits.
 */
export async function runTerminalUi(
  argv: string[] = [],
  io: TerminalUiIo = resolveTerminalUiIo(),
): Promise<number> {
  if (argv.includes("-h") || argv.includes("--help")) {
    io.write(terminalUiHelpText());
    return 0;
  }

  if (argv.length > 0) {
    io.write(`Unknown option for ui: ${argv[0]}\n\n${terminalUiHelpText()}`);
    return 1;
  }

  if (!io.isInteractive) {
    io.write(`${NON_INTERACTIVE_UI_MESSAGE}\n`);
    return 1;
  }

  const controller = createTuiController({ cwd: io.cwd, now: io.now });
  try {
    const instance = render(createElement(AppShell, { controller }), {
      stdin: io.stdin,
      stdout: io.stdout,
      stderr: io.stderr,
      exitOnCtrlC: false,
      patchConsole: false,
    });
    await instance.waitUntilExit();
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    io.write(`The terminal UI stopped unexpectedly: ${message}\n`);
    return 1;
  }
}
