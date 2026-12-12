import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "fs";
import { dirname, isAbsolute, join, relative, resolve } from "path";
import { FunctionInfo, RepositoryAnalysis, isTestFile } from "../analysis/index.js";
import { buildAssignment } from "../assignment/index.js";
import { AssignmentBuildResult } from "../assignment/types.js";
import { selectChallenges } from "../selection/index.js";
import { prepareAssessmentTests } from "../testprep/index.js";
import { TestPreparationResult } from "../testprep/types.js";
import { TestSuggestionCase } from "../testprep/types.js";
import { buildAssessmentManifest, challengeIdFor } from "./manifest.js";
import { transformPythonSources } from "./pythonTransform.js";
import { storeReferenceSolutions } from "./reference.js";
import {
  AssessmentGenerationResult,
  GenerateAssessmentOptions,
  GenerationError,
  TransformChange,
} from "./types.js";
import { copyRepositoryToWorkspace } from "./workspace.js";

function functionKey(functionInfo: FunctionInfo): string {
  return [
    functionInfo.filePath,
    functionInfo.qualifiedName,
    functionInfo.startLine,
    functionInfo.endLine,
  ].join("\u0000");
}

function isInside(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}

function defaultAssessmentId(generatedAt: string): string {
  const timestamp = generatedAt.replace(/[^0-9]/g, "").slice(0, 14);
  return `assessment-${timestamp || "local"}`;
}

function groupTestSuggestions(
  plan: GenerateAssessmentOptions["assessmentAi"],
): Record<string, TestSuggestionCase[]> | undefined {
  if (!plan || plan.testSuggestions.length === 0) {
    return undefined;
  }

  const grouped: Record<string, TestSuggestionCase[]> = {};
  for (const suggestion of plan.testSuggestions) {
    const cases = grouped[suggestion.challengeId] ?? [];
    cases.push({
      description: suggestion.description,
      input: suggestion.input,
      expectedBehaviour: suggestion.expectedBehaviour,
      evidence: suggestion.evidence,
    });
    grouped[suggestion.challengeId] = cases;
  }
  return grouped;
}

/**
 * Generates an isolated assessment session from an existing analysis and
 * selection. The source repository is only read. Candidate files are copied,
 * selected function bodies are replaced with stubs, and original reference
 * material is stored under `private/`.
 */
