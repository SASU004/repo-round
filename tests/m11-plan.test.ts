import { strict as assert } from "assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { after, describe, it } from "node:test";
import { analyzeRepository } from "../src/analysis/index.js";
import {
  DEFAULT_PLAN_EFFORT,
  PlanError,
  buildAssessmentPlan,
  buildCoverageMatrix,
  buildTestLinks,
  candidatePlanSummary,
  deriveBudget,
  isDifficultyLevel,
  planTransformTargets,
  validateChallengeCount,
} from "../src/plan/index.js";

const temporaryDirectories: string[] = [];

function createTempRepository(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "repo-round-plan-"));
  temporaryDirectories.push(root);

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = join(root, ...relativePath.split("/"));
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content, "utf8");
  }

  return root;
}

after(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

/** Three functions where one calls the other two, forming a hub. */
const WORDS = `def normalize(value: str) -> str:
    """Normalise a phrase."""
    parts = split_words(value)
    return join_words(parts)


def split_words(value: str) -> list:
    """Split a phrase into words."""
    words = []
    for part in value.split(" "):
        if part:
            words.append(part.strip())
    return words


def join_words(parts: list) -> str:
    """Join words back into a phrase."""
    joined = "-".join(parts)
    return joined.lower()
`;

/** Three independent functions with no calls between them. */
const MATHS = `def add(a: int, b: int) -> int:
    """Add two numbers."""
    total = a + b
    return total


def multiply(a: int, b: int) -> int:
    """Multiply two numbers."""
    result = a * b
    return result


def subtract(a: int, b: int) -> int:
    """Subtract two numbers."""
    difference = a - b
    return difference
`;

function createConnectedProject(): string {
  return createTempRepository({
    "words.py": WORDS,
    "maths.py": MATHS,
    "tests/test_words.py": `from words import normalize


def test_normalize():
    assert normalize(" A  B ") == "a-b"
`,
  });
}

function createIsolatedProject(): string {
  return createTempRepository({
    "maths.py": MATHS,
  });
}

describe("difficulty-aware assessment plan", () => {
  it("uses the documented baseline effort estimates", () => {
    assert.deepEqual(DEFAULT_PLAN_EFFORT, { easy: 10, medium: 20, hard: 30 });
    assert.equal(isDifficultyLevel("medium"), true);
    assert.equal(isDifficultyLevel("extreme"), false);
  });

  it("builds an easy plan of independent, localized edits", () => {
    const analysis = analyzeRepository(createConnectedProject());
    const plan = buildAssessmentPlan(analysis, { difficulty: "easy" });

    assert.equal(plan.schemaVersion, 2);
    assert.equal(plan.difficulty, "easy");
    assert.equal(plan.difficultyProfile.level, "easy");
    assert.equal(plan.challenges.length, 3);
    assert.equal(plan.dependencies.filter((edge) => edge.required).length, 0);
    for (const challenge of plan.challenges) {
      assert.equal(challenge.kind, "localized-modification");
      assert.equal(challenge.components.length, 1);
      // The transformer chooses a deterministic region inside the edit budget.
      assert.equal(challenge.components[0].region, null);
      assert.equal(challenge.components[0].editBudget.maxChangedStatements, 5);
    }

    const targets = planTransformTargets(plan);
    assert.equal(targets.length, 3);
    for (const target of targets) {
      assert.equal(target.mode, "localized");
      assert.equal(target.maxChangedStatements, 5);
    }
  });

  it("builds a medium plan with pairwise required dependencies", () => {
    const analysis = analyzeRepository(createConnectedProject());
    const plan = buildAssessmentPlan(analysis, { difficulty: "medium" });

    assert.equal(plan.difficulty, "medium");
    assert.equal(plan.challenges.length, 2);
    assert.ok(plan.dependencies.some((edge) => edge.required));
    assert.ok(
      plan.difficultyProfile.requiredDependencyCount >= 1,
      "medium plans must contain a required interaction",
    );
    assert.equal(plan.difficultyProfile.level, "medium");
  });

  it("builds a hard plan with multiple interacting components", () => {
    const analysis = analyzeRepository(createConnectedProject());
    const plan = buildAssessmentPlan(analysis, { difficulty: "hard" });

    assert.equal(plan.difficulty, "hard");
    assert.equal(plan.challenges.length, 3);
    assert.ok(plan.difficultyProfile.requiredDependencyCount >= 2);
    assert.ok(plan.difficultyProfile.maxFanOut >= 2);
    assert.equal(plan.difficultyProfile.level, "hard");
    // Hard raises reasoning complexity, not edit volume: at most 7 statements.
    assert.ok(plan.difficultyProfile.medianEditSize <= 7);
  });

  it("rejects an unreachable difficulty instead of downgrading it", () => {
    const analysis = analyzeRepository(createIsolatedProject());
    assert.throws(
      () => buildAssessmentPlan(analysis, { difficulty: "hard" }),
      (error: unknown) =>
        error instanceof PlanError && error.code === "difficulty-unreachable",
    );
  });

  it("derives the budget from baseline effort plus interaction cost", () => {
    const baseline = deriveBudget({
      difficulty: "easy",
      challengeCount: 3,
      componentCount: 3,
      requiredDependencyCount: 0,
      combinationTestCount: 0,
    });
    assert.equal(baseline.breakdown.baseline, 30);
    assert.equal(baseline.breakdown.dependencies, 0);
    assert.equal(baseline.cappedBy, "none");

    const interacted = deriveBudget({
      difficulty: "medium",
      challengeCount: 2,
      componentCount: 2,
      requiredDependencyCount: 1,
      combinationTestCount: 1,
    });
    const plain = deriveBudget({
      difficulty: "medium",
      challengeCount: 2,
      componentCount: 2,
      requiredDependencyCount: 0,
      combinationTestCount: 0,
    });
    assert.ok(
      interacted.appliedMinutes > plain.appliedMinutes,
      "interaction complexity must raise the budget",
    );
    assert.equal(interacted.breakdown.dependencies, 3);
    assert.equal(interacted.breakdown.combinations, 5);

    const overridden = deriveBudget({
      difficulty: "medium",
      challengeCount: 2,
      componentCount: 2,
      requiredDependencyCount: 1,
      combinationTestCount: 1,
      overrideMinutes: 90,
    });
    assert.equal(overridden.appliedMinutes, 90);
    assert.equal(overridden.cappedBy, "override");
  });

  it("rejects an explicitly requested count that exceeds the budget", () => {
    const analysis = analyzeRepository(createConnectedProject());
    assert.throws(
      () =>
        buildAssessmentPlan(analysis, {
          difficulty: "easy",
          challengeCount: 3,
          durationMinutes: 10,
        }),
      (error: unknown) =>
        error instanceof PlanError && error.code === "budget-exceeded",
    );
  });

  it("rejects counts outside the difficulty rules", () => {
    assert.throws(
      () =>
        validateChallengeCount({
          difficulty: "easy",
          challengeCount: 7,
          componentCount: 7,
          requiredDependencyCount: 0,
          combinationTestCount: 0,
          requestedCount: 7,
        }),
      (error: unknown) =>
        error instanceof PlanError && error.code === "invalid-challenge-count",
    );

    const analysis = analyzeRepository(createConnectedProject());
    assert.throws(
      () =>
        buildAssessmentPlan(analysis, {
          difficulty: "medium",
          challengeCount: 3,
        }),
      (error: unknown) =>
        error instanceof PlanError && error.code === "invalid-challenge-count",
    );
  });

  it("maps dependent tests to their prerequisites as combination tests", () => {
    const dependency = {
      dependencyId: "dep-sequential-prerequisite-a-b",
      fromChallengeId: "a",
      toChallengeId: "b",
      kind: "sequential-prerequisite" as const,
      required: true,
      rationale: "a calls b.",
      evidence: ["call:a->b"],
      verification: "static" as const,
    };
    const linked = buildTestLinks({
      records: [
        {
          testId: "t1",
          challengeId: "a",
          description: "a works",
          source: "existing",
          visibility: "candidate-visible",
          testFile: "tests/test_a.py",
          privateTestFile: null,
        },
        {
          testId: "t2",
          challengeId: null,
          description: "unrelated",
          source: "existing",
          visibility: "candidate-visible",
          testFile: "tests/test_other.py",
          privateTestFile: null,
        },
      ],
      dependencies: [dependency],
      challengeIds: ["a", "b"],
    });

    assert.deepEqual(linked.unmappedTestIds, ["t2"]);
    assert.equal(linked.tests.length, 1);
    assert.equal(linked.tests[0].kind, "combination");
    assert.equal(linked.tests[0].challengeRequirement, "combination");
    assert.deepEqual(
      linked.links.map((link) => [link.challengeId, link.relation]),
      [
        ["a", "direct"],
        ["b", "contributing"],
      ],
    );

    const coverage = buildCoverageMatrix({
      challenges: [
        { challengeId: "a", title: "a" },
        { challengeId: "b", title: "b" },
      ],
      tests: linked.tests,
      links: linked.links,
    });
    assert.equal(coverage.uniqueTestCount, 1);
    assert.equal(coverage.combinationTestCount, 1);
    assert.deepEqual(coverage.challengesWithoutDirectTests, ["b"]);
  });

  it("exposes a candidate-safe plan summary without reference code", () => {
    const analysis = analyzeRepository(createConnectedProject());
    const plan = buildAssessmentPlan(analysis, { difficulty: "hard" });
    const summary = candidatePlanSummary(plan);

    assert.equal(summary.difficulty, "hard");
    assert.equal(summary.budget.appliedMinutes, plan.budget.appliedMinutes);
    assert.equal(summary.challenges.length, plan.challenges.length);
    const serialised = JSON.stringify(summary);
    assert.equal(serialised.includes("reference"), false);
    assert.equal(serialised.includes("private"), false);
    assert.equal(summary.challenges[0].editBudget.maxChangedStatements > 0, true);
  });
});
