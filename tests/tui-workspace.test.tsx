import assert from "assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { after, describe, it } from "node:test";
import { render } from "ink-testing-library";

import type { EvaluationReport } from "../src/evaluation/index.js";
import type { ManifestChallenge } from "../src/generation/index.js";
import {
  createRunningSession,
  defaultSessionRoot,
  registerSession,
  sessionDirectoryFor,
  writeSessionAtomic,
  type AssessmentSession,
  type SessionTestInfo,
} from "../src/session/index.js";
import { AppShell } from "../src/tui/AppShell.js";
import { createTuiController } from "../src/tui/controller.js";
import {
  challengeRow,
  progressSummary,
  testSummaryLines,
  timerText,
  workspaceHeaderLines,
} from "../src/tui/format.js";
import {
  initialUiState,
  reduceUiState,
  resolveTuiAction,
  selectedChallenge,
} from "../src/tui/keymap.js";
import type {
  ActionResult,
  ChatSnapshot,
  KeymapContext,
  TuiSnapshot,
  WorkspaceSnapshot,
} from "../src/tui/types.js";
import type { ChatTurnEvent } from "../src/chat/index.js";
import { buildWorkspace, challengeStatusFor, emptyWorkspace } from "../src/tui/workspace.js";

const temporaryDirectories: string[] = [];