export function generateAssessment(
  analysis: RepositoryAnalysis,
  options: GenerateAssessmentOptions = {},
): AssessmentGenerationResult {
  const selection =
    options.selectionReport ?? selectChallenges(analysis, options.selection);

  if (resolve(selection.root) !== resolve(analysis.root)) {
    throw new GenerationError(
      "invalid-selection",
      "Selection report does not belong to this repository analysis.",
    );
  }

  const selected = selection.selectedCandidates;
  if (selected.length === 0) {
    throw new GenerationError(
      "no-challenges",
      `No eligible challenges were selected. ${selection.message}`.trim(),
    );
  }

  const knownFunctions = new Set(analysis.functions.map(functionKey));
  const seenFunctions = new Set<string>();
  const seenNames = new Set<string>();
  const challengeIds = new Set<string>();
  const prepared = selected.map((candidate) => {
    const functionInfo = candidate.function;
    const key = functionKey(functionInfo);
    const nameKey = `${functionInfo.filePath}\u0000${functionInfo.qualifiedName}`;

    if (!candidate.eligible || !knownFunctions.has(key)) {
      throw new GenerationError(
        "invalid-selection",
        `Selected function ${functionInfo.qualifiedName} is not an eligible function from this analysis.`,
      );
    }

    if (isTestFile(functionInfo.filePath)) {
      throw new GenerationError(
        "test-file-target",
        `Cannot create a challenge from test function ${functionInfo.filePath}:${functionInfo.qualifiedName}.`,
      );
    }

    if (seenFunctions.has(key) || seenNames.has(nameKey)) {
      throw new GenerationError(
        "invalid-selection",
        `Selected function ${functionInfo.filePath}:${functionInfo.qualifiedName} appears more than once.`,
      );
    }
    seenFunctions.add(key);
    seenNames.add(nameKey);

    const challengeId = challengeIdFor(functionInfo);
    if (challengeIds.has(challengeId)) {
      throw new GenerationError(
        "invalid-selection",
        `Challenge identifier collision for ${functionInfo.qualifiedName}.`,
      );
    }
    challengeIds.add(challengeId);

    return { candidate, challengeId };
  });

  const repositoryRoot = resolve(analysis.root);
  const outputDirectory = resolve(
    options.outputDirectory ??
      join(dirname(repositoryRoot), "repo-round-session"),
  );

  if (isInside(repositoryRoot, outputDirectory)) {
    throw new GenerationError(
      "output-inside-repository",
      "The assessment session must be created outside the original repository.",
    );
  }

  if (existsSync(outputDirectory)) {
    throw new GenerationError(
      "output-exists",
      `Assessment session directory already exists: ${outputDirectory}`,
    );
  }

  mkdirSync(dirname(outputDirectory), { recursive: true });
  const stagingDirectory = mkdtempSync(
    join(dirname(outputDirectory), ".repo-round-session-"),
  );
  let published = false;

  try {
    const candidateWorkspace = join(stagingDirectory, "candidate-workspace");
    const privateDirectory = join(stagingDirectory, "private");
    const referenceRoot = join(privateDirectory, "reference-solutions");
    mkdirSync(candidateWorkspace, { recursive: true });
    mkdirSync(referenceRoot, { recursive: true });

    const copy = copyRepositoryToWorkspace(repositoryRoot, candidateWorkspace, {
      excludePatterns: options.excludePatterns,
    });

    const transforms = transformPythonSources(
      repositoryRoot,
      candidateWorkspace,
      prepared.map(({ candidate, challengeId }) => ({
        challengeId,
        filePath: candidate.function.filePath,
        qualifiedName: candidate.function.qualifiedName,
        startLine: candidate.function.startLine,
        endLine: candidate.function.endLine,
      })),
      options.pythonPath,
    );

    const changes = new Map<string, TransformChange>();
    for (const file of transforms.files) {
      for (const change of file.changes) {
        if (changes.has(change.challengeId)) {
          throw new GenerationError(
            "transform-failed",
            `Source transformer returned duplicate changes for ${change.challengeId}.`,
          );
        }
        changes.set(change.challengeId, change);
      }
    }

    for (const { candidate, challengeId } of prepared) {
      if (!changes.has(challengeId)) {
        throw new GenerationError(
          "transform-failed",
          `Source transformer did not report a change for ${candidate.function.qualifiedName}.`,
        );
      }
    }

    const generatedAt = options.generatedAt?.trim() || new Date().toISOString();
    const assessmentId =
      options.assessmentId?.trim() || defaultAssessmentId(generatedAt);

    const manifestInputs = prepared.map(({ candidate, challengeId }) => {
      const change = changes.get(challengeId)!;
      return {
        challengeId,
        candidate,
        change,
      };
    });

    let assignment: AssignmentBuildResult;
    try {
      assignment = buildAssignment({
        analysis,
        candidateWorkspace,
        sessionDirectory: stagingDirectory,
        selectionConfig: selection.config,
        challenges: prepared.map(({ candidate, challengeId }) => ({
          challengeId,
          candidate,
          candidateLocation: {
            startLine: changes.get(challengeId)!.candidateStartLine,
            endLine: changes.get(challengeId)!.candidateEndLine,
          },
        })),
        ai: options.assessmentAi?.generatedChallenges,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new GenerationError(
        "assignment-failed",
        `Could not generate the assignment README: ${message}`,
        error,
      );
    }

    const references = storeReferenceSolutions(
      repositoryRoot,
      referenceRoot,
      stagingDirectory,
      assessmentId,
      generatedAt,
      prepared.map(({ candidate, challengeId }) => {
        const change = changes.get(challengeId)!;
        return {
          challengeId,
          filePath: candidate.function.filePath,
          qualifiedName: candidate.function.qualifiedName,
          sourceLocation: {
            startLine: candidate.function.startLine,
            endLine: candidate.function.endLine,
          },
          candidateLocation: {
            startLine: change.candidateStartLine,
            endLine: change.candidateEndLine,
          },
          referenceCode: change.referenceCode,
        };
      }),
    );

    let testPreparation: TestPreparationResult;
    try {
      testPreparation = prepareAssessmentTests({
        analysis,
        candidateWorkspace,
        sessionDirectory: stagingDirectory,
        assessmentId,
        generatedAt,
        challenges: prepared.map(({ candidate, challengeId }) => ({
          challengeId,
          function: candidate.function,
        })),
        testing: assignment.testing,
        descriptions: assignment.descriptions,
        suggestions: groupTestSuggestions(options.assessmentAi),
        options: options.testPreparation,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new GenerationError(
        "test-preparation-failed",
        `Could not prepare assessment tests: ${message}`,
        error,
      );
    }

    const manifest = buildAssessmentManifest(
      analysis,
      assessmentId,
      generatedAt,
      manifestInputs,
      {
        info: assignment.info,
        testing: assignment.testing,
        configuration: assignment.configuration,
        descriptions: assignment.descriptions,
        testGeneration: testPreparation.metadata,
        assessmentAi: options.assessmentAi?.summary,
      },
    );

    const manifestPath = join(stagingDirectory, "assessment-manifest.json");
    writeFileSync(
      manifestPath,
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );

    options.beforePublish?.({
      sessionDirectory: stagingDirectory,
      candidateWorkspace,
      privateDirectory,
      assessmentId,
      manifest,
    });

    renameSync(stagingDirectory, outputDirectory);
    published = true;

    const finalPath = (stagingPath: string): string =>
      join(outputDirectory, relative(stagingDirectory, stagingPath));

    return {
      sessionDirectory: outputDirectory,
      candidateWorkspace: join(outputDirectory, "candidate-workspace"),
      privateDirectory: join(outputDirectory, "private"),
      manifestPath: join(outputDirectory, "assessment-manifest.json"),
      referenceManifestPath: finalPath(references.manifestPath),
      assignmentPath: join(
        outputDirectory,
        "candidate-workspace",
        "README.md",
      ),
      testGenerationReportPath: finalPath(testPreparation.reportPath),
      manifest,
      referenceManifest: references.manifest,
      testGeneration: testPreparation.metadata,
      challenges: prepared.map(({ candidate, challengeId }, index) => ({
        challengeId,
        candidate,
        manifest: manifest.challenges[index],
        referenceFilePath: finalPath(references.filesByChallenge[challengeId]),
        referenceSnippetPath: finalPath(
          references.snippetsByChallenge[challengeId],
        ),
      })),
      copiedFiles: copy.copiedFiles,
      excludedFiles: copy.excludedFiles,
      warnings: copy.warnings,
    };
  } catch (error) {
    if (!published) {
      rmSync(stagingDirectory, { recursive: true, force: true });
    }
    throw error;
  }
}
