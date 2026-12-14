import { spawnSync } from "child_process";
import { existsSync } from "fs";
import { join, resolve } from "path";
import { findPythonExecutable } from "../analysis/index.js";
import {
  isPathInside,
  loadSession,
  reconcileSession,
  sessionPaths,
  writeSessionAtomic,
} from "./storage.js";
import { resolveSessionDirectory } from "./registry.js";
import {
  AssessmentSession,
  SessionError,
  SessionTestRun,
  SessionTestRunOutcome,
} from "./types.js";

export interface RunTestsOptions {
  timeoutMs?: number;
  pythonPath?: string;
  now?: () => Date;
}

interface ResolvedTestCommand {
  args: string[];
  display: string;
}

function positiveTimeout(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 300_000;
}

function resolveTestCommand(
  session: AssessmentSession,
  candidateWorkspace: string,
): ResolvedTestCommand | null {
  switch (session.testing.framework) {
    case "pytest":
      return { args: ["-m", "pytest"], display: "python -m pytest" };
    case "unittest":
      return {
        args: ["-m", "unittest", "discover", "-v"],
        display: "python -m unittest discover -v",
      };
    case "django":
      if (!existsSync(join(candidateWorkspace, "manage.py"))) {
        return null;
      }
      return { args: ["manage.py", "test"], display: "python manage.py test" };
    default:
      return null;
  }
}

function outputPreview(stdout: string, stderr: string): string {
  const combined = [stdout, stderr].filter(Boolean).join("\n").trim();
  if (combined.length <= 12_000) {
    return combined;
  }
  return `...${combined.slice(combined.length - 12_000)}`;
}

function timedOutResult(error: NodeJS.ErrnoException | undefined): boolean {
  return Boolean(
    error &&
      (error.code === "ETIMEDOUT" || /timed out/i.test(error.message)),
  );
}

/**
 * Runs the prepared candidate tests from the candidate workspace. The original
 * repository and private reference material are never used as the working
 * directory or exposed to the candidate.
 */
export function runSessionTests(
  cwd: string,
  options: RunTestsOptions = {},
): SessionTestRunOutcome {
  const now = options.now ?? (() => new Date());
  const sessionDirectory = resolveSessionDirectory(cwd);
  if (!sessionDirectory) {
    throw new SessionError(
      "session-not-found",
      "No assessment session was found. Run `repo-round start` inside a Python project first.",
    );
  }

  let session = loadSession(sessionDirectory, now());
  if (session.state === "expired") {
    throw new SessionError(
      "session-expired",
      "The assessment time limit has passed. Tests cannot be run against an expired session.",
    );
  }
  if (session.state !== "running") {
    throw new SessionError(
      "invalid-state",
      `Tests can only run while an assessment is active; the current state is "${session.state}".`,
    );
  }

  const paths = sessionPaths(sessionDirectory, session);
  if (!existsSync(paths.candidateWorkspace)) {
    throw new SessionError(
      "missing-workspace",
      `The candidate workspace is missing at ${paths.candidateWorkspace}. ` +
        "Restore it from a backup or start a new assessment.",
    );
  }
  if (!existsSync(paths.manifestPath)) {
    throw new SessionError(
      "missing-workspace",
      `The assessment manifest is missing at ${paths.manifestPath}. The session may be incomplete.`,
    );
  }
  if (
    session.repositoryRoot &&
    (resolve(paths.candidateWorkspace) === resolve(session.repositoryRoot) ||
      isPathInside(session.repositoryRoot, paths.candidateWorkspace))
  ) {
    throw new SessionError(
      "invalid-state",
      "The candidate workspace resolves inside the original repository. " +
        "Refusing to run tests there; start a new assessment with a separate workspace.",
    );
  }

  const command = resolveTestCommand(session, paths.candidateWorkspace);
  if (!command) {
    throw new SessionError(
      "test-framework-unavailable",
      "No supported test framework was detected for this assessment. " +
        "Install the project's test dependencies and start a new assessment, or run the tests manually from the candidate workspace.",
    );
  }

  let python: ReturnType<typeof findPythonExecutable>;
  try {
    python = findPythonExecutable(options.pythonPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new SessionError("python-unavailable", message, error);
  }

  const timeoutMs = positiveTimeout(options.timeoutMs);
  const startedAt = now().toISOString();
  const startedMs = Date.parse(startedAt);
  const result = spawnSync(python.command, [...python.args, ...command.args], {
    cwd: paths.candidateWorkspace,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  });

  const finishedAt = now().toISOString();
  const timedOut = timedOutResult(result.error as NodeJS.ErrnoException | undefined);
  const exitCode = typeof result.status === "number" ? result.status : null;
  const passed = !timedOut && exitCode === 0;
  const output = outputPreview(result.stdout || "", result.stderr || "");
  const spawnMessage =
    result.error && !timedOut
      ? `Could not execute tests: ${result.error.message}`
      : "";
  const displayOutput = [output, spawnMessage].filter(Boolean).join("\n");

  const run: SessionTestRun = {
    startedAt,
    finishedAt,
    framework: session.testing.framework,
    command: [python.command, ...python.args, ...command.args],
    exitCode,
    timedOut,
    passed,
    durationMs: Math.max(0, Date.parse(finishedAt) - startedMs),
  };

  session = {
    ...session,
    lastTestRun: run,
    updatedAt: finishedAt,
  };
  writeSessionAtomic(sessionDirectory, session);
  session = reconcileSession(sessionDirectory, session, now());

  return {
    session,
    run,
    output: displayOutput || "(no test output)",
  };
}

export function formatTestRunOutcome(outcome: SessionTestRunOutcome): string {
  const { run } = outcome;
  const lines = [
    "Repo Round — Test run",
    "",
    `Framework: ${run.framework}`,
    `Command: ${run.command.join(" ")}`,
    `Result: ${run.passed ? "passed" : "failed"}`,
    `Exit code: ${run.exitCode === null ? "none" : String(run.exitCode)}`,
    `Duration: ${run.durationMs}ms${run.timedOut ? " (timed out)" : ""}`,
  ];

  if (outcome.session.state === "expired") {
    lines.push("");
    lines.push(
      "The assessment deadline passed while tests were running. The session is now expired.",
    );
  }

  lines.push("", "Output:", outcome.output);
  return `${lines.join("\n")}\n`;
}
