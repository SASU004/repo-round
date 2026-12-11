import { copyFileSync, mkdirSync, writeFileSync } from "fs";
import { dirname, join, relative } from "path";
import {
  GenerationError,
  ReferenceEntry,
  ReferenceManifest,
  SourceLocation,
} from "./types.js";

export interface ReferenceChallengeInput {
  challengeId: string;
  filePath: string;
  qualifiedName: string;
  sourceLocation: SourceLocation;
  candidateLocation: SourceLocation;
  referenceCode: string;
}

export interface StoredReferences {
  manifest: ReferenceManifest;
  manifestPath: string;
  filesByChallenge: Record<string, string>;
  snippetsByChallenge: Record<string, string>;
}

function toPortableRelative(from: string, to: string): string {
  return relative(from, to).replace(/\\/g, "/");
}

function safeFileName(challengeId: string): string {
  return challengeId.replace(/[^A-Za-z0-9._-]/g, "_");
}

/**
 * Stores original reference material outside the candidate workspace:
 * complete original source files for every modified file, a per-challenge
 * implementation snippet, and a private mapping manifest.
 */
export function storeReferenceSolutions(
  sourceRoot: string,
  privateReferenceRoot: string,
  sessionRoot: string,
  assessmentId: string,
  generatedAt: string,
  challenges: ReferenceChallengeInput[],
): StoredReferences {
  const filesRoot = join(privateReferenceRoot, "files");
  const snippetsRoot = join(privateReferenceRoot, "challenges");
  mkdirSync(filesRoot, { recursive: true });
  mkdirSync(snippetsRoot, { recursive: true });

  const copiedFiles = new Set<string>();
  const filesByChallenge: Record<string, string> = {};
  const snippetsByChallenge: Record<string, string> = {};
  const references: ReferenceEntry[] = [];
  const seenChallenges = new Set<string>();

  for (const challenge of challenges) {
    if (seenChallenges.has(challenge.challengeId)) {
      throw new GenerationError(
        "invalid-selection",
        `Duplicate challenge identifier: ${challenge.challengeId}`,
      );
    }
    seenChallenges.add(challenge.challengeId);

    if (!copiedFiles.has(challenge.filePath)) {
      const source = join(sourceRoot, ...challenge.filePath.split("/"));
      const destination = join(filesRoot, ...challenge.filePath.split("/"));
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(source, destination);
      copiedFiles.add(challenge.filePath);
    }

    const snippetPath = join(
      snippetsRoot,
      `${safeFileName(challenge.challengeId)}.py`,
    );
    writeFileSync(snippetPath, challenge.referenceCode, "utf8");

    const referenceFile = toPortableRelative(
      sessionRoot,
      join(filesRoot, ...challenge.filePath.split("/")),
    );
    const referenceSnippet = toPortableRelative(sessionRoot, snippetPath);

    filesByChallenge[challenge.challengeId] = join(
      filesRoot,
      ...challenge.filePath.split("/"),
    );
    snippetsByChallenge[challenge.challengeId] = snippetPath;

    references.push({
      challengeId: challenge.challengeId,
      filePath: challenge.filePath,
      qualifiedName: challenge.qualifiedName,
      sourceLocation: challenge.sourceLocation,
      candidateLocation: challenge.candidateLocation,
      referenceFile,
      referenceSnippet,
    });
  }

  const manifest: ReferenceManifest = {
    schemaVersion: 1,
    assessmentId,
    generatedAt,
    references,
  };
  const manifestPath = join(privateReferenceRoot, "manifest.json");
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  return {
    manifest,
    manifestPath,
    filesByChallenge,
    snippetsByChallenge,
  };
}
