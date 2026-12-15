import { useEffect, useState } from "react";
import { useStdout } from "ink";

export interface TerminalSize {
  columns: number;
  rows: number;
}

/** Structural view of the stream fields the shell needs. */
interface ResizableStream {
  columns?: number;
  rows?: number;
  on?: (event: "resize", listener: () => void) => unknown;
  removeListener?: (event: "resize", listener: () => void) => unknown;
}

const FALLBACK: TerminalSize = { columns: 80, rows: 24 };

function readSize(stdout: ResizableStream | undefined): TerminalSize {
  return {
    columns:
      stdout?.columns && stdout.columns > 0 ? stdout.columns : FALLBACK.columns,
    rows: stdout?.rows && stdout.rows > 0 ? stdout.rows : FALLBACK.rows,
  };
}

/**
 * Tracks terminal dimensions and re-renders the shell on resize. Ink has no
 * window-size hook, so this subscribes to the stdout `resize` event directly
 * and falls back to 80x24 when the stream does not report a size.
 */
export function useTerminalSize(): TerminalSize {
  const { stdout } = useStdout();
  const stream = stdout as unknown as ResizableStream | undefined;
  const [size, setSize] = useState<TerminalSize>(() => readSize(stream));

  useEffect(() => {
    setSize(readSize(stream));
    if (!stream?.on || !stream.removeListener) {
      return;
    }
    const onResize = (): void => setSize(readSize(stream));
    stream.on("resize", onResize);
    return () => {
      stream.removeListener?.("resize", onResize);
    };
  }, [stream]);

  return size;
}
