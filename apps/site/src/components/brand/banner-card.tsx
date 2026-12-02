import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@mangowm/ui/components/button";
import { RadioGroup } from "@mangowm/ui/components/radio-group";
import { Separator } from "@mangowm/ui/components/separator";
import { toast } from "@mangowm/ui/components/toast";
import {
  BANNER_FIELDS,
  BANNER_FORMATS,
  BANNER_FIELD_LABELS,
  BANNER_HEIGHT,
  BANNER_MARKS,
  BANNER_MARK_LABELS,
  BANNER_WIDTH,
  bannerAltText,
  bannerFilename,
  type BannerField,
  type BannerFormat,
  type BannerMark,
} from "@/lib/banner";
import { renderBanner } from "@/lib/banner-render";
import { downloadBlob } from "@/lib/download";
import { Field, Option, setOption } from "./brand-controls";

interface Artifact {
  blob: Blob;
  url: string;
  field: BannerField;
  mark: BannerMark;
  format: BannerFormat;
}

export function BannerCard() {
  const [field, setField] = useState<BannerField>("black");
  const [mark, setMark] = useState<BannerMark>("color");
  const [format, setFormat] = useState<BannerFormat>("webp");
  const [artifact, setArtifact] = useState<Artifact | null>(null);
  const [failed, setFailed] = useState(false);
  const urlRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);

    renderBanner({ field, mark, format })
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = url;
        setArtifact({ blob, url, field, mark, format });
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        console.error("Banner render failed:", cause);
        setFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [field, mark, format]);

  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const current =
    artifact?.field === field && artifact?.mark === mark && artifact?.format === format;
  const pending = !current && !failed;

  const handleDownload = () => {
    if (!artifact) return;
    const filename = bannerFilename(artifact.field, artifact.mark, artifact.format);
    downloadBlob(artifact.blob, filename);
    toast.add({ type: "success", description: `Downloaded ${filename}` });
  };

  return (
    <section aria-label="Banner" className="mt-6">
      <div className="grid overflow-hidden rounded-[28px] border border-border bg-card shadow-[0_30px_70px_-55px_oklch(0_0_0/0.55)] lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="brand-stage" aria-busy={pending}>
          <div className="relative" style={{ width: "min(100%, 34rem)" }}>
            {artifact ? (
              <img
                src={artifact.url}
                alt={bannerAltText(artifact.field, artifact.mark)}
                width={BANNER_WIDTH}
                height={BANNER_HEIGHT}
                className="brand-canvas block h-auto w-full"
              />
            ) : (
              <div className="brand-canvas aspect-video w-full bg-muted" />
            )}

            {pending ? (
              <span className="absolute right-3 bottom-3 rounded-full bg-background/85 px-2.5 py-1 font-mono text-[0.6875rem] text-muted-foreground">
                Rendering…
              </span>
            ) : null}

            {failed ? (
              <span className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-muted-foreground">
                Couldn’t render the banner. Reload to try again.
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col border-t border-border p-5 lg:border-t-0 lg:border-l">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-display text-base font-bold tracking-[-0.01em] text-foreground">
              Banner
            </h2>
            <p className="font-mono text-xs text-muted-foreground">
              {BANNER_WIDTH} × {BANNER_HEIGHT} px
            </p>
          </div>

          <Separator className="my-4" />

          <div className="flex flex-col gap-4">
            <Field label="Background">
              <RadioGroup
                value={field}
                onValueChange={setOption(BANNER_FIELDS, setField)}
                className="grid grid-cols-2 gap-1.5"
              >
                {BANNER_FIELDS.map((value) => (
                  <Option key={value} id={`brand-banner-field-${value}`} value={value}>
                    {BANNER_FIELD_LABELS[value]}
                  </Option>
                ))}
              </RadioGroup>
            </Field>

            <Field label="Logo">
              <RadioGroup
                value={mark}
                onValueChange={setOption(BANNER_MARKS, setMark)}
                className="grid grid-cols-2 gap-1.5"
              >
                {BANNER_MARKS.map((value) => (
                  <Option key={value} id={`brand-banner-mark-${value}`} value={value}>
                    {BANNER_MARK_LABELS[value]}
                  </Option>
                ))}
              </RadioGroup>
            </Field>

            <Field label="Format">
              <RadioGroup
                value={format}
                onValueChange={setOption(BANNER_FORMATS, setFormat)}
                className="grid grid-cols-3 gap-1.5"
              >
                {BANNER_FORMATS.map((value) => (
                  <Option key={value} id={`brand-banner-format-${value}`} value={value}>
                    {value.toUpperCase()}
                  </Option>
                ))}
              </RadioGroup>
            </Field>
          </div>

          <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
            The wordmark stays inside the central 80% for 2:1 and 3:1 crops.
          </p>

          <div className="mt-auto flex flex-col gap-4 pt-5">
            <Separator />

            <Button
              size="lg"
              className="h-10 w-full rounded-full text-sm font-semibold"
              disabled={!current}
              onClick={handleDownload}
            >
              <Download className="size-4" />
              Download {format.toUpperCase()}
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
