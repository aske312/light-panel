import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";

export function runtimeManifest(source) {
  const dependencies = { ...source.dependencies, ...source.devDependencies };
  const runtime = ["next", "react", "react-dom", "vinext", "vite", "@vitejs/plugin-react",
    "@vitejs/plugin-rsc", "react-server-dom-webpack"];
  const manifest = { ...source, dependencies: Object.fromEntries(runtime.map(name => {
    if (!dependencies[name]) throw new Error(`Missing runtime dependency: ${name}`);
    return [name, dependencies[name]];
  })) };
  delete manifest.devDependencies;
  return manifest;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const manifest = runtimeManifest(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")));
  const target = new URL("./runtime/package.json", import.meta.url);
  if (process.argv.includes("--write")) {
    writeFileSync(target, JSON.stringify(manifest, null, 2) + "\n");
  } else if (!isDeepStrictEqual(manifest, JSON.parse(readFileSync(target, "utf8")))) {
    throw new Error("Runtime manifest is stale; regenerate scripts/runtime/package.json and its lockfile.");
  }
}
