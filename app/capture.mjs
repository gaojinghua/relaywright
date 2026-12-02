import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { command } from "./agents.mjs";
import { findCLI } from "./machine.mjs";
import { need, event, now, str, digest } from "./store.mjs";
export function localPage(raw) {
  const u = new URL(raw);
  need(
    ["http:", "https:"].includes(u.protocol) &&
      ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) &&
      !u.username &&
      !u.password,
    "Use a loopback preview URL",
  );
  return u.href;
}
function completePNG(file) {
  const image = readFileSync(file);
  need(
    image.length >= 45 &&
      image.length <= 12 * 1024 * 1024 &&
      image.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) &&
      image.toString("ascii", 12, 16) === "IHDR" &&
      image.readUInt32BE(16) > 0 &&
      image.readUInt32BE(20) > 0 &&
      image
        .subarray(-12)
        .equals(Buffer.from("0000000049454e44ae426082", "hex")),
    "Invalid screenshot size",
  );
  return image;
}
function captureDir() {
  const stamp = new Date(),
    date = [
      stamp.getFullYear(),
      String(stamp.getMonth() + 1).padStart(2, "0"),
      String(stamp.getDate()).padStart(2, "0"),
    ].join("-");
  const base =
    process.env.WORKBENCH_CAPTURE_DIR ||
    join(
      homedir(),
      "Documents",
      "CodexArtifacts",
      date,
      "relaywright-verification",
    );
  mkdirSync(base, { recursive: true, mode: 0o700 });
  return mkdtempSync(join(base, "capture-"));
}
export async function bootedSimulators() {
  const xcrun = findCLI("xcrun");
  const listed = JSON.parse(
    await command(xcrun, ["simctl", "list", "--json", "devices", "booted"], {
      timeout: 20000,
    }),
  );
  return Object.entries(listed.devices || {})
    .filter(([runtime]) => /SimRuntime\.iOS-/.test(runtime))
    .flatMap(([runtime, list]) =>
      list
        .filter((d) => d.state === "Booted")
        .map((d) => ({ ...d, runtime })),
    );
 }
export async function captureSimulator(db, id, input) {
  const build = str(input.build, 100), name = str(input.name, 160);
  const booted = await bootedSimulators();
  need(booted.length, "没有已启动的 iOS Simulator", 409);
  const device = input.udid ? booted.find(d => d.udid === input.udid) : (booted.length === 1 ? booted[0] : null);
  need(device && /^[A-F0-9-]{36}$/i.test(device.udid), "请选择已启动的 iOS Simulator", 409);
  const xcrun = findCLI("xcrun");
  const file = join(captureDir(), "simulator.png");
  await command(
    xcrun,
    ["simctl", "io", device.udid, "screenshot", "--type=png", file],
    { timeout: 45000, limit: 200000 },
  );
  const image = completePNG(file),
    item = randomUUID();
  const runtime = device.runtime
    .split(".")
    .pop()
    .replace("-", " ")
    .replaceAll("-", ".");
  // The device type survives renamed simulators, so prefer it for the model.
  const model = /SimDeviceType\.([\w-]+)$/.exec(
    device.deviceTypeIdentifier || "",
  )?.[1];
  mkdirSync(join(db.dir, "evidence"), { recursive: true, mode: 0o700 });
  writeFileSync(join(db.dir, "evidence", item + ".png"), image, {
    mode: 0o600,
  });
  const time = now();
  db.change(id, (f) => {
    f.evidence.push({
      id: item,
      sha256: digest(image),
      name,
      environment:
        String(device.name || "Simulator").slice(0, 60) + " · " + runtime,
      platform: "iOS",
      build,
      method: "iOS Simulator",
      provenance: "simctl",
      simulator: {
        model: (model ? model.replaceAll("-", " ") : String(device.name))
          .trim()
          .slice(0, 80),
        os: runtime,
        udid: device.udid.toUpperCase(),
      },
      captured: time,
      command: "xcrun simctl io <udid> screenshot --type=png",
      time,
      version: f.versions.at(-1)?.n || null,
      url: "/evidence/" + item + ".png",
    });
    event(f, "iOS Simulator", "Saved verification screenshot", name);
  });
  return item;
}
export async function capture(db, id, input) {
  const url = localPage(input.url),
    build = str(input.build, 100),
    name = str(input.name, 160),
    environment = str(input.environment || "Local", 100);
  const bin =
    process.env.WORKBENCH_CHROME ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  need(existsSync(bin), "Google Chrome is not installed");
  const temp = captureDir();
  const item = randomUUID(),
    file = join(temp, "viewport.png");
  const chromeError = await command(
    bin,
    [
      "--headless=new",
      "--disable-background-networking",
      "--no-first-run",
      "--hide-scrollbars",
      "--window-size=1440,960",
      "--user-data-dir=" + join(temp, "profile"),
      "--timeout=8000",
      "--virtual-time-budget=2500",
      "--screenshot=" + file,
      url,
    ],
    { timeout: 45000, limit: 1500000 },
  ).then(
    () => null,
    (error) => error,
  );
  if (!existsSync(file) && chromeError) throw chromeError;
  need(existsSync(file), "Chrome did not produce a screenshot");
  const image = completePNG(file);
  mkdirSync(join(db.dir, "evidence"), { recursive: true, mode: 0o700 });
  writeFileSync(join(db.dir, "evidence", item + ".png"), image, {
    mode: 0o600,
  });
  db.change(id, (f) => {
    f.previewURL = url;
    f.evidence.push({
      id: item,
      sha256: digest(image),
      name,
      environment,
      platform: "Web",
      build,
      source: url,
      method: "Google Chrome",
      time: now(),
      version: f.versions.at(-1)?.n || null,
      url: "/evidence/" + item + ".png",
    });
    event(f, "Chrome", "Saved verification screenshot", name);
    if (chromeError) event(f, "Chrome", "浏览器保存截图后异常退出", name);
  });
  return item;
}

export async function captureForQA(db, id, reference) {
  const f = db.get(id);
  if (!f.previewURL) return {};
  try {
    const evidence = await capture(db, id, {
      url: f.previewURL,
      build: reference.slice(0, 90),
      name: "Regression viewport",
      environment: "Local preview",
    });
    return { captured: evidence };
  } catch (error) {
    db.change(id, (f) =>
      event(
        f,
        "Chrome",
        "Current preview unavailable",
        String(error.message).slice(0, 220),
      ),
    );
    return { skipAttachment: true };
  }
}
