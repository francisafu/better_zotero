import { defineConfig } from "zotero-plugin-scaffold";
import { copyFileSync, mkdirSync, renameSync } from "node:fs";
import pkg from "./package.json";

export default defineConfig({
  source: ["src", "addon"],
  dist: "build",
  name: pkg.config.addonName,
  id: pkg.config.addonID,
  namespace: pkg.config.addonRef,
  updateURL: "https://raw.githubusercontent.com/francisafu/better_zotero/main/update.json",
  xpiDownloadLink: "https://github.com/francisafu/better_zotero/releases/download/v{{version}}/{{xpiName}}.xpi",
  server: { asProxy: false },
  build: {
    assets: ["addon/**/*.*"],
    hooks: {
      "build:copyAssets": (ctx) => {
        const chromeDir = `${ctx.dist}/addon/chrome`;
        mkdirSync(chromeDir, { recursive: true });
        renameSync(`${ctx.dist}/addon/content`, `${chromeDir}/content`);
      },
      "build:makeUpdateJSON": (ctx) => {
        copyFileSync(`${ctx.dist}/update.json`, "update.json");
      },
    },
    define: {
      ...pkg.config,
      author: pkg.author,
      description: pkg.description,
      buildVersion: pkg.version,
      buildTime: "{{buildTime}}",
    },
    esbuildOptions: [
      {
        entryPoints: [{ in: "src/index.ts", out: pkg.config.addonRef }],
        define: { __env__: `"${process.env.NODE_ENV || "production"}"` },
        bundle: true,
        target: "firefox115",
        outdir: "build/addon/chrome/content/scripts",
      },
    ],
  },
});
