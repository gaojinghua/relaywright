import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import net from "node:net";
import { fileURLToPath } from "node:url";
// `setup(data)` may write fixtures into the data directory and returns extra
// environment variables for the server.
export async function harness({ fake = false, setup } = {}) {
  const base = process.env.WORKBENCH_TEST_DIR || tmpdir();
  mkdirSync(base, { recursive: true });
  const data = mkdtempSync(join(base, "relaywright-server-"));
  const local = join(data, "project");
  mkdirSync(local);
  const port = await new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
  const origin = "http://127.0.0.1:" + port;
  const env = {
    ...process.env,
    PORT: String(port),
    WORKBENCH_DATA: data,
    WORKBENCH_PROJECT_ROOT: local,
    WORKBENCH_NO_QUOTAS: "1",
    WORKBENCH_CAPTURE_DIR: join(data, "screens"),
  };
  if (fake) {
    const profile = join(data, "profile");
    writeFileSync(
      join(data, "machine.json"),
      JSON.stringify({
        profiles: { A: profile, B: profile, C: profile },
        defaultWorkspace: local,
      }),
    );
    const cli = join(data, "fixture-runner.cjs");
    writeFileSync(
      cli,
      "#!" +
        process.execPath +
        "\n" +
        String.raw`const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const args=process.argv.slice(2);let text='';process.stdin.setEncoding('utf8');process.stdin.on('data',c=>text+=c);process.stdin.on('end',()=>{
 if(args[0]==='exec'){
   const packet=JSON.parse(text.slice(text.indexOf('\n\n')+2));
   const repeated=packet.title==='Repeated corrections';
   const countFile=path.join(process.cwd(),'fixture-review-count');
   const count=repeated && fs.existsSync(countFile)?Number(fs.readFileSync(countFile,'utf8')):0;
   if(repeated) fs.writeFileSync(countFile,String(count+1));
   const verdict=repeated && count<2?{verdict:'failed',summary:'Cell failed',checks:['Exact input '+count],followUp:'Fix the reported input'}:{verdict:'passed',summary:'Fixture verification',checks:['verified'],followUp:''};
   const id=args.find(x=>/^[a-f0-9-]{36}$/.test(x))||crypto.randomUUID();
   console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Progress commentary'}}));
   console.log(JSON.stringify({type:'thread.started',thread_id:id}));
   console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:JSON.stringify(verdict)}}));return;
 }
 const id=args[args.indexOf(args.includes('--resume')?'--resume':'--session-id')+1],dir=path.join(process.env.CLAUDE_CONFIG_DIR,'projects','sample');fs.mkdirSync(dir,{recursive:true});for(const [type,value] of [['user',text],['assistant','Fixture response']])fs.appendFileSync(path.join(dir,id+'.jsonl'),JSON.stringify({type,uuid:crypto.randomUUID(),timestamp:new Date().toISOString(),message:{content:value,model:'fixture'}})+'\n');console.log(JSON.stringify({result:'Fixture response'}));});`,
      { mode: 0o700 },
    );
    env.WORKBENCH_CLAUDE = cli;
    env.WORKBENCH_CODEX = cli;
    const chrome = join(data, "fixture-chrome.cjs");
    writeFileSync(
      chrome,
      "#!" +
        process.execPath +
        "\n" +
        `const fs=require("node:fs");const args=process.argv.slice(2);
      const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+xY9kAAAAASUVORK5CYII=","base64");
      fs.writeFileSync(args.find(x=>x.startsWith("--screenshot=")).slice(13),args.at(-1).includes("partial")?png.subarray(0,-8):png);process.exit(1);`,
      { mode: 0o700 },
    );
    env.WORKBENCH_CHROME = chrome;
  }
  if (setup) Object.assign(env, setup(data));
  const server = spawn(
    process.execPath,
    [fileURLToPath(new URL("../server.mjs", import.meta.url))],
    { env, stdio: ["ignore", "ignore", "pipe"] },
  );
  let errors = "";
  server.stderr.on("data", (d) => (errors += d));
  let token;
  for (let i = 0; i < 100 && !token; i++) {
    if (server.exitCode !== null) throw Error(errors);
    try {
      const html = await (await fetch(origin)).text();
      token = html.match(/name="session" content="([a-f0-9]+)"/)?.[1];
    } catch {}
    if (!token) await delay(60);
  }
  if (!token) {
    server.kill();
    throw Error("Test server failed to start: " + errors);
  }
  const request = async (path, body, headers = {}) =>
    fetch(origin + "/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Origin: origin,
        "X-Workbench-Session": token,
        "Content-Type": "application/json",
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const api = async (path, body) => {
    const r = await request(path, body);
    const j = await r.json();
    if (!r.ok) throw Error(j.error);
    return j;
  };
  return {
    data,
    local,
    origin,
    token,
    api,
    request,
    close: () =>
      new Promise((resolve) => {
        if (server.exitCode !== null) return resolve();
        server.once("exit", resolve);
        server.kill();
      }),
  };
}
