"use client";

import { usePathname } from "fumadocs-core/framework";
import mangowmLogo from "@mangowm/assets/logos/mangowm.svg";

export function NavTitle({ className }: { className?: string }) {
  const pathname = usePathname();
  const isBar = pathname.startsWith("/bar");

  return (
    <a href={isBar ? "/docs/bar" : "/docs/wm"} className={className}>
      <img src={mangowmLogo} alt="" width={20} height={20} />
      {isBar ? "mangobar" : "mangowm"}
    </a>
  );
}
