import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { need, event, now } from "./store.mjs";
const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
export function codexReceipt(
  id,
  sent,
  root = join(homedir(), ".codex", "sessions"),
) {
  const empty = { received: null, matched: null };
  if (!uuid.test(id)) return empty;
  const stamp =
    id[14] === "7"
      ? parseInt(id.replaceAll("-", "").slice(0, 12), 16)
      : Date.now();
  for (const offset of [0, -1, 1]) {
    const day = new Date(stamp + offset * 86400000)
        .toISOString()
        .slice(0, 10)
        .replaceAll("-", "/"),
      dir = join(root, day);
    if (!existsSync(dir)) continue;
    const file = readdirSync(dir).find((s) => s.endsWith(id + ".jsonl"));
    if (!file) continue;
    let result = empty,
      active = false;
    for (const line of readFileSync(join(dir, file), "utf8").split("\n")) {
      if (!line) continue;
      let j;
      try {
        j = JSON.parse(line);
      } catch {
        continue;
      }
      const p = j.payload || {};
      if (
        j.type === "response_item" &&
        p.type === "message" &&
        p.role === "user"
      ) {
        const content = p.content || [],
          part = content.find(
            (x) =>
              x.type === "input_text" &&
              (x.text === sent || x.text.startsWith(sent + "\n")),
          );
        active = !!part;
        if (part)
          result = {
            received: part.text,
            matched: part.text === sent,
            attachments: content.filter((x) => x.type === "input_image").length,
          };
      } else if (
        active &&
        j.type === "response_item" &&
        p.role === "assistant" &&
        p.phase === "final_answer"
      ) {
        result.transcriptOutput = (p.content || [])
          .filter((x) => x.type === "output_text")
          .map((x) => x.text)
          .join("\n");
      } else if (
        result.matched === null &&
        p.type === "user_message" &&
        p.message === sent
      ) {
        result = { received: p.message, matched: true };
        active = true;
      }
    }
    return result;
  }
  return empty;
}
export function readVerdict(text) {
  const q = JSON.parse(text);
  need(
    ["passed", "failed", "blocked"].includes(q.verdict) &&
      typeof q.summary === "string" &&
      Array.isArray(q.checks) &&
      typeof q.followUp === "string",
    "Missing QA verdict",
  );
  return q;
}
export function recoverRun(db, id, input) {
  const f = db.get(id),
    run = f.runs.find((r) => r.id === input.run);
  need(
    run?.agent === "Codex" && ["failed", "interrupted"].includes(run.state),
    "Select an interrupted Codex run",
  );
  const trace = codexReceipt(input.session, run.sent);
  need(
    trace.matched === true && trace.transcriptOutput,
    "The original session does not contain this exact dispatch and result",
  );
  const qa = readVerdict(trace.transcriptOutput);
  return db.change(id, (f) => {
    const r = f.runs.find((r) => r.id === run.id);
    Object.assign(r, trace, {
      session: input.session,
      state: "done",
      recovered: now(),
      qa,
      output: trace.transcriptOutput,
    });
    event(f, "Codex", "Recovered original session", qa.verdict, { run: r.id });
  });
}
