import assert from "assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { after, describe, it } from "node:test";
import { render } from "ink-testing-library";

import {
  createRunningSession,
  defaultSessionRoot,
  loadSession,
  pauseSession,
  registerSession,
  sessionDirectoryFor,
  writeSessionAtomic,
  type SessionTestInfo,
} from "../src/session/index.js";
import { AppShell } from "../src/tui/AppShell.js";
import { createTuiController } from "../src/tui/controller.js";
import {
  helpLines,
  sessionDetailLines,
  sessionRow,
  statusBarText,
} from "../src/tui/format.js";
import {
  clampSelection,
  initialUiState,
  moveSelection,
  reduceUiState,
  resolveTuiAction,
  selectedSession,
} from "../src/tui/keymap.js";
import {
  contentWidth,
  isTooSmall,
  sidebarWidth,
  truncateText,
  visibleRange,
} from "../src/tui/layout.js";
import { NON_INTERACTIVE_UI_MESSAGE, terminalUiHelpText } from "../src/tui/messages.js";
import { runTerminalUi, type TerminalUiIo } from "../src/tui/run.js";
import type { TuiSnapshot } from "../src/tui/types.js";

const temporaryDirectories: string[] = [];

after(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function createRepository(): string {
  const parent = mkdtempSync(join(tmpdir(), "repo-round-tui-case-"));
  temporaryDirectories.push(parent);
  const repository = join(parent, "repository");
  mkdirSync(join(repository, ".git"), { recursive: true });
  writeFileSync(join(repository, "sample.py"), "def sample():\n    return 1\n", "utf8");
  return repository;
}

const TESTING: SessionTestInfo = {
  framework: "unittest",
  command: null,
  available: false,
  generatedTests: 0,
};

function seedSession(
  root: string,
  repository: string,
  sessionId: string,
  options: { startedAt?: string; durationMinutes?: number; challengeCount?: number } = {},
): string {
  const startedAt = options.startedAt ?? "2026-03-01T09:00:00.000Z";
  registerSession(root, sessionId, startedAt, new Date(startedAt));
  const directory = sessionDirectoryFor(root, sessionId);
  mkdirSync(directory, { recursive: true });
  writeSessionAtomic(
    directory,
    createRunningSession({
      assessmentId: `assessment-${sessionId}`,
      durationMinutes: options.durationMinutes ?? 60,
      createdAt: startedAt,
      startedAt,
      challengeCount: options.challengeCount ?? 2,
      repositoryRoot: repository,
      testing: TESTING,
    }),
  );
  return directory;
}

const NOW = (): Date => new Date("2026-03-01T09:05:00.000Z");

function seededSnapshot(): TuiSnapshot {
  return {
    root: "C:/tmp/repo-round-sessions",
    activeSessionId: "alpha",
    problem: null,
    sessions: [
      {
        sessionId: "alpha",
        state: "running",
        challengeCount: 2,
        remainingMs: 55 * 60_000,
        isActive: true,
        createdAt: "2026-03-01T09:00:00.000Z",
        directory: "C:/tmp/repo-round-sessions/alpha",
        error: null,
      },
      {
        sessionId: "beta",
        state: "paused",
        challengeCount: 1,
        remainingMs: 30 * 60_000,
        isActive: false,
        createdAt: "2026-03-01T09:01:00.000Z",
        directory: "C:/tmp/repo-round-sessions/beta",
        error: null,
      },
    ],
  };
}

const NO_KEYS = {
  focus: "sidebar" as const,
  selectionIndex: 0,
  sessionCount: 2,
  helpVisible: false,
};

async function waitForFrame(
  instance: { lastFrame: () => string | undefined },
  predicate: (frame: string) => boolean,
  attempts = 100,
): Promise<string> {
  const frameOf = (): string => {
    try {
      return instance.lastFrame() ?? "";
    } catch {
      return "";
    }
  };
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const frame = frameOf();
    if (predicate(frame)) {
      return frame;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return frameOf();
}

describe("terminal UI keymap", () => {
  it("maps navigation and action keys", () => {
    assert.deepStrictEqual(resolveTuiAction("", { upArrow: true }, NO_KEYS), {
      type: "move-selection",
      delta: -1,
    });
    assert.deepStrictEqual(resolveTuiAction("k", {}, NO_KEYS), {
      type: "move-selection",
      delta: -1,
    });
    assert.deepStrictEqual(resolveTuiAction("", { downArrow: true }, NO_KEYS), {
      type: "move-selection",
      delta: 1,
    });
    assert.deepStrictEqual(resolveTuiAction("j", {}, NO_KEYS), {
      type: "move-selection",
      delta: 1,
    });
    assert.deepStrictEqual(resolveTuiAction("", { return: true }, NO_KEYS), {
      type: "activate-selection",
    });
    assert.deepStrictEqual(resolveTuiAction("", { tab: true }, NO_KEYS), {
      type: "toggle-focus",
    });
    assert.deepStrictEqual(resolveTuiAction("r", {}, NO_KEYS), { type: "refresh" });
    assert.deepStrictEqual(resolveTuiAction("?", {}, NO_KEYS), { type: "toggle-help" });
    assert.deepStrictEqual(resolveTuiAction("q", {}, NO_KEYS), { type: "quit" });
    assert.deepStrictEqual(resolveTuiAction("c", { ctrl: true }, NO_KEYS), {
      type: "quit",
    });
    assert.strictEqual(resolveTuiAction("x", {}, NO_KEYS), null);
    assert.strictEqual(resolveTuiAction("", { escape: true }, NO_KEYS), null);
  });

  it("keeps only dismissal keys alive while help is open", () => {
    const help = { ...NO_KEYS, helpVisible: true };
    assert.deepStrictEqual(resolveTuiAction("", { escape: true }, help), {
      type: "close-help",
    });
    assert.deepStrictEqual(resolveTuiAction("?", {}, help), { type: "close-help" });
    assert.deepStrictEqual(resolveTuiAction("q", {}, help), { type: "quit" });
    assert.strictEqual(resolveTuiAction("j", {}, help), null);
    assert.strictEqual(resolveTuiAction("", { return: true }, help), null);
  });
});

describe("terminal UI navigation state", () => {
  it("clamps selection inside the list", () => {
    assert.strictEqual(clampSelection(-4, 3), 0);
    assert.strictEqual(clampSelection(9, 3), 2);
    assert.strictEqual(clampSelection(1, 3), 1);
    assert.strictEqual(clampSelection(4, 0), 0);
    assert.strictEqual(moveSelection(0, -1, 3), 0);
    assert.strictEqual(moveSelection(2, 1, 3), 2);
    assert.strictEqual(moveSelection(1, 1, 3), 2);
  });

  it("starts on the active session and falls back to the first row", () => {
    const snapshot = seededSnapshot();
    assert.strictEqual(initialUiState(snapshot).selectionIndex, 0);
    assert.strictEqual(
      initialUiState({ ...snapshot, sessions: [snapshot.sessions[1], snapshot.sessions[0]] })
        .selectionIndex,
      1,
    );
    const empty = initialUiState({ ...snapshot, sessions: [], activeSessionId: null });
    assert.strictEqual(empty.selectionIndex, 0);
    assert.strictEqual(empty.focus, "sidebar");
  });

  it("reduces navigation actions without side effects", () => {
    const state = initialUiState(seededSnapshot());
    const moved = reduceUiState(state, { type: "move-selection", delta: 1 }, 2);
    assert.strictEqual(moved.selectionIndex, 1);
    const focused = reduceUiState(moved, { type: "toggle-focus" }, 2);
    assert.strictEqual(focused.focus, "content");
    const helped = reduceUiState(focused, { type: "toggle-help" }, 2);
    assert.strictEqual(helped.helpVisible, true);
    const closed = reduceUiState(helped, { type: "close-help" }, 2);
    assert.strictEqual(closed.helpVisible, false);
    assert.strictEqual(
      reduceUiState(state, { type: "activate-selection" }, 2).selectionIndex,
      0,
      "activation is a shell effect, not a navigation effect",
    );
  });

  it("resolves the session under the cursor", () => {
    const snapshot = seededSnapshot();
    const state = { ...initialUiState(snapshot), selectionIndex: 1 };
    assert.strictEqual(selectedSession(state, snapshot)?.sessionId, "beta");
    assert.strictEqual(
      selectedSession({ ...state, selectionIndex: 5 }, snapshot),
      null,
    );
  });
});

describe("terminal UI layout", () => {
  it("fits text to a column budget", () => {
    assert.strictEqual(truncateText("alpha", 10), "alpha");
    assert.strictEqual(truncateText("abcdef", 6), "abcdef");
    assert.strictEqual(truncateText("abcdef", 4), "abc…");
    assert.strictEqual(truncateText("abcdef", 1), "a");
    assert.strictEqual(truncateText("abcdef", 0), "");
    assert.strictEqual(truncateText("😀😀😀", 2), "😀…");
  });

  it("keeps the sidebar bounded and the content panel usable", () => {
    assert.strictEqual(sidebarWidth(80), 25);
    assert.strictEqual(sidebarWidth(40), 18);
    assert.strictEqual(sidebarWidth(300), 34);
    assert(contentWidth(40) > 10);
    assert(contentWidth(200) > 100);
  });

  it("windows long session lists around the cursor", () => {
    assert.deepStrictEqual(visibleRange(0, 10, 3), { start: 0, end: 3 });
    assert.deepStrictEqual(visibleRange(9, 10, 3), { start: 7, end: 10 });
    assert.deepStrictEqual(visibleRange(5, 10, 3), { start: 4, end: 7 });
    assert.deepStrictEqual(visibleRange(0, 0, 3), { start: 0, end: 0 });
  });

  it("flags terminals that are too small", () => {
    assert.strictEqual(isTooSmall(39, 24), true);
    assert.strictEqual(isTooSmall(80, 11), true);
    assert.strictEqual(isTooSmall(80, 24), false);
  });
});

describe("terminal UI presentation", () => {
  it("marks the active session in a sidebar row", () => {
    const [alpha, beta] = seededSnapshot().sessions;
    assert.match(sessionRow(alpha, 30), /^\* alpha {2}running/);
    assert.match(sessionRow(beta, 30), /^ +beta {2}paused/);
    assert.strictEqual(sessionRow(alpha, 8), "* alpha…");
  });

  it("describes the selected session without leaking assessment screens", () => {
    const snapshot = seededSnapshot();
    const lines = sessionDetailLines(snapshot.sessions[0], snapshot, 80).map(
      (line) => line.text,
    );
    assert(lines.includes("alpha (active)"));
    assert(lines.some((line) => line.includes("State        running")));
    assert(lines.some((line) => line.includes("Remaining    55m 00s")));
    assert(lines.some((line) => line.includes("later milestones")));
    assert(!lines.some((line) => /chat/i.test(line) && /open/i.test(line)));
  });

  it("explains empty and broken states", () => {
    const empty = sessionDetailLines(null, { ...seededSnapshot(), sessions: [] }, 80);
    assert.strictEqual(empty[0].text, "No session selected");
    assert(empty.some((line) => line.text.includes("repo-round start --session")));

    const broken = sessionDetailLines(null, { ...seededSnapshot(), problem: "bad registry" }, 80);
    assert.strictEqual(broken[1].text, "bad registry");
    assert.strictEqual(broken[1].tone, "error");
  });

  it("summarises state in the status bar", () => {
    const snapshot = seededSnapshot();
    const text = statusBarText(
      {
        snapshot,
        focus: "sidebar",
        selected: snapshot.sessions[1],
        message: 'Switched to "beta".',
        columns: 120,
        helpVisible: false,
      },
      118,
    );
    assert.match(text, /State ready/);
    assert.match(text, /Sessions 2/);
    assert.match(text, /Active alpha/);
    assert.match(text, /Focus sidebar/);
    assert.match(text, /Selected beta/);
    assert.match(text, /Switched to "beta"/);
    assert(text.length <= 118);
  });

  it("lists every shortcut in the help panel", () => {
    const text = helpLines(80)
      .map((line) => line.text)
      .join("\n");
    for (const token of ["Enter", "Tab", "Esc", "Ctrl+C", "this list"]) {
      assert(text.includes(token), `missing ${token}`);
    }
  });
});

describe("terminal UI controller", () => {
  it("loads persisted sessions and switches the active one", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    seedSession(root, repository, "alpha");
    seedSession(root, repository, "beta", {
      startedAt: "2026-03-01T09:01:00.000Z",
    });

    const controller = createTuiController({ cwd: repository, now: NOW });
    const snapshot = controller.load();
    assert.strictEqual(snapshot.problem, null);
    assert.deepStrictEqual(
      snapshot.sessions.map((session) => session.sessionId),
      ["alpha", "beta"],
    );
    assert.strictEqual(snapshot.activeSessionId, "beta");
    assert.strictEqual(snapshot.sessions[0].remainingMs, 55 * 60_000);

    const result = controller.activate("alpha");
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.message, 'Switched to "alpha".');
    assert.strictEqual(result.snapshot.activeSessionId, "alpha");
    assert.strictEqual(result.snapshot.sessions[0].isActive, true);
  });

  it("reports unknown sessions instead of throwing", () => {
    const repository = createRepository();
    seedSession(defaultSessionRoot(repository), repository, "alpha");
    const controller = createTuiController({ cwd: repository, now: NOW });

    const result = controller.activate("ghost");
    assert.strictEqual(result.ok, false);
    assert.match(result.message, /No session named "ghost" is registered/);
    assert.strictEqual(result.snapshot.sessions.length, 1);
  });

  it("surfaces a corrupt registry as a problem banner", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "registry.json"), "{ not json", "utf8");

    const snapshot = createTuiController({ cwd: repository, now: NOW }).load();
    assert(snapshot.problem);
    assert.match(snapshot.problem, /registry/i);
    assert.deepStrictEqual(snapshot.sessions, []);
  });

  it("keeps lifecycle changes out of the shell but visible after reload", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    const alpha = seedSession(root, repository, "alpha");
    const controller = createTuiController({ cwd: repository, now: NOW });

    pauseSession(alpha, NOW());
    const reloaded = controller.load();
    assert.strictEqual(reloaded.sessions[0].state, "paused");
    assert.strictEqual(loadSession(alpha, NOW()).state, "paused");
  });
});

