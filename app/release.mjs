import { command } from "./agents.mjs";
import { findCLI } from "./machine.mjs";
import { need } from "./store.mjs";
export async function buildRun(url) {
  const m =
    typeof url === "string" &&
    url.match(
      /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/actions\/runs\/(\d+)\/?$/,
    );
  need(m, "Enter a GitHub Actions run URL");
  const [, repo, id] = m;
  const gh = (args) => command(findCLI("gh"), args, { timeout: 25000 });
  const [run, assets] = await Promise.all([
    gh([
      "run",
      "view",
      id,
      "--repo",
      repo,
      "--json",
      "displayTitle,url,status,conclusion,headSha,workflowName",
    ]),
    gh([
      "api",
      "repos/" + repo + "/actions/runs/" + id + "/artifacts?per_page=100",
    ]),
  ]);
  const r = JSON.parse(run),
    files = JSON.parse(assets).artifacts.map((a) => ({
      name: a.name,
      bytes: a.size_in_bytes,
      expired: a.expired,
      digest: a.digest || null,
    }));
  return {
    kind: "构建产物",
    title: r.displayTitle || r.workflowName,
    status: files.some((a) => !a.expired)
      ? "Artifact available"
      : r.conclusion || r.status,
    source: r.url,
    revision: r.headSha,
    details: {
      workflow: r.workflowName,
      conclusion: r.conclusion || r.status,
      artifacts: files,
    },
  };
}
export async function appleRelease({ bundle, country, platform }) {
  need(
    typeof bundle === "string" &&
      /^[a-z][\w-]*(?:\.[\w-]+)+$/i.test(bundle) &&
      /^[a-z]{2}$/i.test(country) &&
      ["iOS", "Mac"].includes(platform),
    "Enter a bundle ID, region and Apple platform",
  );
  const u = new URL("https://itunes.apple.com/lookup");
  u.search = new URLSearchParams({
    bundleId: bundle,
    country,
    entity: platform === "Mac" ? "macSoftware" : "software",
  }).toString();
  const resp = await fetch(u, { signal: AbortSignal.timeout(15000) });
  need(resp.ok, "Apple catalog unavailable", 502);
  const d = await resp.json(),
    r = d.results?.find(
      (i) =>
        i.bundleId === bundle &&
        i.kind === (platform === "Mac" ? "mac-software" : "software"),
    );
  need(r?.version, "No matching release in this storefront", 404);
  return {
    kind: platform,
    title: r.trackName,
    status: "Available in " + country.toUpperCase(),
    source: r.trackViewUrl,
    revision: r.version,
    details: {
      bundle,
      storefront: country.toUpperCase(),
      released: r.currentVersionReleaseDate || r.releaseDate,
    },
  };
}
