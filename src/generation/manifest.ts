import { createHash } from "crypto";
import { basename } from "path";
import { FunctionInfo, RepositoryAnalysis } from "../analysis/index.js";
import {
  AssignmentConfiguration,
  AssignmentInfo,
  ChallengeDescription,
  TestingMetadata,
} from "../assignment/types.js";
import { Candidate } from "../selection/index.js";
import { TestGenerationMetadata } from "../testprep/types.js";
import { AssessmentAiSummary } from "../ai/assessment/index.js";
import type { AssessmentPlan } from "../plan/types.js";
import { candidatePlanSummary } from "../plan/artifacts.js";
import {
  AssessmentManifest,
  ManifestChallenge,
  TransformChange,
} from "./types.js";

export function challengeIdFor(functionInfo: FunctionInfo): string {
  const digest = createHash("sha256")
    .update(
      `${functionInfo.filePath}\u0000${functionInfo.qualifiedName}\u0000${functionInfo.startLine}`,
    )
    .digest("hex")
    .slice(0, 12);
  return `ch-${digest}`;
}

export interface ManifestChallengeInput {
  challengeId: string;
  candidate: Candidate;
  change: TransformChange;
}

export interface AssignmentManifestInput {
  info: AssignmentInfo;
  testing: TestingMetadata;
  configuration: AssignmentConfiguration;
  descriptions: Record<string, ChallengeDescription>;
  testGeneration: TestGenerationMetadata;
  assessmentAi?: AssessmentAiSummary;
  /** Difficulty-aware plan; when present the manifest is schema version 2. */
  plan?: AssessmentPlan;
}

export function buildAssessmentManifest(
  analysis: RepositoryAnalysis,
  assessmentId: string,
  generatedAt: string,
  challenges: ManifestChallengeInput[],
  assignment: AssignmentManifestInput,
): AssessmentManifest {
  const plan = assignment.plan;
  const planChallenges = new Map(
    (plan?.challenges ?? []).map((challenge) => [challenge.challengeId, challenge]),
  );

  const manifestChallenges: ManifestChallenge[] = challenges.map(
    ({ challengeId, candidate, change }) => {
      const functionInfo = candidate.function;
      const description = assignment.descriptions[challengeId];
      if (!description) {
        throw new Error(
          `Missing assignment description for challenge ${challengeId}.`,
        );
      }
      const planned = planChallenges.get(challengeId);
      const dependencyIds = plan
        ? plan.dependencies
            .filter(
              (edge) =>
                edge.fromChallengeId === challengeId ||
                edge.toChallengeId === challengeId,
            )
            .map((edge) => edge.dependencyId)
        : [];
      return {
        challengeId,
        filePath: functionInfo.filePath,
        qualifiedName: functionInfo.qualifiedName,
        functionName: functionInfo.name,
        parentClass: functionInfo.parentClass,
        sourceLocation: {
          startLine: functionInfo.startLine,
          endLine: functionInfo.endLine,
        },
        candidateLocation: {
          startLine: change.candidateStartLine,
          endLine: change.candidateEndLine,
        },
        signature: {
          text: functionInfo.signature,
          parameters: functionInfo.parameters,
          returnAnnotation: functionInfo.returnAnnotation,
          decorators: functionInfo.decorators,
          isAsync: functionInfo.isAsync,
        },
        description,
        selection: {
          score: candidate.score,
          testEvidence: candidate.testEvidence,
          rationale: candidate.rationale,
        },
        ...(planned
          ? {
              difficulty: planned.difficulty,
              dependencyIds,
              components: planned.components.map((component) => ({
                componentId: component.componentId,
                filePath: component.filePath,
                qualifiedName: component.qualifiedName,
                changeKind: component.changeKind,
                location: {
                  startLine: component.location.startLine,
                  endLine: component.location.endLine,
                },
                candidateLocation: {
                  startLine: change.candidateStartLine,
                  endLine: change.candidateEndLine,
                },
              })),
            }
          : {}),
      };
    },
  );

  return {
    schemaVersion: plan ? 2 : 1,
    assessmentId,
    generatedAt,
    repository: {
      name: basename(analysis.root) || analysis.root,
      root: analysis.root,
      pythonFiles: analysis.summary.pythonFiles,
      testFiles: analysis.summary.testFiles,
    },
    assignment: assignment.info,
    testing: assignment.testing,
    configuration: assignment.configuration,
    testGeneration: assignment.testGeneration,
    ...(assignment.assessmentAi ? { assessmentAi: assignment.assessmentAi } : {}),
    ...(plan
      ? {
          difficulty: plan.difficulty,
          budget: plan.budget,
          plan: candidatePlanSummary(plan),
        }
      : {}),
    challenges: manifestChallenges,
  };
}
