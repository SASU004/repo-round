import { mkdirSync, rmSync, writeFileSync } from "fs";
import { join, relative } from "path";
import {
  GeneratedTestArtifact,
  TestGenerationMetadata,
  TestGenerationReport,
  TestPreparationInput,
  TestPreparationResult,
  TestRecord,
  ValidationRun,
  ValidationStatus,
} from "./types.js";
import { generateTestArtifacts } from "./generate.js";
import { mapExistingTests } from "./mapping.js";
import { validateGeneratedTests } from "./validate.js";

function portableRelative(from: string, to: string): string {
  return relative(from, to).replace(/\\/g, "/");
}

function positiveTimeout(value: number | undefined): number {
  return Number.isInteger(value) && value! > 0 ? value! : 30000;
}

function removeFile(root: string, relativePath: string | null): void {
  if (!relativePath) {
    return;
  }
  rmSync(join(root, ...relativePath.split("/")), { force: true });
}

function uniqueValues(values: string[]): string[] {
  return [...new Set(values)];
}

/**
 * Prepares existing-test metadata, deterministic doctest-derived tests,
 * optional reference validation and a structured report. Reference execution
 * is opt-in.
 */
export function prepareAssessmentTests(
  input: TestPreparationInput,
): TestPreparationResult {
  const options = input.options ?? {};
  const validate = options.validate === true;
  const timeoutMs = positiveTimeout(options.validationTimeoutMs);
  const generateCandidateVisible = options.generateCandidateVisible !== false;
  const generatePrivate = options.generatePrivate !== false;

  const challengeIds = input.challenges.map((challenge) => challenge.challengeId);
  const existing = mapExistingTests(
    input.testing,
    input.descriptions,
    challengeIds,
  );
  const generated = generateTestArtifacts({
    analysis: input.analysis,
    candidateWorkspace: input.candidateWorkspace,
    sessionDirectory: input.sessionDirectory,
    challenges: input.challenges,
    generateCandidateVisible,
    generatePrivate,
    suggestions: input.suggestions,
  });

  const records: TestRecord[] = [...existing.records, ...generated.records];
  const limitations = [...generated.limitations];
  limitations.push(
    "Only explicit doctest examples (`>>>`) and accepted AI-suggested cases with concrete literal expectations are converted into generated tests; natural-language requirements and implementations are not interpreted.",
  );
  limitations.push(
    "Existing tests stay in their original locations and are mapped heuristically by name and source reference; they are not executed during preparation.",
  );
  if (existing.ambiguous.length > 0) {
    limitations.push(
      "Some existing tests referenced more than one challenge and were assigned to the first matching challenge.",
    );
  }

  const keptArtifacts: GeneratedTestArtifact[] = [];
  const validationRuns: ValidationRun[] = [];

  if (validate && generated.artifacts.length > 0) {
    const outcomes = validateGeneratedTests({
      sourceRoot: input.analysis.root,
      candidateWorkspace: input.candidateWorkspace,
      artifacts: generated.artifacts,
      timeoutMs,
      pythonPath: options.pythonPath,
    });

    for (const artifact of generated.artifacts) {
      const outcome = outcomes.get(artifact.challengeId);
      if (!outcome) {
        continue;
      }

      validationRuns.push(...outcome.runs);
      if (outcome.status === "passed") {
        keptArtifacts.push(artifact);
        for (const record of records) {
          if (
            record.source === "generated" &&
            record.challengeId === artifact.challengeId
          ) {
            record.validationStatus = "passed";
            record.validationMessage = outcome.message;
          }
        }
        continue;
      }

      for (const record of records) {
        if (
          record.source === "generated" &&
          record.challengeId === artifact.challengeId
        ) {
          record.validationStatus = outcome.status;
          record.validationMessage = outcome.message;
        }
      }

      removeFile(input.candidateWorkspace, artifact.testFile);
      removeFile(input.sessionDirectory, artifact.privateTestFile);
    }
  } else {
    limitations.push(
      validate
        ? "Reference validation was requested, but no generated tests were available to execute."
        : "Reference validation was not requested; generated tests are unvalidated and project code was not executed.",
    );
  }

  if (validate && generated.artifacts.length > 0) {
    limitations.push(
      "Reference validation executed project code only in isolated temporary copies; it did not modify the source repository or candidate workspace.",
    );
  }

  const validatedTests = records.filter(
    (record) => record.validationStatus === "passed",
  ).length;
  const rejectedTests = records.filter(
    (record) =>
      record.validationStatus === "rejected" ||
      record.validationStatus === "failed" ||
      record.validationStatus === "timeout",
  ).length;
  const notValidatedTests = generated.records.filter(
    (record) => record.validationStatus === "not-run",
  ).length;

  const existingByChallenge = new Map<string, number>();
  for (const record of existing.records) {
    if (record.challengeId) {
      existingByChallenge.set(
        record.challengeId,
        (existingByChallenge.get(record.challengeId) ?? 0) + 1,
      );
    }
  }
  const validatedByChallenge = new Set(
    records
      .filter(
        (record) =>
          record.source === "generated" && record.validationStatus === "passed",
      )
      .map((record) => record.challengeId)
      .filter((value): value is string => Boolean(value)),
  );

  const challengesWithoutSufficientCoverage = input.challenges
    .filter((challenge) => {
      return (
        !existingByChallenge.has(challenge.challengeId) &&
        !validatedByChallenge.has(challenge.challengeId)
      );
    })
    .map((challenge) => challenge.function.qualifiedName);

  const resultsDirectory = join(input.sessionDirectory, "results");
  mkdirSync(resultsDirectory, { recursive: true });
  const reportPath = join(resultsDirectory, "test-generation-report.json");
  const report: TestGenerationReport = {
    schemaVersion: 1,
    assessmentId: input.assessmentId,
    generatedAt: input.generatedAt,
    options: {
      validate,
      validationTimeoutMs: timeoutMs,
    },
    totalChallenges: input.challenges.length,
    existingTestsDiscovered: existing.discovered,
    existingTestsMapped: existing.records.length,
    unrelatedExistingTests: existing.unrelated.length,
    generatedTests: generated.records.length,
    generatedTestFiles: generated.artifacts.length,
    validatedTests,
    rejectedTests,
    notValidatedTests,
    challengesWithoutSufficientCoverage,
    limitations: uniqueValues(limitations),
    tests: records,
    unrelatedTests: existing.unrelated,
    validationRuns,
  };
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  const privateRoot = join(input.sessionDirectory, "private", "assessment-tests");
  mkdirSync(privateRoot, { recursive: true });
  const privateManifestPath = join(privateRoot, "manifest.json");
  const keptPrivateRecords = records.filter(
    (record) =>
      record.source === "generated" &&
      record.privateTestFile !== null &&
      record.validationStatus !== "rejected" &&
      record.validationStatus !== "timeout" &&
      record.validationStatus !== "failed",
  );
  const keptVisibleRecords = records.filter(
    (record) =>
      record.source === "generated" &&
      record.testFile !== null &&
      record.validationStatus !== "rejected" &&
      record.validationStatus !== "timeout" &&
      record.validationStatus !== "failed",
  );
  writeFileSync(
    privateManifestPath,
    `${JSON.stringify(
      {
        schemaVersion: 1,
        assessmentId: input.assessmentId,
        generatedAt: input.generatedAt,
        tests: keptPrivateRecords.map((record) => ({
          testId: record.testId,
          challengeId: record.challengeId,
          description: record.description,
          source: record.source,
          visibility: "private" as const,
          testFile: record.privateTestFile,
          evidence: record.evidence,
          validationStatus: record.validationStatus,
        })),
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  const visibleGenerated = keptVisibleRecords
    .map((record) => ({
      testId: record.testId,
      challengeId: record.challengeId!,
      description: record.description,
      testFile: record.testFile!,
      validationStatus: record.validationStatus,
      evidence: record.evidence,
    }));

  const metadata: TestGenerationMetadata = {
    reportPath: portableRelative(input.sessionDirectory, reportPath),
    generatedTests: visibleGenerated,
    validation: {
      requested: validate,
      executed: validate && generated.artifacts.length > 0,
      validationTimeoutMs: timeoutMs,
      validatedTests,
      rejectedTests,
    },
    limitations: uniqueValues(limitations),
  };

  return {
    report,
    reportPath,
    privateManifestPath,
    metadata,
    artifacts: validate ? keptArtifacts : generated.artifacts,
  };
}
