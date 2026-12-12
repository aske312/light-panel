import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runtimeManifest } from "../scripts/runtime-manifest.mjs";

const json = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

test("locked runtime matches product dependencies and includes both Linux native targets", () => {
  const runtime = json("../scripts/runtime/package.json");
  const lock = json("../scripts/runtime/package-lock.json");
  assert.deepEqual(runtime, runtimeManifest(json("../package.json")));
  assert.deepEqual(lock.packages[""].dependencies, runtime.dependencies);
  assert.equal(lock.lockfileVersion, 3);
  assert.equal(runtime.devDependencies, undefined);
  for (const architecture of ["x64", "arm64"]) {
    const native = lock.packages[`node_modules/@rolldown/binding-linux-${architecture}-gnu`];
    assert.ok(native?.integrity);
    assert.ok(native.cpu.includes(architecture));
  }
});

test("runtime manifest rejects a missing startup dependency", () => {
  const source = json("../package.json");
  delete source.devDependencies.vinext;
  assert.throws(() => runtimeManifest(source), /Missing runtime dependency: vinext/);
});
