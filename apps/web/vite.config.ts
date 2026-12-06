import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { securityHeaders } from "./security-headers.js";

export default defineConfig({
  preview: { headers: securityHeaders },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/node_modules\/(?:@tiptap|prosemirror-|marked)/.test(id))
            return "editor";
        },
      },
    },
  },
  plugins: [
    react(),
    {
      name: "production-security-headers",
      apply: "build",
      generateBundle() {
        const productionHeaders = Object.entries({
          ...securityHeaders,
          "Strict-Transport-Security": "max-age=31536000",
        });
        this.emitFile({
          type: "asset",
          fileName: "_headers",
          source:
            "/*\n" +
            productionHeaders
              .map(([name, value]) => `  ${name}: ${value}\n`)
              .join(""),
        });
        this.emitFile({
          type: "asset",
          fileName: "apache-headers.conf",
          source:
            "DirectoryIndex index.html\n" +
            '<Files "sw.js">\n' +
            "  ForceType text/javascript\n" +
            "</Files>\n" +
            productionHeaders
              .map(([name, value]) => `Header always set ${name} "${value}"\n`)
              .join(""),
        });
      },
    },
  ],
});
