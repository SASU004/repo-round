import assert from "assert";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { after, describe, it } from "node:test";

import { analyzeRepository } from "../src/analysis/index.js";
import { evaluateSession, type EvaluationReport } from "../src/evaluation/index.js";
import { challengeIdFor } from "../src/generation/index.js";
import { buildAssessmentPlan } from "../src/plan/index.js";
import {
  startAssessment,
  type StartAssessmentOptions,
  type StartAssessmentResult,
} from "../src/session/index.js";

const temporaryDirectories: string[] = [];

function createTempRepository(files: Record<string, string>): string {
  const directory = mkdtempSync(join(tmpdir(), "repo-round-m11d-"));
  temporaryDirectories.push(directory);
  for (const [relativePath, content] of Object.entries(files)) {
    const target = join(directory, ...relativePath.split("/"));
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

const START_NOW = () => new Date("2026-02-01T00:00:00.000Z");
const GENERATED_AT = "2026-02-01T00:00:00.000Z";
const SUBMISSION_AT = "2026-02-01T00:20:00.000Z";

interface Fixture {
  repository: string;
  started: StartAssessmentResult;
  workspace: string;
  sources: Record<string, string>;
}

function startFixture(
  sources: Record<string, string>,
  difficulty: StartAssessmentOptions["difficulty"],
  challengeCount: number,
): Fixture {
  const repository = createTempRepository(sources);
  const parent = createTempRepository({});
  const started = startAssessment({
    cwd: repository,
    difficulty,
    challengeCount,
    outputDirectory: join(parent, `assessment-${difficulty}`),
    assessmentId: `m11d-${difficulty}`,
    generatedAt: GENERATED_AT,
    now: START_NOW,
    testPreparation: { validate: true },
  });
  return {
    repository,
    started,
    workspace: join(started.sessionDirectory, started.session.candidateWorkspace),
    sources,
  };
}

function generatedRecords(fixture: Fixture) {
  const report = JSON.parse(
    readFileSync(fixture.started.generation.testGenerationReportPath, "utf8"),
  ) as {
    tests?: Array<{ testId: string; challengeId: string; description: string; validationStatus: string }>;
  };
  return report.tests ?? [];
}

function evaluate(fixture: Fixture): EvaluationReport {
  return evaluateSession({
    sessionDirectory: fixture.started.sessionDirectory,
    session: fixture.started.session,
    submissionAt: SUBMISSION_AT,
    now: () => new Date(SUBMISSION_AT),
  });
}

// --- Multi-component medium fixture -----------------------------------------
// Two related clusters. `count = 2` selects two challenges; related functions
// beyond the selection are attached as extra components of one challenge.

const HUB_A = `def hub_a(value):
    """Normalise the alpha value.

    >>> hub_a(" A ")
    'a'
    >>> hub_a(" B ")
    'b'
    """
    cleaned = value.strip()
    return cleaned.lower()
`;

const LEAF_A1 = `def leaf_a1(value):
    """Wrap the alpha value.

    >>> leaf_a1(" A ")
    '[a]'
    >>> leaf_a1(" B ")
    '[b]'
    """
    inner = hub_a(value)
    return "[" + inner + "]"
`;

const EXTRA_A = `def extra_a(value):
    """Suffix the alpha value.

    >>> extra_a(" A ")
    'a!'
    >>> extra_a(" B ")
    'b!'
    """
    inner = hub_a(value)
    return inner + "!"
`;

const HUB_B = `def hub_b(value):
    """Normalise the beta value.

    >>> hub_b(" X ")
    'x'
    >>> hub_b(" Y ")
    'y'
    """
    cleaned = value.strip()
    return cleaned.lower()
`;

const LEAF_B1 = `def leaf_b1(value):
    """Wrap the beta value.

    >>> leaf_b1(" X ")
    '<x>'
    >>> leaf_b1(" Y ")
    '<y>'
    """
    inner = hub_b(value)
    return "<" + inner + ">"
`;

const MEDIUM_MULTI: Record<string, string> = {
  "alpha.py": `${HUB_A}\n${LEAF_A1}\n${EXTRA_A}`,
  "beta.py": `${HUB_B}\n${LEAF_B1}`,
};

// --- Import and test-co-occurrence fixtures ---------------------------------

const PRODUCER = `MARKER = "M"


def produce(value):
    """Produce the marked value.

    >>> produce("a")
    'Ma'
    >>> produce("b")
    'Mb'
    """
    text = value.strip()
    return MARKER + text
`;

const CONSUMER = `import producer


def consume(value):
    """Consume the marked value through the module contract.

    >>> consume("a")
    'M-a'
    >>> consume("b")
    'M-b'
    """
    token = producer.MARKER
    return token + "-" + value.strip()
`;

const ALPHA = `def alpha(value):
    """Upper-case the value.

    >>> alpha("a")
    'A'
    >>> alpha("b")
    'B'
    """
    text = value.strip()
    return text.upper()
`;

const BETA = `def beta(value):
    """Lower-case the value.

    >>> beta("A")
    'a'
    >>> beta("B")
    'b'
    """
    text = value.strip()
    return text.lower()
`;

const SHARED_TEST = `from alpha import alpha
from beta import beta


def test_both():
    assert alpha("a") == "A"
    assert beta("A") == "a"
`;

// --- Hard interacting fixture ------------------------------------------------

const CLEAN = `def clean(value):
    """Trim and lower-case the value.

    >>> clean(" Ab ")
    'ab'
    >>> clean(" X ")
    'x'
    """
    text = value.strip()
    return text.lower()
`;

const MIRROR = `def mirror(value):
    """Reverse the value.

    >>> mirror("ab")
    'ba'
    >>> mirror("xy")
    'yx'
    """
    text = value.strip()
    return text[::-1]
`;

const DECORATE = `def decorate(value):
    """Upper-case the value.

    >>> decorate("ab")
    'AB'
    >>> decorate("xy")
    'XY'
    """
    text = value.strip()
    return text.upper()
`;

const HUB = `from clean import clean
from decorate import decorate
from mirror import mirror


def assemble(value):
    """Run the whole assembly pipeline.

    >>> assemble(" Ab ")
    'BA'
    >>> assemble(" Xy ")
    'YX'
    """
    cleaned = clean(value)
    mirrored = mirror(cleaned)
    return decorate(mirrored)
`;

const HARD_MULTI: Record<string, string> = {
  "clean.py": CLEAN,
  "mirror.py": MIRROR,
  "decorate.py": DECORATE,
  "hub.py": HUB,
};

function readAll(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true }) as Array<{
      name: string;
      isDirectory(): boolean;
    }>) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolute);
      } else {
        files[absolute] = readFileSync(absolute, "utf8");
      }
    }
  };
  walk(root);
  return files;
}

