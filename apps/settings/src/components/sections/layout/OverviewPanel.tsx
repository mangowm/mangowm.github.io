import {
  useConfigStore,
  useConfigBool,
  useConfigStr,
  useGlobalFloat,
  useGlobalInt,
} from "@/lib/config/store";
import { globalMax, globalMin, globalOptions } from "@/lib/config/schema-meta";
import type { PanelProps } from "@/lib/presentation/section-types";
import { useFocusField } from "@/lib/use-focus-field";
import {
  PanelShell,
  PanelHeader,
  SectionCard,
  ToggleRow,
  SliderRow,
  SelectRow,
} from "@/components/primitives/section-ui";

const CORNER_OPTIONS = globalOptions("hotarea_corner") ?? [];
const WS_OVERVIEW_SCROLL_DIR_OPTIONS = globalOptions("workspace_overview_scroll_direction") ?? [];

export function OverviewPanel({ focusKey }: PanelProps) {
  const fieldRef = useFocusField(focusKey);
  const setValue = useConfigStore((s) => s.setValue);

  const tb = (key: string) => (v: boolean) => setValue(key, v ? "1" : "0");

  const enableHotarea = useConfigBool("enable_hotarea");
  const hotareaSize = useGlobalInt("hotarea_size");
  const hotareaCorner = useGlobalInt("hotarea_corner");
  const overview_gap_inner = useGlobalInt("overview_gap_inner");
  const overview_gap_outer = useGlobalInt("overview_gap_outer");

  const wsFocusedDim = useGlobalFloat("workspace_overview_focused_dim_opacity");
  const wsUnfocusedDim = useGlobalFloat("workspace_overview_unfocused_dim_opacity");
  const wsBorderWidth = useGlobalInt("workspace_overview_border_width");
  const wsGap = useGlobalInt("workspace_overview_gap");
  const wsDragThreshold = useGlobalInt("workspace_overview_drag_threshold");
  const wsKeepSeenTags = useConfigBool("workspace_overview_occupied_keep_seen_tags");
  const wsScrollDirection = useConfigStr("workspace_overview_scroll_direction");
  const wsScrollRatio = useGlobalFloat("workspace_overview_scroll_ratio");
  const wsDragScrollSpeed = useGlobalFloat("workspace_overview_drag_scroll_speed");
  const wsDecelStartInterval = useGlobalInt("workspace_overview_scroll_decel_start_interval");
  const wsDecelGain = useGlobalFloat("workspace_overview_scroll_decel_gain");

  return (
    <PanelShell>
      <PanelHeader
        title="Overview"
        description="Configure overview and workspace overview: hot-corner activation, layout, and workspace preview behavior."
        separator={false}
      />

      <div className="mb-5">
        <SectionCard title="Activation">
          <div ref={fieldRef("enable_hotarea")}>
            <ToggleRow
              configKey="enable_hotarea"
              value={enableHotarea}
              onChange={tb("enable_hotarea")}
            />
          </div>
          <div ref={fieldRef("hotarea_size")}>
            <SliderRow
              configKey="hotarea_size"
              value={hotareaSize}
              min={globalMin("hotarea_size") ?? 1}
              max={globalMax("hotarea_size") ?? 200}
              step={1}
              unit="px"
              enabled={enableHotarea}
              onChange={(v) => setValue("hotarea_size", String(Math.round(v)))}
            />
          </div>
          <div ref={fieldRef("hotarea_corner")}>
            <SelectRow
              configKey="hotarea_corner"
              value={String(hotareaCorner)}
              options={CORNER_OPTIONS}
              enabled={enableHotarea}
              onChange={(v) => setValue("hotarea_corner", v)}
            />
          </div>
        </SectionCard>
      </div>

      <div className="mb-5">
        <SectionCard title="Gaps">
          <div ref={fieldRef("overview_gap_inner")}>
            <SliderRow
              configKey="overview_gap_inner"
              value={overview_gap_inner}
              min={globalMin("overview_gap_inner") ?? 0}
              max={globalMax("overview_gap_inner") ?? 200}
              step={1}
              unit="px"
              onChange={(v) => setValue("overview_gap_inner", String(Math.round(v)))}
            />
          </div>
          <div ref={fieldRef("overview_gap_outer")}>
            <SliderRow
              configKey="overview_gap_outer"
              value={overview_gap_outer}
              min={globalMin("overview_gap_outer") ?? 0}
              max={globalMax("overview_gap_outer") ?? 200}
              step={1}
              unit="px"
              onChange={(v) => setValue("overview_gap_outer", String(Math.round(v)))}
            />
          </div>
        </SectionCard>
      </div>

      <div className="mb-5">
        <SectionCard title="Workspace Overview">
          <div ref={fieldRef("workspace_overview_focused_dim_opacity")}>
            <SliderRow
              configKey="workspace_overview_focused_dim_opacity"
              value={wsFocusedDim}
              min={globalMin("workspace_overview_focused_dim_opacity") ?? 0}
              max={globalMax("workspace_overview_focused_dim_opacity") ?? 1}
              step={0.01}
              onChange={(v) => setValue("workspace_overview_focused_dim_opacity", v.toFixed(2))}
            />
          </div>
          <div ref={fieldRef("workspace_overview_unfocused_dim_opacity")}>
            <SliderRow
              configKey="workspace_overview_unfocused_dim_opacity"
              value={wsUnfocusedDim}
              min={globalMin("workspace_overview_unfocused_dim_opacity") ?? 0}
              max={globalMax("workspace_overview_unfocused_dim_opacity") ?? 1}
              step={0.01}
              onChange={(v) => setValue("workspace_overview_unfocused_dim_opacity", v.toFixed(2))}
            />
          </div>
          <div ref={fieldRef("workspace_overview_border_width")}>
            <SliderRow
              configKey="workspace_overview_border_width"
              value={wsBorderWidth}
              min={globalMin("workspace_overview_border_width") ?? 0}
              max={globalMax("workspace_overview_border_width") ?? 100}
              step={1}
              unit="px"
              onChange={(v) => setValue("workspace_overview_border_width", String(Math.round(v)))}
            />
          </div>
          <div ref={fieldRef("workspace_overview_gap")}>
            <SliderRow
              configKey="workspace_overview_gap"
              value={wsGap}
              min={globalMin("workspace_overview_gap") ?? 0}
              max={globalMax("workspace_overview_gap") ?? 1000}
              step={1}
              unit="px"
              onChange={(v) => setValue("workspace_overview_gap", String(Math.round(v)))}
            />
          </div>
          <div ref={fieldRef("workspace_overview_drag_threshold")}>
            <SliderRow
              configKey="workspace_overview_drag_threshold"
              value={wsDragThreshold}
              min={globalMin("workspace_overview_drag_threshold") ?? 0}
              max={globalMax("workspace_overview_drag_threshold") ?? 1000}
              step={1}
              unit="px"
              onChange={(v) => setValue("workspace_overview_drag_threshold", String(Math.round(v)))}
            />
          </div>
          <div ref={fieldRef("workspace_overview_occupied_keep_seen_tags")}>
            <ToggleRow
              configKey="workspace_overview_occupied_keep_seen_tags"
              value={wsKeepSeenTags}
              onChange={tb("workspace_overview_occupied_keep_seen_tags")}
            />
          </div>
        </SectionCard>
      </div>

      <div className="mb-5">
        <SectionCard title="Workspace Overview Scroll">
          <div ref={fieldRef("workspace_overview_scroll_direction")}>
            <SelectRow
              configKey="workspace_overview_scroll_direction"
              value={wsScrollDirection}
              options={WS_OVERVIEW_SCROLL_DIR_OPTIONS}
              onChange={(v) => setValue("workspace_overview_scroll_direction", v)}
            />
          </div>
          <div ref={fieldRef("workspace_overview_scroll_ratio")}>
            <SliderRow
              configKey="workspace_overview_scroll_ratio"
              value={wsScrollRatio}
              min={globalMin("workspace_overview_scroll_ratio") ?? 0.1}
              max={globalMax("workspace_overview_scroll_ratio") ?? 1}
              step={0.01}
              onChange={(v) => setValue("workspace_overview_scroll_ratio", v.toFixed(2))}
            />
          </div>
          <div ref={fieldRef("workspace_overview_drag_scroll_speed")}>
            <SliderRow
              configKey="workspace_overview_drag_scroll_speed"
              value={wsDragScrollSpeed}
              min={globalMin("workspace_overview_drag_scroll_speed") ?? 0.1}
              max={globalMax("workspace_overview_drag_scroll_speed") ?? 10}
              step={0.1}
              onChange={(v) => setValue("workspace_overview_drag_scroll_speed", v.toFixed(2))}
            />
          </div>
          <div ref={fieldRef("workspace_overview_scroll_decel_start_interval")}>
            <SliderRow
              configKey="workspace_overview_scroll_decel_start_interval"
              value={wsDecelStartInterval}
              min={globalMin("workspace_overview_scroll_decel_start_interval") ?? 1}
              max={globalMax("workspace_overview_scroll_decel_start_interval") ?? 1000}
              step={1}
              unit="ms"
              onChange={(v) =>
                setValue("workspace_overview_scroll_decel_start_interval", String(Math.round(v)))
              }
            />
          </div>
          <div ref={fieldRef("workspace_overview_scroll_decel_gain")}>
            <SliderRow
              configKey="workspace_overview_scroll_decel_gain"
              value={wsDecelGain}
              min={globalMin("workspace_overview_scroll_decel_gain") ?? 0}
              max={globalMax("workspace_overview_scroll_decel_gain") ?? 1}
              step={0.01}
              onChange={(v) => setValue("workspace_overview_scroll_decel_gain", v.toFixed(2))}
            />
          </div>
        </SectionCard>
      </div>
    </PanelShell>
  );
}