after(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const NOW = (): Date => new Date("2026-03-01T09:05:00.000Z");

function createRepository(): string {
  const parent = mkdtempSync(join(tmpdir(), "repo-round-tui-workspace-"));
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
): { directory: string; session: AssessmentSession } {
  const startedAt = "2026-03-01T09:00:00.000Z";
  registerSession(root, sessionId, startedAt, new Date(startedAt));
  const directory = sessionDirectoryFor(root, sessionId);
  mkdirSync(directory, { recursive: true });
  const session = createRunningSession({
    assessmentId: `assessment-${sessionId}`,
    durationMinutes: 60,
    createdAt: startedAt,
    startedAt,
    challengeCount: 2,
    repositoryRoot: repository,
    testing: TESTING,
  });
  writeSessionAtomic(directory, session);
  return { directory, session };
}

function stubSession(overrides: Partial<AssessmentSession> = {}): AssessmentSession {
  return {
    schemaVersion: 1,
    assessmentId: "assessment-alpha",
    state: "running",
    createdAt: "2026-03-01T09:00:00.000Z",
    startedAt: "2026-03-01T09:00:00.000Z",
    deadline: "2026-03-01T10:00:00.000Z",
    durationMinutes: 60,
    updatedAt: "2026-03-01T09:00:00.000Z",
    submittedAt: null,
    expiredAt: null,
    lateSubmission: false,
    failureMessage: null,
    repositoryRoot: null,
    candidateWorkspace: "candidate-workspace",
    manifestPath: "assessment-manifest.json",
    challengeCount: 2,
    testing: { framework: "pytest", command: null, available: true, generatedTests: 2 },
    lastTestRun: null,
    difficulty: "medium",
    ...overrides,
  };
}

function manifestChallenge(id: string, title: string): ManifestChallenge {
  return {
    challengeId: id,
    filePath: "sample.py",
    qualifiedName: `sample.${id}`,
    functionName: id,
    description: {
      title,
      filePath: "sample.py",
      qualifiedName: `sample.${id}`,
      functionName: id,
      parentClass: null,
      signature: `def ${id}()`,
      decorators: [],
      documentedBehavior: `Implement the ${title.toLowerCase()}.`,
      classContext: null,
      informationSufficient: true,
      informationNote: "Use the existing helpers.",
      implementationRequirements: ["Keep the signature unchanged."],
      relatedTests: [],
      ai: null,
    },
  } as unknown as ManifestChallenge;
}

function stubWorkspace(overrides: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot {
  const workspace = buildWorkspace({
    session: stubSession(),
    summary: {
      sessionId: "alpha",
      state: "running",
      challengeCount: 2,
      remainingMs: 55 * 60_000,
      isActive: true,
      createdAt: "2026-03-01T09:00:00.000Z",
      directory: "C:/tmp/sessions/alpha",
      error: null,
    },
    manifest: {
      challenges: [manifestChallenge("one", "Challenge one"), manifestChallenge("two", "Challenge two")],
    },
    report: overrides.report ?? null,
    testsAvailable: true,
    testAvailabilityReason: "ready",
    workspaceExists: true,
    problem: null,
  });
  return { ...workspace, ...overrides };
}

function completedReport(): EvaluationReport {
  return {
    schemaVersion: 1,
    generatedAt: "2026-03-01T10:00:00.000Z",
    assessmentId: "assessment-alpha",
    projectTitle: "Demo",
    overallStatus: "completed",
    testReportAvailable: true,
    testFramework: "pytest",
    session: {
      finalState: "submitted",
      startedAt: "2026-03-01T09:00:00.000Z",
      submittedAt: "2026-03-01T09:50:00.000Z",
      deadline: "2026-03-01T10:00:00.000Z",
      durationMinutes: 60,
      expired: false,
    },
    time: {} as never,
    summary: {
      totalChallenges: 2,
      challengesWithTests: 2,
      completedChallenges: 1,
      partialChallenges: 0,
      failedChallenges: 1,
    } as never,
    scoring: {} as never,
    challenges: [
      {
        challengeId: "one",
        status: "completed",
        totalTests: 3,
        passedTests: 3,
        failedTests: 0,
        notes: [],
      },
      {
        challengeId: "two",
        status: "failed",
        totalTests: 2,
        passedTests: 0,
        failedTests: 2,
        notes: ["Retry the edge case."],
      },
    ] as never,
    executionErrors: [],
    limitations: [],
  };
}

function keyContext(overrides: Partial<KeymapContext> = {}): KeymapContext {
  return {
    view: "workspace",
    focus: "sidebar",
    selectionIndex: 0,
    sessionCount: 2,
    helpVisible: false,
    challengeCount: 2,
    challengeIndex: 0,
    pendingAction: null,
    chatDraft: "",
    chatGenerating: false,
    chatConsentRequired: false,
    ...overrides,
  };
}

async function waitForFrame(
  instance: { lastFrame: () => string | undefined },
  predicate: (frame: string) => boolean,
  attempts = 100,
): Promise<string> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const frame = instance.lastFrame() ?? "";
    if (predicate(frame)) {
      return frame;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`frame never matched. Last frame:\n${instance.lastFrame() ?? ""}`);
}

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

describe("workspace status derivation", () => {
  it("maps evaluation statuses onto the four workspace statuses", () => {
    assert.strictEqual(challengeStatusFor("running", null), "in-progress");
    assert.strictEqual(challengeStatusFor("paused", null), "in-progress");
    assert.strictEqual(challengeStatusFor("submitted", null), "pending");
    assert.strictEqual(challengeStatusFor(null, { status: "completed" } as never), "completed");
    assert.strictEqual(challengeStatusFor("running", { status: "partial" } as never), "in-progress");
    assert.strictEqual(challengeStatusFor("submitted", { status: "failed" } as never), "failed");
    assert.strictEqual(challengeStatusFor("submitted", { status: "blocked" } as never), "pending");
    assert.strictEqual(challengeStatusFor("submitted", { status: "no-tests" } as never), "pending");
  });

  it("uses the report when it exists and the session state before that", () => {
    const workspace = buildWorkspace({
      session: stubSession({ state: "submitted" }),
      summary: null,
      manifest: {
        challenges: [manifestChallenge("one", "Challenge one"), manifestChallenge("two", "Challenge two")],
      },
      report: completedReport(),
      testsAvailable: false,
      testAvailabilityReason: "no test framework",
      workspaceExists: true,
      problem: null,
    });

    assert.deepStrictEqual(
      workspace.challenges.map((challenge) => challenge.status),
      ["completed", "failed"],
    );
    assert.deepStrictEqual(workspace.challenges[0].tests, { total: 3, passed: 3, failed: 0 });
    assert.deepStrictEqual(workspace.challenges[1].notes, ["Retry the edge case."]);
    assert.strictEqual(workspace.manifestAvailable, true);
  });

  it("marks every challenge pending before an assessment is evaluated", () => {
    const workspace = buildWorkspace({
      session: stubSession({ state: "completed" }),
      summary: null,
      manifest: { challenges: [manifestChallenge("one", "Challenge one")] },
      report: null,
      testsAvailable: false,
      testAvailabilityReason: "no test framework",
      workspaceExists: false,
      problem: null,
    });
    assert.strictEqual(workspace.challenges[0].status, "pending");
    assert.strictEqual(workspace.challenges[0].tests, null);
  });
});

describe("workspace presentation", () => {
  it("counts progress and prints a live countdown", () => {
    const workspace = stubWorkspace();
    const counts = progressSummary(workspace);
    assert.match(counts, /completed 0\/2/);
    assert.match(counts, /in progress 2/);
    assert.match(counts, /tests ready/);

    assert.strictEqual(timerText(workspace.session, NOW()), "55m 00s left");
    assert.strictEqual(
      timerText(stubSession({ deadline: "2026-03-01T09:00:00.000Z" }), NOW()),
      "time expired",
    );
    assert.strictEqual(
      timerText(stubSession({ state: "paused", pausedRemainingMs: 90_000 }), NOW()),
      "1m 30s (paused)",
    );

    const header = workspaceHeaderLines(workspace, NOW(), 100).map((line) => line.text);
    assert.match(header[0], /running/);
    assert.match(header[0], /medium/);
    assert.match(header[0], /55m 00s left/);
  });

  it("renders rows, details and report state for each challenge", () => {
    const workspace = stubWorkspace({ report: completedReport() });
    const [first, second] = workspace.challenges;
    assert.match(challengeRow(first, true, 60), /^> 1\./);
    assert.match(challengeRow(second, false, 60), /\[failed\] {2}0\/2 tests/);

    const summary = testSummaryLines(workspace, 100)
      .map((line) => line.text)
      .join("\n");
    assert.match(summary, /Report {7}completed/);
  });

  it("reports an empty workspace without throwing", () => {
    const workspace = emptyWorkspace("bad registry");
    assert.strictEqual(workspace.session, null);
    assert.deepStrictEqual(workspace.challenges, []);
    assert.match(workspaceHeaderLines(workspace, NOW(), 80)[0].text, /Assessment unavailable/);
  });

  it("selects the challenge under the cursor", () => {
    const workspace = stubWorkspace();
    const state = reduceUiState(initialUiState(seededSnapshot(), 2), { type: "move-challenge", delta: 1 }, 2, 2);
    assert.strictEqual(state.challengeIndex, 1);
    assert.strictEqual(selectedChallenge(workspace.challenges, state)?.title, "Challenge two");
  });
});

describe("workspace keymap", () => {
  it("navigates challenges only in the content pane", () => {
    assert.deepStrictEqual(resolveTuiAction("j", {}, keyContext({ focus: "content" })), {
      type: "move-challenge",
      delta: 1,
    });
    assert.deepStrictEqual(resolveTuiAction("k", {}, keyContext()), {
      type: "move-selection",
      delta: -1,
    });
    assert.strictEqual(resolveTuiAction("\r", { return: true }, keyContext({ focus: "content" })), null);
  });

  it("requires explicit confirmation before submitting", () => {
    assert.deepStrictEqual(resolveTuiAction("s", {}, keyContext()), { type: "request-submit" });
    const pending = keyContext({ pendingAction: "submit" });
    assert.deepStrictEqual(resolveTuiAction("y", {}, pending), { type: "confirm-submit" });
    assert.deepStrictEqual(resolveTuiAction("n", {}, pending), { type: "cancel-submit" });
    assert.deepStrictEqual(resolveTuiAction("", { escape: true }, pending), {
      type: "cancel-submit",
    });
    assert.strictEqual(resolveTuiAction("t", {}, pending), null);
    assert.strictEqual(resolveTuiAction("s", {}, pending), null);

    const requested = reduceUiState(initialUiState(seededSnapshot(), 2), { type: "request-submit" }, 2, 2);
    assert.strictEqual(requested.pendingAction, "submit");
    const cancelled = reduceUiState(requested, { type: "cancel-submit" }, 2, 2);
    assert.strictEqual(cancelled.pendingAction, null);
  });

  it("clamps the challenge cursor to the available challenges", () => {
    let state = initialUiState(seededSnapshot(), 2);
    state = reduceUiState(state, { type: "move-challenge", delta: 1 }, 2, 2);
    state = reduceUiState(state, { type: "move-challenge", delta: 1 }, 2, 2);
    assert.strictEqual(state.challengeIndex, 1);
    state = reduceUiState(state, { type: "move-challenge", delta: -1 }, 2, 2);
    state = reduceUiState(state, { type: "move-challenge", delta: -1 }, 2, 2);
    assert.strictEqual(state.challengeIndex, 0);
  });
});

describe("workspace controller", () => {
  it("builds the workspace from the active session manifest", () => {
    const repository = createRepository();
    const root = defaultSessionRoot(repository);
    const { directory } = seedSession(root, repository, "alpha");
    writeFileSync(
      join(directory, "assessment-manifest.json"),
      JSON.stringify({
        challenges: [
          {
            challengeId: "one",
            filePath: "sample.py",
            qualifiedName: "sample.one",
            functionName: "one",
          },
          {
            challengeId: "two",
            filePath: "sample.py",
            qualifiedName: "sample.two",
            functionName: "two",
          },
        ],
        difficulty: "medium",
      }),
      "utf8",
    );

    const controller = createTuiController({ cwd: repository, now: NOW });
    const workspace = controller.workspace();
    assert.strictEqual(workspace.problem, null);
    assert.strictEqual(workspace.session?.assessmentId, "assessment-alpha");
    assert.strictEqual(workspace.manifestAvailable, true);
    assert.deepStrictEqual(
      workspace.challenges.map((challenge) => challenge.status),
      ["in-progress", "in-progress"],
    );
    assert.deepStrictEqual(
      workspace.challenges.map((challenge) => challenge.title),
      ["one", "two"],
    );
  });

  it("reports an empty workspace when nothing is active", () => {
    const repository = createRepository();
    const workspace = createTuiController({ cwd: repository, now: NOW }).workspace();
    assert.strictEqual(workspace.session, null);
    assert.deepStrictEqual(workspace.challenges, []);
    assert.strictEqual(workspace.problem, null);
  });

  it("returns action results with refreshed state instead of throwing", () => {
    const repository = createRepository();
    seedSession(defaultSessionRoot(repository), repository, "alpha");
    const controller = createTuiController({ cwd: repository, now: NOW });

    const status = controller.inspectStatus();
    assert.strictEqual(status.ok, true);
    assert.match(status.message, /State running/);
    assert.strictEqual(status.snapshot.sessions.length, 1);
    assert.strictEqual(status.workspace.session?.assessmentId, "assessment-alpha");

    const tests = controller.runTests();
    assert.strictEqual(tests.ok, false);
    assert(tests.message.length > 0);
    assert.strictEqual(tests.snapshot.sessions.length, 1);
  });
});

interface StubController {
  loads: number;
  actions: string[];
  load(): TuiSnapshot;
  activate(sessionId: string): { snapshot: TuiSnapshot; ok: boolean; message: string };
  workspace(): WorkspaceSnapshot;
  runTests(): ActionResult;
  submit(): ActionResult;
  inspectStatus(): ActionResult;
  chat(): ChatSnapshot;
  askChat(question: string): AsyncGenerator<ChatTurnEvent>;
  clearChat(): ChatSnapshot;
}

function unavailableChat(): ChatSnapshot {
  return {
    available: false,
    sessionId: null,
    assessmentId: null,
    provider: null,
    model: null,
    messages: [],
    problem: "The Candidate Assistant is not configured in this test.",
    problemCode: null,
  };
}

function createStubController(options: { expired?: boolean } = {}): StubController {
  let active = "alpha";
  const workspaceFor = (): WorkspaceSnapshot =>
    stubWorkspace(
      options.expired
        ? { session: stubSession({ deadline: "2026-03-01T08:00:00.000Z" }) }
        : {},
    );
  const controller: StubController = {
    loads: 0,
    actions: [],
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
      active = sessionId;
      return {
        snapshot: controller.load(),
        ok: true,
        message: `Switched to "${sessionId}".`,
      };
    },
    workspace: workspaceFor,
    runTests() {
      controller.actions.push("tests");
      return {
        snapshot: controller.load(),
        workspace: workspaceFor(),
        ok: true,
        message: "Tests passed.",
      };
    },
    submit() {
      controller.actions.push("submit");
      return {
        snapshot: controller.load(),
        workspace: stubWorkspace({ report: completedReport() }),
        ok: true,
        message: "Assessment submitted and evaluated.",
      };
    },
    inspectStatus() {
      controller.actions.push("status");
      return {
        snapshot: controller.load(),
        workspace: workspaceFor(),
        ok: true,
        message: "State running - remaining 55m 00s",
      };
    },
    chat() {
      controller.actions.push("chat");
      return unavailableChat();
    },
    // eslint-disable-next-line require-yield
    async *askChat(): AsyncGenerator<ChatTurnEvent> {
      controller.actions.push("ask");
      return;
    },
    clearChat() {
      controller.actions.push("clear");
      return unavailableChat();
    },
  };
  return controller;
}

