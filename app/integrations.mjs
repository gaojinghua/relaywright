import { findCLI } from "./machine.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { randomBytes } from "node:crypto";
import { create as linearTracker } from "@composio/ao-plugin-tracker-linear";
import { need, str } from "./store.mjs";
import { command } from "./agents.mjs";
import { linearCreator } from "./linear-create.mjs";
const parseBlocks = (r) => {
  need(!r.isError, "Linear 返回错误，请检查工作区权限", 502);
  if (r.structuredContent) return r.structuredContent;
  const text =
    r.content
      ?.filter((x) => x.type === "text")
      .map((x) => x.text)
      .join("\n") || "";
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};
const linearPriorities = ["none", "urgent", "high", "normal", "low"];
function inboxRow(issue) {
  const value = issue.priority?.value ?? issue.priority?.name ?? issue.priority;
  const number = value == null ? 0 : Number(value);
  const priority =
    Number.isInteger(number) && number >= 0 && number <= 4
      ? number
      : Math.max(0, linearPriorities.indexOf(String(value).toLowerCase()));
  const created = Date.parse(issue.createdAt ?? issue.created_at);
  return {
    id: issue.identifier || issue.id,
    title: issue.title,
    status: issue.state?.name ?? issue.status?.name ?? issue.status ?? "",
    ...(issue.closed ? {closed: true} : {}),
    labels: (issue.labels?.nodes || issue.labels || []).map(
      (label) => label.name || label,
    ),
    priority,
    createdAt: Number.isFinite(created)
      ? new Date(created).toISOString()
      : null,
  };
}
export function sortInbox(issues) {
  return issues
    .map(inboxRow)
    .sort(
      (a, b) =>
        (a.priority || 5) - (b.priority || 5) ||
        (b.createdAt || "").localeCompare(a.createdAt || "") ||
        a.id.localeCompare(b.id, "en", { numeric: true }),
    );
}
export function linearConnection(
  db,
  origin,
  serverURL = "https://mcp.linear.app/mcp",
) {
  let client, transport, pending;
  let attempt = db.setting("linear-attempt") || {};
  const record = (value) => {
    attempt = value;
    db.set("linear-attempt", value);
  };
  const connected = () =>
    !!(process.env.LINEAR_API_KEY || db.setting("linear-tokens"));
  const callback = origin + "/oauth/linear/callback";
  const provider = {
    redirectUrl: callback,
    clientMetadata: {
      client_name: "Relaywright",
      redirect_uris: [callback],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    state: () => {
      const state = randomBytes(32).toString("hex");
      record({ state, expires: Date.now() + 600000, status: "waiting" });
      return state;
    },
    clientInformation: () => db.setting("linear-client") || undefined,
    saveClientInformation: (x) => db.set("linear-client", x),
    tokens: () => db.setting("linear-tokens") || undefined,
    saveTokens: (x) => db.set("linear-tokens", x),
    saveCodeVerifier: (x) => db.set("linear-pkce", x),
    codeVerifier: () => db.setting("linear-pkce"),
    redirectToAuthorization: (url) => {
      record({ ...attempt, url: url.href });
    },
    invalidateCredentials: (scope) => {
      if (scope === "all" || scope === "tokens") db.set("linear-tokens", null);
      if (scope === "all" || scope === "client") db.set("linear-client", null);
    },
  };
  const newTransport = () =>
    new StreamableHTTPClientTransport(new URL(serverURL), {
      authProvider: provider,
    });
  const connect = async () => {
    if (client) return client;
    if (pending) return pending;
    pending = (async () => {
      const t = newTransport();
      transport = t;
      const c = new Client({ name: "relaywright", version: "1.0.0" });
      await c.connect(t);
      client = c;
      return c;
    })();
    try {
      return await pending;
    } finally {
      pending = null;
    }
  };
  return {
    status: connected,
    creation: linearCreator(db, connect, parseBlocks),
    progress: () => ({
      status: ["finishing", "failed", "denied"].includes(attempt.status)
        ? attempt.status
        : connected()
          ? "connected"
          : attempt.status === "waiting" && attempt.expires < Date.now()
            ? "expired"
            : attempt.status || "idle",
    }),
    authorize: async () => {
      if (process.env.LINEAR_API_KEY) return { connected: true };
      if (attempt.url && Date.now() < attempt.expires)
        return { url: attempt.url };
      try {
        await connect();
        return { connected: true };
      } catch (e) {
        if (attempt.url && Date.now() < attempt.expires)
          return { url: attempt.url };
        throw e;
      }
    },
    callback: async (code, state, denied) => {
      need(
        attempt.state &&
          state === attempt.state &&
          Date.now() < attempt.expires,
        "授权状态已过期或不匹配",
        403,
      );
      record({ status: "finishing" });
      if (denied) {
        record({ status: "denied" });
        return "denied";
      }
      try {
        await (transport || newTransport()).finishAuth(str(code, 2000));
        await connect();
        record({ status: "connected" });
        return "connected";
      } catch (e) {
        record({ status: "failed" });
        throw e;
      }
    },
    inbox: async (includeClosed = false) => {
      const graph = Boolean(process.env.LINEAR_API_KEY);
      need(
        graph || db.setting("linear-tokens"),
        "请先在授权中心连接 Linear",
        409,
      );
      const client = graph ? null : await connect();
      const issues = new Map(),
        cursors = new Set();
      let cursor = null;
      do {
        let page, rows;
        if (graph) {
          const response = await fetch("https://api.linear.app/graphql", {
            method: "POST",
            headers: {
              Authorization: process.env.LINEAR_API_KEY,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              query:
                'query Inbox($cursor:String){viewer{assignedIssues(first:100,after:$cursor' +
                (includeClosed ? '' : ',filter:{state:{type:{nin:["completed","canceled","duplicate"]}}}') +
                '){nodes{identifier title priority createdAt state{name type} labels{nodes{name}}} pageInfo{hasNextPage endCursor}}}}',
              variables: { cursor },
            }),
          });
          const result = await response.json();
          const data = result.data?.viewer?.assignedIssues;
          need(
            response.ok && !result.errors?.length && Array.isArray(data?.nodes),
            "Linear inbox unavailable",
            502,
          );
          rows = data.nodes;
          page = data.pageInfo;
        } else {
          const data = parseBlocks(
            await client.callTool({
              name: "list_issues",
              arguments: {
                assignee: "me",
                limit: 100,
                ...(cursor ? { cursor } : {}),
              },
            }),
          );
          rows = Array.isArray(data) ? data : data.issues;
          page = data.pageInfo ?? data;
          need(Array.isArray(rows), "Linear inbox unavailable", 502);
        }
        for (const issue of rows) {
          const status = String(
            issue.statusType ||
              issue.state?.type ||
              issue.status?.type ||
              issue.status?.name ||
              issue.status ||
              "",
          ).toLowerCase();
          const closed = ["done", "completed", "cancelled", "canceled", "duplicate"].includes(status);
          if (includeClosed || !closed)
            issues.set(issue.identifier || issue.id, {...issue, closed});
        }
        cursor = page?.hasNextPage
          ? page.endCursor || page.nextCursor || page.cursor
          : null;
        need(
          !page?.hasNextPage || (cursor && !cursors.has(cursor)),
          "Linear pagination did not advance",
          502,
        );
        if (cursor) cursors.add(cursor);
      } while (cursor);
      return sortInbox([...issues.values()]);
    },
    find: async (id) => {
      need(
        /^[A-Z][A-Z0-9]*-\d+$/.test(id),
        "请输入 Linear 工单号，例如 ENG-123",
      );
      if (process.env.LINEAR_API_KEY) {
        const r = await linearTracker().getIssue(id, {});
        return {
          id: r.id,
          title: r.title,
          url: r.url,
          status: r.state,
          description: r.description,
        };
      }
      need(db.setting("linear-tokens"), "请先在授权中心连接 Linear", 409);
      const c = await connect();
      const r = parseBlocks(
        await c.callTool({ name: "get_issue", arguments: { id } }),
      );
      need(r?.title, "未找到工单", 404);
      return {
        id: r.identifier || id,
        title: r.title,
        url: r.url,
        status: r.status?.name || r.status || "",
        description: r.description || "",
      };
    },
    write: async (id, body) => {
      need(/^[A-Z][A-Z0-9]*-\d+$/.test(id), "未关联 Linear 工单");
      if (process.env.LINEAR_API_KEY) {
        const response = await fetch("https://api.linear.app/graphql", {
          method: "POST",
          headers: {
            Authorization: process.env.LINEAR_API_KEY,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            query: "query($id:String!){issue(id:$id){id}}",
            variables: { id },
          }),
        });
        const q = await response.json();
        need(q.data?.issue?.id, "Linear 工单读取失败", 502);
        const res = await fetch("https://api.linear.app/graphql", {
          method: "POST",
          headers: {
            Authorization: process.env.LINEAR_API_KEY,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            query:
              "mutation($i:CommentCreateInput!){commentCreate(input:$i){success}}",
            variables: { i: { issueId: q.data.issue.id, body } },
          }),
        });
        const j = await res.json();
        need(j.data?.commentCreate?.success, "Linear 回写失败", 502);
        return;
      }
      need(db.setting("linear-tokens"), "请先连接 Linear", 409);
      const c = await connect();
      const tools = (await c.listTools()).tools;
      const name = ["create_comment", "save_comment"].find((n) =>
        tools.some((t) => t.name === n),
      );
      need(name, "当前工作区未提供评论写入", 409);
      const issue = parseBlocks(
        await c.callTool({ name: "get_issue", arguments: { id } }),
      );
      need(issue?.id, "未找到工单", 404);
      parseBlocks(
        await c.callTool({ name, arguments: { issueId: issue.id, body } }),
      );
    },
  };
}
export async function pullRequest(url) {
  const m =
    /^https:\/\/github\.com\/([a-z0-9_.-]+\/[a-z0-9_.-]+)\/pull\/(\d+)\/?$/i.exec(
      url,
    );
  need(m, "请输入 GitHub PR 链接");
  const d = JSON.parse(
    await command(
      findCLI("gh"),
      [
        "pr",
        "view",
        m[2],
        "--repo",
        m[1],
        "--json",
        "url,number,title,state,baseRefName,headRefOid,mergeCommit,mergedAt,statusCheckRollup",
      ],
      { timeout: 25000 },
    ),
  );
  return {
    kind: "GitHub PR",
    title: "#" + d.number + " " + d.title,
    status: d.state,
    source: d.url,
    revision: d.mergeCommit?.oid || d.headRefOid,
    details: {
      base: d.baseRefName,
      mergedAt: d.mergedAt,
      checks: d.statusCheckRollup
        .map((c) => ({
          name: c.name || c.context,
          status: c.conclusion || c.state || c.status,
        }))
        .slice(0, 55),
    },
  };
}
export async function argo(app) {
  need(/^[a-z][a-z0-9.-]{0,100}$/.test(app), "请输入 Argo 应用名");
  const d = JSON.parse(
    await command(findCLI("argocd"), ["app", "get", app, "-o", "json"], {
      timeout: 25000,
    }),
  );
  return {
    kind: "Argo CD",
    title: app,
    status: d.status?.sync?.status || "Unknown",
    revision: d.status?.sync?.revision || "",
    details: {
      health: d.status?.health?.status,
      operation: d.status?.operationState?.phase,
    },
  };
}
