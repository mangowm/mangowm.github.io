import path from "node:path";
import { defineConfig } from "vite-plus";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";

export default defineConfig({
  run: {
    tasks: {
      "showcase:generate": {
        command: "node scripts/generate-showcase.ts",
        cache: false,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  plugins: [
    tailwindcss(),
    tanstackStart({
      prerender: {
        enabled: true,
        crawlLinks: false,
      },
      sitemap: {
        enabled: true,
        host: "https://mangowm.github.io",
      },
    }),
    react(),
    babel({
      plugins: ["babel-plugin-react-compiler"],
    }),
    nitro({
      preset: "github_pages",
      prerender: { ignore: ["/docs", "/settings"] },
    }),
  ],
});
