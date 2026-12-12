import { lstatSync, readFileSync, realpathSync, statSync } from "fs";
import { basename, relative, resolve } from "path";
import { isPathInside } from "../session/index.js";
import { ChatError } from "./types.js";

/**
 * Directory names the Candidate Assistant may never read, even when they live
 * inside the candidate workspace. Private assessment material lives outside
 * the workspace, so this is defence in depth.
 */
const DENIED_SEGMENTS = new Set([
  "private",
  "reference-solutions",
  "reference_solutions",
  "assessment-tests",
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  "__pycache__",
  ".venv",
  "venv",
  ".mypy_cache",
  ".pytest_cache",
  ".tox",
]);

const DENIED_FILE_PATTERNS = [
  /^\.env/i,
  /^\.npmrc$/i,
  /^\.netrc$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)$/i,
  /^credentials?\.(json|ya?ml|toml|ini)$/i,
  /^secrets?\.(json|ya?ml|toml|ini)$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
];

const MAX_SOURCE_BYTES = 2_000_000;

function unsafe(message: string, details?: unknown): ChatError {
  return new ChatError("chat-unsafe-path", message, details);
}

function deniedSegment(segment: string): boolean {
  const lowered = segment.toLowerCase();
  if (DENIED_SEGMENTS.has(lowered)) {
    return true;
  }
  return false;
}

function deniedFile(path: string): boolean {
  const name = basename(path);
  return DENIED_FILE_PATTERNS.some((pattern) => pattern.test(name));
}

/**
 * Resolves a candidate-supplied path against the candidate workspace and
 * rejects anything that is not a regular file inside it. Symlinks are rejected
 * outright so a link cannot escape the workspace after the check.
 */
export function resolveCandidatePath(
  workspaceRoot: string,
  requestedPath: string,
): string {
  if (!workspaceRoot) {
    throw unsafe("The candidate workspace is not available.");
  }
  if (!requestedPath || requestedPath.includes("\0")) {
    throw unsafe("Refused to read an empty or malformed candidate path.");
  }

  const root = realpathSync(resolve(workspaceRoot));
  const absolute = resolve(root, requestedPath);
  if (!isPathInside(root, absolute)) {
    throw unsafe(
      `Refused to read a path outside the candidate workspace: ${requestedPath}`,
    );
  }

  const segments = relative(root, absolute).split(/[\\/]/).filter(Boolean);
  for (const segment of segments) {
    if (deniedSegment(segment)) {
      throw unsafe(
        `Refused to read private or generated material: ${requestedPath}`,
      );
    }
  }
  if (deniedFile(absolute)) {
    throw unsafe(
      `Refused to read a credential-shaped file: ${requestedPath}`,
    );
  }

  let current = root;
  for (const segment of segments) {
    current = resolve(current, segment);
    const entry = lstatSync(current);
    if (entry.isSymbolicLink()) {
      throw unsafe(
        `Refused to follow a symbolic link outside the allowlist: ${requestedPath}`,
      );
    }
    if (current !== absolute && !entry.isDirectory()) {
      throw unsafe(`Refused to read a nested path: ${requestedPath}`);
    }
  }

  const stats = statSync(absolute);
  if (!stats.isFile()) {
    throw unsafe(`Refused to read a non-file path: ${requestedPath}`);
  }
  if (stats.size > MAX_SOURCE_BYTES) {
    throw unsafe(`Refused to read an unexpectedly large file: ${requestedPath}`);
  }
  return absolute;
}

export interface CandidateFile {
  /** Workspace-relative, forward-slash path. */
  path: string;
  text: string;
  truncated: boolean;
}

export function readCandidateText(
  workspaceRoot: string,
  requestedPath: string,
  maxCharacters: number,
): CandidateFile {
  const absolute = resolveCandidatePath(workspaceRoot, requestedPath);
  const root = realpathSync(resolve(workspaceRoot));
  const text = readFileSync(absolute, "utf8");
  const truncated = text.length > maxCharacters;
  return {
    path: relative(root, absolute).replace(/\\/g, "/"),
    text: truncated ? text.slice(0, maxCharacters) : text,
    truncated,
  };
}
