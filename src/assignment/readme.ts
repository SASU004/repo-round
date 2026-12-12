import { homedir } from "os";
import { RepositoryAnalysis } from "../analysis/index.js";
import {
  ChallengeDescription,
  TestingMetadata,
} from "./types.js";

export interface RenderAssignmentInput {
  analysis: RepositoryAnalysis;
  workspace: string;
  title: string;
  descriptions: ChallengeDescription[];
  testing: TestingMetadata;
  documentationFiles: string[];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sanitizeText(text: string, paths: string[]): string {
  let result = text.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

  for (const path of paths) {
    if (!path) {
      continue;
    }
    for (const variant of new Set([path, path.replace(/\\/g, "/")])) {
      result = result.replace(
        new RegExp(escapeRegExp(variant), "gi"),
        "<project-path>",
      );
    }
  }

  result = result.replace(/[A-Za-z]:[\\/][^\s`"')\]]+/g, "<path>");
  result = result.replace(
    /\/(?:Users|home|tmp|var|opt|mnt)\/[^\s`"')\]]+/g,
    "<path>",
  );

  return result;
}

function inlineCode(value: string): string {
  const clean = value.replace(/`/g, "'").replace(/\r?\n/g, " ");
  return `\`${clean}\``;
}

function blockquote(value: string): string {
  return value
    .split("\n")
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");
}

function frameworkLabel(framework: TestingMetadata["framework"]): string {
  switch (framework) {
    case "pytest":
      return "Pytest";
    case "unittest":
      return "unittest";
    case "django":
      return "Django test runner";
    default:
      return "Not detected";
  }
}

function tableCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function assessmentTitle(title: string): string {
  return /coding assessment$/i.test(title)
    ? title
    : `${title} — Coding Assessment`;
}

/**
 * Renders untrusted AI text as a single Markdown-safe line. Raw HTML and
 * Markdown table delimiters are neutralised so generated content cannot alter
 * the deterministic README structure.
 */
function markdownInline(
  value: string,
  sanitize: (value: string) => string,
): string {
  return sanitize(value)
    .replace(/\r?\n/g, " ")
    .replace(/`/g, "'")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\|/g, "\\|")
    .trim();
}

function aiOverviewSection(
  description: ChallengeDescription,
  sanitize: (value: string) => string,
): string[] {
  const ai = description.ai;
  if (!ai) {
    return [];
  }

  const lines: string[] = [
    "**AI-generated challenge overview**",
    "",
    `**Overview:** ${markdownInline(ai.overview, sanitize)}`,
    "",
    `**Problem:** ${markdownInline(ai.problemDescription, sanitize)}`,
    "",
  ];

  const lists: Array<[string, string[]]> = [
    ["Expected behaviour", ai.expectedBehaviour],
    ["Inputs", ai.inputs],
    ["Outputs", ai.outputs],
    ["Constraints", ai.constraints],
    ["Edge cases", ai.edgeCases],
  ];

  for (const [label, values] of lists) {
    if (values.length === 0) {
      continue;
    }
    lines.push(`**${label}**`, "");
    for (const value of values) {
      lines.push(`- ${markdownInline(value, sanitize)}`);
    }
    lines.push("");
  }

  lines.push(
    `**Difficulty:** ${ai.difficulty} · **Complexity:** ${ai.implementationComplexity} · **Suggested time:** ${ai.suggestedDurationMinutes} minutes`,
    "",
    `_${markdownInline(ai.informationNote, sanitize)}_`,
    "",
    "_AI-generated guidance based only on repository evidence. The deterministic requirements below remain authoritative._",
    "",
  );

  return lines;
}

function aiRequirementsSection(
  description: ChallengeDescription,
  sanitize: (value: string) => string,
): string[] {
  const ai = description.ai;
  if (!ai || ai.requirements.length === 0) {
    return [];
  }

  const lines: string[] = [
    "**AI-generated guidance**",
    "",
    "_Verify these suggestions against the repository. The deterministic requirements above remain authoritative._",
    "",
  ];
  for (const requirement of ai.requirements) {
    lines.push(`- ${markdownInline(requirement, sanitize)}`);
  }
  lines.push("");
  return lines;
}

function challengeSection(
  description: ChallengeDescription,
  index: number,
  sanitize: (value: string) => string,
): string[] {
  const lines: string[] = [
    `### ${index + 1}. ${inlineCode(description.qualifiedName)}`,
    "",
    `**File:** ${inlineCode(description.filePath)}  `,
    `**Target:** ${inlineCode(description.qualifiedName)}`,
    "",
    "**Signature**",
    "",
    "```python",
  ];

  for (const decorator of description.decorators) {
    lines.push(`@${sanitize(decorator)}`);
  }
  lines.push(`${sanitize(description.signature)}:`);
  lines.push("```", "");

  lines.push("**Documented behaviour**", "");
  if (description.documentedBehavior) {
    lines.push(blockquote(sanitize(description.documentedBehavior)), "");
  }
  lines.push(`_${sanitize(description.informationNote)}_`, "");

  lines.push(...aiOverviewSection(description, sanitize));

  if (description.classContext) {
    lines.push("**Class context**", "");
    lines.push(blockquote(sanitize(description.classContext)), "");
  }

  lines.push("**Implementation requirements**", "");
  for (const requirement of description.implementationRequirements) {
    lines.push(`- ${sanitize(requirement)}`);
  }
  lines.push("");

  lines.push(...aiRequirementsSection(description, sanitize));

  lines.push("**Related existing tests**", "");
  if (description.relatedTests.length === 0) {
    lines.push(
      "_No related existing tests were identified. This does not mean the challenge is untested._",
      "",
    );
  } else {
    for (const test of description.relatedTests) {
      const reason =
        test.match === "name"
          ? "matched by test name"
          : "references the target in its source";
      lines.push(
        `- ${inlineCode(`${test.filePath}::${test.qualifiedName}`)} — ${reason}. This is a discovery hint, not a coverage guarantee.`,
      );
      if (test.docstring) {
        lines.push(`  - Test description: ${inlineCode(sanitize(test.docstring))}`);
      }
    }
    lines.push("");
  }

  return lines;
}

/**
 * Renders a deterministic candidate-facing assignment README. Only relative
 * project paths and repository-derived metadata are included.
 */
export function renderAssignmentReadme(
  input: RenderAssignmentInput,
): string {
  const rootPaths = [input.analysis.root, input.workspace, homedir()];
  const sanitize = (value: string): string => sanitizeText(value, rootPaths);
  const title = sanitize(assessmentTitle(input.title));
  const filesWithChallenges = new Set(
    input.descriptions.map((description) => description.filePath),
  );
  const testFiles = input.testing.files.length;
  const testCount = input.testing.totalTests;
  const lines: string[] = [];

  lines.push(`# ${title}`, "");
  lines.push("## Overview", "");
  lines.push(
    `This assessment contains **${input.descriptions.length} incomplete implementation${input.descriptions.length === 1 ? "" : "s"}** in a copy of this Python project. Each challenge keeps its original signature and documentation, but the selected function body has been replaced with \`NotImplementedError\`.`,
    "",
  );
  lines.push(
    "Implement the missing bodies without changing the public interfaces. The existing project files and tests are included in this workspace.",
    "",
  );

  lines.push("## At a glance", "");
  lines.push("| Item | Details |");
  lines.push("| --- | --- |");
  lines.push(`| Challenges | ${input.descriptions.length} |`);
  lines.push(`| Files with challenges | ${filesWithChallenges.size} |`);
  lines.push(`| Existing tests | ${testCount} in ${testFiles} test file${testFiles === 1 ? "" : "s"} |`);
  lines.push(`| Test framework | ${frameworkLabel(input.testing.framework)} |`);
  lines.push("");

  lines.push("## Getting started", "");
  lines.push("Run all commands from this workspace directory.", "");

  lines.push("### Dependencies", "");
  if (input.testing.dependencyFiles.length === 0) {
    lines.push(
      "No dependency manifest was detected. Use the project's existing Python environment.",
      "",
    );
  } else {
    lines.push(
      `Detected dependency files: ${input.testing.dependencyFiles.map(inlineCode).join(", ")}.`,
      "",
    );
    if (input.testing.dependencies.length > 0) {
      lines.push("Declared dependencies:", "");
      for (const dependency of input.testing.dependencies) {
        lines.push(`- ${inlineCode(sanitize(dependency))}`);
      }
      lines.push("");
    } else {
      lines.push(
        "No package declarations were detected in the dependency files listed above. Use the project's existing environment.",
        "",
      );
    }

    const requirementsFile = input.testing.dependencyFiles.find(
      (file) => /(^|\/)requirements[^/]*\.txt$/i.test(file),
    );
    if (requirementsFile) {
      lines.push("If this project uses pip, install the declared requirements:", "");
      lines.push("```bash");
      lines.push(`python -m pip install -r ${requirementsFile}`);
      lines.push("```", "");
    }
  }

  lines.push("### Running the existing tests", "");
  if (input.testing.command) {
    lines.push(
      `Detected testing framework: **${frameworkLabel(input.testing.framework)}**.`,
      "",
      "Run the existing tests with:",
      "",
      "```bash",
      input.testing.command,
      "```",
      "",
    );
  } else {
    lines.push(
      "No test runner was detected from the copied project configuration. If the project documentation describes a test command, use that command.",
      "",
    );
  }
  if (testCount === 0) {
    lines.push("No existing test functions were detected in the copied test files.", "");
  } else {
    lines.push(
      "Some existing tests may fail while a challenge is still incomplete. That is expected if the tests exercise a stubbed function.",
      "",
    );
  }

  if (input.documentationFiles.length > 0) {
    lines.push("### Project documentation", "");
    lines.push(
      "The following existing documentation files were copied with the project:",
      "",
    );
    for (const file of input.documentationFiles) {
      lines.push(`- ${inlineCode(file)}`);
    }
    lines.push("");
  }

  lines.push("## Challenges", "");
  input.descriptions.forEach((description, index) => {
    lines.push(...challengeSection(description, index, sanitize));
  });

  lines.push("## Existing test inventory", "");
  lines.push(
    "This inventory is discovery only. It does not claim that every challenge is covered by an existing test.",
    "",
  );
  if (input.testing.files.length === 0) {
    lines.push("_No test files were detected._", "");
  } else {
    lines.push("| Test file | Detected test functions |");
    lines.push("| --- | --- |");
    for (const file of input.testing.files) {
      const names =
        file.tests.length === 0
          ? "_None_"
          : file.tests.map((test) => inlineCode(test.qualifiedName)).join(", ");
      lines.push(
        `| ${inlineCode(tableCell(file.filePath))} | ${tableCell(names)} |`,
      );
    }
    lines.push("");
  }

  lines.push("## Completing the assessment", "");
  lines.push(
    "1. Implement every challenge listed above, keeping the existing interfaces intact.",
    "2. Run the existing tests and use their feedback to check your implementation.",
    "3. Save all changes inside this workspace.",
    "4. When you are ready to finish, use the assessment's submission step (for the CLI, run `repo-round submit` when available). If no submission command is available, notify the person who started the assessment.",
    "",
    "Do not modify files outside this workspace. Do not edit existing tests to make them pass.",
    "",
    "---",
    "",
    "_Generated by Repo Round from repository metadata._",
    "",
  );

  return lines.join("\n");
}
