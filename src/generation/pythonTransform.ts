import { spawnSync } from "child_process";
import { existsSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { findPythonExecutable } from "../analysis/index.js";
import {
  GenerationError,
  TransformErrorDetail,
  TransformResult,
  TransformTarget,
} from "./types.js";

export function transformPythonSources(
  root: string,
  outputRoot: string,
  targets: TransformTarget[],
  pythonPath?: string,
): TransformResult {
  if (targets.length === 0) {
    return { files: [], errors: [] };
  }

  const helperPath = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "..",
    "python",
    "source_transformer.py",
  );
  if (!existsSync(helperPath)) {
    throw new GenerationError(
      "transform-failed",
      `Python source transformer not found at ${helperPath}`,
    );
  }

  const python = findPythonExecutable(pythonPath);
  const result = spawnSync(python.command, [...python.args, helperPath], {
    input: JSON.stringify({ root, outputRoot, targets }),
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 128 * 1024 * 1024,
  });

  if (result.error) {
    throw new GenerationError(
      "transform-failed",
      `Failed to run Python source transformer: ${result.error.message}`,
    );
  }

  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    throw new GenerationError(
      "transform-failed",
      `Python source transformer failed${detail ? `: ${detail}` : ""}`,
    );
  }

  let parsed: { files?: TransformResult["files"]; errors?: TransformErrorDetail[] };
  try {
    parsed = JSON.parse(result.stdout) as {
      files?: TransformResult["files"];
      errors?: TransformErrorDetail[];
    };
  } catch {
    throw new GenerationError(
      "transform-failed",
      "Python source transformer returned invalid JSON.",
    );
  }

  if (parsed.errors && parsed.errors.length > 0) {
    const message = parsed.errors
      .map((error) => {
        const target = error.qualifiedName ? `${error.qualifiedName}: ` : "";
        return `${target}${error.message}`;
      })
      .join("; ");
    throw new GenerationError(
      "transform-failed",
      `Unsafe or invalid transformation: ${message}`,
      parsed.errors,
    );
  }

  return { files: parsed.files ?? [], errors: [] };
}
