import { defineConfig } from "vite";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

export default defineConfig(({ mode }) => ({
  plugins: [{
    name: "development-simulator-manifest",
    apply: "build",
    writeBundle(options) {
      if (mode !== "development") return;
      const manifestFile = resolve(options.dir!, "manifest.json");
      const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
      const localHosts = ["http://localhost", "http://127.0.0.1"];
      const simulatorHosts = [...localHosts, "https://da-alerts.vercel.app"];
      manifest.host_permissions.push(...simulatorHosts.map(host => host + "/*"), "https://*.vercel.app/*", "https://api.da-alerts.com/*");
      const paths = ["/simulate", "/simulate?*", "/simulate/", "/simulate/?*"];
      const dashboardMatches: string[] = manifest.content_scripts[0].matches;
      const localDashboards = localHosts.flatMap(host =>
        dashboardMatches.map(match => match.replace("https://app.dataannotation.tech", host)),
      );
      manifest.content_scripts[0].matches.push(
        ...localDashboards,
        ...simulatorHosts.flatMap(host => paths.map(path => host + path)),
        ...localHosts.flatMap(host => [host + "/*test-page.html", host + "/*test-page.html?*"]),
      );
      writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
    },
  }],
  esbuild: {
    drop: mode !== "development" ? ["console", "debugger"] : [],
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    modulePreload: false,
    rollupOptions: {
      input: {
        background: resolve(__dirname, "src/background/index.ts"),
        popup: resolve(__dirname, "src/popup/popup.html"),
        content: resolve(__dirname, "src/content/index.ts"),
        offscreen: resolve(__dirname, "src/offscreen/offscreen.html"),
      },
      output: {
        // Chrome can inject the same classic script twice. Wrap its declarations
        // to avoid redeclaring them in the same document.
        banner: chunk => chunk.isEntry && chunk.name === "content" ? "(() => {" : "",
        footer: chunk => chunk.isEntry && chunk.name === "content" ? "})();" : "",
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name].js",
        assetFileNames: "assets/[name].[ext]",
      },
    },
    sourcemap: mode === "development",
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
}));
