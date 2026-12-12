import { spawnSync } from "child_process";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import {
  AssessmentAiGenerator,
  AssessmentAiRequest,
  AssessmentAiSettings,
  AssessmentAiWorkerResult,
} from "./types.js";
import { DEFAULT_ASSESSMENT_TIMEOUT_MS } from "./generate.js";

export interface AssessmentAiWorkerOptions {
  configDirectory?: string;
  environment?: NodeJS.ProcessEnv;
  settings?: AssessmentAiSettings;
}

function workerPath(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "workerCli.js");
}

function parseResult(stdout: string): AssessmentAiWorkerResult | null {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const value = JSON.parse(lines[index]) as AssessmentAiWorkerResult;
      if (
        value &&
        (value.status === "ok" || value.status === "fallback")
      ) {
        return value;
      }
    } catch {
      // Keep looking for the result line.
    }
  }
  return null;
}

/**
 * Synchronous bridge from CLI code to the async AI runtime. The worker reads
 * its payload from stdin so prompts never appear in process arguments.
 */
export function createAssessmentAiWorker(
  options: AssessmentAiWorkerOptions = {},
): AssessmentAiGenerator {
  return (request: AssessmentAiRequest): AssessmentAiWorkerResult => {
    const timeoutMs =
      Number.isInteger(options.settings?.timeoutMs) &&
      options.settings!.timeoutMs! > 0
        ? options.settings!.timeoutMs!
        : DEFAULT_ASSESSMENT_TIMEOUT_MS;

    const environment: NodeJS.ProcessEnv = {
      ...(options.environment ?? process.env),
    };
    if (options.configDirectory) {
      environment.REPO_ROUND_CONFIG_DIR = options.configDirectory;
    }

    const result = spawnSync(
      process.execPath,
      [workerPath()],
      {
        input: JSON.stringify({
          request,
          settings: options.settings ?? {},
        }),
        encoding: "utf8",
        timeout: timeoutMs + 10_000,
        maxBuffer: 4 * 1024 * 1024,
        env: environment,
        windowsHide: true,
      },
    );

    if (result.error) {
      const message =
        result.error.name === "TimeoutError"
          ? "Assessment AI timed out."
          : `Assessment AI worker failed: ${result.error.message}`;
      return { status: "fallback", reason: message };
    }

    const parsed = parseResult(result.stdout ?? "");
    if (parsed) {
      return parsed;
    }

    const stderr = (result.stderr ?? "").trim();
    return {
      status: "fallback",
      reason: stderr
        ? `Assessment AI worker failed: ${stderr.slice(0, 500)}`
        : "Assessment AI worker returned no usable response.",
    };
  };
}
