import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  base: "./", // relative paths, so the build works under a GitHub Pages repo subpath
  server: { fs: { allow: [".."] } },
  build: {
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, "index.html"),
        dashboard: resolve(import.meta.dirname, "dashboard.html"),
        how: resolve(import.meta.dirname, "how.html"),
        activity: resolve(import.meta.dirname, "activity.html"),
        verify: resolve(import.meta.dirname, "verify.html"),
        account: resolve(import.meta.dirname, "account.html"),
      },
    },
  },
});
