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
export async function capture(db, id, input) {
  const url = localPage(input.url),
    build = str(input.build, 100),
    name = str(input.name, 160),
    environment = str(input.environment || "Local", 100);
  const bin =
    process.env.WORKBENCH_CHROME ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  need(existsSync(bin), "Google Chrome is not installed");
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
  const temp = mkdtempSync(join(base, "capture-"));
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
