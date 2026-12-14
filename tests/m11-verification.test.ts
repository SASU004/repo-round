import assert from "assert";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, isAbsolute, join } from "path";
import { after, describe, it } from "node:test";

import {
  evaluateSession,
  renderEvaluationMarkdown,
  type EvaluationReport,
} from "../src/evaluation/index.js";
import {
  startAssessment,
  type StartAssessmentOptions,
  type StartAssessmentResult,
} from "../src/session/index.js";

const temporaryDirectories: string[] = [];

function createTempRepository(files: Record<string, string>): string {
  const directory = mkdtempSync(join(tmpdir(), "repo-round-verify-"));
  temporaryDirectories.push(directory);
  for (const [relativePath, content] of Object.entries(files)) {
    const target = join(directory, relativePath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return directory;
}

after(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const START_NOW = new Date("2026-01-01T00:00:00.000Z");
const GENERATED_AT = "2026-01-01T00:00:00.000Z";
const SUBMISSION_AT = "2026-01-01T00:20:00.000Z";

interface VerificationFixture {
  repository: string;
  outputDirectory: string;
  started: StartAssessmentResult;
  workspace: string;
  sources: Record<string, string>;
}

function startFixture(
  sources: Record<string, string>,
  difficulty: StartAssessmentOptions["difficulty"],
  extra: Partial<Pick<StartAssessmentOptions, "challengeCount" | "durationMinutes">> = {},
): VerificationFixture {
  const repository = createTempRepository(sources);
  const parent = createTempRepository({});
  const outputDirectory = join(parent, `assessment-${difficulty}`);
  const started = startAssessment({
    cwd: repository,
    difficulty,
    challengeCount: 4,
    outputDirectory,
    assessmentId: `m11-${difficulty}-verification`,
    generatedAt: GENERATED_AT,
    now: () => START_NOW,
    testPreparation: { validate: true },
    ...extra,
  });
  const workspace = isAbsolute(started.session.candidateWorkspace)
    ? started.session.candidateWorkspace
    : join(started.sessionDirectory, started.session.candidateWorkspace);
  return { repository, outputDirectory, started, workspace, sources };
}

function writeWorkspace(fixture: VerificationFixture, relativePath: string, content: string): void {
  writeFileSync(join(fixture.workspace, relativePath), content, "utf8");
}

function readWorkspace(fixture: VerificationFixture, relativePath: string): string {
  return readFileSync(join(fixture.workspace, relativePath), "utf8");
}

function evaluate(fixture: VerificationFixture): EvaluationReport {
  return evaluateSession({
    sessionDirectory: fixture.started.sessionDirectory,
    session: fixture.started.session,
    submissionAt: SUBMISSION_AT,
    now: () => new Date(SUBMISSION_AT),
  });
}

interface GeneratedRecord {
  challengeId: string;
  qualifiedName: string;
  validationStatus: string;
}

function generatedRecords(fixture: VerificationFixture): GeneratedRecord[] {
  const report = JSON.parse(
    readFileSync(fixture.started.generation.testGenerationReportPath, "utf8"),
  ) as { tests?: GeneratedRecord[] };
  return report.tests ?? [];
}

function challengeIdFor(fixture: VerificationFixture, functionName: string): string {
  const record = generatedRecords(fixture).find(
    (test) =>
      test.qualifiedName === functionName ||
      test.qualifiedName.endsWith(`.${functionName}`),
  );
  assert(record, `missing generated test record for ${functionName}`);
  return record.challengeId;
}

function challengeReport(
  fixture: VerificationFixture,
  report: EvaluationReport,
  functionName: string,
): EvaluationReport["challenges"][number] {
  const challengeId = challengeIdFor(fixture, functionName);
  const challenge = report.challenges.find((entry) => entry.challengeId === challengeId);
  assert(challenge, `missing challenge evaluation for ${functionName}`);
  return challenge;
}

const EASY_FILES: Record<string, string> = {
  "slugify.py": `def slugify(value):
    """Convert text to a slug.

    >>> slugify("Hello World")
    'hello-world'
    >>> slugify("  A B  ")
    'a-b'
    """
    cleaned = value.strip().lower()
    return "-".join(cleaned.split())
`,
  "count_words.py": `def count_words(value):
    """Count words in text.

    >>> count_words("a b c")
    3
    >>> count_words("x")
    1
    """
    words = value.split()
    return len(words)
`,
  "title_case.py": `def title_case(value):
    """Title-case text.

    >>> title_case("hello world")
    'Hello World'
    >>> title_case("a b")
    'A B'
    """
    words = value.split()
    return " ".join(word.capitalize() for word in words)
`,
  "clamp.py": `def clamp(value, low, high):
    """Clamp a number to a range.

    >>> clamp(5, 0, 10)
    5
    >>> clamp(15, 0, 10)
    10
    """
    bounded = max(low, min(value, high))
    return bounded
`,
};

const JOIN_PAIR = `def join_pair(parts):
    """Join two parts with a dash.

    >>> join_pair(("a", "b"))
    'a-b'
    >>> join_pair(("x", "y"))
    'x-y'
    """
    cleaned = [part.strip() for part in parts]
    return "-".join(cleaned)
`;

const JOIN_PAIR_STUB = `def join_pair(parts):
    """Join two parts with a dash."""
    raise NotImplementedError("join_pair is not implemented")
`;

const JOIN_PAIR_BAD = `def join_pair(parts):
    """Join two parts with a dash.

    >>> join_pair(("a", "b"))
    'a-b'
    >>> join_pair(("x", "y"))
    'x-y'
    """
    cleaned = [part for part in parts]
    return "bad"
`;

const FORMAT_PAIR = `def format_pair(left, right):
    """Format a pair through the shared helper.

    >>> format_pair(" A ", " B ")
    'A-B'
    >>> format_pair("x", " y ")
    'x-y'
    """
    joined = join_pair((left, right))
    return joined
`;

const FORMAT_PAIR_STUB = `def format_pair(left, right):
    """Format a pair through the shared helper."""
    raise NotImplementedError("format_pair is not implemented")
`;

const FORMAT_PAIR_INLINE = `def format_pair(left, right):
    """Format a pair without the shared helper.

    >>> format_pair(" A ", " B ")
    'A-B'
    >>> format_pair("x", " y ")
    'x-y'
    """
    cleaned = [left.strip(), right.strip()]
    return "-".join(cleaned)
`;

const TAIL_VALUE = `def tail_value(value):
    """Return the last character of a trimmed value.

    >>> tail_value("abc")
    'c'
    >>> tail_value("hello")
    'o'
    """
    text = value.strip()
    return text[-1]
`;

const TAIL_VALUE_STUB = `def tail_value(value):
    """Return the last character of a trimmed value."""
    raise NotImplementedError("tail_value is not implemented")
`;

const PICK_TAIL = `def pick_tail(value):
    """Pick the tail through the shared helper.

    >>> pick_tail("abc")
    'c'
    >>> pick_tail(" xyz ")
    'z'
    """
    tail = tail_value(value)
    return tail
`;

const MEDIUM_FILES: Record<string, string> = {
  "pair_a.py": `${JOIN_PAIR}\n${FORMAT_PAIR}`,
  "pair_b.py": `${TAIL_VALUE}\n${PICK_TAIL}`,
};

const STAGE_ONE = `def normalize_units(text):
    """Normalize units by trimming and lowercasing.

    >>> normalize_units(" Ab ")
    'ab'
    >>> normalize_units(" X ")
    'x'
    """
    cleaned = text.strip()
    return cleaned.lower()
`;

const STAGE_ONE_BAD = `def normalize_units(text):
    """Normalize units incorrectly.

    >>> normalize_units(" Ab ")
    'ab'
    >>> normalize_units(" X ")
    'x'
    """
    cleaned = text.strip()
    return "broken"
`;

const STAGE_TWO = `def reverse_units(text):
    """Reverse units after trimming.

    >>> reverse_units("ab")
    'ba'
    >>> reverse_units("xy")
    'yx'
    """
    cleaned = text.strip()
    return cleaned[::-1]
`;

const STAGE_TWO_STUB = `def reverse_units(text):
    """Reverse units after trimming."""
    raise NotImplementedError("reverse_units is not implemented")
`;

const STAGE_THREE = `def render_units(text):
    """Render units in uppercase.

    >>> render_units("ab")
    'AB'
    >>> render_units("xy")
    'XY'
    """
    cleaned = text.strip()
    return cleaned.upper()
`;

const STAGE_THREE_STUB = `def render_units(text):
    """Render units in uppercase."""
    raise NotImplementedError("render_units is not implemented")
`;

const PIPELINE = `from stage_one import normalize_units
from stage_two import reverse_units
from stage_three import render_units


def run_pipeline(value):
    """Run every pipeline stage.

    >>> run_pipeline(" Ab ")
    'BA'
    >>> run_pipeline(" xY ")
    'YX'
    """
    normalized = normalize_units(value)
    reversed_units = reverse_units(normalized)
    return render_units(reversed_units)
`;

const PIPELINE_STUB = `from stage_one import normalize_units
from stage_two import reverse_units
from stage_three import render_units


def run_pipeline(value):
    """Run every pipeline stage."""
    raise NotImplementedError("run_pipeline is not implemented")
`;

const HARD_FILES: Record<string, string> = {
  "stage_one.py": STAGE_ONE,
  "stage_two.py": STAGE_TWO,
  "stage_three.py": STAGE_THREE,
  "pipeline.py": PIPELINE,
};

function assertPlanShape(
  fixture: VerificationFixture,
  difficulty: "easy" | "medium" | "hard",
  requiredDependencies: number,
): void {
  const plan = fixture.started.generation.plan;
  assert(plan, "assessment plan was not generated");
  assert.strictEqual(plan.difficulty, difficulty);
  assert.strictEqual(
    plan.challenges.length,
    4,
    `selected challenges: ${plan.challenges
      .map((challenge) => challenge.components[0]?.qualifiedName ?? challenge.challengeId)
      .join(", ")}`,
  );
  assert.strictEqual(plan.dependencies.filter((edge) => edge.required).length, requiredDependencies);
  const records = generatedRecords(fixture);
  assert.strictEqual(records.length, 8);
  assert(
    records.every((record) => record.validationStatus === "passed"),
    "generated tests did not validate against the reference implementation",
  );
  assert.strictEqual(plan.budget.appliedMinutes, fixture.started.session.durationMinutes);
  assert(plan.budget.derivedMinutes >= 40);
  assert.strictEqual(fixture.started.session.difficulty, difficulty);
}

describe("M11 interconnected assessment verification", () => {
  it("keeps four EASY challenges and eight tests independent", () => {
    const fixture = startFixture(EASY_FILES, "easy");
    assertPlanShape(fixture, "easy", 0);
    const plan = fixture.started.generation.plan!;
    assert.strictEqual(plan.links.filter((link) => link.relation === "contributing").length, 0);

    const initial = evaluate(fixture);
    assert.strictEqual(initial.summary.totalTests, 8);
    assert.strictEqual(initial.summary.passedTests, 0);
    assert.strictEqual(initial.summary.completedChallenges, 0);

    writeWorkspace(fixture, "slugify.py", EASY_FILES["slugify.py"]);
    const oneFixed = evaluate(fixture);
    assert.strictEqual(challengeReport(fixture, oneFixed, "slugify").status, "completed");
    assert.strictEqual(challengeReport(fixture, oneFixed, "slugify").passedTests, 2);
    assert.strictEqual(oneFixed.summary.passedTests, 2);
    assert.strictEqual(challengeReport(fixture, oneFixed, "count_words").status, "failed");

    const savedEdit = readWorkspace(fixture, "slugify.py");
    const preserved = evaluate(fixture);
    assert.strictEqual(readWorkspace(fixture, "slugify.py"), savedEdit);
    assert.strictEqual(challengeReport(fixture, preserved, "slugify").status, "completed");

    writeWorkspace(
      fixture,
      "slugify.py",
      `def slugify(value):
    """Convert text to a slug."""
    cleaned = value.strip().lower()
    return "broken"
`,
    );
    const regressed = evaluate(fixture);
    assert.strictEqual(challengeReport(fixture, regressed, "slugify").status, "failed");
    assert.strictEqual(regressed.summary.passedTests, 0);
  });

  it("requires paired fixes and shared attribution in MEDIUM mode", () => {
    const fixture = startFixture(MEDIUM_FILES, "medium");
    assertPlanShape(fixture, "medium", 2);
    const plan = fixture.started.generation.plan!;
    assert(plan.dependencies.filter((edge) => edge.required).every((edge) => edge.required));
    assert(plan.links.some((link) => link.relation === "contributing"));

    const initial = evaluate(fixture);
    assert.strictEqual(initial.summary.totalTests, 8);
    assert.strictEqual(initial.summary.passedTests, 0);

    writeWorkspace(fixture, "pair_a.py", `${JOIN_PAIR}\n${FORMAT_PAIR_STUB}`);
    const prerequisiteFixed = evaluate(fixture);
    assert.strictEqual(challengeReport(fixture, prerequisiteFixed, "join_pair").status, "completed");
    assert.strictEqual(challengeReport(fixture, prerequisiteFixed, "format_pair").status, "failed");
    assert.strictEqual(prerequisiteFixed.summary.passedTests, 2);

    writeWorkspace(fixture, "pair_a.py", `${JOIN_PAIR_STUB}\n${FORMAT_PAIR_INLINE}`);
    const blocked = evaluate(fixture);
    assert.strictEqual(challengeReport(fixture, blocked, "join_pair").status, "failed");
    assert.strictEqual(challengeReport(fixture, blocked, "format_pair").status, "blocked");
    assert.strictEqual(blocked.summary.blockedChallenges, 1);

    writeWorkspace(fixture, "pair_a.py", `${JOIN_PAIR}\n${FORMAT_PAIR_INLINE}`);
    const pairFixed = evaluate(fixture);
    assert.strictEqual(challengeReport(fixture, pairFixed, "format_pair").status, "completed");
    assert.strictEqual(pairFixed.summary.blockedChallenges, 0);

    writeWorkspace(fixture, "pair_a.py", `${JOIN_PAIR}\n${FORMAT_PAIR}`);
    writeWorkspace(fixture, "pair_b.py", MEDIUM_FILES["pair_b.py"]);
    const allFixed = evaluate(fixture);
    assert.strictEqual(allFixed.overallStatus, "completed");
    assert.strictEqual(allFixed.summary.totalTests, 8);
    assert.strictEqual(allFixed.summary.passedTests, 8);
    assert.strictEqual(allFixed.uniqueTests?.totalTests, 8);
    assert.strictEqual(allFixed.uniqueTests?.passedTests, 8);
    assert.strictEqual(challengeReport(fixture, allFixed, "join_pair").totalTests, 4);
    assert(challengeReport(fixture, allFixed, "join_pair").passedTests >= 2);
    assert.match(renderEvaluationMarkdown(allFixed), /## Assessment plan/);

    writeWorkspace(fixture, "pair_a.py", `${JOIN_PAIR_BAD}\n${FORMAT_PAIR}`);
    const regressed = evaluate(fixture);
    assert.strictEqual(challengeReport(fixture, regressed, "join_pair").status, "failed");
    assert.strictEqual(challengeReport(fixture, regressed, "format_pair").status, "failed");
    assert.strictEqual(challengeReport(fixture, regressed, "pick_tail").status, "completed");
    assert.strictEqual(readWorkspace(fixture, "pair_b.py"), MEDIUM_FILES["pair_b.py"]);
  });

  it("requires multiple interacting fixes in HARD mode", () => {
    const fixture = startFixture(HARD_FILES, "hard");
    assertPlanShape(fixture, "hard", 3);
    const plan = fixture.started.generation.plan!;
    assert(plan.difficultyProfile.maxFanOut >= 2);

    const initial = evaluate(fixture);
    assert.strictEqual(initial.summary.totalTests, 8);
    assert.strictEqual(initial.summary.passedTests, 0);

    writeWorkspace(fixture, "pipeline.py", PIPELINE);
    const hubOnly = evaluate(fixture);
    assert.strictEqual(challengeReport(fixture, hubOnly, "run_pipeline").status, "failed");

    writeWorkspace(fixture, "stage_one.py", STAGE_ONE);
    const oneStage = evaluate(fixture);
    assert.strictEqual(challengeReport(fixture, oneStage, "normalize_units").status, "completed");
    assert.strictEqual(challengeReport(fixture, oneStage, "run_pipeline").status, "failed");
    assert.strictEqual(oneStage.summary.passedTests, 2);

    writeWorkspace(fixture, "stage_two.py", STAGE_TWO);
    const twoStages = evaluate(fixture);
    assert.strictEqual(twoStages.summary.passedTests, 4);
    assert.strictEqual(challengeReport(fixture, twoStages, "run_pipeline").status, "failed");

    writeWorkspace(fixture, "stage_three.py", STAGE_THREE);
    const allFixed = evaluate(fixture);
    assert.strictEqual(allFixed.overallStatus, "completed");
    assert.strictEqual(allFixed.summary.totalTests, 8);
    assert.strictEqual(allFixed.summary.passedTests, 8);
    assert.strictEqual(allFixed.uniqueTests?.totalTests, 8);
    assert.strictEqual(challengeReport(fixture, allFixed, "run_pipeline").totalTests, 2);
    assert.strictEqual(challengeReport(fixture, allFixed, "normalize_units").totalTests, 4);
    assert.match(renderEvaluationMarkdown(allFixed), /## Assessment plan/);

    writeWorkspace(fixture, "stage_one.py", STAGE_ONE_BAD);
    const regressed = evaluate(fixture);
    assert.strictEqual(challengeReport(fixture, regressed, "normalize_units").status, "failed");
    assert.strictEqual(challengeReport(fixture, regressed, "run_pipeline").status, "failed");
    assert.strictEqual(challengeReport(fixture, regressed, "reverse_units").status, "completed");
    assert.strictEqual(challengeReport(fixture, regressed, "render_units").status, "completed");
    assert.strictEqual(regressed.summary.passedTests, 4);

    writeWorkspace(fixture, "stage_one.py", STAGE_ONE);
    const recovered = evaluate(fixture);
    assert.strictEqual(recovered.overallStatus, "completed");
    assert.strictEqual(recovered.summary.passedTests, 8);
  });

  it("rejects insufficient candidates and explicit over-budget requests", () => {
    const easy = startFixture(EASY_FILES, "easy", { durationMinutes: 90 });
    const plan = easy.started.generation.plan!;
    assert.strictEqual(plan.budget.cappedBy, "override");
    assert.strictEqual(plan.budget.appliedMinutes, 90);
    assert.strictEqual(easy.started.session.durationMinutes, 90);

    const tooShortRepository = createTempRepository(EASY_FILES);
    const tooShortParent = createTempRepository({});
    assert.throws(
      () =>
        startAssessment({
          cwd: tooShortRepository,
          difficulty: "easy",
          challengeCount: 4,
          durationMinutes: 15,
          outputDirectory: join(tooShortParent, "insufficient-override"),
          now: () => START_NOW,
          generatedAt: GENERATED_AT,
        }),
      (error: unknown) =>
        error instanceof Error && /budget|minutes|duration/i.test(error.message),
    );

    const mediumRepository = createTempRepository(MEDIUM_FILES);
    const mediumParent = createTempRepository({});
    assert.throws(
      () =>
        startAssessment({
          cwd: mediumRepository,
          difficulty: "medium",
          challengeCount: 3,
          outputDirectory: join(mediumParent, "odd-medium"),
          now: () => START_NOW,
          generatedAt: GENERATED_AT,
        }),
      (error: unknown) =>
        error instanceof Error && /challenge count|invalid/i.test(error.message),
    );

    const easyForHard = createTempRepository(EASY_FILES);
    const hardParent = createTempRepository({});
    assert.throws(
      () =>
        startAssessment({
          cwd: easyForHard,
          difficulty: "hard",
          outputDirectory: join(hardParent, "unreachable-hard"),
          now: () => START_NOW,
          generatedAt: GENERATED_AT,
        }),
      (error: unknown) =>
        error instanceof Error &&
        /connected|chain|difficulty|unreachable/i.test(error.message),
    );

    const budgetRepository = createTempRepository(EASY_FILES);
    const budgetParent = createTempRepository({});
    assert.throws(
      () =>
        startAssessment({
          cwd: budgetRepository,
          difficulty: "easy",
          durationMinutes: 10,
          outputDirectory: join(budgetParent, "over-budget"),
          now: () => START_NOW,
          generatedAt: GENERATED_AT,
        }),
      (error: unknown) =>
        error instanceof Error && /budget|minutes|duration/i.test(error.message),
    );
  });
});

