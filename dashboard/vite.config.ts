import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  server: {
    // lokal ishlab chiqishda backend (npm run dev) ga proxy
    proxy: {
      "/api": "http://localhost:8080",
      "/ws": { target: "ws://localhost:8080", ws: true },
    },
  },
  build: { chunkSizeWarningLimit: 2000, rollupOptions: { input: { main: "index.html", miya: "miya/index.html" } } },
});
