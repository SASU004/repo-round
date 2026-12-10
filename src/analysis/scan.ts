import { Dirent, existsSync, readdirSync, readFileSync, statSync } from "fs";
import { dirname, join, resolve } from "path";
import { IgnoreMatcher } from "./ignore";

export interface ScannedFile {
  relativePath: string;
  absolutePath: string;
}

export interface RepositoryScan {
  root: string;
  pythonFiles: ScannedFile[];
  warnings: string[];
}

export interface ScanOptions {
  ignorePatterns?: string[];
}

const IGNORED_DIRECTORIES = new Set([
  ".cache",
  ".direnv",
  ".eggs",
  ".git",
  ".hg",
  ".hypothesis",
  ".idea",
  ".mypy_cache",
  ".nox",
  ".pytest_cache",
  ".ruff_cache",
  ".svn",
  ".tox",
  ".venv",
  ".vscode",
  "__pycache__",
  "build",
  "coverage",
  "dist",
  "env",
  "htmlcov",
  "node_modules",
  "repo-round-session",
  "site-packages",
  "venv",
  "virtualenv",
]);

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isIgnoredDirectory(name: string): boolean {
  const lower = name.toLowerCase();
  return IGNORED_DIRECTORIES.has(lower) || lower.endsWith(".egg-info");
}

function isVirtualEnvironment(directory: string): boolean {
  return existsSync(join(directory, "pyvenv.cfg")) || existsSync(join(directory, "conda-meta"));
}

function readGitignore(root: string): string[] {
  try {
    return readFileSync(join(root, ".gitignore"), "utf8").split(/\r?\n/);
  } catch {
    return [];
  }
}

export function findRepositoryRoot(startPath: string): string {
  const resolved = resolve(startPath);
  const stats = statSync(resolved);
  const initial = stats.isDirectory() ? resolved : dirname(resolved);
  let current = initial;

  for (;;) {
    if (existsSync(join(current, ".git"))) {
      return current;
    }

    const parent = dirname(current);
    if (parent === current) {
      return initial;
    }
    current = parent;
  }
}

export function isTestFile(relativePath: string): boolean {
  const segments = relativePath.toLowerCase().split("/");
  const basename = segments[segments.length - 1];
  const directories = segments.slice(0, -1);

  return (
    directories.some((segment) => segment === "test" || segment === "tests") ||
    /^test_.+\.py$/.test(basename) ||
    /^.+_test\.py$/.test(basename)
  );
}

export function scanRepository(root: string, options: ScanOptions = {}): RepositoryScan {
  const matcher = new IgnoreMatcher(readGitignore(root));
  for (const pattern of options.ignorePatterns ?? []) {
    matcher.add(pattern);
  }

  const pythonFiles: ScannedFile[] = [];
  const warnings: string[] = [];

  const visit = (absoluteDirectory: string, relativeDirectory: string): void => {
    let entries: Dirent[];

    try {
      entries = readdirSync(absoluteDirectory, { withFileTypes: true });
    } catch (error) {
      warnings.push(
        `Cannot read directory ${relativeDirectory || "."}: ${errorMessage(error)}`,
      );
      return;
    }

    entries.sort((left, right) => left.name.localeCompare(right.name));

    for (const entry of entries) {
      const relativePath = relativeDirectory
        ? `${relativeDirectory}/${entry.name}`
        : entry.name;

      if (entry.isSymbolicLink()) {
        continue;
      }

      if (entry.isDirectory()) {
        if (isIgnoredDirectory(entry.name) || isVirtualEnvironment(join(absoluteDirectory, entry.name))) {
          continue;
        }
        if (matcher.ignores(relativePath, true)) {
          continue;
        }
        visit(join(absoluteDirectory, entry.name), relativePath);
        continue;
      }

      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".py")) {
        continue;
      }

      if (matcher.ignores(relativePath, false)) {
        continue;
      }

      pythonFiles.push({
        relativePath,
        absolutePath: join(absoluteDirectory, entry.name),
      });
    }
  };

  visit(root, "");
  pythonFiles.sort((left, right) => left.relativePath.localeCompare(right.relativePath));

  return { root, pythonFiles, warnings };
}
