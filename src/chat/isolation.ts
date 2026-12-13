import {
  PathGuardError,
  readFileWithin,
  verifyFileWithin,
} from "../security/paths.js";
import { ChatError } from "./types.js";

/**
 * Candidate Assistant path guard.
 *
 * All rules live in `src/security/paths.ts` so the Assessment Generator and the
 * Candidate Assistant share one implementation. This module only translates the
 * shared guard errors into actionable chat errors and exposes the read helper the
 * context builder uses.
 */

function toChatError(error: unknown, requestedPath: string): ChatError {
  if (error instanceof ChatError) {
    return error;
  }
  if (error instanceof PathGuardError) {
    switch (error.code) {
      case "path-outside-root":
        return new ChatError(
          "chat-unsafe-path",
          `Refused to read a path outside the candidate workspace: ${requestedPath}`,
          error,
        );
      case "path-denied":
        return new ChatError(
          "chat-unsafe-path",
          `Refused to read private or generated material: ${requestedPath}`,
          error,
        );
      case "path-symlink":
        return new ChatError(
          "chat-unsafe-path",
          `Refused to follow a symbolic link outside the allowlist: ${requestedPath}`,
          error,
        );
      case "path-too-large":
        return new ChatError(
          "chat-unsafe-path",
          `Refused to read an unexpectedly large file: ${requestedPath}`,
          error,
        );
      case "path-not-file":
        return new ChatError(
          "chat-unsafe-path",
          `Refused to read a non-file path: ${requestedPath}`,
          error,
        );
      case "path-not-found":
        return new ChatError(
          "chat-unsafe-path",
          `The candidate file could not be read: ${requestedPath}`,
          error,
        );
      default:
        return new ChatError(
          "chat-unsafe-path",
          `Refused to read an empty or malformed candidate path: ${requestedPath}`,
          error,
        );
    }
  }
  return new ChatError(
    "chat-unsafe-path",
    `The candidate file could not be read: ${requestedPath}`,
    error,
  );
}

/**
 * Resolves a candidate-supplied path against the candidate workspace and rejects
 * anything that is not a regular file inside it. Traversal, absolute and UNC
 * paths, denied directories, credential-shaped files and symbolic links (at any
 * depth) are refused before the caller opens the file.
 */
export function resolveCandidatePath(
  workspaceRoot: string,
  requestedPath: string,
): string {
  try {
    return verifyFileWithin(workspaceRoot, requestedPath);
  } catch (error) {
    throw toChatError(error, requestedPath);
  }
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
  try {
    const file = readFileWithin(workspaceRoot, requestedPath, {
      maxCharacters,
    });
    return {
      path: file.relativePath,
      text: file.text,
      truncated: file.truncated,
    };
  } catch (error) {
    throw toChatError(error, requestedPath);
  }
}
