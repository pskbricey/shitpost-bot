import { defineConfig } from "vite";
export default defineConfig({
  build: { outDir: "../src/slack_archiver/curator_web", emptyOutDir: true },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:8766",
      "/media": "http://127.0.0.1:8766",
    },
  },
});