describe("terminal UI shell", () => {
  it("renders the shell, sidebar, panel and status bar", async () => {
    const instance = render(<AppShell controller={createStubController()} />);
    const frame = await waitForFrame(instance, (text) => text.includes("Repo Round"));
    assert.match(frame, /Sessions/);
    assert.match(frame, /alpha/);
    assert.match(frame, /beta/);
    assert.match(frame, /Active alpha/);
    assert.match(frame, /Up\/Down move/);
    instance.unmount();
  });

  it("navigates with the keyboard and switches the selected session", async () => {
    const controller = createStubController();
    const instance = render(<AppShell controller={controller} />);
    await waitForFrame(instance, (text) => text.includes("Active alpha"));

    instance.stdin.write("\u001B[B");
    let frame = await waitForFrame(instance, (text) => text.includes("Selected beta"));
    assert.match(frame, /Selected beta/);
    assert.strictEqual(controller.activated.length, 0);

    instance.stdin.write("\r");
    frame = await waitForFrame(instance, (text) => text.includes('Switched to "beta"'));
    assert.deepStrictEqual(controller.activated, ["beta"]);
    assert.match(frame, /Active beta/);
    instance.unmount();
  });

  it("toggles focus, help and reload with single keys", async () => {
    const controller = createStubController();
    const instance = render(<AppShell controller={controller} />);
    await waitForFrame(instance, (text) => text.includes("Focus sidebar"));

    instance.stdin.write("\t");
    let frame = await waitForFrame(instance, (text) => text.includes("Focus content"));
    assert.match(frame, /Focus content/);

    instance.stdin.write("?");
    frame = await waitForFrame(instance, (text) => text.includes("Keyboard shortcuts"));
    assert.match(frame, /Keyboard shortcuts/);

    instance.stdin.write("\u001B");
    frame = await waitForFrame(instance, (text) => !text.includes("Keyboard shortcuts"));
    assert(!frame.includes("Keyboard shortcuts"));

    instance.stdin.write("r");
    await waitForFrame(instance, (text) => text.includes("Sessions reloaded"));
    assert.strictEqual(controller.loads >= 2, true);
    instance.unmount();
  });

  it("exits gracefully on q and Ctrl+C", async () => {
    let exits = 0;
    const first = render(
      <AppShell controller={createStubController()} onExit={() => (exits += 1)} />,
    );
    await waitForFrame(first, (text) => text.includes("Repo Round"));
    first.stdin.write("q");
    await waitForFrame(first, () => exits === 1);
    assert.strictEqual(exits, 1);

    const second = render(
      <AppShell controller={createStubController()} onExit={() => (exits += 1)} />,
    );
    await waitForFrame(second, (text) => text.includes("Repo Round"));
    second.stdin.write("\u0003");
    await waitForFrame(second, () => exits === 2);
    assert.strictEqual(exits, 2);
    second.unmount();
    first.unmount();
  });
});

