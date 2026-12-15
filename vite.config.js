import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base adapté à GitHub Pages (sous-chemin /tibial-load-tracker/)
export default defineConfig({
  plugins: [react()],
  base: process.env.GITHUB_PAGES === "false" ? "/" : "/tibial-load-tracker/",
});
