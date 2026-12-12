import { existsSync } from "fs";
import { resolve } from "path";
import { analyzeRepository, findRepositoryRoot } from "../analysis/index.js";
import {
  AssessmentGenerationResult,
  GenerationError,
  challengeIdFor,
  generateAssessment,
} from "../generation/index.js";
import {
  AssessmentAiGenerator,
  AssessmentAiSettings,
  planAssessmentAi,
} from "../ai/assessment/index.js";
import { SelectionConfig, selectChallenges } from "../selection/index.js";
import { TestPreparationOptions } from "../testprep/index.js";
import {
  DEFAULT_DURATION_MINUTES,
  createRunningSession,
  defaultSessionDirectory,
  findSessionDirectory,
  readSession,
  tryReadSession,
  validateDurationMinutes,
  writeSessionAtomic,
} from "./storage.js";
import { AssessmentSession, SessionError } from "./types.js";

export interface StartAssessmentAiOptions {
  /** Whether the user requested AI enrichment. */
  enabled: boolean;
  /** Explicit consent to send repository-derived source to a cloud provider. */
  consent: boolean;
  settings?: AssessmentAiSettings;
  generator?: AssessmentAiGenerator;
  configDirectory?: string;
  environment?: NodeJS.ProcessEnv;
  maxContextCharacters?: number;
}

export interface StartAssessmentOptions {
  cwd: string;
  durationMinutes?: number;
  selection?: SelectionConfig;
  testPreparation?: TestPreparationOptions;
  /** Intended for integration tests; the CLI uses the sibling default. */
  outputDirectory?: string;
  assessmentId?: string;
  generatedAt?: string;
  pythonPath?: string;
  excludePatterns?: string[];
  /** Injected clock for deterministic tests. */
  now?: () => Date;
  /** Optional Assessment Generator enrichment. Disabled by default. */
  ai?: StartAssessmentAiOptions;
}

export interface StartAssessmentResult {
  sessionDirectory: string;
  session: AssessmentSession;
  generation: AssessmentGenerationResult;
}

function existingSessionError(directory: string): SessionError {
  const { session, error } = tryReadSession(directory);
  const detail = session
    ? `assessment ${session.assessmentId} with state "${session.state}"`
    : error
      ? "metadata missing or unreadable"
      : "metadata unavailable";
  return new SessionError(
    "session-exists",
    `An assessment session already exists at ${directory} (${detail}). ` +
      "Repo Round will not overwrite an existing assessment. " +
      "To start a new assessment, move or delete that session directory after saving anything you need, " +
      "then run `repo-round start` again.",
  );
}

function mapGenerationError(error: GenerationError): SessionError {
  if (error.code === "output-exists") {
    return new SessionError(
      "session-exists",
      "A session directory already exists. Repo Round will not overwrite it. " +
        "Move or delete the existing directory before starting again.",
      error,
    );
  }
  if (error.code === "no-challenges") {
    return new SessionError(
      "preparation-failed",
      "No suitable Python functions were found for an assessment. " +
        "Add or adjust tests and implementations so at least one safe challenge can be selected.",
      error,
    );
  }
  return new SessionError(
    "preparation-failed",
    `Assessment preparation failed: ${error.message}`,
    error,
  );
}

/**
 * Analyses the current repository, generates an isolated assessment and writes
 * the persistent session metadata before the staged session is published.
 * The timer starts only after all preparation has succeeded.
 */
export function startAssessment(
  options: StartAssessmentOptions,
): StartAssessmentResult {
  const now = options.now ?? (() => new Date());
  const durationMinutes = validateDurationMinutes(
    options.durationMinutes ?? DEFAULT_DURATION_MINUTES,
  );
  const cwd = resolve(options.cwd);
  const existing = findSessionDirectory(cwd);
  if (existing) {
    throw existingSessionError(existing);
  }

  const repositoryRoot = findRepositoryRoot(cwd);
  const outputDirectory = resolve(
    options.outputDirectory ?? defaultSessionDirectory(repositoryRoot),
  );
  if (existsSync(outputDirectory)) {
    throw new SessionError(
      "session-exists",
      `An assessment session directory already exists at ${outputDirectory}. ` +
        "Repo Round will not overwrite it. Move or delete it before starting again.",
    );
  }

  const createdAt = now().toISOString();
  const generatedAt = options.generatedAt ?? createdAt;
  const analysis = analyzeRepository(repositoryRoot);
  const selectionReport = selectChallenges(analysis, options.selection);

  const aiPlan = planAssessmentAi({
    analysis,
    challenges: selectionReport.selectedCandidates.map((candidate) => ({
      challengeId: challengeIdFor(candidate.function),
      function: candidate.function,
    })),
    enabled: options.ai?.enabled ?? false,
    consent: options.ai?.consent ?? false,
    configDirectory: options.ai?.configDirectory,
    environment: options.ai?.environment,
    settings: options.ai?.settings,
    generator: options.ai?.generator,
    maxContextCharacters: options.ai?.maxContextCharacters,
  });

  let generation: AssessmentGenerationResult;
  try {
    generation = generateAssessment(analysis, {
      selectionReport,
      outputDirectory,
      assessmentId: options.assessmentId,
      generatedAt,
      pythonPath: options.pythonPath,
      excludePatterns: options.excludePatterns,
      testPreparation: options.testPreparation,
      assessmentAi: aiPlan,
      beforePublish: ({ sessionDirectory, manifest }) => {
        const startedAt = now().toISOString();
        const session = createRunningSession({
          assessmentId: manifest.assessmentId,
          durationMinutes,
          createdAt,
          startedAt,
          challengeCount: manifest.challenges.length,
          repositoryRoot,
          testing: {
            framework: manifest.testing.framework,
            command: manifest.testing.command,
            available: manifest.testing.framework !== "unknown",
            generatedTests: manifest.testGeneration.generatedTests.length,
          },
        });
        writeSessionAtomic(sessionDirectory, session);
      },
    });
  } catch (error) {
    if (error instanceof SessionError) {
      throw error;
    }
    if (error instanceof GenerationError) {
      throw mapGenerationError(error);
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new SessionError(
      "preparation-failed",
      `Assessment preparation failed: ${message}`,
      error,
    );
  }

  const session = readSession(generation.sessionDirectory);
  return {
    sessionDirectory: generation.sessionDirectory,
    session,
    generation,
  };
}
