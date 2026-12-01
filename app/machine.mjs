import { homedir } from "node:os";
import { join, resolve, relative, isAbsolute, sep } from "node:path";
import {
  existsSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  renameSync,
  realpathSync,
  statSync,
  accessSync,
  constants,
} from "node:fs";
const home = homedir();
const data =
  process.env.WORKBENCH_DATA ||
  join(home, "Library", "Application Support", "Relaywright");
const configFile = join(data, "machine.json");
const config = existsSync(configFile)
  ? JSON.parse(readFileSync(configFile, "utf8"))
  : {};
const root = resolve(
  process.env.WORKBENCH_PROJECT_ROOT ||
    config.projectRoot ||
    join(home, "Relaywright Projects"),
);
if (!existsSync(root)) mkdirSync(root, { recursive: true, mode: 0o700 });
export const machine = {
  data,
  root,
  project: config.defaultWorkspace || root,
  profiles: Object.fromEntries(
    ["A", "B", "C"].map((a) => [
      a,
      config.profiles?.[a] ||
        join(home, a === "A" ? ".claude" : ".claude-" + a.toLowerCase()),
    ]),
  ),
};
export function findCLI(name) {
  const override =
    process.env["WORKBENCH_" + name.toUpperCase()] ||
    config.executables?.[name];
  if (override) return override;
  const dirs = [
    join(home, ".local/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    ...(process.env.PATH || "").split(":"),
  ];
  for (const dir of dirs) {
    const p = join(dir, name);
    try {
      accessSync(p, constants.X_OK);
      return p;
    } catch {}
  }
  return name;
}

export function updateMachine(input) {
  const clean = (p) => {
    if (typeof p !== "string" || !p.trim())
      throw Error("A directory is required");
    const actual = realpathSync(p.replace(/^~(?=\/|$)/, home));
    if (!statSync(actual).isDirectory()) throw Error("Not a directory");
    return actual;
  };
  const root = clean(input.root),
    project = clean(input.project);
  const rel = relative(root, project);
  if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel))
    throw Error("Default project must be inside the workspace");
  const profiles = {};
  for (const a of ["A", "B", "C"]) {
    const path = input.profiles?.[a] || machine.profiles[a];
    if (
      typeof path !== "string" ||
      (!path.startsWith("/") && !path.startsWith("~/"))
    )
      throw Error("Use an absolute profile directory");
    profiles[a] = resolve(path.replace(/^~(?=\/|$)/, home));
  }
  const next = {
    ...config,
    projectRoot: root,
    defaultWorkspace: project,
    profiles,
  };
  writeFileSync(configFile + ".new", JSON.stringify(next, null, 2), {
    mode: 0o600,
  });
  renameSync(configFile + ".new", configFile);
  Object.assign(config, next);
  machine.root = root;
  machine.project = project;
  Object.assign(machine.profiles, profiles);
}
