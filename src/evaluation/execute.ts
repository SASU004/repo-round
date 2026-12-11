import { spawnSync } from "child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { basename, join, resolve } from "path";
import { findPythonExecutable } from "../analysis/index.js";
import { copyRepositoryToWorkspace } from "../generation/workspace.js";
import { isPathInside } from "../session/storage.js";
import {
  TestGenerationReport,
  TestRecord,
  generatedClassName,
  moduleNameFor,
} from "../testprep/index.js";
import {
  EvaluationExecutionError,
  GeneratedFileExecution,
  IndividualTestStatus,
  TestExecutionOutcome,
} from "./types.js";

export interface ExecuteTestsInput {
  sessionDirectory: string;
  candidateWorkspace: string;
  manifest: {
    testing: {
      framework: "pytest" | "unittest" | "django" | "unknown";
    };
  };
  testReport: TestGenerationReport | null;
  timeoutMs?: number;
  pythonPath?: string;
}

export interface ExecuteTestsResult {
  existing: Map<string, TestExecutionOutcome>;
  generated: Map<string, GeneratedFileExecution>;
  errors: EvaluationExecutionError[];
  limitations: string[];
}

interface PythonExecutable {
  command: string;
  args: string[];
}

function positiveTimeout(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 300_000;
}

function timedOut(error: NodeJS.ErrnoException | undefined): boolean {
  return Boolean(
    error &&
      (error.code === "ETIMEDOUT" || /timed out/i.test(error.message)),
  );
}

function outputTail(stdout: string, stderr: string): string {
  const combined = [stdout, stderr].filter(Boolean).join("\n").trim();
  if (!combined) {
    return "";
  }
  return combined.length > 900 ? `...${combined.slice(-900)}` : combined;
}

function runOne(
  python: PythonExecutable,
  args: string[],
  cwd: string,
  timeoutMs: number,
): TestExecutionOutcome {
  const result = spawnSync(python.command, [...python.args, ...args], {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });

  if (timedOut(result.error as NodeJS.ErrnoException | undefined)) {
    return { status: "timeout", message: "The test timed out." };
  }
  if (result.error) {
    return {
      status: "error",
      message: `The test could not execute: ${result.error.message}`,
    };
  }
  if (result.status === 0) {
    return { status: "passed", message: null };
  }

  const output = outputTail(result.stdout || "", result.stderr || "");
  return {
    status: "failed",
    message: output || `The test exited with code ${String(result.status)}.`,
  };
}

function existingCommand(
  framework: ExecuteTestsInput["manifest"]["testing"]["framework"],
  filePath: string,
  qualifiedName: string,
): string[] | null {
  switch (framework) {
    case "pytest": {
      const nodeId = `${filePath.replace(/\\/g, "/")}::${qualifiedName
        .split(".")
        .join("::")}`;
      return ["-m", "pytest", "-q", nodeId];
    }
    case "unittest": {
      const moduleName = moduleNameFor(filePath);
      return moduleName
        ? ["-m", "unittest", "-v", `${moduleName}.${qualifiedName}`]
        : null;
    }
    case "django": {
      const moduleName = moduleNameFor(filePath);
      return moduleName
        ? ["manage.py", "test", `${moduleName}.${qualifiedName}`]
        : null;
    }
    default:
      return null;
  }
}

function applicableExisting(records: TestRecord[]): TestRecord[] {
  const seen = new Set<string>();
  const result: TestRecord[] = [];
  for (const record of records) {
    if (
      record.source !== "existing" ||
      !record.challengeId ||
      !record.testFile ||
      !record.qualifiedName
    ) {
      continue;
    }
    if (seen.has(record.testId)) {
      continue;
    }
    seen.add(record.testId);
    result.push(record);
  }
  return result;
}

function applicableGenerated(records: TestRecord[]): TestRecord[] {
  return records.filter(
    (record) =>
      record.source === "generated" &&
      Boolean(record.challengeId) &&
      Boolean(record.privateTestFile) &&
      Boolean(record.testName),
  );
}

function recordCaseIndex(record: TestRecord): number {
  const match = /:(\d+)$/.exec(record.testId);
  return match ? Number(match[1]) : 1;
}

function safeStem(value: string): string {
  const normalized = value.replace(/[^A-Za-z0-9_]/g, "_");
  return /^[A-Za-z_]/.test(normalized) ? normalized : `_${normalized}`;
}

