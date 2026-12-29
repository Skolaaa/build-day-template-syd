import { useEffect } from "react";
import { lastVolume } from "#/lib/page-motion";

/** Remembers which volume this page belongs to, for the shelf to name its book. */
export function useLastVolume(periodKey: string): void {
  useEffect(() => {
    lastVolume.key = periodKey;
  }, [periodKey]);
}
