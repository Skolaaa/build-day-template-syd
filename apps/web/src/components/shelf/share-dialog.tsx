import { localToday, type ShelfOrder, type Volume } from "@repo/mongo/shared";
import { Download, Moon, Share2, Sun } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "#/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/components/ui/dialog";
import { useResolvedTheme } from "#/hooks/use-resolved-theme";
import { track } from "#/lib/analytics";
import {
  renderShelfImage,
  type ShareSpec,
  type ShareTheme,
} from "#/lib/share-image";
import { cn } from "#/lib/utils";

/** Device pixels per logical pixel in the saved file: crisp on any screen. */
const EXPORT_SCALE = 2;

const THEMES: { icon: typeof Sun; key: ShareTheme; label: string }[] = [
  { icon: Sun, key: "light", label: "Day" },
  { icon: Moon, key: "dark", label: "Night" },
];

interface ShareShelfDialogProps {
  currentPeriodKey: string;
  order: ShelfOrder;
  volumes: Volume[];
}

function pageFonts(): ShareSpec["fonts"] {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) =>
    style.getPropertyValue(name).trim() || fallback;
  return {
    sans: read("--font-sans", "sans-serif"),
    serif: read("--font-serif", "Georgia, serif"),
  };
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error("The picture could not be made."));
      }
    }, "image/png");
  });
}

function canShareFiles(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [new File([], "shelf.png")] })
  );
}

/**
 * A picture of the shelf to send to someone: every book as cloth, the years
 * in the wood, and not a word of any page. Drawn in the browser, so nothing
 * leaves the journal to make it.
 */
export function ShareShelfDialog({
  currentPeriodKey,
  order,
  volumes,
}: ShareShelfDialogProps) {
  const current = useResolvedTheme();
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<ShareTheme>(current);
  const [busy, setBusy] = useState<"download" | "share" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shareable, setShareable] = useState(false);
  // The dialog mounts its content a beat after it opens, so the canvas is
  // state, not a ref: the drawing effect runs once the element is there.
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);

  // The preview follows the page's own light when the dialog opens.
  useEffect(() => {
    if (open) {
      setTheme(current);
      setShareable(canShareFiles());
      setError(null);
    }
  }, [current, open]);

  const spec = useCallback(
    (): ShareSpec => ({
      currentPeriodKey,
      fonts: pageFonts(),
      order,
      theme,
      volumes,
    }),
    [currentPeriodKey, order, theme, volumes]
  );

  // Redraw whenever the dialog is open and the light changes. The page's
  // fonts are web fonts, so wait for them before the first stroke.
  useEffect(() => {
    if (!(open && canvas)) {
      return;
    }
    let cancelled = false;
    document.fonts.ready.then(() => {
      if (!cancelled) {
        renderShelfImage(canvas, spec(), window.devicePixelRatio || 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [canvas, open, spec]);

  const picture = async (): Promise<File> => {
    const sheet = document.createElement("canvas");
    renderShelfImage(sheet, spec(), EXPORT_SCALE);
    const blob = await toBlob(sheet);
    return new File([blob], `life-on-a-shelf-${localToday()}.png`, {
      type: "image/png",
    });
  };

  const download = async () => {
    setBusy("download");
    setError(null);
    try {
      const file = await picture();
      const url = URL.createObjectURL(file);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file.name;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      track("share_image_created", {
        how: "download",
        theme,
        volumes: volumes.length,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save it.");
    } finally {
      setBusy(null);
    }
  };

  const share = async () => {
    setBusy("share");
    setError(null);
    try {
      const file = await picture();
      await navigator.share({ files: [file], title: "My shelf" });
      track("share_image_created", {
        how: "share",
        theme,
        volumes: volumes.length,
      });
    } catch (err) {
      // Closing the share sheet is not an error worth a sentence.
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setError(err instanceof Error ? err.message : "Could not share it.");
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger asChild>
        <Button size="sm" type="button" variant="outline">
          <Share2 data-icon="inline-start" />
          Share my shelf
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[760px]">
        <DialogHeader>
          <DialogTitle className="font-normal font-serif text-[22px] text-ink">
            A picture of your shelf
          </DialogTitle>
          <DialogDescription className="text-ink-soft">
            Spines only: the years and how full they are, never a title or a
            word of a page. It is drawn here in your browser.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between gap-3">
          <span className="kicker">Light</span>
          <fieldset className="relative m-0 inline-flex h-8 items-center gap-0.5 rounded-full border-0 bg-paper-sunk p-0.5 ring-1 ring-rule">
            <legend className="sr-only">Which light to draw it in</legend>
            {THEMES.map(({ icon: Icon, key, label }) => (
              <button
                aria-pressed={theme === key}
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] transition-colors",
                  theme === key
                    ? "bg-paper-raised text-ink shadow-[0_1px_2px_rgba(0,0,0,0.08)] ring-1 ring-rule-strong"
                    : "text-ink-faint hover:text-ink-soft"
                )}
                key={key}
                onClick={() => setTheme(key)}
                type="button"
              >
                <Icon aria-hidden="true" className="size-3.5" />
                {label}
              </button>
            ))}
          </fieldset>
        </div>

        <div className="max-h-[min(58vh,620px)] overflow-y-auto rounded-lg border border-rule bg-paper-sunk">
          <canvas
            aria-label="Your shelf, as a picture"
            className="block h-auto w-full"
            ref={setCanvas}
            role="img"
          />
        </div>

        <DialogFooter className="items-center">
          {error ? (
            <p className="m-0 mr-auto text-[13px] text-accent" role="alert">
              {error}
            </p>
          ) : null}
          <DialogClose asChild>
            <Button size="sm" type="button" variant="ghost">
              Close
            </Button>
          </DialogClose>
          {shareable ? (
            <Button
              disabled={busy !== null}
              onClick={share}
              size="sm"
              type="button"
              variant="outline"
            >
              <Share2 data-icon="inline-start" />
              {busy === "share" ? "Opening…" : "Share…"}
            </Button>
          ) : null}
          <Button
            disabled={busy !== null}
            onClick={download}
            size="sm"
            type="button"
          >
            <Download data-icon="inline-start" />
            {busy === "download" ? "Drawing…" : "Save the picture"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
