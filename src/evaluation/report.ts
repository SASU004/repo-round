import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "fs";
import { homedir } from "os";
import { join } from "path";
import {
  ChallengeEvaluation,
  EvaluationError,
  EvaluationReport,
  ReportLocation,
  TestCategoryStats,
} from "./types.js";

export const REPORT_JSON_FILENAME = "report.json";
export const REPORT_MARKDOWN_FILENAME = "report.md";

export interface EvaluationReportPaths {
  resultsDirectory: string;
  jsonPath: string;
  markdownPath: string;
}

export function evaluationReportPaths(
  sessionDirectory: string,
): EvaluationReportPaths {
  const resultsDirectory = join(sessionDirectory, "results");
  return {
    resultsDirectory,
    jsonPath: join(resultsDirectory, REPORT_JSON_FILENAME),
    markdownPath: join(resultsDirectory, REPORT_MARKDOWN_FILENAME),
  };
}

function atomicWrite(path: string, content: string, label: string): void {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, content, { encoding: "utf8", mode: 0o600 });
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    const message = error instanceof Error ? error.message : String(error);
    throw new EvaluationError(
      "report-write-failed",
      `Could not write the ${label} report at ${path}: ${message}`,
    );
  }
}

/**
 * Writes both reports without overwriting an existing result set. Reports are
 * written to temporary files and renamed into place.
 */
export function writeEvaluationReports(
  sessionDirectory: string,
  report: EvaluationReport,
): EvaluationReportPaths {
  const paths = evaluationReportPaths(sessionDirectory);
  if (existsSync(paths.jsonPath) || existsSync(paths.markdownPath)) {
    throw new EvaluationError(
      "report-write-failed",
      "A final report already exists for this assessment. Repo Round will not overwrite previous reports.",
    );
  }

  mkdirSync(paths.resultsDirectory, { recursive: true });
  const markdown = renderEvaluationMarkdown(report);
  const json = `${JSON.stringify(report, null, 2)}\n`;

  const jsonTemporary = `${paths.jsonPath}.${process.pid}.tmp`;
  const markdownTemporary = `${paths.markdownPath}.${process.pid}.tmp`;
  try {
    writeFileSync(jsonTemporary, json, { encoding: "utf8", mode: 0o600 });
    writeFileSync(markdownTemporary, markdown, {
      encoding: "utf8",
      mode: 0o600,
    });
    renameSync(jsonTemporary, paths.jsonPath);
    renameSync(markdownTemporary, paths.markdownPath);
  } catch (error) {
    rmSync(jsonTemporary, { force: true });
    rmSync(markdownTemporary, { force: true });
    const message = error instanceof Error ? error.message : String(error);
    throw new EvaluationError(
      "report-write-failed",
      `Could not write the final reports in ${paths.resultsDirectory}: ${message}`,
    );
  }

  return paths;
}

export function readEvaluationReport(
  sessionDirectory: string,
): EvaluationReport | null {
  const { jsonPath } = evaluationReportPaths(sessionDirectory);
  if (!existsSync(jsonPath)) {
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(jsonPath, "utf8")) as unknown;
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      (parsed as { schemaVersion?: unknown }).schemaVersion !== 1
    ) {
      throw new Error("unsupported or malformed report");
    }
    return parsed as EvaluationReport;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new EvaluationError(
      "invalid-metadata",
      `The existing final report at ${jsonPath} is invalid: ${message}`,
    );
  }
}

export function loadReportLocation(
  sessionDirectory: string,
): ReportLocation {
  const paths = evaluationReportPaths(sessionDirectory);
  return {
    sessionDirectory,
    reportJsonPath: paths.jsonPath,
    reportMarkdownPath: paths.markdownPath,
    report: readEvaluationReport(sessionDirectory),
  };
}

