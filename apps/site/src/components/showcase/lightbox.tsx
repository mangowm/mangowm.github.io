import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, Play, X } from "lucide-react";
import { cn } from "cn";
import { Button } from "@mangowm/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@mangowm/ui/components/dialog";
import { useReducedMotion } from "@mangowm/ui/hooks/use-reduced-motion";
import { formatDate } from "@/lib/date";
import {
  entryMedia,
  imageSrc,
  imageSrcSet,
  type ShowcaseEntry,
  type ShowcaseImage,
  type ShowcaseMedia,
} from "@/lib/showcase-data";
import { videoMimeType } from "@/lib/showcase-media";
import { ShowcasePicture } from "./showcase-picture";

const LIGHTBOX_SIZES = "(min-width: 640px) calc(100vw - 3rem), calc(100vw - 1.5rem)";

function MediaUnavailable() {
  return (
    <div className="flex h-full w-full items-center justify-center text-sm text-white/30">
      Media unavailable
    </div>
  );
}

function VideoPlayer({ url, poster }: { url: string; poster?: string }) {
  const [failed, setFailed] = useState(false);
  const reducedMotion = useReducedMotion();

  if (failed) return <MediaUnavailable />;

  return (
    <div className="flex h-full w-full items-center justify-center">
      <video
        controls
        autoPlay={!reducedMotion}
        muted
        loop
        playsInline
        preload="metadata"
        poster={poster}
        onError={() => setFailed(true)}
        className="block max-h-full max-w-full rounded-lg"
      >
        <source src={url} type={videoMimeType(url)} />
        Your browser does not support video playback.
      </video>
    </div>
  );
}

function ImageMedia({ image, username }: { image: ShowcaseImage; username: string }) {
  const [failed, setFailed] = useState(false);

  if (failed) return <MediaUnavailable />;

  return (
    <ShowcasePicture
      image={image}
      alt={`${username}'s setup`}
      sizes={LIGHTBOX_SIZES}
      loading="eager"
      fetchPriority="high"
      decoding="async"
      onError={() => setFailed(true)}
      className="block max-h-full max-w-full rounded-lg object-contain"
    />
  );
}

function firstMedia(entry: ShowcaseEntry | undefined): ShowcaseMedia | undefined {
  return entry ? entryMedia(entry)[0] : undefined;
}

function lastMedia(entry: ShowcaseEntry | undefined): ShowcaseMedia | undefined {
  if (!entry) return undefined;
  const media = entryMedia(entry);
  return media[media.length - 1];
}

