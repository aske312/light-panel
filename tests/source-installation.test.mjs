import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const bash = process.env.BASH_BIN || (process.platform === "win32"
  ? resolve(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "../../../bin/bash.exe")
  : "bash");
const manager = readFileSync(new URL("../scripts/vps-control.sh", import.meta.url), "utf8");
const bootstrap = readFileSync(new URL("../scripts/install-panel.sh", import.meta.url), "utf8");

test("an archive installation persists the standalone update origin and production branch", () => {
  const body = manager.match(/save_source_path\(\) \{([\s\S]*?)\n\}/)[1];
  const result = spawnSync(bash, ["-c", `set -Eeuo pipefail
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
PROJECT_DIR="$work/source"
mkdir -p "$PROJECT_DIR"
printf 'PUBLIC_DOMAIN=""\\n' >"$PROJECT_DIR/install.conf"
MANAGER_CONFIG="$work/manager.conf"
INSTALL_CONFIG="$work/install.conf"
PRODUCTION_BRANCH=light
PUBLIC_DOMAIN=panel.example.com
set_config_value() { :; }
save_source_path() {${body}
}
save_source_path
source "$MANAGER_CONFIG"
printf '%s\\n' "$REMOTE_URL" "$UPDATE_BRANCH"
`], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split("\n"), ["https://github.com/aske312/light-panel.git", "light"]);
});

test("bootstrap finds source archives by repository name, including forks", () => {
  const start = bootstrap.indexOf('repository_name="');
  const end = bootstrap.indexOf('\nprintf "', start);
  const selection = bootstrap.slice(start, end);
  for (const repository of ["https://github.com/aske312/light-panel", "https://github.com/example/panel-fork.git"]) {
    const root = mkdtempSync(join(tmpdir(), "light-source-"));
    try {
      const name = repository.split("/").at(-1).replace(/\.git$/, "");
      const scripts = join(root, `${name}-light`, "scripts");
      mkdirSync(scripts, { recursive: true });
      writeFileSync(join(scripts, "install-panel.sh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      const result = spawnSync(bash, ["-c", 'set -Eeuo pipefail\n' + selection + '\nprintf \'%s\' "${source_dir##*/}"'], {
        encoding: "utf8", env: { ...process.env, REPOSITORY: repository, BOOTSTRAP_DIR: root.replaceAll("\\", "/") },
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, `${name}-light`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("an upgraded manager follows new channels while preserving rollback configuration and custom forks", () => {
  const body = manager.match(/load_manager_config\(\) \{([\s\S]*?)\n\}/)[1];
  for (const [source, expected] of [
    ["https://github.com/aske312/vpsController.git", "https://github.com/aske312/light-panel.git"],
    ["https://github.com/example/panel-fork.git", "https://github.com/example/panel-fork.git"],
  ]) {
    const result = spawnSync(bash, ["-c", `set -Eeuo pipefail
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
MANAGER_CONFIG="$work/manager.conf"
printf 'REMOTE_URL="%s"\\nUPDATE_BRANCH=light\\nCUSTOM_SETTING=preserved\\n' "$SOURCE" >"$MANAGER_CONFIG"
cp "$MANAGER_CONFIG" "$work/before.conf"
PRODUCTION_BRANCH=light
load_manager_config() {${body}
}
load_manager_config
cmp "$MANAGER_CONFIG" "$work/before.conf"
printf '%s' "$REMOTE_URL"
`], { encoding: "utf8", env: { ...process.env, SOURCE: source } });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, expected);
  }
});
