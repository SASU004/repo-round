import { spawnSync } from "child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { findPythonExecutable } from "../analysis/index.js";
import { copyRepositoryToWorkspace } from "../generation/workspace.js";
import {
  GeneratedTestArtifact,
  TestPreparationError,
  ValidationRun,
  ValidationStatus,
} from "./types.js";

export interface ValidateGeneratedTestsInput {
  sourceRoot: string;
  candidateWorkspace: string;
  artifacts: GeneratedTestArtifact[];
  timeoutMs: number;
  pythonPath?: string;
}

export interface ChallengeValidationOutcome {
  status: ValidationStatus;
  message: string;
  runs: ValidationRun[];
}

function safeFilename(challengeId: string): string {
  const value = challengeId.replace(/[^A-Za-z0-9_]/g, "_");
  return `test_rr_validation_${/^[A-Za-z_]/.test(value) ? value : `_${value}`}.py`;
}

function outputPreview(stdout: string, stderr: string): string {
  const combined = [stdout, stderr].filter(Boolean).join("\n").trim();
  return combined.length > 3000
    ? `...${combined.slice(combined.length - 3000)}`
    : combined;
}

function runInCopy(
  artifact: GeneratedTestArtifact,
  mode: "reference" | "stub",
  sourceRoot: string,
  timeoutMs: number,
  python: ReturnType<typeof findPythonExecutable>,
): ValidationRun {
  let temporaryDirectory: string | null = null;

  try {
    temporaryDirectory = mkdtempSync(join(tmpdir(), `repo-round-${mode}-`));
    const workspace = temporaryDirectory;
    copyRepositoryToWorkspace(sourceRoot, workspace);

    const generatedRoot = join(workspace, "tests", "generated");
    mkdirSync(generatedRoot, { recursive: true });
    const initPath = join(generatedRoot, "__init__.py");
    if (!existsSync(initPath)) {
      writeFileSync(initPath, "", "utf8");
    }

    const filename = safeFilename(artifact.challengeId);
    writeFileSync(join(generatedRoot, filename), artifact.content, "utf8");

    const result = spawnSync(
      python.command,
      [
        ...python.args,
        "-m",
        "unittest",
        "discover",
        "-s",
        "tests/generated",
        "-p",
        filename,
        "-v",
      ],
      {
        cwd: workspace,
        encoding: "utf8",
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
      },
    );

    const timedOut = Boolean(
      result.error &&
        ((result.error as NodeJS.ErrnoException).code === "ETIMEDOUT" ||
          /timed out/i.test(result.error.message)),
    );
    const passed = !timedOut && result.status === 0;
    const preview = outputPreview(result.stdout || "", result.stderr || "");

    return {
      challengeId: artifact.challengeId,
      mode,
      passed,
      timedOut,
      exitCode: result.status,
      outputPreview: preview || (result.error ? result.error.message : ""),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      challengeId: artifact.challengeId,
      mode,
      passed: false,
      timedOut: false,
      exitCode: null,
      outputPreview: `Validation could not run: ${message}`,
    };
  } finally {
    if (temporaryDirectory) {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  }
}

/**
 * Executes generated tests against an isolated copy of the original source and
 * an isolated copy of the stubbed candidate workspace. This function is only
 * called when validation has been explicitly requested.
 */
export function validateGeneratedTests(
  input: ValidateGeneratedTestsInput,
): Map<string, ChallengeValidationOutcome> {
  let python: ReturnType<typeof findPythonExecutable>;
  try {
    python = findPythonExecutable(input.pythonPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new TestPreparationError(
      "validation-failed",
      `Reference validation requires a working Python 3 executable: ${message}`,
    );
  }

  const outcomes = new Map<string, ChallengeValidationOutcome>();

  for (const artifact of input.artifacts) {
    const referenceRun = runInCopy(
      artifact,
      "reference",
      input.sourceRoot,
      input.timeoutMs,
      python,
    );
    const stubRun = runInCopy(
      artifact,
      "stub",
      input.candidateWorkspace,
      input.timeoutMs,
      python,
    );
    const runs = [referenceRun, stubRun];

    if (referenceRun.timedOut) {
      outcomes.set(artifact.challengeId, {
        status: "timeout",
        message: "Generated tests timed out against the reference implementation.",
        runs,
      });
    } else if (!referenceRun.passed) {
      outcomes.set(artifact.challengeId, {
        status: "rejected",
        message: "Generated tests failed against the reference implementation.",
        runs,
      });
    } else if (stubRun.passed) {
      outcomes.set(artifact.challengeId, {
        status: "rejected",
        message:
          "Generated tests also pass against the incomplete implementation, so they do not discriminate a solution.",
        runs,
      });
    } else {
      outcomes.set(artifact.challengeId, {
        status: "passed",
        message:
          stubRun.timedOut
            ? "Reference validation passed; the stub check timed out without passing."
            : "Generated tests passed against the reference implementation and failed against the stub.",
        runs,
      });
    }
  }

  return outcomes;
}
