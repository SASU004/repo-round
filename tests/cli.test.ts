import { strict as assert } from "assert";
import { spawnSync } from "child_process";
import { join } from "path";
import { describe, it } from "node:test";
import { COMMANDS, runCli } from "../src/cli/commands";

const cliPath = join(__dirname, "..", "src", "index.js");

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

  it("registers the four MVP commands", () => {
    assert.deepEqual(
      COMMANDS.map((command) => command.name),
      ["start", "test", "status", "submit"],
    );
  });

  for (const name of ["start", "test", "status", "submit"]) {
    it(`runs the ${name} placeholder`, () => {
      const result = run([name]);

      assert.equal(result.status, 0);
      assert.match(result.stdout, new RegExp(`Repo Round — ${name}`));
      assert.match(result.stdout, /Not implemented yet/);
    });
  }

  it("rejects an unknown command", () => {
    const result = run(["bogus"]);

    assert.equal(result.status, 1);
    assert.match(result.stdout, /Unknown command: bogus/);
  });

  it("exposes runCli for direct invocation", () => {
    let output = "";
    const code = runCli(["status"], (text) => {
      output += text;
    });

    assert.equal(code, 0);
    assert.match(output, /Repo Round — status/);
  });
});
