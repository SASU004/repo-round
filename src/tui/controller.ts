import {
  activateSession,
  defaultSessionRoot,
  findSessionRoot,
  listSessions,
} from "../session/index.js";
import type { ActivationResult, SessionSummary, TuiController, TuiSnapshot } from "./types.js";

export interface TuiControllerOptions {
  cwd: string;
  now?: () => Date;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function emptySnapshot(root: string, problem: string | null): TuiSnapshot {
  return { root, activeSessionId: null, sessions: [], problem };
}

/**
 * Bridges the session registry and the shell. All filesystem access lives here
 * so components only ever receive plain data.
 */
export function createTuiController(options: TuiControllerOptions): TuiController {
  const { cwd } = options;
  const now = options.now ?? (() => new Date());

  const sessionRoot = (): string =>
    findSessionRoot(cwd) ?? defaultSessionRoot(cwd);

  const load = (): TuiSnapshot => {
    const root = sessionRoot();
    try {
      const listing = listSessions(root, now());
      const sessions: SessionSummary[] = listing.sessions.map((entry) => ({
        sessionId: entry.sessionId,
        state: entry.session?.state ?? "unknown",
        challengeCount: entry.session?.challengeCount ?? 0,
        remainingMs: entry.remainingMs,
        isActive: entry.isActive,
        createdAt: entry.createdAt,
        directory: entry.directory,
        error: entry.error ? entry.error.message : null,
      }));
      return {
        root: listing.root,
        activeSessionId: listing.activeSessionId,
        sessions,
        problem: null,
      };
    } catch (error) {
      return emptySnapshot(root, messageOf(error));
    }
  };

  const activate = (sessionId: string): ActivationResult => {
    try {
      activateSession(sessionRoot(), sessionId, now());
    } catch (error) {
      return { snapshot: load(), ok: false, message: messageOf(error) };
    }
    return {
      snapshot: load(),
      ok: true,
      message: `Switched to "${sessionId}".`,
    };
  };

  return { load, activate };
}