describe("M11D interconnected assessments", () => {
  it("groups related functions into one multi-component challenge", () => {
    const fixture = startFixture(MEDIUM_MULTI, "medium", 2);
    const plan = fixture.started.generation.plan!;
    assert.strictEqual(plan.challenges.length, 2);
    const grouped = plan.challenges.filter(
      (challenge) => challenge.components.length > 1,
    );
    assert.strictEqual(grouped.length, 1, "expected exactly one grouped challenge");

    const componentKeys = new Set<string>();
    for (const challenge of plan.challenges) {
      for (const component of challenge.components) {
        const key = `${component.filePath}\u0000${component.qualifiedName}`;
        assert(!componentKeys.has(key), `duplicate component ownership: ${key}`);
        componentKeys.add(key);
        assert.strictEqual(component.challengeId, challenge.challengeId);
      }
      const primary = challenge.components[0];
      assert(primary, "challenge without a primary component");
      assert.strictEqual(
        challenge.challengeId,
        challengeIdFor({
          filePath: primary.filePath,
          qualifiedName: primary.qualifiedName,
          startLine: primary.location.startLine,
          endLine: primary.location.endLine,
        } as never),
        "challenge id no longer derives from the primary function",
      );
    }

    const generated = generatedRecords(fixture);
    const byChallenge = new Map<string, string[]>();
    for (const record of generated) {
      const list = byChallenge.get(record.challengeId) ?? [];
      list.push(record.testId);
      byChallenge.set(record.challengeId, list);
    }
    assert.strictEqual(
      generated.length,
      new Set(generated.map((record) => record.testId)).size,
      "generated test ids must be unique",
    );
    const extraTests = generated.filter((record) =>
      record.testId.includes(":c2:"),
    );
    assert.strictEqual(extraTests.length, 2, "extra component should add two tests");
    assert(extraTests.every((record) => record.validationStatus === "passed"));

    // The original repository is untouched, and the candidate workspace stubs
    // every component owned by the plan.
    for (const [relativePath, content] of Object.entries(MEDIUM_MULTI)) {
      assert.strictEqual(readFileSync(join(fixture.repository, relativePath), "utf8"), content);
    }
    const stubbedFiles = new Set(
      plan.challenges.flatMap((challenge) =>
        challenge.components.map((component) => component.filePath),
      ),
    );
    for (const file of stubbedFiles) {
      const candidate = readFileSync(join(fixture.workspace, file), "utf8");
      assert.match(candidate, /NotImplementedError/, `${file} should be stubbed`);
    }

    // Easy plans keep challenges independent: one component each.
    const easyPlan = buildAssessmentPlan(analyzeRepository(fixture.repository), {
      difficulty: "easy",
      challengeCount: 2,
      generatedAt: GENERATED_AT,
    });
    assert(
      easyPlan.challenges.every((challenge) => challenge.components.length === 1),
      "easy challenges must stay single-component",
    );
  });

  it("derives parameter, import and test-co-occurrence dependencies", () => {
    const parameterRepo = createTempRepository({
      "gamma.py": `${HUB_A}\n${LEAF_A1}`,
    });
    const parameterPlan = buildAssessmentPlan(analyzeRepository(parameterRepo), {
      difficulty: "medium",
      challengeCount: 2,
      generatedAt: GENERATED_AT,
    });
    const callEdge = parameterPlan.dependencies.find(
      (edge) => edge.required && edge.fromChallengeId !== edge.toChallengeId,
    );
    assert(callEdge, "expected a required call edge");
    assert(
      callEdge.evidence.some((entry) => entry.startsWith("parameter:value")),
      `expected parameter propagation evidence, got ${callEdge.evidence.join(", ")}`,
    );

    const importRepo = createTempRepository({
      "producer.py": PRODUCER,
      "consumer.py": CONSUMER,
    });
    const importPlan = buildAssessmentPlan(analyzeRepository(importRepo), {
      difficulty: "easy",
      challengeCount: 2,
      generatedAt: GENERATED_AT,
    });
    const importEdge = importPlan.dependencies.find(
      (edge) => edge.kind === "import-relationship",
    );
    assert(importEdge, "expected an import-relationship edge");
    assert.strictEqual(importEdge.required, false);
    assert.strictEqual(importEdge.verification, "unverified");

    const cooccurrenceRepo = createTempRepository({
      "alpha.py": ALPHA,
      "beta.py": BETA,
      "test_bundle.py": SHARED_TEST,
    });
    const cooccurrencePlan = buildAssessmentPlan(
      analyzeRepository(cooccurrenceRepo),
      { difficulty: "easy", challengeCount: 2, generatedAt: GENERATED_AT },
    );
    const cooccurrenceEdge = cooccurrencePlan.dependencies.find(
      (edge) => edge.kind === "test-co-occurrence",
    );
    assert(cooccurrenceEdge, "expected a test-co-occurrence edge");
    assert.strictEqual(cooccurrenceEdge.required, false);
    assert(cooccurrenceEdge.evidence.some((entry) => entry.startsWith("test:")));
  });

  it("generates validated combination tests that need several fixes", () => {
    const fixture = startFixture(HARD_MULTI, "hard", 3);
    const plan = fixture.started.generation.plan!;
    assert.strictEqual(plan.difficulty, "hard");
    assert.strictEqual(plan.challenges.length, 3);
    const hubChallenge = plan.challenges.find(
      (challenge) => challenge.components[0]?.qualifiedName === "assemble",
    );
    assert(hubChallenge, "the hub challenge must own assemble");

    const generated = generatedRecords(fixture);
    assert.strictEqual(
      generated.length,
      new Set(generated.map((record) => record.testId)).size,
    );
    const hubRecords = generated.filter(
      (record) => record.challengeId === hubChallenge.challengeId,
    );
    assert(hubRecords.length > 0, "the dependent challenge must have tests");
    assert(
      hubRecords.some((record) => record.description.startsWith("Combination test")),
      "dependent challenge expects combination tests",
    );
    assert(
      hubRecords.some((record) =>
        record.description.startsWith("Integration doctest"),
      ),
      "an extra component expects integration tests",
    );
    assert(
      generated.every((record) => record.validationStatus === "passed"),
      "every generated test must validate against the reference implementation",
    );

    const originalRepository = readAll(fixture.repository);

    // Fix two of the three prerequisites: the hub stays blocked.
    writeFileSync(join(fixture.workspace, "clean.py"), CLEAN, "utf8");
    writeFileSync(join(fixture.workspace, "mirror.py"), MIRROR, "utf8");
    const twoFixed = evaluate(fixture);
    const hubTwo = twoFixed.challenges.find(
      (challenge) => challenge.challengeId === hubChallenge.challengeId,
    )!;
    assert.strictEqual(hubTwo.status, "blocked");
    assert.strictEqual(twoFixed.summary.totalTests, 8);
    assert.strictEqual(twoFixed.uniqueTests?.totalTests, 8);
    assert(
      twoFixed.challenges.some(
        (challenge) =>
          challenge.challengeId !== hubChallenge.challengeId &&
          challenge.status === "completed",
      ),
      "a prerequisite challenge should complete independently",
    );

    // Fix the last prerequisite: the combination tests pass.
    writeFileSync(join(fixture.workspace, "decorate.py"), DECORATE, "utf8");
    writeFileSync(join(fixture.workspace, "hub.py"), HUB, "utf8");
    const allFixed = evaluate(fixture);
    assert.strictEqual(allFixed.overallStatus, "completed");
    assert.strictEqual(allFixed.summary.passedTests, 8);
    assert.strictEqual(allFixed.uniqueTests?.passedTests, 8);

    // Modifying a prerequisite regresses the combination tests.
    writeFileSync(
      join(fixture.workspace, "clean.py"),
      `def clean(value):
    """Trim and lower-case the value."""

    return "broken"
`,
      "utf8",
    );
    const regressed = evaluate(fixture);
    assert.notStrictEqual(
      regressed.challenges.find(
        (challenge) => challenge.challengeId === hubChallenge.challengeId,
      )!.status,
      "completed",
      "breaking a prerequisite must not complete the dependent challenge",
    );
    assert(regressed.summary.passedTests < 8);

    // Original repository files were never modified by generation or tests.
    for (const [absolute, content] of Object.entries(originalRepository)) {
      assert.strictEqual(readFileSync(absolute, "utf8"), content);
    }
  });
});
