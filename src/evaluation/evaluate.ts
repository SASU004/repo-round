import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { AssessmentManifest } from "../generation/index.js";
import { sessionPaths } from "../session/storage.js";
import { AssessmentSession } from "../session/types.js";
import { TestGenerationReport, TestRecord } from "../testprep/index.js";
import { executeTests } from "./execute.js";
import {
  ChallengeCompletionStatus,
  ChallengeEvaluation,
  ChallengeTestBreakdown,
  EvaluateSessionInput,
  EvaluationCore,
  EvaluationError,
  EvaluationExecutionError,
  EvaluationReport,
  EvaluationSummary,
  IndividualTestStatus,
  ScoringBreakdown,
  TestCategoryStats,
  TimeMetrics,
} from "./types.js";

function emptyStats(): TestCategoryStats {
  return {
    available: 0,
    executed: 0,
    passed: 0,
    failed: 0,
    executionErrors: 0,
    timeouts: 0,
    skipped: 0,
  };
}

function addStatus(stats: TestCategoryStats, status: IndividualTestStatus): void {
  if (status !== "skipped") {
    stats.executed += 1;
  }
  switch (status) {
    case "passed":
      stats.passed += 1;
      break;
    case "failed":
      stats.failed += 1;
      break;
    case "error":
      stats.executionErrors += 1;
      break;
    case "timeout":
      stats.timeouts += 1;
      break;
    case "skipped":
      stats.skipped += 1;
      break;
  }
}

function percentage(value: number, total: number): number | null {
  if (total <= 0) {
    return null;
  }
  return Math.round((value / total) * 10000) / 100;
}

function completionStatus(
  total: number,
  passed: number,
): ChallengeCompletionStatus {
  if (total === 0) {
    return "no-tests";
  }
  if (passed === total) {
    return "completed";
  }
  if (passed === 0) {
    return "failed";
  }
  return "partial";
}

function readManifest(sessionDirectory: string): AssessmentManifest {
  const path = join(sessionDirectory, "assessment-manifest.json");
  if (!existsSync(path)) {
    throw new EvaluationError(
      "invalid-metadata",
      `The assessment manifest is missing at ${path}. The session may be incomplete.`,
    );
  }
  try {
    return JSON.parse(readFileSync(path, "utf8")) as AssessmentManifest;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new EvaluationError(
      "invalid-metadata",
      `The assessment manifest is invalid: ${message}`,
    );
  }
}

function readTestReport(
  sessionDirectory: string,
  manifest: AssessmentManifest,
): { report: TestGenerationReport | null; path: string; limitation: string | null } {
  const path = join(sessionDirectory, "results", "test-generation-report.json");
  if (!existsSync(path)) {
    return {
      report: null,
      path,
      limitation:
        "The prepared test report is missing; only tests that can be reconstructed from the manifest were evaluated.",
    };
  }
  try {
    const report = JSON.parse(readFileSync(path, "utf8")) as TestGenerationReport;
    if (!Array.isArray(report.tests)) {
      throw new Error("tests is not an array");
    }
    if (report.assessmentId !== manifest.assessmentId) {
      throw new Error("assessment IDs do not match");
    }
    return { report, path, limitation: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      report: null,
      path,
      limitation: `The prepared test report could not be read (${message}); test counts may be incomplete.`,
    };
  }
}

function generatedCaseRecords(records: TestRecord[]): Map<string, TestRecord[]> {
  const byFile = new Map<string, TestRecord[]>();
  for (const record of records) {
    if (
      record.source !== "generated" ||
      record.challengeId === null ||
      record.privateTestFile === null ||
      record.testName === null
    ) {
      continue;
    }
    const list = byFile.get(record.privateTestFile) ?? [];
    list.push(record);
    byFile.set(record.privateTestFile, list);
  }
  return byFile;
}

function generatedCaseNumber(record: TestRecord): number {
  const match = /:(\d+)$/.exec(record.testId);
  return match ? Number(match[1]) : 1;
}