export function Lightbox({
  entries,
  initialIndex,
  onClose,
}: {
  entries: ShowcaseEntry[];
  initialIndex: number;
  onClose: () => void;
}) {
  const popupRef = useRef<HTMLDivElement>(null);
  const preloadCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const [position, setPosition] = useState({ entryIndex: initialIndex, mediaIndex: 0 });

  const entry = entries[position.entryIndex];
  const media = entry ? entryMedia(entry) : [];
  const safeMediaIndex = Math.min(position.mediaIndex, Math.max(media.length - 1, 0));
  const current = media[safeMediaIndex];

  useEffect(() => {
    if (!entry) return;

    const media = entryMedia(entry);
    const targets = new Map<string, ShowcaseImage>();
    const addTarget = (item: ShowcaseMedia | undefined) => {
      if (item?.type === "image" && !targets.has(item.image.base)) {
        targets.set(item.image.base, item.image);
      }
    };

    const prevItem =
      safeMediaIndex > 0 ? media[safeMediaIndex - 1] : lastMedia(entries[position.entryIndex - 1]);
    const nextItem =
      safeMediaIndex < media.length - 1
        ? media[safeMediaIndex + 1]
        : firstMedia(entries[position.entryIndex + 1]);

    addTarget(prevItem);
    addTarget(nextItem);

    const cache = preloadCacheRef.current;
    for (const key of cache.keys()) {
      if (!targets.has(key)) cache.delete(key);
    }

    for (const [key, image] of targets) {
      if (cache.has(key)) continue;
      const element = new Image();
      element.decoding = "async";
      element.fetchPriority = "low";
      element.sizes = LIGHTBOX_SIZES;
      element.srcset = imageSrcSet(image);
      element.src = imageSrc(image);
      cache.set(key, element);
    }
  }, [entries, entry, position.entryIndex, safeMediaIndex]);

  if (!entry) return null;

  const atFirst = position.entryIndex === 0 && safeMediaIndex === 0;
  const atLast = position.entryIndex === entries.length - 1 && safeMediaIndex === media.length - 1;

  const goPrev = () =>
    setPosition((currentPosition) => {
      const currentEntry = entries[currentPosition.entryIndex];
      if (!currentEntry) return currentPosition;
      const currentMedia = entryMedia(currentEntry);
      const currentMediaIndex = Math.min(
        currentPosition.mediaIndex,
        Math.max(currentMedia.length - 1, 0),
      );

      if (currentMediaIndex > 0) {
        return { ...currentPosition, mediaIndex: currentMediaIndex - 1 };
      }
      if (currentPosition.entryIndex === 0) return currentPosition;

      const previousEntry = entries[currentPosition.entryIndex - 1];
      const previousMedia = previousEntry ? entryMedia(previousEntry) : [];
      return {
        entryIndex: currentPosition.entryIndex - 1,
        mediaIndex: Math.max(previousMedia.length - 1, 0),
      };
    });

  const goNext = () =>
    setPosition((currentPosition) => {
      const currentEntry = entries[currentPosition.entryIndex];
      if (!currentEntry) return currentPosition;
      const currentMedia = entryMedia(currentEntry);
      const currentMediaIndex = Math.min(
        currentPosition.mediaIndex,
        Math.max(currentMedia.length - 1, 0),
      );

      if (currentMediaIndex < currentMedia.length - 1) {
        return { ...currentPosition, mediaIndex: currentMediaIndex + 1 };
      }
      if (currentPosition.entryIndex >= entries.length - 1) return currentPosition;

      return { entryIndex: currentPosition.entryIndex + 1, mediaIndex: 0 };
    });

  return (
    <Dialog
      open
      modal
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        ref={popupRef}
        initialFocus={popupRef}
        showCloseButton={false}
        overlayClassName="bg-black/80 supports-backdrop-filter:backdrop-blur-none data-open:animate-none data-closed:animate-none"
        onKeyDown={(event) => {
          if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
          if (event.target instanceof HTMLElement && event.target.closest("video")) return;

          if (event.key === "ArrowLeft") {
            event.preventDefault();
            goPrev();
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            goNext();
          }
        }}
        className="fixed inset-0 flex h-dvh w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none bg-black p-0 text-white ring-0 focus-visible:outline-none sm:max-w-none data-open:animate-none data-closed:animate-none"
      >
        <DialogTitle className="sr-only">
          {entry.username}&apos;s setup, item {safeMediaIndex + 1} of {media.length}
        </DialogTitle>

        <header className="flex shrink-0 items-center gap-4 px-4 py-3 sm:px-6">
          <span className="shrink-0 font-mono text-xs text-white/50 tabular-nums">
            {position.entryIndex + 1} / {entries.length}
          </span>

          <div className="flex min-w-0 flex-1 items-center justify-end gap-3 text-xs">
            <a
              href={`https://github.com/${entry.username}`}
              target="_blank"
              rel="noopener noreferrer"
              className="truncate font-semibold text-white/85 transition-colors hover:text-white focus-visible:underline"
            >
              @{entry.username}
            </a>
            {entry.added && (
              <span className="hidden shrink-0 text-white/40 sm:inline">
                {formatDate(entry.added)}
              </span>
            )}
            <a
              href={entry.dotfiles}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 font-medium text-white/60 transition-colors hover:text-white focus-visible:underline"
            >
              Dotfiles <ExternalLink size={8} strokeWidth={2.5} />
            </a>
            <DialogClose
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="shrink-0 rounded-full text-white/60 hover:bg-white/10 hover:text-white pointer-coarse:size-11"
                />
              }
            >
              <X size={14} />
              <span className="sr-only">Close</span>
            </DialogClose>
          </div>
        </header>

        <div className="flex min-h-0 flex-1 items-center justify-center px-3 py-2 sm:px-6">
          {current ? (
            current.type === "video" ? (
              <VideoPlayer
                key={current.url}
                url={current.url}
                poster={entry.screenshots[0] ? imageSrc(entry.screenshots[0]) : undefined}
              />
            ) : (
              <ImageMedia
                key={current.image.base}
                image={current.image}
                username={entry.username}
              />
            )
          ) : (
            <MediaUnavailable />
          )}
        </div>

        <footer className="flex shrink-0 items-center gap-2 px-3 py-3 sm:px-6">
          <Button
            variant="ghost"
            size="icon-lg"
            onClick={goPrev}
            disabled={atFirst}
            aria-label="Previous"
            className="touch-manipulation rounded-full text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-25 pointer-coarse:size-11"
          >
            <ArrowLeft size={16} />
          </Button>

          <div className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center justify-center gap-1">
            {media.length > 1 &&
              media.map((item, mediaItemIndex) => {
                const active = mediaItemIndex === safeMediaIndex;
                return (
                  <button
                    key={mediaItemIndex}
                    type="button"
                    onClick={() =>
                      setPosition((currentPosition) => ({
                        ...currentPosition,
                        mediaIndex: mediaItemIndex,
                      }))
                    }
                    aria-label={`${item.type === "video" ? "Video" : "Screenshot"} ${mediaItemIndex + 1}`}
                    aria-current={active ? "true" : undefined}
                    className="flex h-11 min-w-11 touch-manipulation items-center justify-center rounded-full border border-transparent focus-visible:border-ring"
                  >
                    {item.type === "video" ? (
                      <span
                        className={cn(
                          "transition-colors",
                          active ? "text-white" : "text-white/40 hover:text-white/70",
                        )}
                      >
                        <Play size={9} />
                      </span>
                    ) : (
                      <span
                        className={cn(
                          "block rounded-full transition-all duration-200",
                          active
                            ? "h-1.5 w-5 bg-white"
                            : "h-1.5 w-1.5 bg-white/30 hover:bg-white/60",
                        )}
                      />
                    )}
                  </button>
                );
              })}
          </div>

          <Button
            variant="ghost"
            size="icon-lg"
            onClick={goNext}
            disabled={atLast}
            aria-label="Next"
            className="touch-manipulation rounded-full text-white/70 hover:bg-white/10 hover:text-white disabled:opacity-25 pointer-coarse:size-11"
          >
            <ArrowRight size={16} />
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
