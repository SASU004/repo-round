import { RepositoryAnalysis } from "../analysis/index.js";
import { resolveSelectionConfig } from "./config.js";
import { FILTER_RULES } from "./filter.js";
import { identifyCandidates } from "./identify.js";
import {
  Candidate,
  ExclusionCode,
  RejectionReasonSummary,
  SelectionConfig,
  SelectionReport,
} from "./types.js";

function compareCandidates(left: Candidate, right: Candidate): number {
  return (
    right.score - left.score ||
    right.function.complexity - left.function.complexity ||
    left.function.filePath.localeCompare(right.function.filePath) ||
    left.function.startLine - right.function.startLine ||
    left.function.qualifiedName.localeCompare(right.function.qualifiedName)
  );
}

function candidateKey(candidate: Candidate): string {
  const { filePath, qualifiedName, startLine } = candidate.function;
  return `${filePath}\u0000${qualifiedName}\u0000${startLine}`;
}

function selectDiverse(
  ranked: Candidate[],
  count: number,
  maxPerFile: number,
): Candidate[] {
  const selected: Candidate[] = [];
  const seen = new Set<string>();
  const perFile = new Map<string, number>();

  for (const candidate of ranked) {
    if (selected.length >= count) {
      break;
    }

    const key = candidateKey(candidate);
    if (seen.has(key)) {
      continue;
    }

    const usedFromFile = perFile.get(candidate.function.filePath) ?? 0;
    if (usedFromFile >= maxPerFile) {
      continue;
    }

    seen.add(key);
    perFile.set(candidate.function.filePath, usedFromFile + 1);
    selected.push(candidate);
  }

  return selected;
}

function summarizeRejections(candidates: Candidate[]): RejectionReasonSummary[] {
  const order = new Map<ExclusionCode, number>(
    FILTER_RULES.map((rule, index) => [rule.code, index]),
  );
  const grouped = new Map<ExclusionCode, RejectionReasonSummary>();

  for (const candidate of candidates) {
    if (!candidate.exclusionCode || !candidate.exclusionReason) {
      continue;
    }
    const existing = grouped.get(candidate.exclusionCode);
    if (existing) {
      existing.count += 1;
    } else {
      grouped.set(candidate.exclusionCode, {
        code: candidate.exclusionCode,
        reason: candidate.exclusionReason,
        count: 1,
      });
    }
  }

  return [...grouped.values()].sort(
    (left, right) => (order.get(left.code) ?? 0) - (order.get(right.code) ?? 0),
  );
}

export function selectChallenges(
  analysis: RepositoryAnalysis,
  config: SelectionConfig = {},
): SelectionReport {
  const resolved = resolveSelectionConfig(config);
  const candidates = identifyCandidates(analysis, resolved);
  const rankedCandidates = candidates
    .filter((candidate) => candidate.eligible)
    .sort(compareCandidates);
  const selectedCandidates = selectDiverse(
    rankedCandidates,
    resolved.count,
    resolved.maxPerFile,
  );

  let message: string;
  if (rankedCandidates.length === 0) {
    message = "No eligible candidates were found in this repository.";
  } else if (selectedCandidates.length < resolved.count) {
    message = `Selected ${selectedCandidates.length} of ${resolved.count} requested candidate(s) after applying filtering and diversity limits.`;
  } else {
    message = `Selected ${selectedCandidates.length} candidate(s).`;
  }

  return {
    root: analysis.root,
    config: resolved,
    totalCandidates: candidates.length,
    eligibleCandidates: rankedCandidates.length,
    rejectedCandidates: candidates.length - rankedCandidates.length,
    rejectionReasons: summarizeRejections(candidates),
    candidates,
    rankedCandidates,
    selectedCandidates,
    message,
  };
}
