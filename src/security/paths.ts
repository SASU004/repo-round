import { lstatSync, readFileSync, realpathSync, statSync } from "fs";
import { basename, isAbsolute, relative, resolve, sep } from "path";

/**
 * Shared, application-level filesystem guard. Every module that reads a file on
 * behalf of a model routes through here so the same rules apply to the
 * Assessment Generator and the Candidate Assistant.
 *
 * The guarantee is deliberately narrow: a read is allowed only for a regular
 * file whose canonical path is inside an already-canonical root, whose path
 * contains no symbolic link or reparse point, and whose size is bounded.
 */

export type PathGuardCode =
  | "path-malformed"
  | "path-outside-root"
  | "path-denied"
  | "path-symlink"
  | "path-not-found"
  | "path-not-file"
  | "path-too-large";

export class PathGuardError extends Error {
  constructor(
    readonly code: PathGuardCode,
    message: string,
  ) {
    super(message);
    this.name = "PathGuardError";
  }
}

/** Default byte cap for a single file read. */
export const DEFAULT_MAX_FILE_BYTES = 2_000_000;

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

const DEFAULT_DENIED_SEGMENTS = new Set([
  "private",
  "reference",
  "references",
  "reference-solutions",
  "reference_solutions",
  "reference-implementations",
  "assessment-tests",
  "assessment-manifest.json",
  "session.json",
  "conversations",
  "results",
  "repo-round-session",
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

const DEFAULT_DENIED_FILE_PATTERNS: RegExp[] = [
  /^\.env/i,
  /^\.git-credentials$/i,
  /^\.htpasswd$/i,
  /^\.npmrc$/i,
  /^\.netrc$/i,
  /^\.pypirc$/i,
  /^\.pgpass$/i,
  /^_netrc$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)$/i,
  /^credentials?(\.[a-z0-9]+)?$/i,
  /^secrets?(\.[a-z0-9]+)?$/i,
  /^service-account(\.[a-z0-9]+)?\.json$/i,
  /\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk)$/i,
];

function fail(code: PathGuardCode, message: string): never {
  throw new PathGuardError(code, message);
}

function isWindows(): boolean {
  return process.platform === "win32";
}

/** Case-folded comparison so Windows/macOS case differences cannot bypass a check. */
export function samePath(left: string, right: string): boolean {
  return isWindows()
    ? resolve(left).toLowerCase() === resolve(right).toLowerCase()
    : resolve(left) === resolve(right);
}

/**
 * Canonicalises a root directory. The root must exist; symlinked roots are
 * resolved so later containment checks compare canonical paths.
 */
export function canonicalRoot(root: string): string {
  if (!root) {
    fail("path-malformed", "No root directory was supplied.");
  }
  try {
    const canonical = realpathSync(resolve(root));
    if (!statSync(canonical).isDirectory()) {
      fail("path-not-file", `The root is not a directory: ${root}`);
    }
    return canonical;
  } catch (error) {
    if (error instanceof PathGuardError) {
      throw error;
    }
    fail("path-not-found", `The root directory does not exist: ${root}`);
  }
}

/** True when `candidate` is strictly inside `root` (equal paths are outside). */
export function isStrictlyInside(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return (
    path !== "" &&
    !path.startsWith(`..${sep}`) &&
    path !== ".." &&
    !isAbsolute(path)
  );
}

/**
 * Decodes one layer of percent-encoding so `%2e%2e%2f` cannot be used to smuggle
 * traversal past a naive string check. Decoding is only used for validation; the
 * resolved path is always the literal input.
 */
export function decodeForValidation(requested: string): string {
  try {
    return decodeURIComponent(requested);
  } catch {
    return requested;
  }
}

function validateRequestedPath(requested: string): void {
  if (!requested || !requested.trim()) {
    fail("path-malformed", "Refused to read an empty path.");
  }
  if (CONTROL_CHARACTERS.test(requested)) {
    fail("path-malformed", "Refused to read a path containing control characters.");
  }

  const decoded = decodeForValidation(requested);
  const candidates = decoded === requested ? [requested] : [requested, decoded];
  for (const value of candidates) {
    if (/^[\\/]{2}/.test(value)) {
      fail("path-outside-root", "Refused to read a UNC or network path.");
    }
    // Refuse absolute and drive-qualified forms on every platform. Windows
    // drive paths are not "absolute" to `isAbsolute` on POSIX, so they must be
    // rejected explicitly; otherwise `C:\Windows\win.ini` is treated as a
    // relative name inside the root on Linux and macOS.
    if (/^[A-Za-z]:/.test(value) || isAbsolute(value)) {
      fail(
        "path-outside-root",
        "Refused to read an absolute or drive-qualified path.",
      );
    }
    for (const segment of value.split(/[\\/]+/)) {
      if (segment === "..") {
        fail("path-outside-root", "Refused to read a parent-directory path.");
      }
      if (segment.includes("::")) {
        fail("path-malformed", "Refused to read an alternate data stream path.");
      }
      if (segment !== segment.replace(/[. ]+$/, "") && segment !== ".") {
        fail(
          "path-malformed",
          "Refused to read a path with a trailing dot or space segment.",
        );
      }
    }
  }
}