describe("assessment workspace shell", () => {
  it("moves the challenge cursor and shows the selected instructions", async () => {
    const instance = render(<AppShell controller={createStubController()} />);
    await waitForFrame(instance, (text) => text.includes("Assessment - Challenge one"));

    instance.stdin.write("\t");
    await waitForFrame(instance, (text) => text.includes("Focus content"));

    instance.stdin.write("j");
    const frame = await waitForFrame(instance, (text) =>
      text.includes("Assessment - Challenge two"),
    );
    assert.match(frame, /Challenge two/);
    assert.match(frame, /sample\.py::two/);

    instance.stdin.write("k");
    await waitForFrame(instance, (text) => text.includes("Assessment - Challenge one"));
    instance.unmount();
  });

  it("runs tests and inspects status through the controller", async () => {
    const controller = createStubController();
    const instance = render(<AppShell controller={controller} />);
    await waitForFrame(instance, (text) => text.includes("Assessment - Challenge one"));

    instance.stdin.write("t");
    let frame = await waitForFrame(instance, (text) => text.includes("Tests passed."));
    assert.match(frame, /Last run/);
    assert.deepStrictEqual(controller.actions, ["tests"]);

    instance.stdin.write("i");
    frame = await waitForFrame(instance, (text) => text.includes("State running - remaining"));
    assert.match(frame, /State running/);
    assert.deepStrictEqual(controller.actions, ["tests", "status"]);
    instance.unmount();
  });

  it("confirms submission before evaluating", async () => {
    const controller = createStubController();
    const instance = render(<AppShell controller={controller} />);
    await waitForFrame(instance, (text) => text.includes("Assessment - Challenge one"));

    instance.stdin.write("s");
    await waitForFrame(instance, (text) => text.includes("Confirm submit"));
    assert.deepStrictEqual(controller.actions, []);

    instance.stdin.write("n");
    await waitForFrame(instance, (text) => text.includes("Submission cancelled."));
    assert.deepStrictEqual(controller.actions, []);

    instance.stdin.write("s");
    await waitForFrame(instance, (text) => text.includes("Confirm submit"));
    instance.stdin.write("y");
    await waitForFrame(instance, () => controller.actions.length === 1);
    const frame = await waitForFrame(instance, (text) =>
      text.includes("Assessment submitted"),
    );
    assert.match(frame, /Report {7}completed/);
    assert.deepStrictEqual(controller.actions, ["submit"]);
    instance.unmount();
  });

  it("reconciles the session once the countdown reaches zero", async () => {
    const controller = createStubController({ expired: true });
    const instance = render(<AppShell controller={controller} />);
    const frame = await waitForFrame(instance, (text) =>
      text.includes("timer expired"),
    );
    assert.match(frame, /time expired/);
    assert.strictEqual(controller.loads >= 2, true);
    instance.unmount();
  });
});
