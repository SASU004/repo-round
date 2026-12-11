import {
  ResolvedSelectionConfig,
  SelectionConfig,
} from "./types.js";

export const DEFAULT_SELECTION_CONFIG: ResolvedSelectionConfig = {
  count: 4,
  maxPerFile: 1,
  minBodyStatements: 2,
  maxBodySize: 80,
  maxComplexity: 20,
  maxParameters: 6,
  maxDependencyComplexity: 8,
};

function positiveInteger(value: number | undefined, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 1) {
    return Math.floor(value);
  }
  return fallback;
}

export function resolveSelectionConfig(
  config: SelectionConfig = {},
): ResolvedSelectionConfig {
  return {
    count: positiveInteger(config.count, DEFAULT_SELECTION_CONFIG.count),
    maxPerFile: positiveInteger(config.maxPerFile, DEFAULT_SELECTION_CONFIG.maxPerFile),
    minBodyStatements: positiveInteger(
      config.minBodyStatements,
      DEFAULT_SELECTION_CONFIG.minBodyStatements,
    ),
    maxBodySize: positiveInteger(config.maxBodySize, DEFAULT_SELECTION_CONFIG.maxBodySize),
    maxComplexity: positiveInteger(
      config.maxComplexity,
      DEFAULT_SELECTION_CONFIG.maxComplexity,
    ),
    maxParameters: positiveInteger(
      config.maxParameters,
      DEFAULT_SELECTION_CONFIG.maxParameters,
    ),
    maxDependencyComplexity: positiveInteger(
      config.maxDependencyComplexity,
      DEFAULT_SELECTION_CONFIG.maxDependencyComplexity,
    ),
  };
}