function challengeNotes(
  challenge: ChallengeEvaluation,
  candidateFileExists: boolean,
  existingRecords: TestRecord[],
  generatedRecords: TestRecord[],
  generatedExecuted: boolean,
): string[] {
  const notes: string[] = [];
  if (!candidateFileExists) {
    notes.push("The candidate source file is missing from the candidate workspace.");
  }
  if (challenge.totalTests === 0) {
    notes.push(
      "No executable existing or private assessment test was prepared for this challenge.",
    );
  }
  if (existingRecords.length > 0) {
    notes.push(
      "Existing project tests are executed individually when the framework supports it; tests that cannot execute are never counted as passed.",
    );
  }
  if (generatedRecords.length > 0 && !generatedExecuted) {
    notes.push(
      "Private generated tests could not be executed for this challenge; their cases are recorded as execution errors.",
    );
  }
  if (challenge.testBreakdown.candidateVisibleGenerated.available > 0) {
    notes.push(
      "Candidate-visible generated tests are shown for progress but are not counted separately, to avoid double-counting private assessment copies.",
    );
  }
  if (challenge.executionErrors > 0 || challenge.timeouts > 0) {
    notes.push(
      "Execution errors and timeouts are counted as unsuccessful tests, not as passes.",
    );
  }
  return notes;
}

/**
 * Evaluates a submitted session using the prepared test report and persisted
 * session metadata. It never reads or exposes reference implementations.
 */
