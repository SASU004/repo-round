import { strict as assert } from "assert";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { dirname, join, relative } from "path";
import { after, describe, it } from "node:test";
import { analyzeRepository } from "../src/analysis/index.js";
import { selectChallenges } from "../src/selection/index.js";

const temporaryDirectories: string[] = [];

function createTempRepository(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "repo-round-selection-"));
  temporaryDirectories.push(root);

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = join(root, ...relativePath.split("/"));
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content, "utf8");
  }

  return root;
}

function snapshot(root: string): Record<string, string> {
  const files: Record<string, string> = {};

  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolutePath = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolutePath);
      } else if (entry.isFile()) {
        files[relative(root, absolutePath).replace(/\\/g, "/")] = readFileSync(
          absolutePath,
          "utf8",
        );
      }
    }
  };

  walk(root);
  return files;
}

after(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

const SERVICE = `"""Service helpers."""
import os


def add(a: int, b: int) -> int:
    """Add two numbers."""
    total = a + b
    return total


def label(first: str, last: str) -> str:
    """Build a display label."""
    first = first.strip()
    last = last.strip()
    if not first or not last:
        return ""
    return f"{first} {last}"


class Account:
    """Account value object."""

    def __init__(self, balance: int = 0) -> None:
        self.balance = balance

    def deposit(self, amount: int) -> int:
        """Add funds and return the new balance."""
        if amount <= 0:
            raise ValueError("amount must be positive")
        self.balance += amount
        return self.balance
`;

const MATHS = `def multiply(a: int, b: int) -> int:
    """Multiply two integers."""
    result = a * b
    return result
`;

const STRINGS = `def normalize(value: str) -> str:
    """Normalise whitespace."""
    parts = value.split()
    return " ".join(parts)
`;

const STATS = `def mean(values: list[float]) -> float:
    """Return the arithmetic mean."""
    total = 0.0
    for value in values:
        total += value
    return total / len(values)
`;

const LEGACY = `def calculate(value):
    total = value * 2
    if total > 10:
        total -= 1
    return total
`;

const SERVICE_TESTS = `from service import add, label, Account


def test_add():
    assert add(1, 2) == 3
    assert add(0, 0) == 0


def test_label():
    assert label(" A ", "B") == "A B"


def test_deposit():
    account = Account()
    assert account.deposit(5) == 5
`;

function createProject(): string {
  return createTempRepository({
    "service.py": SERVICE,
    "maths.py": MATHS,
    "strings.py": STRINGS,
    "stats.py": STATS,
    "legacy.py": LEGACY,
    "tests/test_service.py": SERVICE_TESTS,
  });
}

const UNSUITABLE = `import os
import json


def empty_stub() -> None:
    pass


def placeholder() -> None:
    ...


def returns_none() -> None:
    return None


def main() -> None:
    print("run")


def tiny() -> int:
    return 1


def too_broad(a, b, c, d, e, f, g):
    total = a + b + c + d + e + f + g
    return total


def heavy(path: str) -> dict:
    """Load external data."""
    content = open(path).read()
    data = json.loads(content)
    data["cwd"] = os.getcwd()
    data["name"] = path.upper()
    return data


class Base:
    def __init__(self, name: str) -> None:
        self.name = name

    @abstractmethod
    def process(self, value: int) -> int:
        """Process a value."""
        return value


def setup() -> None:
    value = 1
    value += 1


@pytest.fixture
def client() -> object:
    """Provide a client."""
    client = object()
    return client
`;

describe("candidate identification", () => {
  it("identifies all functions and methods with source metadata", () => {
    const analysis = analyzeRepository(createProject());
    const report = selectChallenges(analysis);

    assert.equal(report.totalCandidates, 11);
    assert.equal(report.eligibleCandidates, 7);
    assert.equal(report.rejectedCandidates, 4);

    const add = report.candidates.find(
      (candidate) => candidate.function.qualifiedName === "add",
    );
    assert.ok(add);
    assert.equal(add.eligible, true);
    assert.equal(add.function.filePath, "service.py");
    assert.ok(add.function.startLine > 0);
    assert.equal(add.function.returnAnnotation, "int");
    assert.equal(add.function.complexity, 1);
    assert.equal(add.function.isStub, false);
    assert.equal(add.function.bodyStatementCount, 2);
    assert.equal(add.exclusionCode, null);
    assert.equal(add.exclusionReason, null);
  });
});

describe("candidate filtering", () => {
  it("rejects unsuitable functions with explicit reasons", () => {
    const root = createTempRepository({
      "bad.py": UNSUITABLE,
      "tests/test_bad.py": "def test_base():\n    assert True\n",
    });
    const report = selectChallenges(analyzeRepository(root), {
      maxDependencyComplexity: 2,
    });

    const byName = new Map(
      report.candidates.map((candidate) => [
        candidate.function.qualifiedName,
        candidate,
      ]),
    );

    assert.equal(byName.get("empty_stub")?.exclusionCode, "stub");
    assert.equal(byName.get("placeholder")?.exclusionCode, "stub");
    assert.equal(byName.get("returns_none")?.exclusionCode, "stub");
    assert.equal(byName.get("main")?.exclusionCode, "module-entry-point");
    assert.equal(byName.get("tiny")?.exclusionCode, "too-small");
    assert.equal(byName.get("too_broad")?.exclusionCode, "too-many-parameters");
    assert.equal(byName.get("heavy")?.exclusionCode, "high-dependency");
    assert.equal(byName.get("Base.__init__")?.exclusionCode, "dunder-method");
    assert.equal(byName.get("Base.process")?.exclusionCode, "abstract-method");
    assert.equal(byName.get("setup")?.exclusionCode, "initialization");
    assert.equal(byName.get("client")?.exclusionCode, "framework-managed");
    assert.equal(byName.get("test_base")?.exclusionCode, "test-function");

    for (const candidate of report.candidates) {
      if (!candidate.eligible) {
        assert.ok(candidate.exclusionReason);
      }
    }

    assert.equal(report.eligibleCandidates, 0);
    assert.ok(report.rejectionReasons.length > 0);
  });

  it("rejects oversized implementations", () => {
    const body = Array.from({ length: 20 }, (_, index) => `    value${index} = ${index}`);
    const root = createTempRepository({
      "large.py": `def giant() -> int:\n${body.join("\n")}\n    return value0\n`,
    });

    const report = selectChallenges(analyzeRepository(root), { maxBodySize: 10 });
    const giant = report.candidates.find(
      (candidate) => candidate.function.qualifiedName === "giant",
    );

    assert.ok(giant);
    assert.equal(giant.exclusionCode, "too-large");
  });
});

describe("candidate scoring and ranking", () => {
  it("rewards tested, well-annotated and documented functions", () => {
    const analysis = analyzeRepository(createProject());
    const report = selectChallenges(analysis);
    const byName = new Map(
      report.candidates.map((candidate) => [
        candidate.function.qualifiedName,
        candidate,
      ]),
    );

    const add = byName.get("add");
    const calculate = byName.get("calculate");
    assert.ok(add);
    assert.ok(calculate);

    assert.equal(add.testEvidence, "strong");
    assert.equal(calculate.testEvidence, "none");
    assert.ok(add.score > calculate.score);
    assert.ok(add.score >= 0 && add.score <= 100);
    assert.ok(add.rationale.some((entry) => entry.startsWith("Test evidence")));
    assert.ok(add.rationale.some((entry) => entry.startsWith("Complexity")));
  });

  it("ranks eligible candidates by descending score deterministically", () => {
    const analysis = analyzeRepository(createProject());
    const report = selectChallenges(analysis);

    const scores = report.rankedCandidates.map((candidate) => candidate.score);
    assert.deepEqual(scores, [...scores].sort((left, right) => right - left));
    assert.ok(report.rankedCandidates.every((candidate) => candidate.eligible));
  });
});

describe("challenge selection", () => {
  it("selects a configurable number of candidates", () => {
    const analysis = analyzeRepository(createProject());

    const two = selectChallenges(analysis, { count: 2 });
    assert.equal(two.selectedCandidates.length, 2);

    const one = selectChallenges(analysis, { count: 1 });
    assert.equal(one.selectedCandidates.length, 1);
  });

  it("limits selections per file to avoid correlated challenges", () => {
    const analysis = analyzeRepository(createProject());

    const defaultReport = selectChallenges(analysis, { count: 10 });
    assert.equal(defaultReport.selectedCandidates.length, 5);

    const perFile = new Map<string, number>();
    for (const candidate of defaultReport.selectedCandidates) {
      perFile.set(
        candidate.function.filePath,
        (perFile.get(candidate.function.filePath) ?? 0) + 1,
      );
    }
    assert.ok([...perFile.values()].every((count) => count === 1));

    const relaxed = selectChallenges(analysis, { count: 10, maxPerFile: 2 });
    assert.equal(relaxed.selectedCandidates.length, 6);
  });

  it("never selects the same candidate twice", () => {
    const analysis = analyzeRepository(createProject());
    const report = selectChallenges(analysis, { count: 10, maxPerFile: 3 });
    const keys = report.selectedCandidates.map(
      (candidate) =>
        `${candidate.function.filePath}:${candidate.function.qualifiedName}:${candidate.function.startLine}`,
    );

    assert.equal(new Set(keys).size, keys.length);
    const rankedKeys = new Set(
      report.rankedCandidates.map(
        (candidate) =>
          `${candidate.function.filePath}:${candidate.function.qualifiedName}:${candidate.function.startLine}`,
      ),
    );
    assert.ok(keys.every((key) => rankedKeys.has(key)));
  });

  it("produces reproducible results for identical inputs", () => {
    const analysis = analyzeRepository(createProject());
    const config = { count: 4, maxPerFile: 1 };

    assert.deepEqual(
      selectChallenges(analysis, config),
      selectChallenges(analysis, config),
    );
  });

  it("handles repositories with no eligible candidates", () => {
    const root = createTempRepository({
      "empty.py": `def stub() -> None:\n    pass\n\n\nclass Thing:\n    def __init__(self) -> None:\n        self.value = 1\n`,
    });
    const report = selectChallenges(analyzeRepository(root));

    assert.equal(report.totalCandidates, 2);
    assert.equal(report.eligibleCandidates, 0);
    assert.equal(report.selectedCandidates.length, 0);
    assert.match(report.message, /No eligible candidates/);
    assert.equal(report.rejectionReasons.length, 2);
  });

  it("does not modify the analysed repository", () => {
    const root = createProject();
    const before = snapshot(root);

    selectChallenges(analyzeRepository(root), { count: 3 });

    assert.deepEqual(snapshot(root), before);
  });
});
