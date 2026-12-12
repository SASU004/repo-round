import { existsSync, readFileSync, renameSync, writeFileSync } from "fs";
import { basename, join, relative } from "path";
import { scanProjectFiles } from "../analysis/index.js";
import { buildChallengeDescriptions } from "./describe.js";
import {
  collectDependencies,
  discoverDocumentationFiles,
  extractProjectTitle,
} from "./project.js";
import { renderAssignmentReadme } from "./readme.js";
import { discoverTestingMetadata } from "./tests.js";
import {
  AssignmentBuildInput,
  AssignmentBuildResult,
  AssignmentInfo,
} from "./types.js";

function choosePreservedReadmePath(workspace: string): string {
  let name = "PROJECT_README.md";
  let index = 1;

  while (existsSync(join(workspace, name))) {
    name = `PROJECT_README_${index}.md`;
    index += 1;
  }

  return name;
}

/**
 * Generates the candidate-facing assignment inside the already-copied
 * workspace. If the project has a root README, it is preserved under a new
 * name before the assessment README is written.
 */
export function buildAssignment(
  input: AssignmentBuildInput,
): AssignmentBuildResult {
  const scan = scanProjectFiles(input.candidateWorkspace);
  const dependencies = collectDependencies(
    input.candidateWorkspace,
    scan.files,
  );
  const originalReadmePath = join(input.candidateWorkspace, "README.md");
  const originalReadme = existsSync(originalReadmePath)
    ? readFileSync(originalReadmePath, "utf8")
    : null;
  const title = extractProjectTitle(
    originalReadme,
    basename(input.analysis.root) || "Python Project",
  );

  let preservedOriginalReadme: string | null = null;
  if (originalReadme !== null) {
    preservedOriginalReadme = choosePreservedReadmePath(
      input.candidateWorkspace,
    );
    renameSync(
      originalReadmePath,
      join(input.candidateWorkspace, preservedOriginalReadme),
    );
  }

  const testing = discoverTestingMetadata(
    input.analysis,
    input.candidateWorkspace,
    scan.files,
    dependencies,
  );
  const descriptions = buildChallengeDescriptions(
    input.analysis,
    input.candidateWorkspace,
    testing,
    input.challenges,
    input.ai,
  );
  const orderedDescriptions = input.challenges.map(
    (challenge) => descriptions[challenge.challengeId],
  );
  const documentationFiles = discoverDocumentationFiles(
    scan.files,
    preservedOriginalReadme,
  );
  const readme = renderAssignmentReadme({
    analysis: input.analysis,
    workspace: input.candidateWorkspace,
    title,
    descriptions: orderedDescriptions,
    testing,
    documentationFiles,
  });
  const readmePath = join(input.candidateWorkspace, "README.md");
  writeFileSync(readmePath, readme, "utf8");

  const info: AssignmentInfo = {
    path: relative(input.sessionDirectory, readmePath).replace(/\\/g, "/"),
    workspacePath: "README.md",
    title,
    format: "markdown",
    preservedOriginalReadme,
    documentationFiles,
  };

  return {
    readme,
    readmePath,
    info,
    descriptions,
    testing,
    configuration: {
      challengeCount: input.challenges.length,
      selection: input.selectionConfig,
      testFileCount: testing.files.length,
      existingTestCount: testing.totalTests,
    },
  };
}
