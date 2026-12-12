import { RepositoryAnalysis } from "../analysis/index.js";
import { Candidate, ResolvedSelectionConfig } from "../selection/index.js";

export type DetectedTestFramework =
  | "pytest"
  | "unittest"
  | "django"
  | "unknown";

export type TestMatchKind = "name" | "source-reference";

export interface ExistingTestInfo {
  name: string;
  qualifiedName: string;
  filePath: string;
  startLine: number;
  endLine: number;
  docstring: string | null;
}

export interface TestFileInventory {
  filePath: string;
  tests: ExistingTestInfo[];
}

export interface RelatedTest {
  name: string;
  qualifiedName: string;
  filePath: string;
  startLine: number;
  docstring: string | null;
  match: TestMatchKind;
}

/**
 * Validated Assessment Generator output for one challenge. It enriches the
 * deterministic description; it never replaces selection or transformed code.
 */
export interface GeneratedChallengeContent {
  title: string;
  overview: string;
  problemDescription: string;
  requirements: string[];
  expectedBehaviour: string[];
  constraints: string[];
  inputs: string[];
  outputs: string[];
  difficulty: "introductory" | "intermediate" | "advanced";
  concepts: string[];
  implementationComplexity: "low" | "medium" | "high";
  suggestedDurationMinutes: number;
  edgeCases: string[];
  informationNote: string;
}

export interface ChallengeDescription {
  title: string;
  filePath: string;
  qualifiedName: string;
  functionName: string;
  parentClass: string | null;
  signature: string;
  decorators: string[];
  documentedBehavior: string | null;
  classContext: string | null;
  informationSufficient: boolean;
  informationNote: string;
  implementationRequirements: string[];
  relatedTests: RelatedTest[];
  ai: GeneratedChallengeContent | null;
}

export interface TestingMetadata {
  framework: DetectedTestFramework;
  evidence: string[];
  command: string | null;
  dependencyFiles: string[];
  dependencies: string[];
  files: TestFileInventory[];
  totalTests: number;
}

export interface AssignmentInfo {
  /** Session-relative path to the generated assignment document. */
  path: string;
  /** Candidate-workspace-relative path to the generated assignment document. */
  workspacePath: string;
  title: string;
  format: "markdown";
  preservedOriginalReadme: string | null;
  documentationFiles: string[];
}

export interface AssignmentConfiguration {
  challengeCount: number;
  selection: ResolvedSelectionConfig;
  testFileCount: number;
  existingTestCount: number;
}

export interface AssignmentChallengeInput {
  challengeId: string;
  candidate: Candidate;
  candidateLocation: {
    startLine: number;
    endLine: number;
  };
}

export interface AssignmentBuildInput {
  analysis: RepositoryAnalysis;
  candidateWorkspace: string;
  sessionDirectory: string;
  selectionConfig: ResolvedSelectionConfig;
  challenges: AssignmentChallengeInput[];
  /** Optional AI-enriched content keyed by challenge ID. */
  ai?: Record<string, GeneratedChallengeContent>;
}

export interface AssignmentBuildResult {
  readme: string;
  readmePath: string;
  info: AssignmentInfo;
  descriptions: Record<string, ChallengeDescription>;
  testing: TestingMetadata;
  configuration: AssignmentConfiguration;
}
