import { strict as assert } from "assert";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { dirname, join, relative } from "path";
import { after, describe, it } from "node:test";
import { runCli } from "../src/cli/commands.js";
import { readSession } from "../src/session/index.js";

const temporaryDirectories: string[] = [];
const START = "2026-03-04T10:00:00.000Z";

interface Project {
  root: string;
  parent: string;
  sessionDirectory: string;
}

function createProject(files: Record<string, string>): Project {
  const parent = mkdtempSync(join(tmpdir(), "repo-round-session-test-"));
  temporaryDirectories.push(parent);
  const root = join(parent, "repo");
  mkdirSync(root, { recursive: true });
  for (const [relativePath, content] of Object.entries(files)) {
    const absolute = join(root, ...relativePath.split("/"));
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content, "utf8");
  }
  return {
    root,
    parent,
    sessionDirectory: join(parent, "repo-round-session"),
  };
}

function allFiles(root: string): string[] {
  const result: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolute);
      } else if (entry.isFile()) {
        result.push(relative(root, absolute).replace(/\\/g, "/"));
      }
    }
  };
  walk(root);
  return result.sort();
}

function snapshot(root: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const file of allFiles(root)) {
    result[file] = readFileSync(join(root, ...file.split("/"))).toString("base64");
  }
  return result;
}

