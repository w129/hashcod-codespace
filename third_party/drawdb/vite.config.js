import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Hashcod: DRAWDB_BASE sets the public path (the platform serves the app under /apps/drawdb/).
export default defineConfig({
  base: process.env.DRAWDB_BASE || "/",
  plugins: [react()],
});
