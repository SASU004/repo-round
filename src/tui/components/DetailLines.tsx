import { Text } from "ink";
import type { JSX } from "react";
import type { DetailLine } from "../format.js";
import type { ChallengeStatus } from "../types.js";

const COLORS: Partial<Record<DetailLine["tone"], string>> = {
  title: "cyan",
  label: "gray",
  error: "red",
  accent: "green",
};

export const STATUS_COLORS: Record<ChallengeStatus, string | undefined> = {
  completed: "green",
  failed: "red",
  "in-progress": "yellow",
  pending: "gray",
};

/** Renders formatted lines with the tone-to-colour mapping shared by panels. */
export function DetailLines({ lines }: { lines: DetailLine[] }): JSX.Element {
  return (
    <>
      {lines.map((line, index) => (
        <Text
          key={`line-${index}`}
          color={COLORS[line.tone]}
          dimColor={line.tone === "dim"}
        >
          {line.text}
        </Text>
      ))}
    </>
  );
}