function invoke(
  args: string[],
  cwd: string,
  now: string = START,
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

function project(files: Record<string, string> = baseFiles()): Project {
  return createProject(files);
}

function baseFiles(): Record<string, string> {
  return {
    "src/__init__.py": "",
    "src/calc.py": `"""Calculations."""


def add(a: int, b: int) -> int:
    """Add two integers."""
    total = a + b
    return total
`,
    "tests/__init__.py": "",
    "tests/test_workspace.py": `from pathlib import Path
import unittest


class TestWorkspace(unittest.TestCase):
    def test_cwd(self) -> None:
        Path("cwd-marker.txt").write_text("candidate", encoding="utf-8")
        self.assertTrue(Path("src/calc.py").exists())
`,
  };
}

function read<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

describe("assessment sessions", () => {
  after(() => {
    for (const directory of temporaryDirectories) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("starts a default 60-minute session and runs tests in the candidate workspace", () => {
    const fixture = project();
    const before = snapshot(fixture.root);

    const started = invoke(["start"], fixture.root);
    assert.equal(started.code, 0, started.output);
    assert.match(started.output, /Assessment started/);
    assert.match(started.output, /Duration: 60 minute/);
    assert.match(started.output, /Remaining: 1h 00m 00s/);

    const session = readSession(fixture.sessionDirectory);
    assert.equal(session.state, "running");
    assert.equal(session.durationMinutes, 60);
    assert.equal(session.startedAt, START);
    assert.equal(
      session.deadline,
      new Date(Date.parse(START) + 60 * 60_000).toISOString(),
    );
    assert.equal(session.challengeCount, 1);
    assert.equal(session.testing.framework, "unittest");
    assert.equal(session.testing.available, true);
    assert.equal(session.testing.generatedTests, 0);
    assert.ok(existsSync(join(fixture.sessionDirectory, "assessment-manifest.json")));
    assert.ok(existsSync(join(fixture.sessionDirectory, "candidate-workspace")));

    const tested = invoke(["test"], fixture.root, "2026-03-04T10:05:00.000Z");
    assert.equal(tested.code, 0, tested.output);
    assert.match(tested.output, /Result: passed/);
    assert.match(tested.output, /Framework: unittest/);
    assert.ok(
      existsSync(join(fixture.sessionDirectory, "candidate-workspace", "cwd-marker.txt")),
    );
    assert.ok(!existsSync(join(fixture.root, "cwd-marker.txt")));

    const status = invoke(["status"], fixture.root, "2026-03-04T10:05:00.000Z");
    assert.equal(status.code, 0, status.output);
    assert.match(status.output, /Remaining: 55m 00s/);
    assert.match(status.output, /Tests: available \(unittest\)/);

    assert.deepEqual(snapshot(fixture.root), before);
  });

  it("supports a custom duration, persists remaining time and expires the session", () => {
    const fixture = project();
    const started = invoke(["start", "--duration=15"], fixture.root);
    assert.equal(started.code, 0, started.output);
    assert.match(started.output, /Duration: 15 minute/);
    assert.match(started.output, /Remaining: 15m 00s/);

    const persisted = readSession(fixture.sessionDirectory);
    assert.equal(persisted.durationMinutes, 15);

    const halfway = invoke(["status"], fixture.root, "2026-03-04T10:10:00.000Z");
    assert.equal(halfway.code, 0, halfway.output);
    assert.match(halfway.output, /Remaining: 5m 00s/);
    assert.equal(readSession(fixture.sessionDirectory).state, "running");

    const expired = invoke(["status"], fixture.root, "2026-03-04T10:16:00.000Z");
    assert.equal(expired.code, 0, expired.output);
    assert.match(expired.output, /State: Expired/);
    assert.match(expired.output, /Remaining: expired/);

    const session = readSession(fixture.sessionDirectory);
    assert.equal(session.state, "expired");
    assert.equal(session.expiredAt, persisted.deadline);
    assert.equal(
      readdirSync(fixture.sessionDirectory).some((name) => name.endsWith(".tmp")),
      false,
    );

    const testRun = invoke(["test"], fixture.root, "2026-03-04T10:16:30.000Z");
    assert.equal(testRun.code, 1);
    assert.match(testRun.output, /time limit has passed/);
  });

  it("supports a 5-minute duration with the correct remaining time", () => {
    const fixture = project();
    const started = invoke(["start", "--duration", "5"], fixture.root);
    assert.equal(started.code, 0, started.output);
    assert.match(started.output, /Duration: 5 minute/);
    assert.match(started.output, /Remaining: 5m 00s/);

    const session = readSession(fixture.sessionDirectory);
    assert.equal(session.durationMinutes, 5);
    assert.equal(
      session.deadline,
      new Date(Date.parse(START) + 5 * 60_000).toISOString(),
    );

    const later = invoke(["status"], fixture.root, "2026-03-04T10:02:00.000Z");
    assert.equal(later.code, 0, later.output);
    assert.match(later.output, /Remaining: 3m 00s/);
  });

  it("refuses duplicate starts without overwriting the existing session", () => {
    const fixture = project();
    assert.equal(invoke(["start"], fixture.root).code, 0);
    const before = readFileSync(join(fixture.sessionDirectory, "session.json"), "utf8");

    const duplicate = invoke(["start"], fixture.root, "2026-03-04T10:01:00.000Z");
    assert.equal(duplicate.code, 1);
    assert.match(duplicate.output, /already exists/i);
    assert.match(duplicate.output, /will not overwrite/i);
    assert.equal(
      readFileSync(join(fixture.sessionDirectory, "session.json"), "utf8"),
      before,
    );
  });

  it("submits once, reports repeated submission and records late submissions safely", () => {
    const fixture = project();
    assert.equal(invoke(["start"], fixture.root).code, 0);

    const submitted = invoke(["submit"], fixture.root, "2026-03-04T10:05:00.000Z");
    assert.equal(submitted.code, 0, submitted.output);
    assert.match(submitted.output, /submitted/);
    const session = readSession(fixture.sessionDirectory);
    assert.equal(session.state, "submitted");
    assert.equal(session.submittedAt, "2026-03-04T10:05:00.000Z");
    assert.equal(session.lateSubmission, false);

    const repeated = invoke(["submit"], fixture.root, "2026-03-04T10:06:00.000Z");
    assert.equal(repeated.code, 0, repeated.output);
    assert.match(repeated.output, /already submitted/);
    assert.equal(readSession(fixture.sessionDirectory).submittedAt, session.submittedAt);

    const lateProject = project();
    assert.equal(invoke(["start"], lateProject.root).code, 0);
    const late = invoke(["submit"], lateProject.root, "2026-03-04T11:01:00.000Z");
    assert.equal(late.code, 1, late.output);
    assert.match(late.output, /late submission/i);
    const lateSession = readSession(lateProject.sessionDirectory);
    assert.equal(lateSession.state, "expired");
    assert.equal(lateSession.lateSubmission, true);
    assert.equal(lateSession.submittedAt, "2026-03-04T11:01:00.000Z");

    const repeatedLate = invoke(["submit"], lateProject.root, "2026-03-04T11:02:00.000Z");
    assert.equal(repeatedLate.code, 1, repeatedLate.output);
    assert.match(repeatedLate.output, /remains expired/);
    assert.equal(
      readSession(lateProject.sessionDirectory).submittedAt,
      "2026-03-04T11:01:00.000Z",
    );
  });

  it("reports corrupted session metadata without overwriting it", () => {
    const fixture = project();
    assert.equal(invoke(["start"], fixture.root).code, 0);
    const sessionPath = join(fixture.sessionDirectory, "session.json");
    writeFileSync(sessionPath, "{not valid json", "utf8");

    const status = invoke(["status"], fixture.root);
    assert.equal(status.code, 1);
    assert.match(status.output, /invalid|corrupt/i);

    const start = invoke(["start"], fixture.root);
    assert.equal(start.code, 1);
    assert.match(start.output, /already exists|metadata/i);
    assert.equal(readFileSync(sessionPath, "utf8"), "{not valid json");
  });

  it("does not publish a session when preparation is interrupted", () => {
    const fixture = project({
      "src/__init__.py": "",
      "src/calc.py": `"""Inline body."""


def add(a: int, b: int) -> int:
    total = a + b; return total
`,
      "tests/__init__.py": "",
      "tests/test_workspace.py": `import unittest


class TestWorkspace(unittest.TestCase):
    def test_marker(self) -> None:
        self.assertTrue(True)
`,
    });
    const before = snapshot(fixture.root);

    const started = invoke(["start"], fixture.root);
    assert.equal(started.code, 1, started.output);
    assert.match(started.output, /could not be started|preparation failed/i);
    assert.ok(!existsSync(fixture.sessionDirectory));
    assert.deepEqual(snapshot(fixture.root), before);
  });

  it("reports a missing candidate workspace and refuses unsafe session paths", () => {
    const fixture = project();
    assert.equal(invoke(["start"], fixture.root).code, 0);
    const candidate = join(fixture.sessionDirectory, "candidate-workspace");
    renameSync(candidate, `${candidate}-moved`);

    const status = invoke(["status"], fixture.root);
    assert.equal(status.code, 0, status.output);
    assert.match(status.output, /candidate workspace is missing/);
    assert.match(status.output, /Tests: unavailable/);

    const testRun = invoke(["test"], fixture.root);
    assert.equal(testRun.code, 1);
    assert.match(testRun.output, /candidate workspace is missing/);

    const sessionPath = join(fixture.sessionDirectory, "session.json");
    const session = read<Record<string, unknown>>(sessionPath);
    session.candidateWorkspace = "../repo";
    writeFileSync(sessionPath, `${JSON.stringify(session, null, 2)}\n`, "utf8");

    const unsafe = invoke(["test"], fixture.root);
    assert.equal(unsafe.code, 1);
    assert.match(unsafe.output, /candidate workspace path|metadata/i);
    assert.ok(!existsSync(join(fixture.root, "cwd-marker.txt")));
  });

  it("rejects invalid CLI options before touching a session", () => {
    const fixture = project();
    const duration = invoke(["start", "--duration", "0"], fixture.root);
    assert.equal(duration.code, 1);
    assert.match(duration.output, /positive whole number/);
    assert.ok(!existsSync(fixture.sessionDirectory));

    const timeout = invoke(["test", "--timeout", "nope"], fixture.root);
    assert.equal(timeout.code, 1);
    assert.match(timeout.output, /positive whole number/);

    const negative = invoke(["start", "--duration", "-5"], fixture.root);
    assert.equal(negative.code, 1, negative.output);
    assert.match(negative.output, /requires a value|positive whole number/);

    for (const value of ["1.5", "abc"]) {
      const invalid = invoke(["start", "--duration", value], fixture.root);
      assert.equal(invalid.code, 1, invalid.output);
      assert.match(invalid.output, /positive whole number/);
    }

    const missing = invoke(["start", "--duration"], fixture.root);
    assert.equal(missing.code, 1, missing.output);
    assert.match(missing.output, /requires a value/);

    assert.ok(!existsSync(fixture.sessionDirectory));
  });
});
