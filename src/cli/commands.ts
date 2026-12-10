import { readFileSync } from "fs";
import { join } from "path";

export interface Command {
  name: string;
  description: string;
  summary: string;
}

export const COMMANDS: Command[] = [
  {
    name: "start",
    description: "Analyse the current project and start an assessment",
    summary:
      "This command will analyse the current repository, generate an isolated\n" +
      "assessment workspace and start the timer.",
  },
  {
    name: "test",
    description: "Run assessment tests against candidate code",
    summary:
      "This command will run the assessment tests against your candidate\n" +
      "workspace and show the results.",
  },
  {
    name: "status",
    description: "Show session state and remaining time",
    summary:
      "This command will show the current session state and remaining time.",
  },
  {
    name: "submit",
    description: "End the assessment and generate a report",
    summary:
      "This command will end the assessment, evaluate the candidate workspace\n" +
      "and write a report.",
  },
];

export function getVersion(): string {
  try {
    const pkgPath = join(__dirname, "..", "..", "..", "package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string };
    return pkg.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export function helpText(version: string): string {
  const commandLines = COMMANDS.map(
    (command) => `  ${command.name.padEnd(8)} ${command.description}`,
  ).join("\n");

  return [
    "Repo Round — AI-assisted coding assessments",
    "",
    `Version: ${version}`,
    "",
    "Usage:",
    "  repo-round <command> [options]",
    "",
    "Commands:",
    commandLines,
    "",
    "Options:",
    "  -h, --help       Show this help",
    "  -v, --version    Show the version",
    "",
  ].join("\n");
}

function placeholder(command: Command): string {
  return [
    `Repo Round — ${command.name}`,
    "",
    "Not implemented yet.",
    command.summary,
    "",
    "Nothing was changed.",
    "",
  ].join("\n");
}

export function runCli(argv: string[], write: (text: string) => void = (text) => process.stdout.write(text)): number {
  const version = getVersion();
  const [first] = argv;

  if (!first || first === "-h" || first === "--help") {
    write(helpText(version));
    return 0;
  }

  if (first === "-v" || first === "--version") {
    write(`${version}\n`);
    return 0;
  }

  const command = COMMANDS.find((candidate) => candidate.name === first);

  if (!command) {
    write(`Unknown command: ${first}\n\n`);
    write(helpText(version));
    return 1;
  }

  write(placeholder(command));
  return 0;
}
