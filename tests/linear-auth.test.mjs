import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { linearConnection } from "../app/integrations.mjs";

test("Linear PKCE supports denial, retry and a callback after an app restart", async (t) => {
  const db = new Map();
  const settings = { set: (k, v) => db.set(k, v), setting: (k) => db.get(k) };
  let challenge, origin;
  const provider = createServer(async (req, res) => {
    const path = req.url.split("?")[0];
    const send = (value, status = 200, headers = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(value));
    };
    if (path.startsWith("/.well-known/oauth-protected-resource"))
      return send({
        resource: origin + "/mcp",
        authorization_servers: [origin],
      });
    if (path.startsWith("/.well-known/oauth-authorization-server"))
      return send({
        issuer: origin,
        authorization_endpoint: origin + "/authorize",
        token_endpoint: origin + "/token",
        registration_endpoint: origin + "/register",
        code_challenge_methods_supported: ["S256"],
        response_types_supported: ["code"],
      });
    let body = "";
    for await (const chunk of req) body += chunk;
    if (path === "/register")
      return send({ ...JSON.parse(body), client_id: "fixture-client" }, 201);
    if (path === "/token") {
      const params = new URLSearchParams(body);
      assert.equal(params.get("code"), "fixture-code");
      assert.equal(
        createHash("sha256")
          .update(params.get("code_verifier"))
          .digest("base64url"),
        challenge,
      );
      return send({ access_token: "fixture-access", token_type: "Bearer" });
    }
    if (req.headers.authorization !== "Bearer fixture-access")
      return send({}, 401, {
        "WWW-Authenticate":
          'Bearer resource_metadata="' +
          origin +
          '/.well-known/oauth-protected-resource"',
      });
    if (req.method !== "POST") return send({}, 405);
    const rpc = JSON.parse(body);
    if (rpc.id == null) {
      res.writeHead(202);
      return res.end();
    }
    if (rpc.method === "tools/call" && rpc.params.name === "list_issues") {
      const firstPage = !rpc.params.arguments.cursor;
      const issues = firstPage
        ? [
            {
              id: "ENG-7",
              uuid: "fixture-uuid",
              title: "Current issue",
              priority: { value: 3, name: "Normal" },
              createdAt: "2026-04-01T12:00:00Z",
              status: "Ready",
              statusType: "unstarted",
            },
            {
              id: "older-uuid",
              identifier: "ENG-8",
              title: "Older response",
              status: { name: "In Progress" },
            },
            {
              id: "ENG-9",
              title: "Localized status",
              status: "已发布",
              statusType: "completed",
            },
            { id: "ENG-10", title: "Superseded issue", status: "Duplicate" },
          ]
        : [
            {
              identifier: "ENG-12",
              id: "uuid-12",
              title: "Urgent follow up",
              priority: { value: 1, name: "Urgent" },
              status: "Todo",
              createdAt: "2026-03-01T04:15:00Z",
            },
            {
              identifier: "ENG-13",
              title: "Urgent more recent",
              priority: 1,
              status: "Todo",
              createdAt: "2026-03-02T04:15:00Z",
            },
          ];
      return send({
        jsonrpc: "2.0",
        id: rpc.id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                issues,
                hasNextPage: firstPage,
                nextCursor: firstPage ? "next" : null,
              }),
            },
          ],
        },
      });
    }
    send({
      jsonrpc: "2.0",
      id: rpc.id,
      result: {
        protocolVersion: rpc.params.protocolVersion,
        capabilities: {},
        serverInfo: { name: "fixture", version: "1" },
      },
    });
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    provider.closeAllConnections();
    provider.close();
  });
  origin = "http://127.0.0.1:" + provider.address().port;
  const app = () => linearConnection(settings, origin, origin + "/mcp");
  const first = app();
  const denied = new URL((await first.authorize()).url);
  assert.equal((await first.authorize()).url, denied.href);
  await assert.rejects(first.callback(null, "wrong", "access_denied"));
  assert.equal(first.progress().status, "waiting");
  assert.equal(
    await first.callback(
      null,
      denied.searchParams.get("state"),
      "access_denied",
    ),
    "denied",
  );
  assert.equal(first.progress().status, "denied");
  const retry = new URL((await first.authorize()).url);
  assert.notEqual(
    retry.searchParams.get("state"),
    denied.searchParams.get("state"),
  );
  challenge = retry.searchParams.get("code_challenge");
  const restarted = app();
  assert.equal((await restarted.authorize()).url, retry.href);
  const state = retry.searchParams.get("state");
  assert.equal(await restarted.callback("fixture-code", state), "connected");
  assert.equal(restarted.progress().status, "connected");
  assert.deepEqual(
    (await restarted.inbox()).map((issue) => issue.id),
    ["ENG-13", "ENG-12", "ENG-7", "ENG-8"],
  );
  assert.deepEqual((await restarted.inbox(true)).filter(r=>r.closed).map(r=>r.id), ["ENG-9","ENG-10"]);
  await assert.rejects(restarted.callback("fixture-code", state));
});
