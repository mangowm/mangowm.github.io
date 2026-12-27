import { Grid3x3Icon } from "lucide-react";
import type { SectionMeta } from "@/lib/presentation/section-types";
import { OverviewPanel } from "./OverviewPanel";

export const overviewMeta: SectionMeta = {
  id: "overview",
  label: "Overview",
  icon: <Grid3x3Icon />,
  panel: OverviewPanel,
  parentId: "layout",
  keywords: [
    "overview",
    "hotarea",
    "corner",
    "grid",
    "tab",
    "gap",
    "overview gap",
    "workspace overview",
    "dim",
    "scroll",
    "drag",
  ],
  fields: [
    { configKey: "enable_hotarea" },
    { configKey: "hotarea_size" },
    { configKey: "hotarea_corner" },
    { configKey: "overview_gap_inner" },
    { configKey: "overview_gap_outer" },
    { configKey: "workspace_overview_focused_dim_opacity" },
    { configKey: "workspace_overview_unfocused_dim_opacity" },
    { configKey: "workspace_overview_border_width" },
    { configKey: "workspace_overview_gap" },
    { configKey: "workspace_overview_drag_threshold" },
    { configKey: "workspace_overview_occupied_keep_seen_tags" },
    { configKey: "workspace_overview_scroll_direction" },
    { configKey: "workspace_overview_scroll_ratio" },
    { configKey: "workspace_overview_drag_scroll_speed" },
    { configKey: "workspace_overview_scroll_decel_start_interval" },
    { configKey: "workspace_overview_scroll_decel_gain" },
  ],
};
