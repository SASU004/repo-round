import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import {
  SESSION_FILENAME,
  SessionError,
  activateSession,
  assertSessionAvailable,
  completeSession,
  defaultSessionRoot,
  findSessionRoot,
  formatLifecycleResult,
  formatSessionList,
  formatStatus,
  formatSubmitResult,
  formatTestRunOutcome,
  getSessionStatus,
  listSessions,
  pauseSession,
  registerSession,
  resolveSessionDirectory,
  resumeSession,
  runSessionTests,
  sessionDirectoryFor,
  startAssessment,
  submitOutcomeExitCode,
  validateSessionId,
  type StartAssessmentResult,
} from "../session/index.js";
import { NON_INTERACTIVE_UI_MESSAGE } from "../tui/messages.js";
import {
  createCredentialStore,
  runConfigShow,
  runConfigTest,
  runInteractiveConfig,
  type ConnectionTestResult,
  type CredentialStore,
  type Prompt,
} from "../ai/index.js";
import {
  evaluationReportPaths,
  formatEvaluationSummary,
  formatReportLocation,
  locateReport,
  reportLocationExitCode,
  submitAndEvaluate,
} from "../evaluation/index.js";
import type { AssessmentAiGenerator } from "../ai/assessment/index.js";
import { isDifficultyLevel } from "../plan/index.js";
import type { DifficultyLevel } from "../plan/index.js";

export interface Command {
  name: string;
  description: string;
  summary: string;
}

export const COMMANDS: Command[] = [
  {
    name: "start",
    description: "Analyse the current repository and start a timed assessment.",
    summary:
      "repo-round start [--duration <minutes>] [--difficulty <easy|medium|hard>] [--challenges <count>] [--session <id>]",
  },
  {
    name: "sessions",
    description: "List, switch and manage independent assessment sessions.",
    summary: "repo-round sessions [list|switch <id>|pause [id]|resume [id]|complete [id]]",
  },
  {
    name: "ui",
    description: "Open the interactive terminal workspace (requires a TTY).",
    summary: "repo-round ui",
  },
  {
    name: "chat",
    description: "Chat with the Candidate Assistant during an assessment.",
    summary: "repo-round chat [--ai]",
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
    description: "Submit, evaluate the candidate and write the final reports.",
    summary: "repo-round submit [--timeout <seconds>]",
  },
  {
    name: "report",
    description: "Show the final assessment report and its locations.",
    summary: "repo-round report",
  },
  {
    name: "config",
    description: "Configure AI providers, models and credentials.",
    summary: "repo-round config [show|test]",
  },
];

export interface CliRuntime {
  /** Working directory used to locate the project or session. */
  cwd?: string;
  /** Injected clock for deterministic tests. */
  now?: () => Date;
  /** AI configuration directory override (defaults to the OS config directory). */
  configDirectory?: string;
  /** Injected credential store for tests. */
  credentialStore?: CredentialStore;
  /** Environment used for configuration and credential fallback. */
  environment?: NodeJS.ProcessEnv;
  /** Injected interactive prompt for tests. */
  prompt?: Prompt;
  /** Injected connectivity check for `config test` in tests. */
  configTest?: (profile: "assessment" | "assistant") => ConnectionTestResult;
  /** Injected Assessment Generator for tests; defaults to the worker bridge. */
  assessmentAi?: AssessmentAiGenerator;
}

type Write = (text: string) => void;

class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

export function getVersion(): string {
  const packagePath = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "..",
    "package.json",
  );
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
  --duration <minutes>  Assessment length for start (default: 60, or the
                        difficulty-derived budget when --difficulty is set).
  --difficulty <level>  easy, medium or hard. Builds a difficulty-aware,
                        interconnected plan with localized edits.
  --challenges <count>  Challenge count for the plan (requires --difficulty).
  --session <id>        Create the assessment in a named session so several
                        assessments can coexist and be switched between.
  --ai                  Enable AI enrichment for start and consent to sending
                        repository-derived context to the cloud provider;
                        grants the same consent for chat.
  --timeout <seconds>   Test/evaluation timeout for test and submit (default: 300).
  -h, --help            Show help.
  -v, --version         Show version.

