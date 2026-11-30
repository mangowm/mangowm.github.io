import type { WakuRouteConfig } from "fumapress";
import mangowmLogo from "@mangowm/assets/logos/mangowm.svg";

export function getConfig() {
  return {
    render: "static",
    data: { title: "Documentation", description: "mangowm and mangobar documentation." },
  } satisfies WakuRouteConfig;
}

function WindowsPreview() {
  return (
    <div aria-hidden="true" className="grid h-full grid-cols-5 grid-rows-2 gap-2 p-4">
      <div className="col-span-3 row-span-2 rounded-md border-2 border-fd-primary bg-fd-background" />
      <div className="col-span-2 rounded-md border border-fd-border bg-fd-background" />
      <div className="col-span-2 rounded-md border border-fd-border bg-fd-background" />
    </div>
  );
}

function BarPreview() {
  return (
    <div aria-hidden="true" className="flex h-full flex-col p-4">
      <div className="flex items-center justify-between gap-3 rounded-md border border-fd-border bg-fd-background px-3 py-2">
        <div className="flex gap-1.5">
          <span className="h-2.5 w-6 rounded-sm bg-fd-primary" />
          <span className="h-2.5 w-3 rounded-sm bg-fd-border" />
          <span className="h-2.5 w-3 rounded-sm bg-fd-border" />
          <span className="h-2.5 w-3 rounded-sm bg-fd-border" />
        </div>
        <span className="h-2.5 w-20 rounded-sm bg-fd-border" />
        <div className="flex gap-1.5">
          <span className="h-2.5 w-8 rounded-sm bg-fd-border" />
          <span className="h-2.5 w-8 rounded-sm bg-fd-border" />
          <span className="h-2.5 w-10 rounded-sm bg-fd-primary/70" />
        </div>
      </div>
      <div className="mt-2 flex-1 rounded-md border border-dashed border-fd-border" />
    </div>
  );
}

const projects = [
  {
    name: "mangowm",
    description: "Wayland compositor",
    href: "/docs/wm/",
    preview: <WindowsPreview />,
  },
  {
    name: "mangobar",
    description: "Wayland status bar for mangowm.",
    href: "/docs/bar/",
    preview: <BarPreview />,
  },
];

export default function Page() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-5xl flex-col justify-center px-6 py-16 sm:px-10">
      <div className="flex items-center gap-4">
        <img src={mangowmLogo} alt="" aria-hidden="true" className="size-10 sm:size-12" />
        <h1 className="text-4xl font-semibold tracking-tighter sm:text-6xl">mango</h1>
      </div>
      <p className="mt-5 text-lg leading-7 text-fd-muted-foreground">
        A Wayland compositor and companion status bar.
      </p>

      <nav aria-label="Documentation" className="mt-12 grid gap-5 sm:grid-cols-2">
        {projects.map((project) => (
          <a
            key={project.name}
            href={project.href}
            className="group flex flex-col overflow-hidden rounded-xl border border-fd-border bg-fd-card transition-[border-color,transform] hover:-translate-y-0.5 hover:border-fd-primary focus-visible:ring-2 focus-visible:ring-fd-primary focus-visible:ring-offset-2 focus-visible:ring-offset-fd-background focus-visible:outline-none"
          >
            <div className="h-44 border-b border-fd-border bg-fd-muted/50">{project.preview}</div>
            <div className="flex flex-1 flex-col p-6">
              <h2 className="text-2xl font-semibold tracking-tight group-hover:text-fd-primary">
                {project.name}
              </h2>
              <p className="mt-2 leading-6 text-fd-muted-foreground">{project.description}</p>
            </div>
          </a>
        ))}
      </nav>
    </main>
  );
}
