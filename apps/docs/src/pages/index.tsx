import type { WakuRouteConfig } from "fumapress";

export function getConfig() {
  return {
    render: "static",
    data: { title: "Documentation", description: "mangowm and mangobar documentation." },
  } satisfies WakuRouteConfig;
}

export default function Page() {
  return (
    <main className="flex min-h-screen w-full items-center justify-center px-6 py-16">
      <div className="grid w-full max-w-3xl gap-4 sm:grid-cols-2">
        <a
          href="/docs/wm/"
          className="rounded-xl border bg-fd-card p-8 text-center text-2xl font-semibold transition-colors hover:border-fd-primary hover:text-fd-primary focus-visible:ring-2 focus-visible:ring-fd-primary focus-visible:outline-none"
        >
          mangowm
        </a>
        <a
          href="/docs/bar/"
          className="rounded-xl border bg-fd-card p-8 text-center text-2xl font-semibold transition-colors hover:border-fd-primary hover:text-fd-primary focus-visible:ring-2 focus-visible:ring-fd-primary focus-visible:outline-none"
        >
          mangobar
        </a>
      </div>
    </main>
  );
}
