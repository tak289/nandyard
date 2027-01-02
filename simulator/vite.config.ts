import { existsSync, readdirSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

/** Folder of the prepared Pyodide below public/, see tools/prepare_pyodide.mjs. Its name changes with its content. */
const pyodide = (existsSync("public/pyodide") ? readdirSync("public/pyodide", { withFileTypes: true }) : []).find((entry) => entry.isDirectory());
if (!pyodide) console.warn("public/pyodide is missing, run: make pyodide");

/** Policy for hosts that cannot send headers, such as GitHub Pages. nginx.conf sends a stricter one as a header. */
const POLICY = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; "
  + "connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";

/** Writes the policy into the built page. The development server needs inline styles, so it stays without. */
const contentSecurityPolicy = (): Plugin => ({
  name: "content-security-policy",
  apply: "build",
  transformIndexHtml: () => [
    { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: POLICY }, injectTo: "head-prepend" },
  ],
});

// Relative base: the finished page runs under any path, also behind a reverse proxy or as a GitHub project page.
export default defineConfig({
  base: "./",
  define: { __PYODIDE__: JSON.stringify(pyodide ? `pyodide/${pyodide.name}/` : "pyodide/") },
  plugins: [contentSecurityPolicy()],
  // Two pages: the workbench and the help.
  build: { outDir: "dist", target: "es2022", sourcemap: true, rollupOptions: { input: { index: "index.html", help: "help.html" } } },
  worker: { format: "es" },
  server: { port: 8090 },
  preview: { port: 8090 },
});
