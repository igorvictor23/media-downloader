import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: {
    outDir: "../extension/popup/dist",
    emptyOutDir: true,
  },
});
