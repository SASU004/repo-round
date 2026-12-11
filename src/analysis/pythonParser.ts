import { spawnSync } from "child_process";
import { existsSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { ClassInfo, FunctionInfo, ImportInfo } from "./types.js";

export interface ParsedFile {
  path: string;
  functions: FunctionInfo[];
  classes: ClassInfo[];
  imports: ImportInfo[];
  error: string | null;
}

interface PythonExecutable {
  command: string;
  args: string[];
}

let cachedPython: PythonExecutable | null = null;

export function findPythonExecutable(explicit?: string): PythonExecutable {
  if (!explicit && cachedPython) {
    return cachedPython;
  }

  const candidates: PythonExecutable[] = [];

  if (explicit) {
    candidates.push({ command: explicit, args: [] });
  } else {
    const environment = process.env.REPO_ROUND_PYTHON;
    if (environment) {
      candidates.push({ command: environment, args: [] });
    }
  }

  candidates.push(
    { command: "python3", args: [] },
    { command: "python", args: [] },
    { command: "py", args: ["-3"] },
  );

  for (const candidate of candidates) {
    const probe = spawnSync(
      candidate.command,
      [...candidate.args, "-c", "import sys; print(sys.version_info[0])"],
      { encoding: "utf8", timeout: 10000 },
    );

    if (probe.status === 0 && probe.stdout.trim() === "3") {
      if (!explicit) {
        cachedPython = candidate;
      }
      return candidate;
    }
  }

  throw new Error(
    "Python 3 was not found. Repo Round needs Python 3 to analyse Python repositories. " +
      "Install Python 3 or set REPO_ROUND_PYTHON to the interpreter path.",
  );
}

export function parsePythonFiles(
  root: string,
  relativePaths: string[],
  pythonPath?: string,
): ParsedFile[] {
  if (relativePaths.length === 0) {
    return [];
  }

  const helperPath = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "..",
    "python",
    "ast_parser.py",
  );
  if (!existsSync(helperPath)) {
    throw new Error(`Python analyser helper not found at ${helperPath}`);
  }

  const python = findPythonExecutable(pythonPath);
  const result = spawnSync(python.command, [...python.args, helperPath], {
    input: JSON.stringify({ root, files: relativePaths }),
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 128 * 1024 * 1024,
  });

  if (result.error) {
    throw new Error(`Failed to run Python analyser: ${result.error.message}`);
  }

  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    throw new Error(`Python analyser failed${detail ? `: ${detail}` : ""}`);
  }

  let parsed: { files?: ParsedFile[] };
  try {
    parsed = JSON.parse(result.stdout) as { files?: ParsedFile[] };
  } catch {
    throw new Error("Python analyser returned invalid JSON");
  }

  return parsed.files ?? [];
}
