import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildCoverageMatrix, CoverageMatrix } from "./links.js";
import {
  AssessmentPlan,
  AssessmentBudget,
  DifficultyLevel,
  DifficultyProfile,
} from "./types.js";

export interface PlanArtifactPaths {
  planDirectory: string;
  planPath: string;
  dependencyGraphPath: string;
  coverageMatrixPath: string;
}

/** Paths of the private plan artifacts. They never enter the candidate workspace. */
export function planArtifactPaths(privateDirectory: string): PlanArtifactPaths {
  const planDirectory = join(privateDirectory, "plan");
  return {
    planDirectory,
    planPath: join(planDirectory, "assessment-plan.json"),
    dependencyGraphPath: join(planDirectory, "dependency-graph.json"),
    coverageMatrixPath: join(planDirectory, "coverage-matrix.json"),
  };
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

/** Writes the plan, its dependency graph and its coverage matrix. */
export function writePlanArtifacts(
  privateDirectory: string,
  plan: AssessmentPlan,
): PlanArtifactPaths {
  const paths = planArtifactPaths(privateDirectory);
  mkdirSync(paths.planDirectory, { recursive: true });
  writeJson(paths.planPath, plan);
  writeJson(paths.dependencyGraphPath, {
    schemaVersion: 2,
    planId: plan.planId,
    difficulty: plan.difficulty,
    edges: plan.dependencies,
  });
  writeJson(paths.coverageMatrixPath, {
    schemaVersion: 2,
    planId: plan.planId,
    ...buildCoverageMatrix(plan),
  });
  return paths;
}

/** Candidate-safe view of one challenge in the plan summary. */
export interface CandidateChallengeSummary {
  challengeId: string;
  title: string;
  filePath: string;
  files: string[];
  componentCount: number;
  dependencyIds: string[];
  prerequisites: string[];
  editBudget: { maxChangedStatements: number; maxFiles: number };
}

/** Candidate-safe attribution link between a prepared test and a challenge. */
export interface CandidateTestLinkSummary {
  challengeId: string;
  testId: string;
  relation: "direct" | "contributing" | "regression";
  necessity: "required" | "supporting";
}

/** Candidate-safe plan summary embedded in the assessment manifest. */
export interface CandidatePlanSummary {
  planId: string;
  difficulty: DifficultyLevel;
  difficultyProfile: DifficultyProfile;
  budget: AssessmentBudget;
  challenges: CandidateChallengeSummary[];
  dependencies: Array<{
    dependencyId: string;
    fromChallengeId: string;
    toChallengeId: string;
    kind: string;
    required: boolean;
    rationale: string;
  }>;
  /** Test-to-challenge attribution used by evaluation; never includes test bodies. */
  testLinks: CandidateTestLinkSummary[];
  warnings: string[];
}

/**
 * Projects a plan into the manifest. It exposes structure (files, dependency
 * rationale, budgets) but never reference code, private test bodies or the
 * private plan paths.
 */
export function candidatePlanSummary(plan: AssessmentPlan): CandidatePlanSummary {
  return {
    planId: plan.planId,
    difficulty: plan.difficulty,
    difficultyProfile: plan.difficultyProfile,
    budget: plan.budget,
    challenges: plan.challenges.map((challenge) => ({
      challengeId: challenge.challengeId,
      title: challenge.title,
      filePath: challenge.components[0]?.filePath ?? "",
      files: [
        ...new Set(challenge.components.map((component) => component.filePath)),
      ],
      componentCount: challenge.components.length,
      dependencyIds: plan.dependencies
        .filter(
          (edge) =>
            edge.fromChallengeId === challenge.challengeId ||
            edge.toChallengeId === challenge.challengeId,
        )
        .map((edge) => edge.dependencyId),
      prerequisites: plan.dependencies
        .filter(
          (edge) => edge.required && edge.fromChallengeId === challenge.challengeId,
        )
        .map((edge) => edge.toChallengeId),
      editBudget: challenge.editBudget,
    })),
    dependencies: plan.dependencies.map((edge) => ({
      dependencyId: edge.dependencyId,
      fromChallengeId: edge.fromChallengeId,
      toChallengeId: edge.toChallengeId,
      kind: edge.kind,
      required: edge.required,
      rationale: edge.rationale,
    })),
    testLinks: plan.links.map((link) => ({
      challengeId: link.challengeId,
      testId: link.testId,
      relation: link.relation,
      necessity: link.necessity,
    })),
    warnings: plan.warnings,
  };
}

/** Coverage summary reused by reporting. */
export function planCoverage(plan: AssessmentPlan): CoverageMatrix {
  return buildCoverageMatrix(plan);
}