function scrubAbsolutePaths(value: string): string {
  const home = homedir();
  let result = value.split(home).join("<home>");
  result = result.replace(/[A-Za-z]:\\[^\s`'")\]]+/g, "<path>");
  result = result.replace(
    /\/(?:Users|home|tmp|var|opt|mnt)\/[^\s`'")\]]+/g,
    "<path>",
  );
  return result;
}

function percent(value: number | null): string {
  return value === null ? "not available" : `${value.toFixed(2)}%`;
}

function statusLabel(status: ChallengeEvaluation["status"]): string {
  switch (status) {
    case "completed":
      return "Completed";
    case "partial":
      return "Partially completed";
    case "failed":
      return "Not passing";
    case "blocked":
      return "Blocked by prerequisite";
    default:
      return "No applicable tests";
  }
}

function categoryLine(
  label: string,
  stats: TestCategoryStats,
): string {
  return `- ${label}: ${stats.passed}/${stats.executed} passed` +
    (stats.available > stats.executed
      ? ` (${stats.available - stats.executed} not executed)`
      : "") +
    (stats.executionErrors > 0 ? `, ${stats.executionErrors} error(s)` : "") +
    (stats.timeouts > 0 ? `, ${stats.timeouts} timeout(s)` : "");
}

export function renderEvaluationMarkdown(report: EvaluationReport): string {
  const lines: string[] = [];
  lines.push(`# Assessment Report — ${scrubAbsolutePaths(report.projectTitle)}`);
  lines.push("");
  lines.push(`**Assessment ID:** \`${report.assessmentId}\``);
  lines.push(`**Overall status:** ${statusLabel(report.overallStatus)}`);
  lines.push(`**Final session state:** ${report.session.finalState}`);
  lines.push(
    `**Overall test success:** ${percent(report.summary.overallSuccessPercentage)}`,
  );
  lines.push(
    `**Challenge completion:** ${percent(report.summary.challengeCompletionPercentage)}`,
  );
  lines.push("");

  lines.push("## Time");
  lines.push("");
  lines.push(`- Started: ${report.session.startedAt ?? "not recorded"}`);
  lines.push(`- Submitted: ${report.session.submittedAt}`);
  lines.push(`- Deadline: ${report.session.deadline ?? "not recorded"}`);
  lines.push(
    `- Configured duration: ${report.session.durationMinutes} minute(s)`,
  );
  lines.push(`- Elapsed time: ${report.time.elapsedMinutes.toFixed(2)} minute(s)`);
  lines.push(`- Expired before submission: ${report.time.expired ? "yes" : "no"}`);
  lines.push("");

  lines.push("## Summary");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("|---|---|");
  lines.push(`| Challenges | ${report.summary.totalChallenges} |`);
  lines.push(`| Challenges completed | ${report.summary.completedChallenges} |`);
  lines.push(`| Challenges partially completed | ${report.summary.partialChallenges} |`);
  lines.push(`| Challenges without tests | ${report.summary.challengesWithoutTests} |`);
  lines.push(`| Challenges blocked by prerequisites | ${report.summary.blockedChallenges} |`);
  lines.push(`| Tests counted | ${report.summary.totalTests} |`);
  lines.push(`| Tests passed | ${report.summary.passedTests} |`);
  lines.push(`| Tests failed | ${report.summary.failedTests} |`);
  lines.push(`| Execution errors | ${report.summary.executionErrors} |`);
  lines.push(`| Timeouts | ${report.summary.timeouts} |`);
  lines.push(`| Tests skipped | ${report.summary.skippedTests} |`);
  lines.push("");
  lines.push(
    "Scoring uses equal weight per executable test. Errors and timeouts are unsuccessful. " +
      "This report measures test outcomes only, not subjective code quality.",
  );
  lines.push("");
  if (report.plan) {
    lines.push("## Assessment plan");
    lines.push("");
    lines.push(`- Difficulty: ${report.plan.difficulty}`);
    lines.push(
      `- Budget: ${report.plan.budget.appliedMinutes} minute(s) (${
        report.plan.budget.cappedBy === "override"
          ? "explicit duration override"
          : "derived from difficulty"
      })`,
    );
    lines.push(`- Plan ID: \`${report.plan.planId}\``);
    lines.push("");
    lines.push("| Challenge | File | Prerequisites | Edit budget |");
    lines.push("|---|---|---|---|");
    for (const challenge of report.plan.challenges) {
      lines.push(
        `| \`${challenge.title}\` | \`${challenge.filePath}\` | ${
          challenge.prerequisites.length > 0
            ? challenge.prerequisites.map((id) => `\`${id}\``).join(", ")
            : "none"
        } | ${challenge.editBudget.maxChangedStatements} statement(s), ${challenge.editBudget.maxFiles} file(s) |`,
      );
    }
    lines.push("");
  }

  lines.push("## Challenges");
  lines.push("");
  lines.push("| Challenge | File | Status | Passed | Failed | Success |");
  lines.push("|---|---|---|---|---|---|");
  for (const challenge of report.challenges) {
    lines.push(
      `| \`${challenge.qualifiedName}\` | \`${challenge.filePath}\` | ${statusLabel(
        challenge.status,
      )} | ${challenge.passedTests} | ${challenge.failedTests} | ${percent(
        challenge.successPercentage,
      )} |`,
    );
  }
  lines.push("");

  for (const challenge of report.challenges) {
    lines.push(`### ${challenge.qualifiedName}`);
    lines.push("");
    lines.push(`- **File:** \`${challenge.filePath}\``);
    lines.push(`- **Status:** ${statusLabel(challenge.status)}`);
    lines.push(`- **Tests counted:** ${challenge.totalTests}`);
    lines.push(`- **Passed:** ${challenge.passedTests}`);
    lines.push(`- **Failed:** ${challenge.failedTests}`);
    lines.push(`- **Execution errors:** ${challenge.executionErrors}`);
    lines.push(`- **Timeouts:** ${challenge.timeouts}`);
    lines.push(`- **Success:** ${percent(challenge.successPercentage)}`);
    lines.push("");
    lines.push(categoryLine("Existing project tests", challenge.testBreakdown.existing));
    lines.push(
      categoryLine(
        "Private assessment tests",
        challenge.testBreakdown.privateAssessment,
      ),
    );
    if (challenge.testBreakdown.candidateVisibleGenerated.available > 0) {
      lines.push(
        categoryLine(
          "Candidate-visible generated tests (not counted separately)",
          challenge.testBreakdown.candidateVisibleGenerated,
        ),
      );
    }
    if (challenge.notes.length > 0) {
      lines.push("");
      for (const note of challenge.notes) {
        lines.push(`> ${scrubAbsolutePaths(note)}`);
      }
    }
    lines.push("");
  }

  if (report.executionErrors.length > 0) {
    lines.push("## Execution errors");
    lines.push("");
    for (const error of report.executionErrors) {
      lines.push(
        `- ${error.challengeId ? `\`${error.challengeId}\`: ` : ""}${scrubAbsolutePaths(
          error.message,
        )}`,
      );
    }
    lines.push("");
  }

  if (report.limitations.length > 0) {
    lines.push("## Limitations");
    lines.push("");
    for (const limitation of report.limitations) {
      lines.push(`- ${scrubAbsolutePaths(limitation)}`);
    }
    lines.push("");
  }

  lines.push("---");
  lines.push("");
  lines.push(
    "This is a local practice assessment. Results are based on available test outcomes and are not a tamper-proof or subjective evaluation.",
  );
  return `${lines.join("\n")}\n`;
}

export function formatEvaluationSummary(
  report: EvaluationReport,
  paths: EvaluationReportPaths,
): string {
  const lines = [
    "Repo Round — Assessment report",
    "",
    `Assessment: ${report.assessmentId}`,
    `Status: ${statusLabel(report.overallStatus)}`,
    `Final state: ${report.session.finalState}`,
    `Tests: ${report.summary.passedTests}/${report.summary.totalTests} passed (${percent(
      report.summary.overallSuccessPercentage,
    )})`,
    `Challenges: ${report.summary.completedChallenges}/${report.summary.totalChallenges} completed (${percent(
      report.summary.challengeCompletionPercentage,
    )})`,
    `Elapsed: ${report.time.elapsedMinutes.toFixed(2)} minute(s)${
      report.time.expired ? " (expired)" : ""
    }`,
    `JSON report: ${paths.jsonPath}`,
    `Markdown report: ${paths.markdownPath}`,
  ];
  return `${lines.join("\n")}\n`;
}