export function executeTests(input: ExecuteTestsInput): ExecuteTestsResult {
  const existing = new Map<string, TestExecutionOutcome>();
  const generated = new Map<string, GeneratedFileExecution>();
  const errors: EvaluationExecutionError[] = [];
  const limitations: string[] = [];

  if (!input.testReport) {
    limitations.push(
      "No prepared test-generation report was found, so no test results could be collected.",
    );
    return { existing, generated, errors, limitations };
  }

  const records = input.testReport.tests;
  const existingRecords = applicableExisting(records);
  const generatedRecords = applicableGenerated(records);
  if (existingRecords.length === 0 && generatedRecords.length === 0) {
    limitations.push(
      "No challenge-linked executable tests were found in the prepared test report.",
    );
    return { existing, generated, errors, limitations };
  }

  let python: PythonExecutable;
  try {
    python = findPythonExecutable(input.pythonPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push({ challengeId: null, scope: "environment", message });
    for (const record of existingRecords) {
      existing.set(record.testId, { status: "error", message });
    }
    for (const record of generatedRecords) {
      const key = record.privateTestFile!;
      const current = generated.get(key) ?? {
        outcomes: new Map<number, IndividualTestStatus>(),
        message,
      };
      current.outcomes.set(recordCaseIndex(record), "error");
      generated.set(key, current);
    }
    return { existing, generated, errors, limitations };
  }

  const timeoutMs = positiveTimeout(input.timeoutMs);

  if (existingRecords.length > 0 && input.manifest.testing.framework === "unknown") {
    const message =
      "No supported test framework was detected, so existing project tests were not executed.";
    limitations.push(message);
    for (const record of existingRecords) {
      existing.set(record.testId, { status: "skipped", message });
    }
  } else {
    for (const record of existingRecords) {
      const absolute = resolve(input.candidateWorkspace, record.testFile!);
      if (!isPathInside(input.candidateWorkspace, absolute)) {
        existing.set(record.testId, {
          status: "error",
          message: "The existing test path resolves outside the candidate workspace.",
        });
        errors.push({
          challengeId: record.challengeId,
          scope: "existing-test",
          message: "An existing test path resolved outside the candidate workspace and was not executed.",
        });
        continue;
      }
      if (!existsSync(absolute)) {
        existing.set(record.testId, {
          status: "error",
          message: `The existing test file is missing: ${record.testFile}`,
        });
        errors.push({
          challengeId: record.challengeId,
          scope: "existing-test",
          message: "An existing test file is missing from the candidate workspace and was not executed.",
        });
        continue;
      }
      const args = existingCommand(
        input.manifest.testing.framework,
        record.testFile!,
        record.qualifiedName!,
      );
      if (!args) {
        existing.set(record.testId, {
          status: "skipped",
          message: "The existing test could not be mapped to a supported runner command.",
        });
        continue;
      }
      const outcome = runOne(python, args, input.candidateWorkspace, timeoutMs);
      existing.set(record.testId, outcome);
      if (outcome.status === "error") {
        errors.push({
          challengeId: record.challengeId,
          scope: "existing-test",
          message: outcome.message ?? "An existing test could not execute.",
        });
      }
    }
  }

  if (generatedRecords.length > 0) {
    const groups = new Map<string, TestRecord[]>();
    for (const record of generatedRecords) {
      const key = record.privateTestFile!;
      const group = groups.get(key) ?? [];
      group.push(record);
      groups.set(key, group);
    }

    let temporaryDirectory: string | null = null;
    try {
      temporaryDirectory = mkdtempSync(join(tmpdir(), "repo-round-evaluation-"));
      copyRepositoryToWorkspace(
        input.candidateWorkspace,
        temporaryDirectory,
      );
      const generatedDirectory = join(
        temporaryDirectory,
        "tests",
        "generated",
      );
      mkdirSync(generatedDirectory, { recursive: true });
      const initPath = join(generatedDirectory, "__init__.py");
      if (!existsSync(initPath)) {
        writeFileSync(initPath, "", "utf8");
      }

      for (const [privateFile, group] of groups) {
        const current: GeneratedFileExecution = {
          outcomes: new Map<number, IndividualTestStatus>(),
          message: null,
        };
        const absolutePrivate = resolve(input.sessionDirectory, privateFile);
        if (!isPathInside(input.sessionDirectory, absolutePrivate)) {
          current.message = "The private test path resolves outside the session.";
          for (const record of group) {
            current.outcomes.set(recordCaseIndex(record), "error");
          }
          generated.set(privateFile, current);
          errors.push({
            challengeId: group[0]?.challengeId ?? null,
            scope: "generated-tests",
            message: "A private assessment test path resolved outside the session.",
          });
          continue;
        }
        if (!existsSync(absolutePrivate)) {
          current.message = "The private assessment test file is missing.";
          for (const record of group) {
            current.outcomes.set(recordCaseIndex(record), "error");
          }
          generated.set(privateFile, current);
          errors.push({
            challengeId: group[0]?.challengeId ?? null,
            scope: "generated-tests",
            message: "A private assessment test file is missing from the session.",
          });
          continue;
        }

        const stem = `evaluation_${safeStem(
          basename(privateFile).replace(/\.py$/i, ""),
        )}`;
        const destination = join(generatedDirectory, `${stem}.py`);
        copyFileSync(absolutePrivate, destination);
        const moduleName = `tests.generated.${stem}`;

        for (const record of group) {
          const className = generatedClassName(record.challengeId!);
          const args = [
            "-m",
            "unittest",
            "-v",
            `${moduleName}.${className}.${record.testName}`,
          ];
          const outcome = runOne(
            python,
            args,
            temporaryDirectory,
            timeoutMs,
          );
          current.outcomes.set(recordCaseIndex(record), outcome.status);
          if (outcome.message && outcome.status !== "passed") {
            current.message = outcome.message;
          }
        }
        generated.set(privateFile, current);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ challengeId: null, scope: "generated-tests", message });
      for (const record of generatedRecords) {
        const key = record.privateTestFile!;
        const current = generated.get(key) ?? {
          outcomes: new Map<number, IndividualTestStatus>(),
          message,
        };
        current.outcomes.set(recordCaseIndex(record), "error");
        current.message = message;
        generated.set(key, current);
      }
    } finally {
      if (temporaryDirectory) {
        rmSync(temporaryDirectory, { recursive: true, force: true });
      }
    }
  }

  return { existing, generated, errors, limitations };
}
