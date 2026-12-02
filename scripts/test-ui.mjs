import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { harness } from "../tests/harness.mjs";
const s = await harness();
let browser;
try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({
    locale: "en-US",
    viewport: { width: 1440, height: 960 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const output = process.env.WORKBENCH_SCREENSHOTS || s.data;
  mkdirSync(output, { recursive: true });
  const clockPage = await browser.newPage({locale: "en-GB", timezoneId: "Asia/Shanghai"});
  await clockPage.clock.install({time: new Date("2026-04-10T04:00:00Z")});
  await clockPage.route("**/api/state", async route => {
    const response = await route.fetch();
    const json = await response.json();
    json.quotas = [
      {account: "A", five: {used: 20, reset: "2026-04-10T04:01:00Z"}, week: {used: 50, reset: "2026-04-12T06:15:00Z"}},
      {account: "B", error: "Usage unavailable", five: {used: 100, reset: "2026-04-10T03:00:00Z"}, week: {used: 100, reset: "2026-04-12T06:15:00Z"}},
      {account: "C"},
    ];
    await route.fulfill({response, json});
  });
  await clockPage.goto(s.origin + "/#accounts");
  const cards = clockPage.locator(".quota-card");
  await cards.first().getByText("In 1m", {exact: true}).waitFor();
  assert.match(await cards.first().locator(".quota-five-reset time").innerText(), /12:01/);
  assert.match(await cards.first().locator(".quota-week").innerText(), /In 2d 2h 15m/);
  await cards.nth(1).getByText("Weekly limit reached", {exact: true}).waitFor();
  assert.equal(await cards.nth(2).locator(".reset-unknown").count(), 2);
  await clockPage.clock.runFor(66000);
  await cards.first().getByText("Time passed · awaiting confirmation").waitFor();
  await cards.first().getByText("Unverified", {exact: true}).waitFor();
  await clockPage.locator("#language").selectOption("zh");
  await cards.first().getByText("时间已到，待核验").waitFor();
  await clockPage.setViewportSize({ width: 390, height: 844 });
  assert(await clockPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await clockPage.close();
  await page.goto(s.origin);
  await page.getByRole("heading", { name: "Overview", exact: true }).waitFor();
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
  for (const [route, heading] of [
    ["flows", "Workflows"],
    ["sessions", "Session ledger"],
    ["models", "Model policy"],
    ["connections", "Connections"],
    ["accounts", "Account usage"],
    ["overview", "Overview"],
  ]) {
    await page.goto(s.origin + "/#" + route);
    await page
      .getByRole("heading", { name: heading, level: 1, exact: true })
      .waitFor();
    const text = await page.locator("main").innerText();
    assert.ok(
      !/[\u3400-\u9fff]/u.test(text),
      "Untranslated interface on " + route + ": " + text,
    );
  }
  await page.locator("[data-act=new]").first().click();
  await page.locator("input[name=title]").fill("Versioned navigation");
  await page.locator("dialog button[type=submit]").click();
  await page
    .getByRole("heading", { name: "Versioned navigation", level: 1 })
    .waitFor();
  await page.getByRole("button", { name: "Create first version" }).click();
  await page
    .locator("[name=body]")
    .fill("First paragraph\nThe selected requirement\nLast paragraph");
  await page.locator("dialog button[type=submit]").click();
  await page.getByRole("button", { name: "Source", exact: true }).click();
  const src = page.locator("#source");
  await src.evaluate((el) => {
    el.focus();
    el.setSelectionRange(16, 40);
  });
  await page.getByRole("button", { name: "Comment on selection" }).click();
  await page.locator("textarea[name=text]").fill("Verify keyboard navigation.");
  await page.locator("dialog button[type=submit]").click();
  await page
    .getByText("Verify keyboard navigation.", { exact: true })
    .waitFor();
  await page.getByRole("button", { name: "Reply", exact: true }).click();
  await page.locator("textarea[name=text]").fill("Will check in Chrome.");
  await page.locator("dialog button[type=submit]").click();
  await page.getByRole("button", { name: "Approve version" }).click();
  await page.getByRole("button", { name: "Hand off Artifact" }).click();
  await page.locator("select[name=target]").selectOption("B");
  await page
    .locator("textarea[name=next]")
    .fill("Review the selected paragraph");
  await page.locator("dialog button[type=submit]").click();
  await page.getByRole("heading", { name: "v1 → B" }).waitFor();
  await page.getByText("Inspect the exact handoff payload").click();
  assert.ok(
    await page
      .locator("pre.code")
      .innerText()
      .then((t) => t.includes("Verify keyboard navigation.")),
  );
  await page.screenshot({
    animations: "disabled",
    path: join(output, "handoff-en.png"),
  });
  await page.getByRole("link", { name: "Artifact & discussion" }).click();
  await page.getByRole("button", { name: "Edit new version" }).click();
  await page.locator("select[name=format]").selectOption("html");
  await page
    .locator("textarea[name=body]")
    .fill(
      '<h2>Interaction fixture</h2><button id="count" onclick="this.textContent=Number(this.textContent)+1">0</button>',
    );
  await page.locator("dialog button[type=submit]").click();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const frame = page.frameLocator("iframe.doc-preview");
  await frame.getByRole("button", { name: "0" }).click();
  await frame.getByRole("button", { name: "1" }).waitFor();
  await page.locator("#versions").selectOption("1");
  await page.locator("#language").selectOption("zh");
  await page.getByRole("button", { name: "还原为新版本" }).waitFor();
  assert.equal(await page.locator("#versions").inputValue(), "1");
  await page.locator("#language").selectOption("en");
  await page.getByRole("button", { name: "Restore as new version" }).click();
  await page.waitForFunction(
    () => document.querySelector("#versions")?.value === "3",
  );
  await page.getByRole("button", { name: "Edit new version" }).click();
  await page
    .locator("textarea[name=body]")
    .fill("Opening requirement\nThe selected requirement\nUpdated ending");
  await page.locator("dialog button[type=submit]").click();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  const delta = page.locator("pre.delta");
  await delta.waitFor();
  assert.equal(await delta.locator("del").count(), 2);
  assert.equal(await delta.locator("ins").count(), 2);
  assert.ok(
    await delta.evaluate((el) =>
      [...el.childNodes].some(
        (node) =>
          node.nodeType === Node.TEXT_NODE &&
          node.textContent.includes("The selected requirement"),
      ),
    ),
  );
  await page.getByRole("link", { name: "Verification & release" }).click();
  await page.getByRole("button", { name: "Add screenshot" }).click();
  await page.locator("[name=build]").fill("QA-1");
  await page.locator("[name=name]").fill("Handoff inspection");
  await page
    .locator("input[type=file]")
    .setInputFiles(join(output, "handoff-en.png"));
  await page.locator("dialog button[type=submit]").click();
  await page.getByRole("img", { name: "Handoff inspection" }).waitFor();
  assert.equal(
    await page
      .locator("figure img")
      .evaluate((el) => el.complete && el.naturalWidth > 0),
    true,
  );
  await page.getByRole("link", { name: "Model policy" }).click();
  await page.locator("[name=artifact]").selectOption("opus-high");
  await page.getByRole("button", { name: "Save policy" }).click();
  await page.reload();
  assert.equal(await page.locator("[name=artifact]").inputValue(), "opus-high");
  await page.getByRole("link", { name: "Overview" }).click();
  await page.screenshot({
    animations: "disabled",
    path: join(output, "overview-en.png"),
  });
  await page.locator("#language").selectOption("zh");
  await page.getByRole("heading", { name: "研发总览" }).waitFor();
  await page.getByRole("link", { name: "进入流程" }).click();
  await page
    .getByRole("heading", { name: "Versioned navigation", level: 1 })
    .waitFor();
  await page.screenshot({
    animations: "disabled",
    path: join(output, "artifact-zh.png"),
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Menu / 导航" }).click();
  await page.getByRole("link", { name: "账号额度" }).click();
  await page.getByRole("heading", { name: "账号额度" }).waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  await page.locator("#language").selectOption("en");
  await page.getByRole("heading", { name: "Account usage" }).waitFor();
  await page.setViewportSize({ width: 1280, height: 850 });
  let authStatus = "waiting";
  await page.route("**/api/linear/auth", (route) =>
    route.fulfill({ json: { url: "https://mcp.linear.app/authorize" } }),
  );
  await page.route("**/api/linear/status", (route) =>
    route.fulfill({ json: { status: authStatus } }),
  );
  await page.route("**/api/linear/inbox*", (route) =>
    route.fulfill({
      json: [
        {
          id: "ENG-21",
          title: "Test inbox return",
          priority: 1, createdAt: "2026-11-30T05:00:00Z",
          status: "Todo",
          labels: [],
        },
        {id:"ENG-22",title:"Other review",status:"In Review",labels:["bug"],priority:2},
        {id:"ENG-23",title:"Completed example",status:"Done",closed:true,labels:[]},
      ],
    }),
  );
  await page.goto(s.origin + "/#flows");
  await page.getByRole("button", { name: "Linear inbox" }).click();
  await page.getByRole("button", { name: "Connect Linear" }).click();
  await page.getByRole("link", { name: "Open Linear authorization" }).waitFor();
  authStatus = "denied";
  await page.getByText("Authorization was cancelled.").waitFor();
  authStatus = "waiting";
  await page.getByRole("dialog").getByRole("button", { name: "Connect Linear" }).click();
  await page.getByRole("link", { name: "Open Linear authorization" }).waitFor();
  authStatus = "connected";
  const issue = page.getByRole("button", { name: /Test inbox return/ });
  await issue.waitFor();
  assert.equal(new URL(page.url()).hash, "#inbox");
  assert.equal(await page.locator("dialog[open]").count(), 0);
  await page.getByRole("columnheader", { name: "Created" }).waitFor();
  await page.getByText("Urgent", { exact: true }).waitFor();
  assert.equal(
    await page.locator("time").getAttribute("datetime"),
    "2026-11-30T05:00:00Z",
  );
  await issue.click();
  await page.getByRole("dialog").waitFor();
  await page.getByRole("button", { name: /Close/ }).click();
  const statusFilter = page.locator("#inbox-status");
  await statusFilter.selectOption("status:Done");
  assert.equal(await page.locator("tbody tr").count(),1);
  await page.getByRole("button",{name:/Completed example/}).waitFor();
  await statusFilter.selectOption("status:In Review");
  await page.getByRole("checkbox",{name:"Select ENG-22",exact:true}).check();
  await statusFilter.selectOption("open");
  await page.getByRole("checkbox",{name:"Select ENG-21",exact:true}).check();
  const imported=[];
  await page.route("**/api/flows",async route=>{
    imported.push(route.request().postDataJSON().linear);
    await route.fulfill({json:{id:"fixture-flow"}});
  });
  await page.getByRole("button",{name:"Start workflows"}).click();
  await page.locator("dialog button[type=submit]").click();
  await page.getByRole("dialog").waitFor({state:"hidden"});
  assert.deepEqual(imported,["ENG-21","ENG-22"]);
  // The harness connection flag comes from the simulated OAuth provider.
  await page.route("**/api/state",async route=>{
    const response=await route.fetch(), json=await response.json();
    await route.fulfill({response,json:{...json,linear:true}});
  });
  await page.reload();
  await page.locator("#inbox-status").waitFor();
  await page.route("**/api/linear/teams",route=>route.fulfill({json:[{id:"test-team",name:"Engineering"}]}));
  await page.route("**/api/linear/statuses?*",route=>route.fulfill({json:[{id:"review",name:"In Review"}]}));
  const submissions=[];
  await page.route("**/api/linear/issues",async route=>{
    const payload=route.request().postDataJSON();
    submissions.push(payload);
    await route.fulfill({json:{results:payload.items.map((i,n)=>({...i,id:"ENG-"+(30+n),state:"created",url:"https://linear.app/example/issue/ENG-"+(30+n)}))}});
  });
  for (const [button,titles] of [["New issue","One title"],["Create in bulk","First batch title\nSecond batch title"]]) {
    await page.getByRole("button",{name:button,exact:true}).click();
    await page.locator("dialog [name=state]").selectOption("review");
    await page.locator("dialog [name=titles]").fill(titles);
    await page.locator("dialog [name=priority]").selectOption("1");
    await page.getByRole("button",{name:"Create in Linear"}).click();
    await page.locator("dialog .creation-report").waitFor();
    const received=submissions.at(-1);
    assert.deepEqual(received.items.map(i=>i.title),titles.split("\n"));
    assert.equal(received.team,"test-team");assert.equal(received.state,"review");assert.equal(received.priority,1);
    assert.equal(await page.locator("dialog .creation-report li").count(),titles.split("\n").length);
    await page.getByRole("button",{name:"Done",exact:true}).click();
  }
  await statusFilter.selectOption("status:In Review");
  await page.reload();
  await page.getByRole("button",{name:/Other review/}).waitFor();
  assert.equal(await statusFilter.inputValue(),"status:In Review");
  assert.equal(await page.locator("tr[data-inbox-id]").count(),1);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  );
  assert.deepEqual(errors, []);
  writeFileSync(
    join(output, "ui-result.json"),
    JSON.stringify(
      {
        passed: true,
        browser: "Google Chrome",
        checks: [
          "English/Chinese and persistence",
          "create/edit/restore versions",
          "separated edits preserve their shared middle in Compare",
          "sandboxed interactive preview",
          "anchored discussion and replies",
          "cross-profile pinned payload",
          "archived screenshot",
          "model policy persistence",
          "mobile navigation",
          "Linear denial, retry and return to the inbox",
        ],
        errors,
      },
      null,
      2,
    ),
  );
  console.log("Chrome workflow checks passed; evidence at " + output);
} finally {
  if (browser) await browser.close();
  await s.close();
}
