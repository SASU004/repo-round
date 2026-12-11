import { readFileSync } from "fs";
import { join } from "path";
import {
  formatStatus,
  formatSubmitResult,
  formatTestRunOutcome,
  getSessionStatus,
  runSessionTests,
  startAssessment,
  submitAssessment,
  submitOutcomeExitCode,
  type StartAssessmentResult,
} from "../session";

export interface Command {
  name: string;
  description: string;
  summary: string;
}

export const COMMANDS: Command[] = [
  {
    name: "start",
    description: "Analyse the current repository and start a timed assessment.",
    summary: "repo-round start [--duration <minutes>]",
  },
  {
    name: "test",
    description: "Run the prepared tests inside the candidate workspace.",
    summary: "repo-round test [--timeout <seconds>]",
  },
  {
    name: "status",
    description: "Show assessment state and remaining time.",
    summary: "repo-round status",
  },
  {
    name: "submit",
    description: "Record submission and end the active assessment.",
    summary: "repo-round submit",
  },
];

export interface CliRuntime {
  /** Working directory used to locate the project or session. */
  cwd?: string;
  /** Injected clock for deterministic tests. */
  now?: () => Date;
}

type Write = (text: string) => void;

class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

export function getVersion(): string {
  const packagePath = join(__dirname, "..", "..", "..", "package.json");
  const packageJson = JSON.parse(readFileSync(packagePath, "utf8")) as {
    version?: string;
  };
  return packageJson.version ?? "0.0.0";
}

export function helpText(version: string): string {
  const commands = COMMANDS.map(
    (command) => `  ${command.name.padEnd(8)} ${command.description}`,
  ).join("\n");

  return `Repo Round ${version}

Turn an existing Python repository into a timed coding assessment.

Usage:
  repo-round <command> [options]

Commands:
${commands}

Options:
  --duration <minutes>  Assessment length for start (default: 60).
  --timeout <seconds>   Test command timeout for test (default: 300).
  -h, --help            Show help.
  -v, --version         Show version.

Run "repo-round <command> --help" for command-specific usage.
`;
}

function commandHelp(command: Command): string {
  const options =
    command.name === "start"
      ? "\nOptions:\n  --duration <minutes>  Assessment length (default: 60).\n"
      : command.name === "test"
        ? "\nOptions:\n  --timeout <seconds>  Test command timeout (default: 300).\n"
        : "";
  return `${command.summary}\n\n${command.description}\n${options}`;
}

function parsePositiveInteger(value: string, label: string): number {
  if (!/^\d+$/.test(value) || Number(value) <= 0) {
    throw new CliUsageError(`${label} must be a positive whole number.`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new CliUsageError(`${label} is too large.`);
  }
  return parsed;
}

function optionValue(
  args: string[],
  index: number,
  option: string,
): { value: string; nextIndex: number } {
  const argument = args[index];
  const prefix = `${option}=`;
  if (argument.startsWith(prefix)) {
    const value = argument.slice(prefix.length);
    if (!value) {
      throw new CliUsageError(`${option} requires a value.`);
    }
    return { value, nextIndex: index + 1 };
  }
  const value = args[index + 1];
  if (!value || value.startsWith("-")) {
    throw new CliUsageError(`${option} requires a value.`);
  }
  return { value, nextIndex: index + 2 };
}

function parseDuration(args: string[]): number | undefined {
  let duration: number | undefined;
  for (let index = 0; index < args.length; ) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") {
      throw new CliUsageError("help");
    }
    if (argument === "--duration" || argument.startsWith("--duration=")) {
      const parsed = optionValue(args, index, "--duration");
      duration = parsePositiveInteger(parsed.value, "--duration");
      index = parsed.nextIndex;
      continue;
    }
    throw new CliUsageError(`Unknown option for start: ${argument}`);
  }
  return duration;
}

function parseTimeout(args: string[]): number | undefined {
  let timeoutSeconds: number | undefined;
  for (let index = 0; index < args.length; ) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") {
      throw new CliUsageError("help");
    }
    if (argument === "--timeout" || argument.startsWith("--timeout=")) {
      const parsed = optionValue(args, index, "--timeout");
      timeoutSeconds = parsePositiveInteger(parsed.value, "--timeout");
      index = parsed.nextIndex;
      continue;
    }
    throw new CliUsageError(`Unknown option for test: ${argument}`);
  }
  return timeoutSeconds;
}

