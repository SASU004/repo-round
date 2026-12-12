import { PythonParameter } from "../analysis/index.js";
import {
  AssessmentAiPlan,
  AssessmentAiSummary,
} from "../ai/assessment/index.js";
import {
  AssignmentConfiguration,
  AssignmentInfo,
  ChallengeDescription,
  TestingMetadata,
} from "../assignment/types.js";
import {
  TestGenerationMetadata,
  TestPreparationOptions,
} from "../testprep/types.js";
import {
  Candidate,
  SelectionConfig,
  SelectionReport,
  TestEvidence,
} from "../selection/index.js";

export type GenerationErrorCode =
  | "no-challenges"
  | "invalid-selection"
  | "test-file-target"
  | "output-exists"
  | "output-inside-repository"
  | "transform-failed"
  | "workspace-failed"
  | "assignment-failed"
  | "test-preparation-failed";

export class GenerationError extends Error {
  constructor(
    readonly code: GenerationErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "GenerationError";
  }
}

export interface GenerationPublishContext {
  sessionDirectory: string;
  candidateWorkspace: string;
  privateDirectory: string;
  assessmentId: string;
  manifest: AssessmentManifest;
}

export interface GenerateAssessmentOptions {
  /** Precomputed Milestone 3 report. Reused when provided. */
  selectionReport?: SelectionReport;
  /** Selection options used when no report is supplied. */
  selection?: SelectionConfig;
  /** Defaults to a `repo-round-session` directory beside the repository. */
  outputDirectory?: string;
  assessmentId?: string;
  generatedAt?: string;
  pythonPath?: string;
  /** Additional repository-relative exclusions for the candidate copy. */
  excludePatterns?: string[];
  /**
   * Test preparation and optional reference validation. Validation is
   * disabled unless `validate: true` is supplied explicitly.
   */
  testPreparation?: TestPreparationOptions;
  /**
   * Validated AI enrichment. Deterministic selection and transformation remain
   * authoritative; AI content is only merged into descriptions and test
   * suggestions.
   */
  assessmentAi?: AssessmentAiPlan;
  /**
   * Runs inside the staging session after every artifact is written but before
   * atomic publication. Use it to persist session state alongside the
   * assessment. A thrown error aborts publication.
   */
  beforePublish?: (context: GenerationPublishContext) => void;
}

export interface SourceLocation {
  startLine: number;
  endLine: number;
}

export interface ChallengeSignature {
  /** Canonical signature text without decorators. */
  text: string;
  parameters: PythonParameter[];
  returnAnnotation: string | null;
  decorators: string[];
  isAsync: boolean;
}

export interface ManifestChallenge {
  challengeId: string;
  filePath: string;
  qualifiedName: string;
  functionName: string;
  parentClass: string | null;
  sourceLocation: SourceLocation;
  candidateLocation: SourceLocation;
  signature: ChallengeSignature;
  description: ChallengeDescription;
  selection: {
    score: number;
    testEvidence: TestEvidence;
    rationale: string[];
  };
}

export interface AssessmentManifest {
  schemaVersion: 1;
  assessmentId: string;
  generatedAt: string;
  repository: {
    name: string;
    root: string;
    pythonFiles: number;
    testFiles: number;
  };
  assignment: AssignmentInfo;
  testing: TestingMetadata;
  configuration: AssignmentConfiguration;
  testGeneration: TestGenerationMetadata;
  /** Present when AI enrichment ran; records provider, status and fallbacks. */
  assessmentAi?: AssessmentAiSummary;
  challenges: ManifestChallenge[];
}

export interface ReferenceEntry {
  challengeId: string;
  filePath: string;
  qualifiedName: string;
  sourceLocation: SourceLocation;
  candidateLocation: SourceLocation;
  referenceFile: string;
  referenceSnippet: string;
}

export interface ReferenceManifest {
  schemaVersion: 1;
  assessmentId: string;
  generatedAt: string;
  references: ReferenceEntry[];
}

export interface GeneratedChallenge {
  challengeId: string;
  candidate: Candidate;
  manifest: ManifestChallenge;
  referenceFilePath: string;
  referenceSnippetPath: string;
}

export interface AssessmentGenerationResult {
  sessionDirectory: string;
  candidateWorkspace: string;
  privateDirectory: string;
  manifestPath: string;
  referenceManifestPath: string;
  assignmentPath: string;
  testGenerationReportPath: string;
  manifest: AssessmentManifest;
  referenceManifest: ReferenceManifest;
  testGeneration: TestGenerationMetadata;
  challenges: GeneratedChallenge[];
  copiedFiles: number;
  excludedFiles: string[];
  warnings: string[];
}

export interface TransformTarget {
  challengeId: string;
  filePath: string;
  qualifiedName: string;
  startLine: number;
  endLine: number;
}

export interface TransformChange {
  challengeId: string;
  qualifiedName: string;
  sourceStartLine: number;
  sourceEndLine: number;
  candidateStartLine: number;
  candidateEndLine: number;
  referenceCode: string;
}

export interface TransformErrorDetail {
  filePath?: string;
  qualifiedName?: string | null;
  challengeId?: string | null;
  code?: string;
  message: string;
}

export interface TransformedFile {
  path: string;
  changes: TransformChange[];
}

export interface TransformResult {
  files: TransformedFile[];
  errors: TransformErrorDetail[];
}
