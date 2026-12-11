import { readFileSync } from "fs";
import { join } from "path";
import { RepositoryAnalysis } from "../analysis/index.js";
import { TestEvidence } from "./types.js";

export interface TestEvidenceStats {
  files: number;
  occurrences: number;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function collectTestEvidence(
  analysis: RepositoryAnalysis,
): Map<string, TestEvidenceStats> {
  const namePatterns = new Map<string, RegExp>();
  const stats = new Map<string, TestEvidenceStats>();

  for (const fn of analysis.functions) {
    if (namePatterns.has(fn.name)) {
      continue;
    }
    namePatterns.set(fn.name, new RegExp(`\\b${escapeRegExp(fn.name)}\\b`));
    stats.set(fn.name, { files: 0, occurrences: 0 });
  }

  for (const testFile of analysis.testFiles) {
    let content: string;
    try {
      content = readFileSync(join(analysis.root, ...testFile.split("/")), "utf8");
    } catch {
      continue;
    }

    for (const [name, pattern] of namePatterns) {
      const occurrences = content.split(pattern).length - 1;
      if (occurrences === 0) {
        continue;
      }
      const entry = stats.get(name);
      if (!entry) {
        continue;
      }
      entry.files += 1;
      entry.occurrences += occurrences;
    }
  }

  return stats;
}

export function classifyTestEvidence(stats: TestEvidenceStats | undefined): TestEvidence {
  if (!stats || stats.occurrences === 0) {
    return "none";
  }
  if (stats.files >= 2 || stats.occurrences >= 3) {
    return "strong";
  }
  return "weak";
}