function parseNoOptions(command: string, args: string[]): void {
  for (const argument of args) {
    if (argument === "--help" || argument === "-h") {
      throw new CliUsageError("help");
    }
    throw new CliUsageError(`Unknown option for ${command}: ${argument}`);
  }
}

function formatStart(result: StartAssessmentResult): string {
  const { session, sessionDirectory, generation } = result;
  const remaining =
    session.deadline === null
      ? "not started"
      : formatDuration(Date.parse(session.deadline) - Date.parse(session.startedAt!));

  return `Repo Round — Assessment started

Assessment: ${session.assessmentId}
State: Running
Duration: ${session.durationMinutes} minute(s)
Started: ${session.startedAt}
Deadline: ${session.deadline}
Remaining: ${remaining}
Challenges: ${session.challengeCount}
Candidate workspace: ${generation.candidateWorkspace}
Session directory: ${sessionDirectory}

Next steps:
  cd "${generation.candidateWorkspace}"
  repo-round test
  repo-round status
  repo-round submit

The timer is based on the saved deadline and continues across terminal restarts.
`;
}

function formatDuration(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) {
    return "expired";
  }
  const totalSeconds = Math.ceil(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  }
  return `${seconds}s`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatFailure(title: string, error: unknown): string {
  return `Repo Round — ${title}

${messageOf(error)}
`;
}

function findCommand(name: string): Command | undefined {
  return COMMANDS.find((command) => command.name === name);
}

export function runCli(
  argv: string[],
  write: Write = (text) => {
    process.stdout.write(text);
  },
  runtime: CliRuntime = {},
): number {
  const cwd = runtime.cwd ?? process.cwd();
  const now = runtime.now ?? (() => new Date());

  if (argv.length === 0 || argv[0] === "-h" || argv[0] === "--help") {
    write(helpText(getVersion()));
    return 0;
  }
  if (argv[0] === "-v" || argv[0] === "--version") {
    write(`${getVersion()}\n`);
    return 0;
  }

  const command = findCommand(argv[0]);
  if (!command) {
    write(`Unknown command: ${argv[0]}\n\n${helpText(getVersion())}`);
    return 1;
  }

  const args = argv.slice(1);
  try {
    if (command.name === "start") {
      let duration: number | undefined;
      try {
        duration = parseDuration(args);
      } catch (error) {
        if (error instanceof CliUsageError && error.message === "help") {
          write(commandHelp(command));
          return 0;
        }
        throw error;
      }
      const result = startAssessment({
        cwd,
        durationMinutes: duration,
        now,
      });
      write(formatStart(result));
      return 0;
    }

    if (command.name === "test") {
      let timeoutSeconds: number | undefined;
      try {
        timeoutSeconds = parseTimeout(args);
      } catch (error) {
        if (error instanceof CliUsageError && error.message === "help") {
          write(commandHelp(command));
          return 0;
        }
        throw error;
      }
      const outcome = runSessionTests(cwd, {
        timeoutMs: timeoutSeconds === undefined ? undefined : timeoutSeconds * 1000,
        now,
      });
      write(formatTestRunOutcome(outcome));
      return outcome.run.passed ? 0 : 1;
    }

    if (command.name === "status") {
      try {
        parseNoOptions(command.name, args);
      } catch (error) {
        if (error instanceof CliUsageError && error.message === "help") {
          write(commandHelp(command));
          return 0;
        }
        throw error;
      }
      const status = getSessionStatus(cwd, now());
      write(formatStatus(status, now()));
      return 0;
    }

    if (command.name === "submit") {
      try {
        parseNoOptions(command.name, args);
      } catch (error) {
        if (error instanceof CliUsageError && error.message === "help") {
          write(commandHelp(command));
          return 0;
        }
        throw error;
      }
      const result = submitAssessment(cwd, now());
      write(formatSubmitResult(result));
      return submitOutcomeExitCode(result.outcome);
    }

    write(`Unknown command: ${command.name}\n\n${helpText(getVersion())}`);
    return 1;
  } catch (error) {
    const title =
      command.name === "start"
        ? "Assessment could not be started"
        : command.name === "test"
          ? "Tests could not run"
          : command.name === "submit"
            ? "Submission failed"
            : "Status unavailable";
    write(formatFailure(title, error));
    return 1;
  }
}
