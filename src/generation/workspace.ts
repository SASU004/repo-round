import { chmodSync, copyFileSync, mkdirSync, statSync } from "fs";
import { dirname, join } from "path";
import { scanProjectFiles } from "../analysis/index.js";
import { IgnoreMatcher } from "../analysis/ignore.js";

export interface CopyWorkspaceOptions {
  excludePatterns?: string[];
}

export interface CopyWorkspaceResult {
  copiedFiles: number;
  excludedFiles: string[];
  warnings: string[];
}

const SENSITIVE_FILENAMES = new Set([
  ".env",
  ".envrc",
  ".git-credentials",
  ".htpasswd",
  ".netrc",
  ".npmrc",
  ".pypirc",
  "_netrc",
  "credentials",
  "credentials.json",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  "id_rsa",
  "secrets.json",
  "secrets.toml",
  "secrets.yaml",
  "secrets.yml",
  "service-account.json",
]);

const SENSITIVE_EXTENSIONS = [
  ".jks",
  ".kdbx",
  ".key",
  ".keystore",
  ".p12",
  ".pem",
  ".pfx",
  ".ppk",
];

const SAFE_ENV_SUFFIXES = [".example", ".sample", ".template"];

function isSensitiveFile(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, "/");
  const base = normalized.split("/").pop()?.toLowerCase() ?? "";
  const lowerPath = normalized.toLowerCase();

  if (base.startsWith(".env")) {
    return !SAFE_ENV_SUFFIXES.some(
      (suffix) => base === `.env${suffix}` || base.endsWith(suffix),
    );
  }

  if (SENSITIVE_FILENAMES.has(base)) {
    return true;
  }

  if (SENSITIVE_EXTENSIONS.some((extension) => base.endsWith(extension))) {
    return true;
  }

  return (
    lowerPath === ".docker/config.json" ||
    lowerPath.endsWith("/.docker/config.json") ||
    lowerPath === "docker/config.json" ||
    lowerPath.endsWith("/docker/config.json")
  );
}

/**
 * Copies safe regular files from the source repository into an empty
 * candidate workspace. Uses the analysis scanner's ignore and symlink rules;
 * additionally excludes common credential and environment-secret files.
 */
export function copyRepositoryToWorkspace(
  sourceRoot: string,
  workspaceRoot: string,
  options: CopyWorkspaceOptions = {},
): CopyWorkspaceResult {
  mkdirSync(workspaceRoot, { recursive: true });

  const scan = scanProjectFiles(sourceRoot);
  const exclusions = new IgnoreMatcher(options.excludePatterns ?? []);
  const excludedFiles: string[] = [];
  let copiedFiles = 0;

  for (const file of scan.files) {
    if (isSensitiveFile(file.relativePath) || exclusions.ignores(file.relativePath, false)) {
      excludedFiles.push(file.relativePath);
      continue;
    }

    const destination = join(workspaceRoot, ...file.relativePath.split("/"));
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(file.absolutePath, destination);

    try {
      chmodSync(destination, statSync(file.absolutePath).mode);
    } catch {
      // File modes are best-effort and not meaningful on every platform.
    }

    copiedFiles += 1;
  }

  return {
    copiedFiles,
    excludedFiles,
    warnings: scan.warnings,
  };
}
