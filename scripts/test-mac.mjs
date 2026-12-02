import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { readFileSync, mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import net from "node:net";
import assert from "node:assert/strict";
const exec = promisify(execFile);
const pkg = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);
const image = resolve(
  process.argv[2] ||
    "dist/Relaywright-" + pkg.version + "-macOS-" + process.arch + ".dmg",
);
const checksum = createHash("sha256").update(readFileSync(image)).digest("hex");
assert.equal(readFileSync(image + ".sha256", "utf8").split(" ")[0], checksum);
const base = process.env.WORKBENCH_TEST_DIR || tmpdir();
mkdirSync(base, { recursive: true });
const sample = mkdtempSync(join(base, "relaywright-install-")),
  mount = join(sample, "volume"),
  app = join(sample, "Applications", "Relaywright.app");
mkdirSync(mount);
mkdirSync(join(sample, "Applications"));
mkdirSync(join(sample, "project"));
await exec("hdiutil", ["verify", "-quiet", image]);
await exec("hdiutil", [
  "attach",
  "-readonly",
  "-nobrowse",
  "-mountpoint",
  mount,
  image,
]);
try {
  await exec("ditto", [join(mount, "Relaywright.app"), app]);
} finally {
  await exec("hdiutil", ["detach", mount]);
}
await exec("codesign", ["--verify", "--deep", "--strict", app]);
const port = await new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, "127.0.0.1", () => {
    const n = s.address().port;
    s.close(() => resolve(n));
  });
});
const source = join(app, "Contents", "Resources", "app");
for (const file of [
  "server.mjs",
  "web/index.html",
  "web/app.js",
  "web/actions.js",
  "web/integrations.js",
  "web/work.css",
  "web/delivery.js",
  "web/version-diff.mjs",
  "app/agents.mjs",
  "app/acceptance.mjs",
  "app/integrations.mjs",
  "app/linear-create.mjs",
  "app/capture.mjs",
  "app/delivery.mjs",
  "package-lock.json",
])
  assert.deepEqual(
    readFileSync(join(source, file)),
    readFileSync(resolve(file)),
  );
const node = join(app, "Contents", "Resources", "runtime", "node");
const version = await exec(node, ["--version"], {
  env: { PATH: "/usr/bin:/bin" },
});
assert.equal(version.stdout.trim(), "v24.23.0");
const snapshot = join(sample, "installed-mac-window.png");
const result = await exec(
  join(app, "Contents", "MacOS", "Workbench"),
  ["--smoke-test"],
  {
    timeout: 45000,
    env: {
      ...process.env,
      PATH: "/usr/bin:/bin",
      RELAYWRIGHT_PORT: String(port),
      RELAYWRIGHT_SMOKE_SNAPSHOT: snapshot,
      WORKBENCH_DATA: join(sample, "data"),
      WORKBENCH_PROJECT_ROOT: join(sample, "project"),
      WORKBENCH_NO_QUOTAS: "1",
    },
  },
);
assert.match(result.stdout, /WKWebView ready/);
assert.ok(
  readFileSync(snapshot)
    .subarray(0, 8)
    .equals(Buffer.from("89504e470d0a1a0a", "hex")),
);
console.log("Native screenshot: " + snapshot);
await delay(300);
console.log(
  basename(image) +
    " · checksum, mount, clean install, signature, bundled runtime and native WKWebView passed.",
);
