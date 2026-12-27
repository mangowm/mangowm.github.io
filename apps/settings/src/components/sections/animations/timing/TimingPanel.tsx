import { useConfigStore, useGlobalInt } from "@/lib/config/store";
import type { PanelProps } from "@/lib/presentation/section-types";
import { useFocusField } from "@/lib/use-focus-field";
import {
  PanelShell,
  PanelHeader,
  SectionCard,
  SliderRow,
} from "@/components/primitives/section-ui";

export function TimingPanel({ focusKey }: PanelProps) {
  const fieldRef = useFocusField(focusKey);
  const setValue = useConfigStore((s) => s.setValue);

  const durMove = useGlobalInt("animation_duration_move");
  const durOpen = useGlobalInt("animation_duration_open");
  const durClose = useGlobalInt("animation_duration_close");
  const durTag = useGlobalInt("animation_duration_tag");
  const durOverview = useGlobalInt("animation_duration_overview");
  const durFocus = useGlobalInt("animation_duration_focus");
  const durWsOverviewOpen = useGlobalInt("animation_duration_workspace_overview_open");
  const durWsOverviewClose = useGlobalInt("animation_duration_workspace_overview_close");
  const durWsOverviewMove = useGlobalInt("animation_duration_workspace_overview_move");

  return (
    <PanelShell>
      <PanelHeader
        title="Animation Timing"
        description="Set the duration (in milliseconds) for each type of animation. Higher values = slower, more pronounced animations."
        separator={false}
      />

      <div className="mb-5">
        <SectionCard title="Durations (ms)">
          <div ref={fieldRef("animation_duration_move")}>
            <SliderRow
              configKey="animation_duration_move"
              value={durMove}
              step={10}
              unit="ms"
              onChange={(v) => setValue("animation_duration_move", String(v))}
            />
          </div>
          <div ref={fieldRef("animation_duration_open")}>
            <SliderRow
              configKey="animation_duration_open"
              value={durOpen}
              step={10}
              unit="ms"
              onChange={(v) => setValue("animation_duration_open", String(v))}
            />
          </div>
          <div ref={fieldRef("animation_duration_close")}>
            <SliderRow
              configKey="animation_duration_close"
              value={durClose}
              step={10}
              unit="ms"
              onChange={(v) => setValue("animation_duration_close", String(v))}
            />
          </div>
          <div ref={fieldRef("animation_duration_tag")}>
            <SliderRow
              configKey="animation_duration_tag"
              value={durTag}
              step={10}
              unit="ms"
              onChange={(v) => setValue("animation_duration_tag", String(v))}
            />
          </div>
          <div ref={fieldRef("animation_duration_overview")}>
            <SliderRow
              configKey="animation_duration_overview"
              value={durOverview}
              step={10}
              unit="ms"
              onChange={(v) => setValue("animation_duration_overview", String(v))}
            />
          </div>
          <div ref={fieldRef("animation_duration_focus")}>
            <SliderRow
              configKey="animation_duration_focus"
              value={durFocus}
              step={10}
              unit="ms"
              onChange={(v) => setValue("animation_duration_focus", String(v))}
            />
          </div>
          <div ref={fieldRef("animation_duration_workspace_overview_open")}>
            <SliderRow
              configKey="animation_duration_workspace_overview_open"
              value={durWsOverviewOpen}
              step={10}
              unit="ms"
              onChange={(v) => setValue("animation_duration_workspace_overview_open", String(v))}
            />
          </div>
          <div ref={fieldRef("animation_duration_workspace_overview_close")}>
            <SliderRow
              configKey="animation_duration_workspace_overview_close"
              value={durWsOverviewClose}
              step={10}
              unit="ms"
              onChange={(v) => setValue("animation_duration_workspace_overview_close", String(v))}
            />
          </div>
          <div ref={fieldRef("animation_duration_workspace_overview_move")}>
            <SliderRow
              configKey="animation_duration_workspace_overview_move"
              value={durWsOverviewMove}
              step={10}
              unit="ms"
              onChange={(v) => setValue("animation_duration_workspace_overview_move", String(v))}
            />
          </div>
        </SectionCard>
      </div>
    </PanelShell>
  );
}
