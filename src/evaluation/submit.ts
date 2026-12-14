import { existsSync } from "fs";
import {
  resolveSessionDirectory,
  loadSession,
  submitAssessment,
} from "../session/index.js";
import { EvaluateSessionInput, EvaluationError, ReportLocation } from "./types.js";
import { evaluateSession } from "./evaluate.js";
import {
  evaluationReportPaths,
  formatEvaluationSummary,
  loadReportLocation,
  writeEvaluationReports,
} from "./report.js";

export interface SubmitWithEvaluationOptions {
  timeoutMs?: number;
  pythonPath?: string;
  now?: () => Date;
}

export interface SubmitWithEvaluationResult {
  sessionDirectory: string;
  session: import("../session/index.js").AssessmentSession;
  outcome: import("../session/index.js").SubmitOutcome;
  evaluation: import("./types.js").EvaluationReport;
  reportJsonPath: string;
  reportMarkdownPath: string;
  reportCreated: boolean;
}

/**
 * Finalizes the session and evaluates it. Repeated submissions reuse existing
 * reports; a missing report is generated without overwriting an existing one.
 */
export function submitAndEvaluate(
  cwd: string,
  options: SubmitWithEvaluationOptions = {},
): SubmitWithEvaluationResult {
  const now = options.now ?? (() => new Date());
  const submission = submitAssessment(cwd, now());
  const sessionDirectory = submission.sessionDirectory;
  const paths = evaluationReportPaths(sessionDirectory);

  if (
    submission.outcome === "already-submitted" ||
    ((submission.outcome === "expired" ||
      submission.outcome === "late-submission-recorded") &&
      submission.session.submittedAt !== null)
  ) {
    const existing = loadReportLocation(sessionDirectory);
    const jsonExists = existsSync(paths.jsonPath);
    const markdownExists = existsSync(paths.markdownPath);
    if (existing.report && jsonExists && markdownExists) {
      return {
        sessionDirectory,
        session: submission.session,
        outcome: submission.outcome,
        evaluation: existing.report,
        reportJsonPath: paths.jsonPath,
        reportMarkdownPath: paths.markdownPath,
        reportCreated: false,
      };
    }
    if (jsonExists || markdownExists) {
      throw new EvaluationError(
        "report-write-failed",
        `The assessment was already submitted, but its report files are incomplete in ${paths.resultsDirectory}. ` +
          "Move the partial report aside to regenerate it; existing files will not be overwritten.",
      );
    }
  }

  let evaluation;
  try {
    evaluation = evaluateSession({
      sessionDirectory,
      session: submission.session,
      submissionAt: submission.session.submittedAt ?? now().toISOString(),
      timeoutMs: options.timeoutMs,
      pythonPath: options.pythonPath,
      now,
    });
    const written = writeEvaluationReports(sessionDirectory, evaluation);
    return {
      sessionDirectory,
      session: submission.session,
      outcome: submission.outcome,
      evaluation,
      reportJsonPath: written.jsonPath,
      reportMarkdownPath: written.markdownPath,
      reportCreated: true,
    };
  } catch (error) {
    if (error instanceof EvaluationError) {
      throw new EvaluationError(
        error.code,
        `Submission was recorded, but evaluation failed: ${error.message}`,
        error,
      );
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new EvaluationError(
      "evaluation-failed",
      `Submission was recorded, but evaluation failed: ${message}`,
      error,
    );
  }
}

export function locateReport(cwd: string, now: Date = new Date()): ReportLocation {
  const sessionDirectory = resolveSessionDirectory(cwd);
  if (!sessionDirectory) {
    throw new EvaluationError(
      "report-not-found",
      "No assessment session was found. Run `repo-round start` inside a Python project first.",
    );
  }
  loadSession(sessionDirectory, now);
  return loadReportLocation(sessionDirectory);
}

export function formatReportLocation(location: ReportLocation): string {
  const lines = [
    "Repo Round — Assessment report",
    "",
    `Session directory: ${location.sessionDirectory}`,
    `JSON report: ${location.reportJsonPath}`,
    `Markdown report: ${location.reportMarkdownPath}`,
  ];
  if (location.report) {
    lines.push("");
    lines.push(
      formatEvaluationSummary(location.report, {
        resultsDirectory: "",
        jsonPath: location.reportJsonPath,
        markdownPath: location.reportMarkdownPath,
      }).trim(),
    );
  } else {
    lines.push("");
    lines.push(
      "No final report has been generated yet. Submit the assessment to create it.",
    );
  }
  return `${lines.join("\n")}\n`;
}

export function reportLocationExitCode(location: ReportLocation): number {
  return location.report ? 0 : 1;
}

export type { EvaluateSessionInput };
