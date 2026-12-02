import { digest, need, str } from "./store.mjs";

async function graph(query, variables = {}) {
  const res = await fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: {
      Authorization: process.env.LINEAR_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30000),
  });
  const json = await res.json();
  if (!res.ok || json.errors?.length || !json.data) {
    const rejected =
      [401, 403, 429].includes(res.status) ||
      json.errors?.some((e) =>
        [
          "BAD_USER_INPUT",
          "FORBIDDEN",
          "UNAUTHENTICATED",
          "GRAPHQL_VALIDATION_FAILED",
        ].includes(e.extensions?.code),
      );
    throw Object.assign(new Error("Linear 请求未完成，请检查连接和权限"), {
      status: 502,
      rejected,
    });
  }
  return json.data;
}

export function linearCreator(db, connect, parse) {
  const useGraph = () => Boolean(process.env.LINEAR_API_KEY);
  async function teams() {
    const c = useGraph() ? null : await connect();
    const rows = [],
      visited = new Set();
    let cursor = null;
    do {
      const result = c
        ? parse(
            await c.callTool({
              name: "list_teams",
              arguments: { limit: 100, ...(cursor ? { cursor } : {}) },
            }),
          )
        : (
            await graph(
              "query($cursor:String){teams(first:100,after:$cursor){nodes{id name} pageInfo{hasNextPage endCursor}}}",
              { cursor },
            )
          ).teams;
      const items = result.nodes || result.teams || result;
      need(Array.isArray(items), "无法读取 Linear 团队", 502);
      for (const t of items)
        if (t.id && t.name) rows.push({ id: t.id, name: t.name });
      const page = result.pageInfo || result;
      cursor = page.hasNextPage
        ? page.endCursor || page.nextCursor || page.cursor
        : null;
      need(
        !page.hasNextPage || (cursor && !visited.has(cursor)),
        "Linear pagination did not advance",
        502,
      );
      if (cursor) visited.add(cursor);
    } while (cursor);
    return rows;
  }
  async function statuses(team) {
    team = str(team, 120);
    const states = useGraph()
      ? (
          await graph(
            "query($id:String!){team(id:$id){states{nodes{id name type}}}}",
            { id: team },
          )
        ).team?.states?.nodes
      : parse(
          await (
            await connect()
          ).callTool({ name: "list_issue_statuses", arguments: { team } }),
        );
    const items = states?.statuses || states;
    need(Array.isArray(items), "无法读取 Linear 状态", 502);
    return items.map(({ id, name, type }) => ({ id, name, type }));
  }
  async function createBatch(input) {
    const team = str(input.team, 120),
      state = input.state ? str(input.state, 120) : "";
    const priority = input.priority;
    need(
      Number.isInteger(priority) && priority >= 0 && priority <= 4,
      "无效的 Linear 优先级",
    );
    need(
      Array.isArray(input.items) &&
        input.items.length > 0 &&
        input.items.length <= 100,
      "每批可创建 1 至 100 张工单",
    );
    const keys = new Set();
    const items = input.items.map((item) => {
      need(
        item &&
          /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.key) &&
          !keys.has(item.key),
        "无效的创建请求编号",
      );
      keys.add(item.key);
      return {
        key: item.key,
        title: str(item.title, 255),
        description: item.description ? str(item.description, 20000) : "",
      };
    });
    const prepared = items.map((i) => {
      const key = "linear-create:" + i.key;
      const fingerprint = digest(
        JSON.stringify([team, state, priority, i.title, i.description]),
      );
      const previous = db.setting(key);
      need(
        !previous || previous.fingerprint === fingerprint,
        "创建请求已用于其他工单",
        409,
      );
      return { ...i, storageKey: key, fingerprint };
    });
    const needWrite = prepared.some(
      (i) =>
        !db.setting(i.storageKey) ||
        db.setting(i.storageKey).state === "rejected",
    );
    let client, tool, viewer;
    if (needWrite && useGraph()) {
      viewer = (await graph("query{viewer{id}}")).viewer.id;
    } else if (needWrite) {
      client = await connect();
      let cursor;
      const names = new Set(),
        seen = new Set();
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined);
        for (const t of page.tools) names.add(t.name);
        cursor = page.nextCursor;
        need(
          !cursor || !seen.has(cursor),
          "Linear pagination did not advance",
          502,
        );
        if (cursor) seen.add(cursor);
      } while (
        cursor &&
        !names.has("save_issue") &&
        !names.has("create_issue")
      );
      tool = ["save_issue", "create_issue"].find((n) => names.has(n));
      need(tool, "当前 Linear 连接没有创建工单权限", 403);
    }
    const results = [];
    for (const i of prepared) {
      // Persist the intent before the network write. A lost response or restart
      // must never replay an already accepted write without an upstream receipt.
      let record = db.setting(i.storageKey);
      need(
        !record || record.fingerprint === i.fingerprint,
        "创建请求已用于其他工单",
        409,
      );
      if (!record || record.state === "rejected") {
        record = { fingerprint: i.fingerprint, state: "unconfirmed" };
        db.set(i.storageKey, record);
        try {
          const args = {
            title: i.title,
            priority,
            ...(i.description ? { description: i.description } : {}),
          };
          let issue;
          if (client) {
            const response = await client.callTool({
              name: tool,
              arguments: {
                ...args,
                team,
                assignee: "me",
                ...(state ? { state } : {}),
              },
            });
            if (
              response.isError &&
              /invalid (argument|input)|validation|permission denied|forbidden|not authorized/i.test(
                JSON.stringify(response.content),
              )
            ) {
              record = { ...record, state: "rejected" };
              db.set(i.storageKey, record);
            }
            issue = parse(response);
          } else {
            const data = await graph(
              "mutation($input:IssueCreateInput!){issueCreate(input:$input){success issue{id identifier url}}}",
              {
                input: {
                  ...args,
                  id: i.key,
                  teamId: team,
                  assigneeId: viewer,
                  ...(state ? { stateId: state } : {}),
                },
              },
            );
            if (data.issueCreate?.success) issue = data.issueCreate.issue;
          }
          const id = issue?.identifier || issue?.id;
          need(
            typeof id === "string" && /^[A-Z][A-Z0-9]*-\d+$/i.test(id),
            "Linear 尚未返回工单号",
            502,
          );
          record = {
            ...record,
            state: "created",
            id,
            url: /^https:\/\//i.test(issue.url || "") ? issue.url : "",
          };
          db.set(i.storageKey, record);
        } catch (error) {
          if (error.rejected) {
            record = { ...record, state: "rejected" };
            db.set(i.storageKey, record);
          }
          // Keep this item unresolved. Other independent items still get receipts.
        }
      }
      results.push({
        key: i.key,
        title: i.title,
        state: record.state,
        id: record.id || "",
        url: record.url || "",
      });
    }
    return { results };
  }
  return { teams, statuses, createBatch };
}
