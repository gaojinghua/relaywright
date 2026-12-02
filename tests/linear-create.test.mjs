import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { linearCreator } from "../app/linear-create.mjs";

const input = (titles) => ({
  team: "t1",
  state: "s1",
  priority: 1,
  items: titles.map((title) => ({ key: randomUUID(), title })),
});
const store = () => {
  const s = new Map();
  return { setting: (k) => s.get(k), set: (k, v) => s.set(k, v) };
};
const parse = (r) => {
  if (r.isError) throw Error("rejected");
  return r.data;
};

test("MCP single and batch creation use receipts, preserve partial success and avoid ambiguous replays", async () => {
  const env = process.env.LINEAR_API_KEY;
  delete process.env.LINEAR_API_KEY;
  try {
    const calls = [],
      db = store();
    const client = {
      listTools: async () => ({ tools: [{ name: "save_issue" }] }),
      callTool: async ({ name, arguments: a }) => {
        if (name === "list_teams")
          return { data: { teams: [{ id: "t1", name: "Engineering" }] } };
        if (name === "list_issue_statuses")
          return { data: [{ id: "s1", name: "Todo", type: "unstarted" }] };
        assert.equal(name, "save_issue");
        assert.equal(a.assignee, "me");
        assert.equal(a.state, "s1");
        calls.push(a.title);
        if (a.title === "Lost response") throw Error("disconnected");
        if (
          a.title === "Rejected" &&
          calls.filter((c) => c === a.title).length === 1
        )
          return { isError: true, content: [{ text: "Invalid argument" }] };
        return {
          data: {
            identifier: "ENG-" + calls.length,
            url: "https://linear.app/example/issue/ENG-" + calls.length,
          },
        };
      },
    };
    const app = () => linearCreator(db, async () => client, parse);
    assert.deepEqual(await app().teams(), [{ id: "t1", name: "Engineering" }]);
    assert.equal((await app().statuses("t1"))[0].name, "Todo");
    const b = input(["First", "Lost response", "Rejected", "Last"]);
    const first = await app().createBatch(b);
    assert.deepEqual(
      first.results.map((r) => r.state),
      ["created", "unconfirmed", "rejected", "created"],
    );
    const retry = await app().createBatch(b);
    assert.deepEqual(
      retry.results.map((r) => r.state),
      ["created", "unconfirmed", "created", "created"],
    );
    assert.equal(calls.length, 5);
    await assert.rejects(app().createBatch({ ...b, priority: 3 }), /其他工单/);
    const one = input(["Once"]);
    await Promise.all([app().createBatch(one), app().createBatch(one)]);
    assert.equal(calls.filter((c) => c === "Once").length, 1);
    await assert.rejects(app().createBatch(input(["Valid", " "])));
    assert.equal(calls.includes("Valid"), false);
  } finally {
    if (env !== undefined) process.env.LINEAR_API_KEY = env;
  }
});

test("API-key creation uses the authorized viewer, team and the client request UUID", async () => {
  const env = process.env.LINEAR_API_KEY,
    actual = globalThis.fetch;
  process.env.LINEAR_API_KEY = "fixture";
  const b = input(["Build a report"]);
  let posted;
  globalThis.fetch = async (_url, init) => {
    const { query, variables } = JSON.parse(init.body);
    let data;
    if (query.includes("teams(first"))
      data = {
        teams: {
          nodes: [{ id: "t1", name: "Engineering" }],
          pageInfo: { hasNextPage: false },
        },
      };
    else if (query.includes("team(id"))
      data = {
        team: {
          states: { nodes: [{ id: "s1", name: "Todo", type: "unstarted" }] },
        },
      };
    else if (query.includes("viewer")) data = { viewer: { id: "viewer-id" } };
    else {
      posted = variables.input;
      data = {
        issueCreate: {
          success: true,
          issue: {
            identifier: "ENG-9",
            url: "https://linear.app/example/issue/ENG-9",
          },
        },
      };
    }
    return Response.json({ data });
  };
  try {
    const creator = linearCreator(store(), null, null);
    assert.equal((await creator.teams())[0].id, "t1");
    assert.equal((await creator.statuses("t1"))[0].id, "s1");
    assert.equal((await creator.createBatch(b)).results[0].id, "ENG-9");
    assert.equal(posted.assigneeId, "viewer-id");
    assert.equal(posted.teamId, "t1");
    assert.equal(posted.stateId, "s1");
    assert.equal(posted.id, b.items[0].key);
  } finally {
    globalThis.fetch = actual;
    if (env === undefined) delete process.env.LINEAR_API_KEY;
    else process.env.LINEAR_API_KEY = env;
  }
});
