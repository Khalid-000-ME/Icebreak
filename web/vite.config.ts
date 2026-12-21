import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  server: { fs: { allow: [".."] } },
  build: {
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, "index.html"),
        dashboard: resolve(import.meta.dirname, "dashboard.html"),
        how: resolve(import.meta.dirname, "how.html"),
        activity: resolve(import.meta.dirname, "activity.html"),
      },
    },
  },
});
