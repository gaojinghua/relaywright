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
  await page.route("**/api/linear/inbox", (route) =>
    route.fulfill({
      json: [
        {
          id: "ENG-21",
          title: "Test inbox return",
          status: "Todo",
          labels: [],
        },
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
  await page.getByRole("button", { name: "Connect Linear" }).click();
  await page.getByRole("link", { name: "Open Linear authorization" }).waitFor();
  authStatus = "connected";
  await page.getByRole("button", { name: /Test inbox return/ }).waitFor();
  await page.getByRole("button", { name: /Close/ }).click();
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