Run "repo-round <command> --help" for command-specific usage.
`;
}

function commandHelp(command: Command): string {
  const options =
    command.name === "start"
      ? "\nOptions:\n  --duration <minutes>  Assessment length (default: 60, or the\n                        difficulty-derived budget).\n  --difficulty <level>  easy, medium or hard. Builds a difficulty-aware,\n                        interconnected plan with localized edits.\n  --challenges <count>  Challenge count for the plan (requires --difficulty).\n  --session <id>        Create the assessment in a named session that can be\n                        listed, switched, paused, resumed or completed.\n  --ai                  Enable AI enrichment and consent to sending\n                        repository-derived context to the configured provider.\n"
      : command.name === "sessions"
        ? "\nUsage:\n  repo-round sessions [list]\n  repo-round sessions switch <id>\n  repo-round sessions pause [id]\n  repo-round sessions resume [id]\n  repo-round sessions complete [id]\n\nWith no subcommand, lists every known session. Lifecycle commands target the\nnamed session, or the active session when no identifier is given.\n"
        : command.name === "ui"
          ? "\nUsage:\n  repo-round ui\n\nOpens the interactive workspace: a session sidebar, a content panel and a\nstatus bar. Requires a TTY; every non-interactive command keeps working\nwithout it. Press ? inside the workspace for the shortcut list.\n"
          : command.name === "chat"
        ? "\nUsage:\n  repo-round chat [--ai]\n\nOptions:\n  --ai  Consent to sending candidate context to a cloud provider.\n"
        : command.name === "test" || command.name === "submit"
        ? "\nOptions:\n  --timeout <seconds>  Test/evaluation timeout (default: 300).\n"
        : command.name === "config"
          ? "\nSubcommands:\n  show   Show the saved AI profiles without revealing API keys.\n  test   Check connectivity for every configured profile.\n\nWith no subcommand, starts the interactive configuration.\n"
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

function parseStart(args: string[]): {
  duration: number | undefined;
  difficulty: DifficultyLevel | undefined;
  challenges: number | undefined;
  session: string | undefined;
  ai: boolean;
} {
  let duration: number | undefined;
  let difficulty: DifficultyLevel | undefined;
  let challenges: number | undefined;
  let session: string | undefined;
  let ai = false;
  for (let index = 0; index < args.length; ) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") {
      throw new CliUsageError("help");
    }
    if (argument === "--ai") {
      ai = true;
      index += 1;
      continue;
    }
    if (argument === "--session" || argument.startsWith("--session=")) {
      const parsed = optionValue(args, index, "--session");
      try {
        session = validateSessionId(parsed.value);
      } catch (error) {
        throw new CliUsageError(
          error instanceof Error ? error.message : String(error),
        );
      }
      index = parsed.nextIndex;
      continue;
    }
    if (argument === "--duration" || argument.startsWith("--duration=")) {
      const parsed = optionValue(args, index, "--duration");
      duration = parsePositiveInteger(parsed.value, "--duration");
      index = parsed.nextIndex;
      continue;
    }
    if (argument === "--difficulty" || argument.startsWith("--difficulty=")) {
      const parsed = optionValue(args, index, "--difficulty");
      const value = parsed.value.trim().toLowerCase();
      if (!isDifficultyLevel(value)) {
        throw new CliUsageError(
          `--difficulty must be one of: easy, medium, hard (received "${parsed.value}").`,
        );
      }
      difficulty = value;
      index = parsed.nextIndex;
      continue;
    }
    if (argument === "--challenges" || argument.startsWith("--challenges=")) {
      const parsed = optionValue(args, index, "--challenges");
      challenges = parsePositiveInteger(parsed.value, "--challenges");
      index = parsed.nextIndex;
      continue;
    }
    throw new CliUsageError(`Unknown option for start: ${argument}`);
  }
  if (challenges !== undefined && difficulty === undefined) {
    throw new CliUsageError(
      "--challenges requires --difficulty so the count can be budgeted.",
    );
  }
  return { duration, difficulty, challenges, session, ai };
}

function parseTimeout(
  args: string[],
  commandName = "test",
): number | undefined {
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
    throw new CliUsageError(`Unknown option for ${commandName}: ${argument}`);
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
${session.difficulty ? `Difficulty: ${session.difficulty}\n` : ""}${session.budget ? `Budget: ${session.budget.cappedBy === "override" ? "duration override" : "derived from difficulty"}\n` : ""}Started: ${session.startedAt}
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

/**
 * Resolves an explicitly named session directory, refusing identifiers that are
 * malformed or unknown so the CLI never operates on an unintended directory.
 */
function namedSessionDirectory(root: string, sessionId: string): string {
  const id = validateSessionId(sessionId);
  const directory = sessionDirectoryFor(root, id);
  if (!existsSync(join(directory, SESSION_FILENAME))) {
    throw new SessionError(
      "session-not-found",
      `No session named "${id}" exists in ${root}. Run \`repo-round sessions list\` to see available sessions.`,
    );
  }
  return directory;
}

