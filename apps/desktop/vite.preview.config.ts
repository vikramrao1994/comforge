import { defineConfig, mergeConfig } from "vite";
import base from "./vite.config.ts";

// The synthetic-data preview, built like the real bundle (same plugins, same policy) into its
// own directory. The packaged application is built from index.html only.
export default mergeConfig(
  base,
  defineConfig({
    build: { outDir: "dist-preview", rollupOptions: { input: "preview.html" } },
    preview: { port: 5184, strictPort: true },
  }),
);