describe("terminal UI entry point", () => {
  function stubIo(overrides: Partial<TerminalUiIo> = {}): TerminalUiIo {
    return {
      cwd: process.cwd(),
      now: NOW,
      isInteractive: false,
      write: () => {},
      stdin: process.stdin,
      stdout: process.stdout,
      stderr: process.stderr,
      ...overrides,
    };
  }

  it("refuses to start without a TTY and keeps the CLI usable", async () => {
    let output = "";
    const code = await runTerminalUi([], stubIo({ write: (text) => (output += text) }));
    assert.strictEqual(code, 1);
    assert(output.includes(NON_INTERACTIVE_UI_MESSAGE));
    assert.match(output, /non-interactive commands: start, sessions, test/);
  });

  it("prints its own help", async () => {
    let output = "";
    const code = await runTerminalUi(["--help"], stubIo({ write: (text) => (output += text) }));
    assert.strictEqual(code, 0);
    assert(output.includes(terminalUiHelpText()));
    assert.match(output, /Enter/);
  });

  it("rejects unknown options", async () => {
    let output = "";
    const code = await runTerminalUi(["--bogus"], stubIo({ write: (text) => (output += text) }));
    assert.strictEqual(code, 1);
    assert.match(output, /Unknown option for ui: --bogus/);
  });
});

interface StubController {
  activated: string[];
  loads: number;
  load(): TuiSnapshot;
  activate(sessionId: string): {
    snapshot: TuiSnapshot;
    ok: boolean;
    message: string;
  };
}

function createStubController(): StubController {
  let active = "alpha";
  const controller: StubController = {
    activated: [],
    loads: 0,
    load() {
      controller.loads += 1;
      const base = seededSnapshot();
      return {
        ...base,
        activeSessionId: active,
        sessions: base.sessions.map((session) => ({
          ...session,
          isActive: session.sessionId === active,
        })),
      };
    },
    activate(sessionId: string) {
      controller.activated.push(sessionId);
      active = sessionId;
      return {
        snapshot: controller.load(),
        ok: true,
        message: `Switched to "${sessionId}".`,
      };
    },
  };
  return controller;
}
