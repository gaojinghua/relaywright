import { spawn } from "node:child_process";
import { findCLI } from "./machine.mjs";
import { agentEnv, command } from "./agents.mjs";
import { need } from "./store.mjs";
const requests = new Map();
export async function providerStatus() {
  const probe = async (name, args) => {
    try {
      await command(findCLI(name), args, { timeout: 10000, limit: 120000 });
      return "available";
    } catch (e) {
      return e.code === "ENOENT" ? "not_installed" : "needs_login";
    }
  };
  const [github, argo] = await Promise.all([
    probe("gh", ["api", "user", "--jq", ".login"]),
    probe("argocd", ["account", "get-user-info", "-o", "json"]),
  ]);
  return { github, argo };
}
export function login(kind, host = "") {
  need(
    ["github", "argo", "claude-A", "claude-B", "claude-C", "codex"].includes(
      kind,
    ),
    "Unknown provider",
  );
  const existing = requests.get(kind);
  if (existing?.state === "waiting") return existing;
  if (kind === "argo")
    need(
      typeof host === "string" &&
        /^(?=.{1,253}$)(?:[a-z0-9-]+\.)+[a-z0-9-]+(?::[0-9]{1,5})?$/i.test(
          host,
        ),
      "Enter a valid Argo CD hostname",
    );
  const github = kind === "github",
    account = kind.startsWith("claude-") ? kind.slice(-1) : null;
  const bin = findCLI(
    github ? "gh" : account ? "claude" : kind === "codex" ? "codex" : "argocd",
  );
  const args = github
    ? [
        "auth",
        "login",
        "--web",
        "--hostname",
        "github.com",
        "--git-protocol",
        "https",
        "--skip-ssh-key",
      ]
    : account
      ? ["auth", "login", "--claudeai"]
      : kind === "codex"
        ? ["login", "--device-auth"]
        : ["login", host, "--sso", "--sso-launch-browser=false"];
  const req = {
    state: "waiting",
    url: github ? "https://github.com/login/device" : null,
    code: null,
  };
  requests.set(kind, req);
  const p = spawn(bin, args, {
    env: {
      ...agentEnv(account),
      GH_BROWSER: "/usr/bin/true",
      BROWSER: "/usr/bin/true",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let buffer = "";
  function capture(chunk) {
    buffer = (buffer + chunk.toString()).slice(-8000);
    if (github || kind === "codex") {
      req.code = buffer.match(/\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/)?.[1] || req.code;
    }
    if (!github) {
      const link = buffer.match(/https:\/\/[^\s\x1b]+/g)?.at(-1);
      if (link) {
        try {
          const u = new URL(link);
          if (u.protocol === "https:" && !u.username && !u.password)
            req.url = u.href;
        } catch {}
      }
    }
  }
  p.stdout.on("data", capture);
  p.stderr.on("data", capture);
  const timer = setTimeout(() => p.kill(), 8 * 60000);
  timer.unref();
  const finish = (ok) => {
    clearTimeout(timer);
    req.state = ok ? "done" : "failed";
    req.url = null;
    req.code = null;
    buffer = "";
  };
  p.once("error", () => finish(false));
  p.once("close", (c) => finish(c === 0));
  return req;
}
export const authState = (k) => requests.get(k) || { state: "idle" };
