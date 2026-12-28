import { formatCount, plural } from "@repo/mongo/shared";
import { Link } from "@tanstack/react-router";
import { Download, FolderInput } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { Progress } from "#/components/ui/progress";
import { formatBytes } from "#/hooks/use-file-upload";
import {
  type ExportProgress,
  type ExportReport,
  runExport,
} from "#/lib/export/run";

const PERCENT = 100;

type State =
  | { kind: "idle" }
  | { kind: "running"; progress: ExportProgress }
  | { kind: "done"; report: ExportReport }
  | { kind: "failed"; message: string };

interface ExportPanelProps {
  mediaEnabled: boolean;
}

/** Download everything as a zip of Markdown pages and media, and the way back in. */
export function ExportPanel({ mediaEnabled }: ExportPanelProps) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const abort = useRef<AbortController | null>(null);

  const start = async () => {
    const controller = new AbortController();
    abort.current = controller;
    setState({
      kind: "running",
      progress: { done: 0, phase: "pages", total: 0 },
    });
    try {
      const report = await runExport({
        mediaEnabled,
        onProgress: (progress) => setState({ kind: "running", progress }),
        signal: controller.signal,
      });
      setState({ kind: "done", report });
    } catch (error) {
      setState({
        kind: "failed",
        message: error instanceof Error ? error.message : "The export failed.",
      });
    } finally {
      abort.current = null;
    }
  };

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="rounded-xl border border-rule bg-paper-raised/60 p-5">
        <Download aria-hidden="true" className="mb-2 size-4 text-ink-soft" />
        <h3 className="m-0 font-serif text-[19px] text-ink">
          Take everything with you
        </h3>
        <p className="m-0 mt-1 text-[13px] text-ink-soft leading-relaxed">
          A zip of every page as Markdown with its date, tags and mood, every
          photo and clip beside it, and the names you gave your volumes. It
          opens anywhere, and dropped back on the import page it rebuilds the
          shelf exactly.
        </p>
        {state.kind === "running" ? (
          <div aria-live="polite" className="mt-4">
            <Progress
              aria-label="Exporting"
              value={
                state.progress.total > 0
                  ? (state.progress.done / state.progress.total) * PERCENT
                  : 0
              }
            />
            <p className="m-0 mt-2 text-[12.5px] text-ink-faint tabular-nums">
              {state.progress.phase === "pages"
                ? `${formatCount(state.progress.done)} pages gathered…`
                : `${formatCount(state.progress.done)} of ${formatCount(state.progress.total)} photos and clips…`}
            </p>
            <Button
              className="mt-3"
              onClick={() => abort.current?.abort()}
              size="sm"
              type="button"
              variant="outline"
            >
              Stop
            </Button>
          </div>
        ) : (
          <Button className="mt-4" onClick={start} size="sm" type="button">
            <Download data-icon="inline-start" />
            Download the zip
          </Button>
        )}
        {state.kind === "done" ? (
          <p className="m-0 mt-3 text-[13px] text-ink-soft">
            Saved {state.report.filename}: {plural(state.report.pages, "page")}
            {state.report.media > 0
              ? ` and ${plural(state.report.media, "photo or clip", "photos and clips")}`
              : ""}
            , about {formatBytes(state.report.bytes)}.
            {state.report.mediaFailed.length > 0
              ? ` ${state.report.mediaFailed.length} could not be fetched and were left out.`
              : ""}
          </p>
        ) : null}
        {state.kind === "failed" ? (
          <p className="m-0 mt-3 text-[13px] text-accent" role="alert">
            {state.message}
          </p>
        ) : null}
      </div>
      <div className="rounded-xl border border-rule bg-paper-raised/60 p-5">
        <FolderInput aria-hidden="true" className="mb-2 size-4 text-ink-soft" />
        <h3 className="m-0 font-serif text-[19px] text-ink">
          Bring a journal over
        </h3>
        <p className="m-0 mt-1 text-[13px] text-ink-soft leading-relaxed">
          A Day One export, a folder of Markdown pages, or an export from this
          shelf. New days become pages; days you have already written keep your
          page and take the old one on below a rule.
        </p>
        <Button asChild className="mt-4" size="sm" variant="outline">
          <Link to="/import">
            <FolderInput data-icon="inline-start" />
            Open the import
          </Link>
        </Button>
      </div>
    </div>
  );
}