export interface PathGuardPolicy {
  deniedSegments?: ReadonlySet<string>;
  deniedFilePatterns?: readonly RegExp[];
  maxBytes?: number;
}

function deniedSegment(
  segments: string[],
  policy: PathGuardPolicy,
): string | null {
  const denied = policy.deniedSegments ?? DEFAULT_DENIED_SEGMENTS;
  for (const segment of segments) {
    if (denied.has(segment.toLowerCase())) {
      return segment;
    }
  }
  return null;
}

function deniedFileName(path: string, policy: PathGuardPolicy): boolean {
  const name = basename(path);
  const patterns = policy.deniedFilePatterns ?? DEFAULT_DENIED_FILE_PATTERNS;
  return patterns.some((pattern) => pattern.test(name));
}

/**
 * Resolves and validates a file read. Returns the canonical absolute path of a
 * regular file inside the canonical root. Validation happens immediately before
 * the caller reads, and the final `realpath` check rejects any link that changed
 * after the segment walk.
 */
export function verifyFileWithin(
  root: string,
  requested: string,
  policy: PathGuardPolicy = {},
): string {
  validateRequestedPath(requested);

  const canonical = canonicalRoot(root);
  const absolute = resolve(canonical, requested);
  if (!isStrictlyInside(canonical, absolute)) {
    fail(
      "path-outside-root",
      `Refused to read a path outside the allowed root: ${requested}`,
    );
  }

  const segments = relative(canonical, absolute).split(/[\\/]/).filter(Boolean);
  const blocked = deniedSegment(segments, policy);
  if (blocked) {
    fail(
      "path-denied",
      `Refused to read denied material (${blocked}): ${requested}`,
    );
  }
  if (deniedFileName(absolute, policy)) {
    fail("path-denied", `Refused to read a credential-shaped file: ${requested}`);
  }

  let current = canonical;
  try {
    for (const segment of segments) {
      current = resolve(current, segment);
      const entry = lstatSync(current);
      if (entry.isSymbolicLink()) {
        fail(
          "path-symlink",
          `Refused to follow a symbolic link or junction: ${requested}`,
        );
      }
      if (current !== absolute && !entry.isDirectory()) {
        fail("path-not-file", `Refused to read a nested path: ${requested}`);
      }
    }

    const resolved = realpathSync(absolute);
    if (!samePath(resolved, absolute) || !isStrictlyInside(canonical, resolved)) {
      fail(
        "path-symlink",
        `Refused to read a path that resolves outside the allowed root: ${requested}`,
      );
    }

    const stats = statSync(absolute);
    if (!stats.isFile()) {
      fail("path-not-file", `Refused to read a non-file path: ${requested}`);
    }
    const maxBytes = policy.maxBytes ?? DEFAULT_MAX_FILE_BYTES;
    if (stats.size > maxBytes) {
      fail("path-too-large", `Refused to read an oversized file: ${requested}`);
    }
    return absolute;
  } catch (error) {
    if (error instanceof PathGuardError) {
      throw error;
    }
    fail("path-not-found", `The file could not be resolved: ${requested}`);
  }
}

export interface ReadFileWithinResult {
  absolute: string;
  /** Root-relative path with forward slashes. */
  relativePath: string;
  text: string;
  truncated: boolean;
}

/** Validates, then reads a UTF-8 text file inside the root, bounded by size. */
export function readFileWithin(
  root: string,
  requested: string,
  options: PathGuardPolicy & { maxCharacters?: number } = {},
): ReadFileWithinResult {
  const absolute = verifyFileWithin(root, requested, options);
  const canonical = canonicalRoot(root);
  let text = "";
  try {
    text = readFileSync(absolute, "utf8");
  } catch {
    fail("path-not-found", `The file could not be read: ${requested}`);
  }
  const limit = options.maxCharacters ?? Number.MAX_SAFE_INTEGER;
  return {
    absolute,
    relativePath: relative(canonical, absolute).replace(/\\/g, "/"),
    text: text.length > limit ? text.slice(0, limit) : text,
    truncated: text.length > limit,
  };
}

/** Exposed for tests and diagnostics. */
export const defaultDeniedSegments: ReadonlySet<string> = DEFAULT_DENIED_SEGMENTS;
export const defaultDeniedFilePatterns: readonly RegExp[] =
  DEFAULT_DENIED_FILE_PATTERNS;
