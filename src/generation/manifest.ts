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
}

export function buildAssessmentManifest(
  analysis: RepositoryAnalysis,
  assessmentId: string,
  generatedAt: string,
  challenges: ManifestChallengeInput[],
  assignment: AssignmentManifestInput,
): AssessmentManifest {
  const manifestChallenges: ManifestChallenge[] = challenges.map(
    ({ challengeId, candidate, change }) => {
      const functionInfo = candidate.function;
      const description = assignment.descriptions[challengeId];
      if (!description) {
        throw new Error(
          `Missing assignment description for challenge ${challengeId}.`,
        );
      }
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
      };
    },
  );

  return {
    schemaVersion: 1,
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
    challenges: manifestChallenges,
  };
}