export function evaluateSession(input: EvaluateSessionInput): EvaluationReport {
  const session = input.session;
  const now = input.now ?? (() => new Date());
  const paths = sessionPaths(input.sessionDirectory, session);
  if (!existsSync(paths.candidateWorkspace)) {
    throw new EvaluationError(
      "missing-workspace",
      `The candidate workspace is missing at ${paths.candidateWorkspace}. Evaluation cannot run.`,
    );
  }

  const manifest = readManifest(input.sessionDirectory);
  if (!Array.isArray(manifest.challenges)) {
    throw new EvaluationError(
      "invalid-metadata",
      "The assessment manifest does not contain a challenge list.",
    );
  }
  const reportRead = readTestReport(input.sessionDirectory, manifest);
  const testReport = reportRead.report;
  const execution = executeTests({
    sessionDirectory: input.sessionDirectory,
    candidateWorkspace: paths.candidateWorkspace,
    manifest,
    testReport,
    timeoutMs: input.timeoutMs,
    pythonPath: input.pythonPath,
  });

  const executionErrors: EvaluationExecutionError[] = [...execution.errors];
  const limitations: string[] = [...execution.limitations];
  if (reportRead.limitation) {
    limitations.push(reportRead.limitation);
  }
  limitations.push(
    "Scores use equal test weighting. They are test-based indicators, not subjective code-quality judgments.",
  );
  limitations.push(
    "Candidate-visible generated tests are listed for progress but are not counted separately from their private assessment copies.",
  );

  const allTests = testReport?.tests ?? [];
  // Plan-driven assessments expose many-to-many challenge↔test attribution in
  // the candidate-safe plan summary. A combination test is linked as
  // `contributing` to the prerequisites it needs, so it is attributed to each
  // linked challenge while still being executed and counted once.
  const linkedChallengesByTest = new Map<string, string[]>();
  for (const link of manifest.plan?.testLinks ?? []) {
    const list = linkedChallengesByTest.get(link.testId) ?? [];
    if (!list.includes(link.challengeId)) {
      list.push(link.challengeId);
    }
    linkedChallengesByTest.set(link.testId, list);
  }
  const directTestIdsByChallenge = new Map<string, Set<string>>();
  for (const link of manifest.plan?.testLinks ?? []) {
    if (link.relation !== "direct") {
      continue;
    }
    const ids = directTestIdsByChallenge.get(link.challengeId) ?? new Set<string>();
    ids.add(link.testId);
    directTestIdsByChallenge.set(link.challengeId, ids);
  }
  const testsByChallenge = new Map<string, TestRecord[]>();
  for (const record of allTests) {
    const ids =
      record.challengeIds && record.challengeIds.length > 0
        ? record.challengeIds
        : linkedChallengesByTest.get(record.testId)?.length
          ? linkedChallengesByTest.get(record.testId)!
          : record.challengeId
            ? [record.challengeId]
            : [];
    for (const challengeId of new Set(ids)) {
      const list = testsByChallenge.get(challengeId) ?? [];
      list.push(record);
      testsByChallenge.set(challengeId, list);
    }
  }

  // A shared test is executed once. Track its outcome by test id so summary
  // totals count unique tests instead of per-challenge attribution.
  const uniqueOutcomes = new Map<string, IndividualTestStatus>();
  const recordOutcome = (testId: string, status: IndividualTestStatus): void => {
    if (!uniqueOutcomes.has(testId)) {
      uniqueOutcomes.set(testId, status);
    }
  };

  const challenges: ChallengeEvaluation[] = manifest.challenges.map((challenge) => {
    const records = testsByChallenge.get(challenge.challengeId) ?? [];
    const existingRecords = records.filter(
      (record) =>
        record.source === "existing" &&
        record.testFile !== null &&
        record.qualifiedName !== null,
    );
    const generatedRecords = records.filter(
      (record) =>
        record.source === "generated" &&
        record.privateTestFile !== null &&
        record.testName !== null,
    );
    const visibleGenerated = records.filter(
      (record) =>
        record.source === "generated" && record.testFile !== null,
    );
    const generatedByFile = generatedCaseRecords(generatedRecords);

    const breakdown: ChallengeTestBreakdown = {
      existing: emptyStats(),
      candidateVisibleGenerated: emptyStats(),
      privateAssessment: emptyStats(),
    };
    breakdown.existing.available = existingRecords.length;
    breakdown.candidateVisibleGenerated.available = visibleGenerated.length;
    breakdown.privateAssessment.available = generatedRecords.length;

    for (const record of existingRecords) {
      const status = execution.existing.get(record.testId)?.status ?? "skipped";
      addStatus(breakdown.existing, status);
      recordOutcome(record.testId, status);
    }

    let generatedExecuted = true;
    for (const [file, fileRecords] of generatedByFile) {
      const fileExecution = execution.generated.get(file);
      if (!fileExecution) {
        generatedExecuted = false;
        for (const record of fileRecords) {
          addStatus(breakdown.privateAssessment, "error");
          recordOutcome(record.testId, "error");
        }
        executionErrors.push({
          challengeId: challenge.challengeId,
          scope: "private-generated",
          message: `No execution result was recorded for private generated test file ${file}.`,
        });
        continue;
      }
      if (fileExecution.message) {
        generatedExecuted = false;
      }
      for (const record of fileRecords) {
        const status =
          fileExecution.outcomes.get(generatedCaseNumber(record)) ?? "error";
        addStatus(breakdown.privateAssessment, status);
        recordOutcome(record.testId, status);
      }
    }

    for (let index = 0; index < visibleGenerated.length; index += 1) {
      addStatus(breakdown.candidateVisibleGenerated, "skipped");
    }

    const totalTests =
      breakdown.existing.available + breakdown.privateAssessment.available;
    const passedTests =
      breakdown.existing.passed + breakdown.privateAssessment.passed;
    const failedTests =
      breakdown.existing.failed + breakdown.privateAssessment.failed;
    const executionErrorsCount =
      breakdown.existing.executionErrors +
      breakdown.privateAssessment.executionErrors;
    const timeouts =
      breakdown.existing.timeouts + breakdown.privateAssessment.timeouts;
    const skippedTests =
      breakdown.existing.skipped + breakdown.privateAssessment.skipped;
    const candidateFile = join(paths.candidateWorkspace, ...challenge.filePath.split("/"));
    const candidateFileExists = existsSync(candidateFile);

    // A challenge is complete when its direct tests pass. Tests that only
    // contribute to this challenge (for example a dependent challenge's
    // combination tests) still shape attribution and unique totals, but they
    // cannot make a prerequisite look incomplete once its own contract holds.
    const directTestIds = directTestIdsByChallenge.get(challenge.challengeId);
    const hasDirectLinks = Boolean(directTestIds && directTestIds.size > 0);
    const directRecords = hasDirectLinks
      ? records.filter((record) => directTestIds!.has(record.testId))
      : records;
    const completionTotal = hasDirectLinks ? directRecords.length : totalTests;
    const completionPassed = hasDirectLinks
      ? directRecords.filter((record) => uniqueOutcomes.get(record.testId) === "passed")
          .length
      : passedTests;

    const challengeEvaluation: ChallengeEvaluation = {
      challengeId: challenge.challengeId,
      filePath: challenge.filePath,
      qualifiedName: challenge.qualifiedName,
      functionName: challenge.functionName,
      parentClass: challenge.parentClass,
      status: completionStatus(completionTotal, completionPassed),
      totalTests,
      passedTests,
      failedTests,
      executionErrors: executionErrorsCount,
      timeouts,
      skippedTests,
      successPercentage: percentage(passedTests, totalTests),
      testBreakdown: breakdown,
      notes: [],
    };
    challengeEvaluation.notes = challengeNotes(
      challengeEvaluation,
      candidateFileExists,
      existingRecords,
      generatedRecords,
      generatedExecuted,
    );
    if (!candidateFileExists) {
      executionErrors.push({
        challengeId: challenge.challengeId,
        scope: "candidate-file",
        message: `Candidate file is missing: ${challenge.filePath}.`,
      });
    }
    return challengeEvaluation;
  });

  // A dependent challenge can only be complete when the prerequisites it builds
  // on are complete. This uses the plan's required edges, so interaction order
  // affects the reported status without changing per-test scoring.
  const prerequisitesByChallenge = new Map<string, string[]>();
  for (const edge of manifest.plan?.dependencies ?? []) {
    if (!edge.required) {
      continue;
    }
    const list = prerequisitesByChallenge.get(edge.fromChallengeId) ?? [];
    list.push(edge.toChallengeId);
    prerequisitesByChallenge.set(edge.fromChallengeId, list);
  }
  const statusByChallenge = new Map(
    challenges.map((item) => [item.challengeId, item.status]),
  );
  for (const challenge of challenges) {
    const prerequisites = prerequisitesByChallenge.get(challenge.challengeId) ?? [];
    const blockedByPrerequisite = prerequisites.some(
      (id) => (statusByChallenge.get(id) ?? "no-tests") !== "completed",
    );
    if (
      blockedByPrerequisite &&
      (challenge.status === "completed" || challenge.status === "partial")
    ) {
      challenge.status = "blocked";
      challenge.notes.push(
        "A required prerequisite challenge is incomplete, so this challenge is not counted as complete.",
      );
    }
  }

  if (manifest.plan) {
    limitations.push(
      "Challenge-level test counts attribute shared tests to every linked challenge; overall totals count each test once.",
    );
  }

  // Shared tests are executed once, so overall totals come from unique outcomes
  // while per-challenge counts remain attribution views.
  const outcomeTotals = {
    total: uniqueOutcomes.size,
    passed: 0,
    failed: 0,
    executionErrors: 0,
    timeouts: 0,
    skipped: 0,
  };
  for (const status of uniqueOutcomes.values()) {
    switch (status) {
      case "passed":
        outcomeTotals.passed += 1;
        break;
      case "failed":
        outcomeTotals.failed += 1;
        break;
      case "error":
        outcomeTotals.executionErrors += 1;
        break;
      case "timeout":
        outcomeTotals.timeouts += 1;
        break;
      case "skipped":
        outcomeTotals.skipped += 1;
        break;
    }
  }

  const totalTests = outcomeTotals.total;
  const passedTests = outcomeTotals.passed;
  const failedTests = outcomeTotals.failed;
  const executionErrorCount = outcomeTotals.executionErrors;
  const timeouts = outcomeTotals.timeouts;
  const skippedTests = outcomeTotals.skipped;
  const challengesWithTests = challenges.filter((item) => item.totalTests > 0).length;
  const completedChallenges = challenges.filter(
    (item) => item.status === "completed",
  ).length;
  const partialChallenges = challenges.filter(
    (item) => item.status === "partial",
  ).length;
  const failedChallenges = challenges.filter(
    (item) => item.status === "failed",
  ).length;
  const challengesWithoutTests = challenges.filter(
    (item) => item.status === "no-tests",
  ).length;
  const blockedChallenges = challenges.filter(
    (item) => item.status === "blocked",
  ).length;

  const summary: EvaluationSummary = {
    totalChallenges: challenges.length,
    challengesWithTests,
    completedChallenges,
    partialChallenges,
    failedChallenges,
    challengesWithoutTests,
    blockedChallenges,
    totalTests,
    passedTests,
    failedTests,
    executionErrors: executionErrorCount,
    timeouts,
    skippedTests,
    overallSuccessPercentage: percentage(passedTests, totalTests),
    challengeCompletionPercentage: percentage(completedChallenges, challenges.length),
  };

  const scoring: ScoringBreakdown = {
    method: "equal-test-weighting",
    weightPerTest: 1,
    totalTests,
    passedTests,
    failedTests,
    executionErrors: executionErrorCount,
    timeouts,
    skippedTests,
    overallSuccessPercentage: summary.overallSuccessPercentage,
    challengesCompleted: completedChallenges,
    totalChallenges: challenges.length,
    challengeCompletionPercentage: summary.challengeCompletionPercentage,
    note: "Each applicable test has equal weight. Execution errors and timeouts are unsuccessful outcomes, not passes.",
  };

  const startedAt = session.startedAt;
  const submittedAt = input.submissionAt || session.submittedAt || now().toISOString();
  const elapsedMs =
    startedAt === null
      ? 0
      : Math.max(0, Date.parse(submittedAt) - Date.parse(startedAt));
  const expired =
    session.state === "expired" ||
    (session.deadline !== null && Date.parse(submittedAt) > Date.parse(session.deadline));
  const time: TimeMetrics = {
    startedAt,
    submittedAt,
    configuredDurationMinutes: session.durationMinutes,
    elapsedMs,
    elapsedMinutes: Math.round((elapsedMs / 60_000) * 100) / 100,
    expired,
    finalState: session.state,
  };

  const overallStatus: ChallengeCompletionStatus =
    totalTests === 0
      ? "no-tests"
      : completedChallenges === challenges.length && challenges.length > 0
        ? "completed"
        : passedTests === 0
          ? "failed"
          : "partial";

  return {
    schemaVersion: 1,
    generatedAt: now().toISOString(),
    assessmentId: manifest.assessmentId,
    projectTitle: manifest.assignment.title,
    overallStatus,
    session: {
      finalState: session.state,
      startedAt,
      submittedAt,
      deadline: session.deadline,
      durationMinutes: session.durationMinutes,
      expired,
    },
    time,
    summary,
    scoring,
    challenges,
    executionErrors,
    limitations,
    testReportAvailable: testReport !== null,
    testFramework: manifest.testing.framework,
    ...(manifest.plan ? { plan: manifest.plan } : {}),
    uniqueTests: {
      totalTests,
      passedTests,
      failedTests,
    },
  };
}

export function evaluateSessionCore(input: EvaluateSessionInput): EvaluationCore {
  const report = evaluateSession(input);
  const manifest = readManifest(input.sessionDirectory);
  return {
    challenges: report.challenges,
    summary: report.summary,
    executionErrors: report.executionErrors,
    limitations: report.limitations,
    manifest,
    testReportAvailable: report.testReportAvailable,
    testFramework: report.testFramework,
  };
}
