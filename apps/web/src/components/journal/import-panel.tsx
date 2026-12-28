import { formatCount, plural } from "@repo/mongo/shared";
import { Link, useRouter } from "@tanstack/react-router";
import {
  BookCopy,
  CircleAlert,
  CircleCheck,
  FileArchive,
  FolderOpen,
  Library,
} from "lucide-react";
import { type DragEvent, useCallback, useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { Progress } from "#/components/ui/progress";
import { Spinner } from "#/components/ui/spinner";
import {
  type ImportPhase,
  type ImportProgress,
  type ImportReport,
  runImport,
} from "#/lib/import/run";
import {
  openSource,
  type PickedFile,
  pickedFromDataTransfer,
  pickedFromList,
} from "#/lib/import/source";

const PERCENT = 100;

const PHASE_COPY: Record<ImportPhase, string> = {
  done: "Done.",
  finishing: "Naming volumes and setting the shelf…",
  media: "Attaching photos and clips…",
  pages: "Writing pages…",
  reading: "Reading what you dropped…",
};

const FORMATS = [
  {
    icon: FileArchive,
    name: "Day One",
    note: "In Day One choose Export, then JSON. Drop the .zip here as it comes, photos and all.",
  },
  {
    icon: FolderOpen,
    name: "A folder of Markdown",
    note: "Obsidian or Logseq daily notes, or any folder of pages named by date. Images they link to come along.",
  },
  {
    icon: Library,
    name: "An export from this shelf",
    note: "Everything comes back as it was, named volumes and settings included.",
  },
] as const;

type State =
  | { kind: "idle" }
  | { kind: "running"; progress: ImportProgress; source: string }
  | { kind: "done"; report: ImportReport; source: string }
  | { kind: "failed"; message: string };

interface ImportPanelProps {
  mediaEnabled: boolean;
}

/** The drop zone and what happens after: a report of what was brought over. */
export function ImportPanel({ mediaEnabled }: ImportPanelProps) {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: "idle" });
  const [dragging, setDragging] = useState(false);
  const zipInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);

  const start = useCallback(
    async (picked: PickedFile[]) => {
      if (picked.length === 0) {
        return;
      }
      const controller = new AbortController();
      abort.current = controller;
      const name =
        picked.length === 1 ? (picked[0]?.file.name ?? "files") : "the folder";
      setState({
        kind: "running",
        progress: { done: 0, phase: "reading", total: 0 },
        source: name,
      });
      try {
        const source = await openSource(picked);
        const report = await runImport(source, {
          mediaEnabled,
          onProgress: (progress) =>
            setState({ kind: "running", progress, source: source.name }),
          signal: controller.signal,
        });
        setState({ kind: "done", report, source: source.name });
        await router.invalidate();
      } catch (error) {
        setState({
          kind: "failed",
          message:
            error instanceof Error ? error.message : "The import failed.",
        });
      } finally {
        abort.current = null;
      }
    },
    [mediaEnabled, router]
  );

  const onDrop = async (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    if (state.kind === "running") {
      return;
    }
    await start(await pickedFromDataTransfer(event.dataTransfer));
  };

  const onDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    if (!dragging) {
      setDragging(true);
    }
  };

  const onDragLeave = (event: DragEvent<HTMLElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
      return;
    }
    setDragging(false);
  };

  if (state.kind === "running") {
    return <Running onStop={() => abort.current?.abort()} state={state} />;
  }

  return (
    <div className="flex flex-col gap-8">
      {state.kind === "done" ? (
        <Report report={state.report} source={state.source} />
      ) : null}
      {state.kind === "failed" ? (
        <p
          className="m-0 flex items-start gap-2 rounded-lg border border-accent/40 bg-paper-raised px-4 py-3 text-[14px] text-ink"
          role="alert"
        >
          <CircleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-accent"
          />
          {state.message}
        </p>
      ) : null}

      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: the drop target wraps real buttons for keyboard users */}
      <section
        aria-label="Drop a journal here"
        className="flex flex-col items-center rounded-2xl border border-rule-strong border-dashed bg-paper-raised/40 px-6 py-12 text-center transition-colors data-[dragging=true]:border-accent data-[dragging=true]:bg-paper-raised"
        data-dragging={dragging || undefined}
        onDragLeave={onDragLeave}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        <input
          accept=".zip,application/zip"
          aria-label="Choose a Day One export"
          className="sr-only"
          onChange={(event) => {
            if (event.target.files) {
              start(pickedFromList(event.target.files));
              event.target.value = "";
            }
          }}
          ref={zipInput}
          type="file"
        />
        <input
          aria-label="Choose a folder of Markdown pages"
          className="sr-only"
          multiple
          onChange={(event) => {
            if (event.target.files) {
              start(pickedFromList(event.target.files));
              event.target.value = "";
            }
          }}
          ref={folderInput}
          type="file"
          // @ts-expect-error: a folder picker, which React does not type.
          webkitdirectory=""
        />
        <span
          aria-hidden="true"
          className="mb-4 flex size-14 items-center justify-center rounded-full border border-rule bg-paper text-ink-soft"
        >
          <BookCopy className="size-6" />
        </span>
        <h2 className="m-0 font-serif text-[24px] text-ink">
          Drop your old journal here
        </h2>
        <p className="m-0 mt-2 max-w-[46ch] text-[14.5px] text-ink-soft">
          A Day One export, a folder of Markdown pages, or an export from this
          shelf. Nothing already written here is overwritten.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          <Button onClick={() => zipInput.current?.click()} type="button">
            <FileArchive data-icon="inline-start" />
            Choose a .zip
          </Button>
          <Button
            onClick={() => folderInput.current?.click()}
            type="button"
            variant="outline"
          >
            <FolderOpen data-icon="inline-start" />
            Choose a folder
          </Button>
        </div>
        {mediaEnabled ? null : (
          <p className="m-0 mt-5 text-[12.5px] text-ink-faint">
            This deployment keeps words only, so photos and clips will be left
            behind.
          </p>
        )}
      </section>

      <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-3">
        {FORMATS.map(({ icon: Icon, name, note }) => (
          <li
            className="rounded-xl border border-rule bg-paper-raised/60 p-4"
            key={name}
          >
            <Icon aria-hidden="true" className="mb-2 size-4 text-ink-soft" />
            <h3 className="m-0 font-medium text-[14.5px] text-ink">{name}</h3>
            <p className="m-0 mt-1 text-[13px] text-ink-soft leading-relaxed">
              {note}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Running({
  onStop,
  state,
}: {
  onStop: () => void;
  state: Extract<State, { kind: "running" }>;
}) {
  const { done, phase, total } = state.progress;
  const fraction = total > 0 ? done / total : 0;
  return (
    <section
      aria-busy="true"
      aria-live="polite"
      className="rounded-2xl border border-rule bg-paper-raised/60 px-6 py-10"
    >
      <p className="kicker mb-2">Bringing over {state.source}</p>
      <p className="m-0 flex items-center gap-2 font-serif text-[22px] text-ink">
        <Spinner className="size-4" />
        {PHASE_COPY[phase]}
      </p>
      <Progress
        aria-label={PHASE_COPY[phase]}
        className="mt-5"
        value={fraction * PERCENT}
      />
      <p className="m-0 mt-2 text-[13px] text-ink-faint tabular-nums">
        {total > 0 ? `${formatCount(done)} of ${formatCount(total)}` : "…"}
      </p>
      <Button
        className="mt-6"
        onClick={onStop}
        size="sm"
        type="button"
        variant="outline"
      >
        Stop
      </Button>
      <p className="m-0 mt-3 text-[12.5px] text-ink-faint">
        Keep this tab open. If you stop or lose the connection, drop the same
        export again and it carries on where it left off.
      </p>
    </section>
  );
}

function Report({ report, source }: { report: ImportReport; source: string }) {
  const { media, pages } = report;
  const problems = [
    ...report.warnings,
    ...report.skipped.map((item) => `${item.path}: ${item.reason}`),
  ];
  return (
    <section className="rounded-2xl border border-rule bg-paper-raised px-6 py-7">
      <p className="m-0 flex items-center gap-2 font-serif text-[24px] text-ink">
        <CircleCheck aria-hidden="true" className="size-5 text-accent" />
        {pages.created + pages.merged > 0
          ? `${plural(pages.created + pages.merged, "page")} on the shelf.`
          : "Nothing new to add."}
      </p>
      <p className="m-0 mt-2 text-[14px] text-ink-soft">
        From {source}: {plural(pages.created, "new page")}
        {pages.merged > 0
          ? `, ${plural(pages.merged, "day")} added to below a rule`
          : ""}
        {pages.skipped > 0
          ? `, ${plural(pages.skipped, "page")} already here`
          : ""}
        {media.attached > 0
          ? `; ${plural(media.attached, "photo or clip", "photos and clips")} attached`
          : ""}
        {media.skipped > 0 ? `, ${media.skipped} already attached` : ""}
        {media.failed > 0 ? `, ${media.failed} could not be attached` : ""}
        {report.volumes > 0
          ? `; ${plural(report.volumes, "volume")} named`
          : ""}
        .
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button asChild size="sm">
          <Link to="/">
            <Library data-icon="inline-start" />
            See the shelf
          </Link>
        </Button>
      </div>
      {problems.length > 0 ? (
        <details className="mt-5 text-[13px] text-ink-soft">
          <summary className="cursor-pointer text-ink">
            {plural(problems.length, "thing")} left behind
          </summary>
          <ul className="m-0 mt-2 max-h-64 list-disc overflow-y-auto pl-5">
            {problems.map((problem) => (
              <li className="break-all" key={problem}>
                {problem}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
