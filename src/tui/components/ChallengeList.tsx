import { Text } from "ink";
import type { JSX } from "react";
import { challengeRow } from "../format.js";
import { visibleRange } from "../layout.js";
import type { ChallengeView, TuiFocus } from "../types.js";
import { STATUS_COLORS } from "./DetailLines.js";

interface ChallengeListProps {
  challenges: ChallengeView[];
  selectedIndex: number;
  focus: TuiFocus;
  width: number;
  capacity: number;
}

/**
 * Challenge navigator. Rows are a pure projection of the workspace snapshot, so
 * selection and status are decided outside the component.
 */
export function ChallengeList({
  challenges,
  selectedIndex,
  focus,
  width,
  capacity,
}: ChallengeListProps): JSX.Element {
  const rows = Math.max(capacity, 1);
  const { start, end } = visibleRange(selectedIndex, challenges.length, rows);
  const visible = challenges.slice(start, end);

  if (challenges.length === 0) {
    return <Text dimColor>No challenges are recorded for this assessment.</Text>;
  }

  return (
    <>
      {visible.map((challenge, offset) => {
        const index = start + offset;
        const isCursor = index === selectedIndex;
        return (
          <Text
            key={challenge.challengeId}
            inverse={isCursor && focus === "content"}
            color={isCursor ? undefined : STATUS_COLORS[challenge.status]}
            dimColor={!isCursor && challenge.status === "pending"}
          >
            {challengeRow(challenge, isCursor, width - 1)}
          </Text>
        );
      })}
    </>
  );
}