/**
 * Handles `repo-round sessions [list|switch|pause|resume|complete]`. Every
 * operation targets either an explicitly named session or the active session,
 * so unrelated sessions are never touched.
 */
function runSessionsCommand(
  command: Command,
  args: string[],
  cwd: string,
  now: () => Date,
  write: Write,
): number {
  if (args[0] === "-h" || args[0] === "--help") {
    write(commandHelp(command));
    return 0;
  }
  const subcommand = args[0] ?? "list";
  const root = findSessionRoot(cwd) ?? defaultSessionRoot(cwd);

  if (subcommand === "list") {
    if (args.length > 1) {
      throw new CliUsageError(`Unexpected argument for sessions list: ${args[1]}`);
    }
    write(formatSessionList(listSessions(root, now()), now()));
    return 0;
  }

  if (subcommand === "switch") {
    const sessionId = args[1];
    if (!sessionId) {
      throw new CliUsageError("sessions switch requires a session identifier.");
    }
    if (args.length > 2) {
      throw new CliUsageError(
        `Unexpected argument for sessions switch: ${args[2]}`,
      );
    }
    const registry = activateSession(root, sessionId, now());
    write(
      `Repo Round - Sessions\n\nActive session: ${registry.activeSessionId}\n`,
    );
    return 0;
  }

  if (
    subcommand === "pause" ||
    subcommand === "resume" ||
    subcommand === "complete"
  ) {
    const sessionId = args[1];
    if (args.length > 2) {
      throw new CliUsageError(
        `Unexpected argument for sessions ${subcommand}: ${args[2]}`,
      );
    }
    const directory = sessionId
      ? namedSessionDirectory(root, sessionId)
      : resolveSessionDirectory(cwd);
    if (!directory) {
      throw new SessionError(
        "session-not-found",
        "No assessment session was found. Run `repo-round start` inside a Python project to begin.",
      );
    }
    const result =
      subcommand === "pause"
        ? pauseSession(directory, now())
        : subcommand === "resume"
          ? resumeSession(directory, now())
          : completeSession(directory, now());
    write(formatLifecycleResult(subcommand, result));
    return 0;
  }

  throw new CliUsageError(
    `Unknown sessions subcommand: ${subcommand}. Use "list", "switch", "pause", "resume" or "complete".`,
  );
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
      let parsedDuration: ReturnType<typeof parseStart>;
      try {
        parsedDuration = parseStart(args);
      } catch (error) {
        if (error instanceof CliUsageError && error.message === "help") {
          write(commandHelp(command));
          return 0;
        }
        throw error;
      }
      const sessionId = parsedDuration.session;
      const sessionRoot = sessionId ? defaultSessionRoot(cwd) : null;
      if (sessionRoot && sessionId) {
        assertSessionAvailable(sessionRoot, sessionId);
      }
      const result = startAssessment({
        cwd,
        durationMinutes: parsedDuration.duration,
        difficulty: parsedDuration.difficulty,
        challengeCount: parsedDuration.challenges,
        ...(sessionRoot && sessionId
          ? { outputDirectory: sessionDirectoryFor(sessionRoot, sessionId) }
          : {}),
        now,
        ai: {
          enabled: parsedDuration.ai,
          consent: parsedDuration.ai,
          configDirectory: runtime.configDirectory,
          environment: runtime.environment,
          generator: runtime.assessmentAi,
        },
      });
      if (sessionRoot && sessionId) {
        registerSession(sessionRoot, sessionId, result.session.createdAt, now());
      }
      write(formatStart(result));
      if (sessionRoot && sessionId) {
        write(
          `The session "${sessionId}" is now active. Switch sessions with \`repo-round sessions switch <id>\`.\n`,
        );
      }
      return 0;
    }

    if (command.name === "sessions") {
      return runSessionsCommand(command, args, cwd, now, write);
    }

    if (command.name === "chat") {
      // The interactive session is started by the CLI entry point, which can
      // await it. This branch only serves help and option validation.
      for (const argument of args) {
        if (argument === "-h" || argument === "--help") {
          write(commandHelp(command));
          return 0;
        }
        if (argument !== "--ai") {
          write(
            formatFailure(
              "Chat",
              new CliUsageError(`Unknown option for chat: ${argument}`),
            ),
          );
          return 1;
        }
      }
      write(
        "The Candidate Assistant requires an interactive terminal. Run `repo-round chat` from your assessment directory.\n",
      );
      return 1;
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
      let timeoutSeconds: number | undefined;
      try {
        timeoutSeconds = parseTimeout(args, command.name);
      } catch (error) {
        if (error instanceof CliUsageError && error.message === "help") {
          write(commandHelp(command));
          return 0;
        }
        throw error;
      }
      const result = submitAndEvaluate(cwd, {
        timeoutMs:
          timeoutSeconds === undefined ? undefined : timeoutSeconds * 1000,
        now,
      });
      write(
        formatSubmitResult({
          sessionDirectory: result.sessionDirectory,
          session: result.session,
          outcome: result.outcome,
        }),
      );
      write(
        formatEvaluationSummary(
          result.evaluation,
          evaluationReportPaths(result.sessionDirectory),
        ),
      );
      return submitOutcomeExitCode(result.outcome);
    }

    if (command.name === "report") {
      try {
        parseNoOptions(command.name, args);
      } catch (error) {
        if (error instanceof CliUsageError && error.message === "help") {
          write(commandHelp(command));
          return 0;
        }
        throw error;
      }
      const location = locateReport(cwd, now());
      write(formatReportLocation(location));
      return reportLocationExitCode(location);
    }

    if (command.name === "config") {
      if (args[0] === "--help" || args[0] === "-h") {
        write(commandHelp(command));
        return 0;
      }
      const dependencies = {
        configDirectory: runtime.configDirectory,
        credentialStore: createCredentialStore(runtime.credentialStore),
        environment: runtime.environment,
        prompt: runtime.prompt,
        configTest: runtime.configTest,
        write,
      };
      const subcommand = args[0];
      if (subcommand === undefined) {
        return runInteractiveConfig(dependencies);
      }
      if (subcommand === "show" || subcommand === "test") {
        if (args.length > 1) {
          throw new CliUsageError(
            `Unexpected argument for config ${subcommand}: ${args[1]}`,
          );
        }
        return subcommand === "show"
          ? runConfigShow(dependencies)
          : runConfigTest({
              ...dependencies,
              configTest: runtime.configTest,
            });
      }
      throw new CliUsageError(
        `Unknown config subcommand: ${subcommand}. Use "show", "test" or no subcommand.`,
      );
    }

    if (command.name === "ui") {
      // The interactive shell is launched from the executable entry point, which
      // can await Ink before falling back to this synchronous command layer.
      write(
        formatFailure(
          "Terminal UI unavailable",
          new Error(NON_INTERACTIVE_UI_MESSAGE),
        ),
      );
      return 1;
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
            : command.name === "report"
              ? "Report unavailable"
              : command.name === "config"
                ? "AI configuration failed"
                : command.name === "sessions"
                  ? "Session command failed"
                  : command.name === "ui"
                    ? "Terminal UI unavailable"
                    : "Status unavailable";
    write(formatFailure(title, error));
    return 1;
  }
}
