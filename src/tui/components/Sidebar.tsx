import { Box, Text } from "ink";
import type { JSX } from "react";
import { sessionRow } from "../format.js";
import { truncateText, visibleRange } from "../layout.js";
import type { SessionSummary, TuiFocus } from "../types.js";

interface SidebarProps {
  sessions: SessionSummary[];
  selectionIndex: number;
  activeSessionId: string | null;
  focus: TuiFocus;
  width: number;
  height: number;
}

/**
 * Session navigator. Rows are a pure projection of the session listing, so the
 * sidebar never owns state beyond what the shell passes in.
 */
export function Sidebar({
  sessions,
  selectionIndex,
  activeSessionId,
  focus,
  width,
  height,
}: SidebarProps): JSX.Element {
  const capacity = Math.max(height - 3, 1);
  const { start, end } = visibleRange(selectionIndex, sessions.length, capacity);
  const rows = sessions.slice(start, end);

  return (
    <Box flexDirection="column" width={width} height={height} paddingRight={1}>
      <Text bold color={focus === "sidebar" ? "cyan" : undefined}>
        {truncateText(focus === "sidebar" ? "Sessions *" : "Sessions", width - 1)}
      </Text>
      <Text dimColor>{truncateText(`${sessions.length} session(s)`, width - 1)}</Text>
      <Text> </Text>
      {rows.length === 0 ? (
        <Text dimColor>{truncateText("No sessions yet", width - 1)}</Text>
      ) : (
        rows.map((session, offset) => {
          const isCursor = start + offset === selectionIndex;
          const isActive = session.sessionId === activeSessionId;
          return (
            <Text
              key={session.sessionId}
              inverse={isCursor}
              color={isCursor ? undefined : isActive ? "green" : undefined}
              dimColor={!isCursor && !isActive}
            >
              {sessionRow(session, width - 1)}
            </Text>
          );
        })
      )}
    </Box>
  );
}
