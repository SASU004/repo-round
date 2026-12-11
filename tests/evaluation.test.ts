import { strict as assert } from "assert";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { after, describe, it } from "node:test";
import { runCli } from "../src/cli/commands.js";
import {
  EvaluationError,
  evaluateSession,
  evaluationReportPaths,
  writeEvaluationReports,
} from "../src/evaluation/index.js";
import type { EvaluationReport } from "../src/evaluation/index.js";
import { readSession } from "../src/session/index.js";
import type { AssessmentSession } from "../src/session/index.js";
import type { TestGenerationReport, TestRecord } from "../src/testprep/index.js";

const temporaryDirectories: string[] = [];
const ASSESSMENT_ID = "assessment-evaluation-fixture";
const CHALLENGE_ID = "ch-abc123";
const START = "2026-05-01T10:00:00.000Z";
const SUBMITTED = "2026-05-01T10:05:00.000Z";
const PRIVATE_TOKEN = "PRIVATE_TEST_CONTENT_SHOULD_NOT_LEAK";
const REFERENCE_TOKEN = "REFERENCE_IMPLEMENTATION_SHOULD_NOT_LEAK";

function pathOf(...segments: string[]): string {
  return join(...segments);
}

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

function writeJson(path: string, value: unknown): void {
  writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

function existingRecord(
  name: string,
  overrides: Partial<TestRecord> = {},
): TestRecord {
  return {
    testId: `existing:tests/test_calc.py:TestAdd.${name}:1`,
    challengeId: CHALLENGE_ID,
    description: `Existing test TestAdd.${name}`,
    testName: name,
    qualifiedName: `TestAdd.${name}`,
    startLine: 1,
    input: null,
    expectedOutput: null,
    expectedException: null,
    source: "existing",
    visibility: "candidate-visible",
    evidence: [],
    testFile: "tests/test_calc.py",
    privateTestFile: null,
    validationStatus: "not-run",
    validationMessage: null,
    ...overrides,
  };
}

function generatedRecord(index: number): TestRecord {
  return {
    testId: `generated:${CHALLENGE_ID}:${index + 1}`,
    challengeId: CHALLENGE_ID,
    description: `Doctest example ${index + 1} for add`,
    testName: `test_doctest_example_${String(index + 1).padStart(2, "0")}`,
    qualifiedName: "add",
    startLine: null,
    input: null,
    expectedOutput: null,
    expectedException: null,
    source: "generated",
    // Prepared reports keep the candidate-visible visibility even though a
    // private assessment copy also exists; the evaluator must use the private
    // file, not this label.
    visibility: "candidate-visible",
    evidence: [],
    testFile: "tests/generated/test_rr_ch_abc123.py",
    privateTestFile: "private/assessment-tests/test_rr_ch_abc123.py",
    validationStatus: "not-run",
    validationMessage: null,
  };
}

interface FixtureOptions {
  state?: AssessmentSession["state"];
  startedAt?: string | null;
  submittedAt?: string | null;
  deadline?: string | null;
  durationMinutes?: number;
  tests?: TestRecord[];
  writeReport?: boolean;
  candidateFiles?: Record<string, string>;
  omitWorkspace?: boolean;
  invalidManifest?: boolean;
}

interface Fixture {
  parent: string;
  sessionDirectory: string;
  candidateWorkspace: string;
  session: AssessmentSession;
}

function defaultCandidateFiles(): Record<string, string> {
  return {
    "src/__init__.py": "",
    "src/calc.py": `def add(a, b):
    return a + b
`,
    "tests/__init__.py": "",
    "tests/test_calc.py": `import unittest
from src.calc import add


class TestAdd(unittest.TestCase):
    def test_positive(self) -> None:
        self.assertEqual(add(2, 3), 5)

    def test_negative(self) -> None:
        self.assertEqual(add(-2, -3), 6)
`,
    "tests/generated/__init__.py": "",
  };
}

function createFixture(options: FixtureOptions = {}): Fixture {
  const parent = mkdtempSync(join(tmpdir(), "repo-round-evaluation-test-"));
  temporaryDirectories.push(parent);
  const sessionDirectory = join(parent, "repo-round-session");
  const candidateWorkspace = join(sessionDirectory, "candidate-workspace");

  if (!options.omitWorkspace) {
    for (const [relativePath, content] of Object.entries({
      ...defaultCandidateFiles(),
      ...(options.candidateFiles ?? {}),
    })) {
      writeFile(join(candidateWorkspace, ...relativePath.split("/")), content);
    }

    writeFile(
      join(
        sessionDirectory,
        "private",
        "assessment-tests",
        "test_rr_ch_abc123.py",
      ),
      `import unittest
from src.calc import add

# ${PRIVATE_TOKEN}


class TestRepoRoundch_abc123(unittest.TestCase):
    def test_doctest_example_01(self) -> None:
        self.assertEqual(add(2, 3), 5)

    def test_doctest_example_02(self) -> None:
        self.assertEqual(add(-2, -3), 6)
`,
    );
    writeFile(
      join(
        sessionDirectory,
        "private",
        "reference-solutions",
        "challenges",
        "add.txt",
      ),
      `# ${REFERENCE_TOKEN}\ndef add(a, b):\n    return a + b\n`,
    );
  }

  if (options.invalidManifest) {
    writeFile(join(sessionDirectory, "assessment-manifest.json"), "{");
  } else {
    writeJson(join(sessionDirectory, "assessment-manifest.json"), {
      schemaVersion: 1,
      assessmentId: ASSESSMENT_ID,
      assignment: { title: "Evaluation fixture" },
      testing: { framework: "unittest" },
      challenges: [
        {
          challengeId: CHALLENGE_ID,
          filePath: "src/calc.py",
          qualifiedName: "add",
          functionName: "add",
          parentClass: null,
          sourceLocation: { startLine: 1, endLine: 2 },
          candidateLocation: { startLine: 1, endLine: 2 },
        },
      ],
    });
  }

  const session: AssessmentSession = {
    schemaVersion: 1,
    assessmentId: ASSESSMENT_ID,
    state: options.state ?? "submitted",
    createdAt: options.startedAt ?? START,
    startedAt: options.startedAt === undefined ? START : options.startedAt,
    deadline:
      options.deadline === undefined
        ? "2026-05-01T11:00:00.000Z"
        : options.deadline,
    durationMinutes: options.durationMinutes ?? 60,
    updatedAt: options.submittedAt ?? SUBMITTED,
    submittedAt:
      options.submittedAt === undefined ? SUBMITTED : options.submittedAt,
    expiredAt: options.state === "expired" ? SUBMITTED : null,
    lateSubmission: false,
    failureMessage: null,
    repositoryRoot: null,
    candidateWorkspace: "candidate-workspace",
    manifestPath: "assessment-manifest.json",
    challengeCount: 1,
    testing: {
      framework: "unittest",
      command: "python -m unittest",
      available: true,
      generatedTests: 2,
    },
    lastTestRun: null,
  };
  writeJson(join(sessionDirectory, "session.json"), session);

  if (options.writeReport !== false) {
    const report: TestGenerationReport = {
      schemaVersion: 1,
      assessmentId: ASSESSMENT_ID,
      generatedAt: START,
      options: { validate: false, validationTimeoutMs: 30000 },
      totalChallenges: 1,
      existingTestsDiscovered: 2,
      existingTestsMapped: 2,
      unrelatedExistingTests: 0,
      generatedTests: 2,
      generatedTestFiles: 1,
      validatedTests: 0,
      rejectedTests: 0,
      notValidatedTests: 2,
      challengesWithoutSufficientCoverage: [],
      limitations: [],
      tests: options.tests ?? [
        existingRecord("test_positive"),
        existingRecord("test_negative"),
        generatedRecord(0),
        generatedRecord(1),
      ],
      unrelatedTests: [],
      validationRuns: [],
    };
    writeJson(
      join(sessionDirectory, "results", "test-generation-report.json"),
      report,
    );
  }

  return { parent, sessionDirectory, candidateWorkspace, session };
}

function evaluate(
  fixture: Fixture,
  submissionAt: string = SUBMITTED,
  newNow: string = SUBMITTED,
  timeoutMs?: number,
): EvaluationReport {
  return evaluateSession({
    sessionDirectory: fixture.sessionDirectory,
    session: fixture.session,
    submissionAt,
    timeoutMs,
    now: () => new Date(newNow),
  });
}

after(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("assessment evaluation", () => {
  it("evaluates existing and private generated tests per challenge", () => {
    const fixture = createFixture();
    const report = evaluate(fixture);

    assert.equal(report.schemaVersion, 1);
    assert.equal(report.assessmentId, ASSESSMENT_ID);
    assert.equal(report.overallStatus, "partial");
    assert.equal(report.challenges.length, 1);

    const challenge = report.challenges[0];
    assert.equal(challenge.challengeId, CHALLENGE_ID);
    assert.equal(challenge.qualifiedName, "add");
    assert.equal(challenge.filePath, "src/calc.py");
    assert.equal(challenge.status, "partial");
    assert.equal(challenge.totalTests, 4);
    assert.equal(challenge.passedTests, 2);
    assert.equal(challenge.failedTests, 2);
    assert.equal(challenge.executionErrors, 0);
    assert.equal(challenge.timeouts, 0);
    assert.equal(challenge.successPercentage, 50);

    assert.equal(challenge.testBreakdown.existing.available, 2);
    assert.equal(challenge.testBreakdown.existing.passed, 1);
    assert.equal(challenge.testBreakdown.existing.failed, 1);
    assert.equal(challenge.testBreakdown.privateAssessment.available, 2);
    assert.equal(challenge.testBreakdown.privateAssessment.passed, 1);
    assert.equal(challenge.testBreakdown.privateAssessment.failed, 1);
    assert.equal(challenge.testBreakdown.candidateVisibleGenerated.available, 2);
    assert.equal(challenge.testBreakdown.candidateVisibleGenerated.skipped, 2);

    assert.equal(report.summary.totalChallenges, 1);
    assert.equal(report.summary.challengesWithTests, 1);
    assert.equal(report.summary.totalTests, 4);
    assert.equal(report.summary.passedTests, 2);
    assert.equal(report.summary.failedTests, 2);
    assert.equal(report.summary.overallSuccessPercentage, 50);
    assert.equal(report.summary.completedChallenges, 0);
    assert.equal(report.summary.challengeCompletionPercentage, 0);

    assert.equal(report.scoring.method, "equal-test-weighting");
    assert.equal(report.scoring.weightPerTest, 1);
    assert.equal(report.scoring.totalTests, 4);
    assert.equal(report.scoring.passedTests, 2);
    assert.equal(report.scoring.overallSuccessPercentage, 50);
  });

  it("reports a fully completed assessment when every applicable test passes", () => {
    const fixture = createFixture({
      tests: [existingRecord("test_positive"), generatedRecord(0)],
    });
    const report = evaluate(fixture);

    assert.equal(report.overallStatus, "completed");
    assert.equal(report.challenges[0].status, "completed");
    assert.equal(report.challenges[0].totalTests, 2);
    assert.equal(report.challenges[0].passedTests, 2);
    assert.equal(report.summary.overallSuccessPercentage, 100);
    assert.equal(report.summary.challengeCompletionPercentage, 100);
  });

  it("handles challenges with zero applicable tests without inventing scores", () => {
    const fixture = createFixture({ tests: [] });
    const report = evaluate(fixture);

    assert.equal(report.overallStatus, "no-tests");
    assert.equal(report.challenges[0].status, "no-tests");
    assert.equal(report.summary.totalTests, 0);
    assert.equal(report.summary.overallSuccessPercentage, null);
    assert.equal(report.challenges[0].successPercentage, null);
    assert.equal(report.summary.challengesWithoutTests, 1);
    assert.equal(report.summary.challengeCompletionPercentage, 0);
  });

  it("never counts an execution error as a passed test", () => {
    const fixture = createFixture({
      tests: [
        existingRecord("test_missing", {
          testId: "existing:tests/test_missing.py:TestMissing.test_missing:1",
          testFile: "tests/test_missing.py",
          qualifiedName: "TestMissing.test_missing",
          testName: "test_missing",
        }),
      ],
    });
    const report = evaluate(fixture);

    const challenge = report.challenges[0];
    assert.equal(challenge.status, "failed");
    assert.equal(challenge.totalTests, 1);
    assert.equal(challenge.passedTests, 0);
    assert.equal(challenge.executionErrors, 1);
    assert.equal(challenge.successPercentage, 0);
    assert.equal(report.summary.executionErrors, 1);
    assert.ok(
      report.executionErrors.some((error) => error.scope === "existing-test"),
    );
  });

  it("records timed-out tests as unsuccessful outcomes", () => {
    const fixture = createFixture({
      candidateFiles: {
        "tests/test_slow.py": `import time
import unittest


class TestSlow(unittest.TestCase):
    def test_slow(self) -> None:
        time.sleep(5)
`,
      },
      tests: [
        existingRecord("test_slow", {
          testId: "existing:tests/test_slow.py:TestSlow.test_slow:1",
          testFile: "tests/test_slow.py",
          qualifiedName: "TestSlow.test_slow",
          testName: "test_slow",
        }),
      ],
    });
    const report = evaluate(fixture, SUBMITTED, SUBMITTED, 250);

    const challenge = report.challenges[0];
    assert.equal(challenge.status, "failed");
    assert.equal(challenge.passedTests, 0);
    assert.equal(challenge.timeouts, 1);
    assert.equal(challenge.successPercentage, 0);
    assert.equal(report.summary.timeouts, 1);
  });

  it("calculates elapsed time from persisted timestamps and handles expiry", () => {
    const fixture = createFixture();
    const report = evaluate(fixture);
    assert.equal(report.session.startedAt, START);
    assert.equal(report.session.submittedAt, SUBMITTED);
    assert.equal(report.session.durationMinutes, 60);
    assert.equal(report.time.elapsedMs, 5 * 60_000);
    assert.equal(report.time.elapsedMinutes, 5);
    assert.equal(report.time.expired, false);
    assert.equal(report.time.finalState, "submitted");

    const expiredFixture = createFixture({
      state: "expired",
      deadline: "2026-05-01T10:02:00.000Z",
      tests: [existingRecord("test_positive")],
    });
    const expired = evaluate(expiredFixture);
    assert.equal(expired.time.expired, true);
    assert.equal(expired.time.finalState, "expired");
    assert.equal(expired.session.expired, true);
    assert.equal(expired.session.deadline, "2026-05-01T10:02:00.000Z");
  });

  it("writes deterministic JSON and Markdown reports with atomic non-overwrite semantics", () => {
    const fixture = createFixture();
    const first = evaluate(fixture);
    const second = evaluate(fixture);
    assert.deepEqual(second, first);

    const paths = writeEvaluationReports(fixture.sessionDirectory, first);
    assert.ok(existsSync(paths.jsonPath));
    assert.ok(existsSync(paths.markdownPath));

    const json = readFileSync(paths.jsonPath, "utf8");
    const markdown = readFileSync(paths.markdownPath, "utf8");
    const persisted = JSON.parse(json) as EvaluationReport;
    assert.equal(persisted.summary.totalTests, 4);
    assert.equal(persisted.summary.passedTests, 2);
    assert.match(markdown, /Assessment Report/);
    assert.match(markdown, /50\.00%/);
    assert.match(markdown, /Partially completed/);
    assert.match(markdown, /Elapsed time: 5\.00 minute/);

    for (const output of [json, markdown]) {
      assert.ok(!output.includes(PRIVATE_TOKEN), "private test content leaked");
      assert.ok(!output.includes(REFERENCE_TOKEN), "reference content leaked");
      assert.ok(!output.includes("reference-solutions"), "reference path leaked");
      assert.ok(
        !output.includes("private/assessment-tests"),
        "private test path leaked",
      );
      assert.ok(!output.includes("TestRepoRound"), "private test class leaked");
    }

    assert.throws(
      () => writeEvaluationReports(fixture.sessionDirectory, second),
      (error: unknown) =>
        error instanceof EvaluationError && error.code === "report-write-failed",
    );
    assert.equal(readFileSync(paths.jsonPath, "utf8"), json);
    assert.equal(readFileSync(paths.markdownPath, "utf8"), markdown);
  });

  it("reports actionable errors for corrupted metadata and a missing workspace", () => {
    const corrupt = createFixture({ invalidManifest: true });
    assert.throws(
      () => evaluate(corrupt),
      (error: unknown) =>
        error instanceof EvaluationError && error.code === "invalid-metadata",
    );

    const missing = createFixture();
    rmSync(missing.candidateWorkspace, { recursive: true, force: true });
    assert.throws(
      () => evaluate(missing),
      (error: unknown) =>
        error instanceof EvaluationError && error.code === "missing-workspace",
    );
  });

  it("records missing prepared test reports as a limitation instead of failing", () => {
    const fixture = createFixture({ writeReport: false });
    const report = evaluate(fixture);

    assert.equal(report.testReportAvailable, false);
    assert.equal(report.summary.totalTests, 0);
    assert.equal(report.overallStatus, "no-tests");
    assert.ok(
      report.limitations.some((limitation) => /test report is missing/i.test(limitation)),
    );
  });
});

interface CliFixture {
  parent: string;
  root: string;
  sessionDirectory: string;
  candidateWorkspace: string;
}

function cliProject(): CliFixture {
  const parent = mkdtempSync(join(tmpdir(), "repo-round-evaluation-cli-"));
  temporaryDirectories.push(parent);
  const root = join(parent, "repo");
  const files: Record<string, string> = {
    "src/__init__.py": "",
    "src/calc.py": `"""Calculations."""


def add(a: int, b: int) -> int:
    """Add two integers.

    >>> add(2, 3)
    5
    """
    total = a + b
    return total
`,
  };
  for (const [relativePath, content] of Object.entries(files)) {
    writeFile(join(root, ...relativePath.split("/")), content);
  }
  return {
    parent,
    root,
    sessionDirectory: join(parent, "repo-round-session"),
    candidateWorkspace: join(parent, "repo-round-session", "candidate-workspace"),
  };
}

function invoke(
  args: string[],
  cwd: string,
  now: string,
): { code: number; output: string } {
  let output = "";
  const code = runCli(
    args,
    (text) => {
      output += text;
    },
    { cwd, now: () => new Date(now) },
  );
  return { code, output };
}

describe("evaluation CLI integration", () => {
  it("submits, evaluates, reports and refuses to overwrite previous reports", () => {
    const fixture = cliProject();
    const started = invoke(["start"], fixture.root, START);
    assert.equal(started.code, 0, started.output);

    const session = readSession(fixture.sessionDirectory);
    assert.equal(session.state, "running");
    assert.equal(session.challengeCount, 1);

    writeFile(
      join(fixture.candidateWorkspace, "src", "calc.py"),
      `def add(a: int, b: int) -> int:
    """Add two integers.

    >>> add(2, 3)
    5
    """
    return a + b
`,
    );

    const submitted = invoke(["submit"], fixture.root, SUBMITTED);
    assert.equal(submitted.code, 0, submitted.output);
    assert.match(submitted.output, /submitted/i);
    assert.match(submitted.output, /Assessment report/);
    assert.match(submitted.output, /Tests: 1\/1 passed/);

    const paths = evaluationReportPaths(fixture.sessionDirectory);
    assert.ok(existsSync(paths.jsonPath));
    assert.ok(existsSync(paths.markdownPath));

    const report = JSON.parse(
      readFileSync(paths.jsonPath, "utf8"),
    ) as EvaluationReport;
    assert.equal(report.overallStatus, "completed");
    assert.equal(report.summary.totalTests, 1);
    assert.equal(report.summary.passedTests, 1);
    assert.equal(report.time.elapsedMinutes, 5);
    assert.equal(report.session.finalState, "submitted");

    const reportJson = readFileSync(paths.jsonPath, "utf8");
    const reportMarkdown = readFileSync(paths.markdownPath, "utf8");
    for (const output of [reportJson, reportMarkdown]) {
      assert.ok(!output.includes("reference-solutions"));
      assert.ok(!output.includes("private/assessment-tests"));
      assert.ok(!output.includes("TestRepoRound"));
    }

    const repeated = invoke(["submit"], fixture.root, "2026-05-01T10:06:00.000Z");
    assert.equal(repeated.code, 0, repeated.output);
    assert.match(repeated.output, /already submitted/i);
    assert.equal(readFileSync(paths.jsonPath, "utf8"), reportJson);
    assert.equal(readFileSync(paths.markdownPath, "utf8"), reportMarkdown);

    const reportCommand = invoke(
      ["report"],
      fixture.root,
      "2026-05-01T10:06:00.000Z",
    );
    assert.equal(reportCommand.code, 0, reportCommand.output);
    assert.match(reportCommand.output, /report\.json/);
    assert.match(reportCommand.output, /report\.md/);

    const status = invoke(["status"], fixture.root, "2026-05-01T10:06:00.000Z");
    assert.equal(status.code, 0, status.output);
    assert.match(status.output, /State: Submitted/);
    assert.match(status.output, /Report: available/);
  });

  it("evaluates expired submissions and stays expired on repeated submission", () => {
    const fixture = cliProject();
    const started = invoke(["start", "--duration", "1"], fixture.root, START);
    assert.equal(started.code, 0, started.output);

    const late = invoke(["submit"], fixture.root, "2026-05-01T10:02:00.000Z");
    assert.equal(late.code, 1, late.output);
    assert.match(late.output, /expired/i);

    const paths = evaluationReportPaths(fixture.sessionDirectory);
    assert.ok(existsSync(paths.jsonPath));
    const reportJson = readFileSync(paths.jsonPath, "utf8");
    const report = JSON.parse(reportJson) as EvaluationReport;
    assert.equal(report.time.expired, true);
    assert.equal(report.session.finalState, "expired");

    const session = readSession(fixture.sessionDirectory);
    assert.equal(session.state, "expired");
    assert.equal(session.lateSubmission, true);

    const repeated = invoke(["submit"], fixture.root, "2026-05-01T10:03:00.000Z");
    assert.equal(repeated.code, 1, repeated.output);
    assert.match(repeated.output, /expired/i);
    assert.equal(readFileSync(paths.jsonPath, "utf8"), reportJson);
  });
});
