import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const targetMode = (process.env.WEBAPP_TARGET || "github").toLowerCase();

function loadDotEnv(filePath) {
  const vars = {};
  if (!fs.existsSync(filePath)) return vars;
  const lines = fs.readFileSync(filePath, "utf-8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
    vars[key] = val;
  }
  return vars;
}

const envVars = { ...loadDotEnv(path.join(rootDir, ".env")), ...process.env };

const defineMap = {};
for (const key of [
  "FIREBASE_PROJECT_ID",
  "FIREBASE_APP_ID",
  "FIREBASE_STORAGE_BUCKET",
  "FIREBASE_API_KEY",
  "FIREBASE_AUTH_DOMAIN",
  "FIREBASE_MESSAGING_SENDER_ID"
]) {
  defineMap[`process.env.${key}`] = JSON.stringify(envVars[key] || "");
}

const entryFile =
  targetMode === "firebase"
    ? path.join(__dirname, "firebase_bootstrap.js")
    : path.join(__dirname, "github_webapp_bootstrap.js");

const outJsFile = path.join(rootDir, "public", "assets", "app.bundle.js");

await esbuild.build({
  entryPoints: [entryFile],
  bundle: true,
  minify: true,
  sourcemap: false,
  format: "esm",
  target: ["es2020"],
  define: defineMap,
  loader: {
    ".png": "dataurl",
    ".svg": "dataurl"
  },
  outfile: outJsFile,
  logLevel: "info"
});

// Mantém alias legados opcionais para compatibilidade reversa com escolasrurais.web.app
const assetsDir = path.join(rootDir, "public", "assets");
if (fs.existsSync(outJsFile)) {
  fs.copyFileSync(outJsFile, path.join(assetsDir, "firebase_app.bundle.js"));
}
const outCssFile = path.join(assetsDir, "app.bundle.css");
if (fs.existsSync(outCssFile)) {
  fs.copyFileSync(outCssFile, path.join(assetsDir, "firebase_app.bundle.css"));
}
