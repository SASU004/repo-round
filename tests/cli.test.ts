import { strict as assert } from "assert";
import { spawnSync } from "child_process";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { describe, it } from "node:test";
import { COMMANDS, runCli } from "../src/cli/commands.js";

const cliPath = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "index.js");

function run(args: string[]) {
  return spawnSync(process.execPath, [cliPath, ...args], { encoding: "utf8" });
}

describe("CLI", () => {
  it("prints help with --help and lists every command", () => {
    const result = run(["--help"]);

    assert.equal(result.status, 0);
    assert.match(result.stdout, /Repo Round/);
    for (const command of COMMANDS) {
      assert.match(result.stdout, new RegExp(command.name));
    }
  });

  it("prints the version with --version", () => {
    const result = run(["--version"]);

    assert.equal(result.status, 0);
    assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+$/);
  });

  it("registers every MVP command", () => {
    assert.deepEqual(
      COMMANDS.map((command) => command.name),
      ["start", "sessions", "ui", "chat", "test", "status", "submit", "report", "config"],
    );
  });

  for (const name of ["start", "sessions", "ui", "chat", "test", "status", "submit", "report", "config"]) {
    it(`shows ${name} command help`, () => {
      const result = run([name, "--help"]);

      assert.equal(result.status, 0);
      assert.match(result.stdout, new RegExp(`repo-round ${name}`));
    });
  }

  it("rejects an unknown command", () => {
    const result = run(["bogus"]);

    assert.equal(result.status, 1);
    assert.match(result.stdout, /Unknown command: bogus/);
  });

  it("exposes runCli for direct invocation", () => {
    let output = "";
    const code = runCli(["--help"], (text) => {
      output += text;
    });

    assert.equal(code, 0);
    assert.match(output, /Repo Round/);
  });
});
