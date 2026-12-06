import { existsSync, readdirSync, readFileSync } from "fs";
import path from "path";
import type { Plugin } from "vite";

/* The static sign-in callback (public/auth/callback.html, copied from the Hub kit) is a plain page, not part of the bundle.
   It reads window.APP_CONFIG from /config.js and imports the kit from a URL. This plugin provides both, from the same
   values as the app, and copies the kit's JavaScript next to the page (/vendor/hub-kit/). The app itself imports the kit
   from node_modules (`hub/kit`). */

export interface HubAssetsOptions {
  supabaseUrl: string;
  supabaseKey: string;
  oauthClientId: string;
  hubUrl: string;
}

const KIT_DIR = [path.resolve(__dirname, "node_modules/hub/kit"), path.resolve(__dirname, "../node_modules/hub/kit")].find(
  (dir) => existsSync(dir)
);

/* Relative paths of the kit's .js files (the kit imports its own files with relative paths). */
function kitScripts(dir: string, prefix = ""): string[] {
  return readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return kitScripts(dir, rel);
    return entry.name.endsWith(".js") ? [rel] : [];
  });
}

export function hubAssets(options: HubAssetsOptions): Plugin {
  if (!KIT_DIR) throw new Error("The Hub kit is not installed: run npm install in the repository root.");
  const kitDir = KIT_DIR;
  const config = {
    supabaseUrl: options.supabaseUrl,
    supabaseKey: options.supabaseKey,
    oauthClientId: options.oauthClientId,
    hubUrl: options.hubUrl,
    // Relative to auth/callback.html.
    kitUrl: "../vendor/hub-kit/index.js",
    storageKey: "libray.session",
    oauthStorageKey: "library.oauth",
  };
  const configJs = `window.APP_CONFIG = ${JSON.stringify(config, null, 2)};\n`;

  return {
    name: "hub-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? "").split("?")[0];
        if (pathname === "/config.js") {
          res.setHeader("Content-Type", "text/javascript");
          res.end(configJs);
          return;
        }
        const script = /^\/vendor\/hub-kit\/(.+\.js)$/.exec(pathname)?.[1];
        if (script && kitScripts(kitDir).includes(script)) {
          res.setHeader("Content-Type", "text/javascript");
          res.end(readFileSync(path.join(kitDir, script)));
          return;
        }
        next();
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "config.js", source: configJs });
      for (const script of kitScripts(kitDir)) {
        this.emitFile({ type: "asset", fileName: `vendor/hub-kit/${script}`, source: readFileSync(path.join(kitDir, script)) });
      }
    },
  };
}
