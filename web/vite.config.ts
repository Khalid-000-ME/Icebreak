import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  server: { fs: { allow: [".."] } },
  build: {
    rollupOptions: {
      input: {
        index: resolve(__dirname, "index.html"),
        dashboard: resolve(__dirname, "dashboard.html"),
        how: resolve(__dirname, "how.html"),
        activity: resolve(__dirname, "activity.html"),
      },
    },
  },
});
