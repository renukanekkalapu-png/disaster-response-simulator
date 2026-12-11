// Two-way synchronisation end-to-end test (Node 18+, no dependencies).
//
// Starts build/drs_server(.exe) on its own port and state file, types commands
// into its terminal (stdin), drives the HTTP API like the React frontend does,
// and listens to the live event stream (GET /api/events) like the frontend.
//
//   node tests/e2e_sync.mjs            (run from backend/, after building)
//
// Covers: A frontend->terminal, B terminal->frontend, C mixed, D concurrency,
// E reconnection (Last-Event-ID replay + full-state refetch), F persistence.
import { spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const PORT = 8097;
const BASE = `http://127.0.0.1:${PORT}`;
const STATE = "data/e2e_sync_state.txt";
const EXE = process.env.DRS_BIN || (existsSync("build/drs_server.exe") ? "build/drs_server.exe" : "build/drs_server");
const PROMPT = "Enter your choice:";   // numbered-menu prompt

let passed = 0, failed = 0;
const check = (name, cond, extra = "") => {
  if (cond) { passed++; console.log(`PASS  ${name}`); }
  else { failed++; console.log(`FAIL  ${name} ${extra}`); }
};

// ---------------------------------------------------------------- server
let out = "";
// Sections A-M assert on the real C execution logs, so they run the server with --trace.
// Section Q checks the default clean terminal.
function startServer(fresh, extra = ["--trace"], port = PORT, state = STATE) {
  const args = ["--port", String(port), "--state", state, "--no-color", ...extra];
  if (fresh) args.push("--fresh");
  const p = spawn(EXE, args, { stdio: ["pipe", "pipe", "pipe"] });
  p.stdout.on("data", (d) => { out += d.toString(); });
  p.stderr.on("data", (d) => { out += d.toString(); });
  return p;
}
async function waitFor(pred, ms = 4000, step = 25) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await pred()) return true; await sleep(step); }
  return false;
}
const outMark = () => out.length;
const outSince = (m) => out.slice(m);
async function terminal(proc, cmd, expect, ms = 3000) {
  const m = outMark();
  proc.stdin.write(cmd + "\n");
  const ok = await waitFor(() => (expect ? outSince(m).includes(expect) : outSince(m).includes(PROMPT)), ms);
  return { ok, text: outSince(m) };
}

// ---------------------------------------------------------------- http
async function http(method, path, body) {
  const r = await fetch(BASE + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json() };
}

// ---------------------------------------------------------------- SSE client
function subscribe(lastEventId) {
  const ctl = new AbortController();
  const sub = { events: [], hello: null, closed: false, close: () => { sub.closed = true; ctl.abort(); } };
  (async () => {
    try {
      const r = await fetch(BASE + "/api/events", {
        signal: ctl.signal,
        headers: lastEventId != null ? { "Last-Event-ID": String(lastEventId) } : {},
      });
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const frame = buf.slice(0, i);
          buf = buf.slice(i + 2);
          let event = "message", data = "";
          for (const line of frame.split("\n")) {
            if (line.startsWith("event: ")) event = line.slice(7);
            else if (line.startsWith("data: ")) data += line.slice(6);
          }
          if (event === "hello") sub.hello = JSON.parse(data);
          else if (event === "drs") sub.events.push(JSON.parse(data));
        }
      }
    } catch { /* aborted */ }
  })();
  return sub;
}
const nextEvent = (sub, pred, ms = 3000) =>
  waitFor(() => sub.events.some(pred), ms).then(() => sub.events.find(pred));

// Frontend activity must never reach the terminal: wait a moment, then nothing new may have been printed.
async function terminalSilent(mark, ms = 400) { await sleep(ms); return outSince(mark) === ""; }

// ================================================================= run
if (existsSync(STATE)) rmSync(STATE);
let srv = startServer(true);
check("server banner shows HTTP + CLI + numbered menu", await waitFor(() => out.includes("CLI           : ACTIVE") && out.includes("MAIN MENU") && out.includes(PROMPT)));
let sub = subscribe();
check("frontend subscribed to /api/events", await waitFor(() => sub.hello !== null));

// ---- A: frontend -> terminal
console.log("\n-- A. frontend operations run silently in C (terminal untouched, server started with --trace)");
let m = outMark();
let r = await http("POST", "/api/emergencies", { location_id: 5, severity: "Critical", description: "Frontend report" });
const emA = r.json.emergency?.id;
check("A1 frontend report -> 201", r.status === 201 && emA === "EM-1009");
check("A2 terminal prints nothing for the frontend report (even in --trace mode)", await terminalSilent(m));
check("A3 event EMERGENCY_CREATED source FRONTEND", !!(await nextEvent(sub, (e) => e.type === "EMERGENCY_CREATED" && e.source === "FRONTEND" && e.entity === emA)));
for (const id of ["EM-1005", "EM-1006", "EM-1007"]) await http("POST", `/api/emergencies/${id}/assess`);
m = outMark();
r = await http("POST", `/api/emergencies/${emA}/assess`);
const stA = (await http("GET", "/api/state")).json;
check("A4 frontend assess -> queue/heap updated in C, terminal silent", r.status === 200 &&
  !stA.queue.includes(emA) && stA.heap.includes(emA) && await terminalSilent(m));
m = outMark();
r = await http("POST", "/api/simulation/dispatch");
const dispatched = r.json.emergency?.id;
check("A5 frontend dispatch -> team assigned in C, terminal silent", r.status === 200 && !!dispatched &&
  r.json.operation?.route?.length >= 2 && await terminalSilent(m));
m = outMark();
const road = r.json.operation.route;   // block a road on the live route
const rb = await http("POST", "/api/roads/block", { from: road[0], to: road[1] });
check("A6 frontend block road -> blocked in C, terminal silent", rb.status === 200 && await terminalSilent(m));
const blockedCode = (await nextEvent(sub, (e) => e.type === "ROAD_BLOCKED" && e.source === "FRONTEND"))?.entity;
m = outMark();
r = await http("POST", `/api/emergencies/${dispatched}/complete`);
check("A7 frontend complete -> history grows in C, terminal silent", r.status === 200 &&
  (await http("GET", "/api/state")).json.emergencies.find((e) => e.id === dispatched).status === "Completed" && await terminalSilent(m));
m = outMark();
r = await http("POST", "/api/emergencies/EM-1001/assess");
check("A8 failed frontend op -> 409, terminal silent", r.status === 409 && await terminalSilent(m));
check("A9 failure published as OPERATION_FAILED", !!(await nextEvent(sub, (e) => e.type === "OPERATION_FAILED" && !e.ok)));

// ---- B: terminal -> frontend
console.log("\n-- B. terminal commands update the frontend state and stream");
const critBefore = (await http("GET", "/api/state")).json.metrics.critical_emergencies;
let t = await terminal(srv, 'report "Old Town" critical "Building collapse" people=7', "EMERGENCY_CREATED");
const evB = await nextEvent(sub, (e) => e.type === "EMERGENCY_CREATED" && e.source === "TERMINAL");
const emB = evB?.entity;
check("B1 terminal report -> event with real payload traces", !!evB && evB.payload?.hash?.steps?.length > 0 && evB.payload?.queue_trace?.length === 1);
let st = (await http("GET", "/api/state")).json;
check("B2 frontend state shows it Queued in queue + hash table", st.emergencies.some((e) => e.id === emB && e.status === "Queued") && st.queue.includes(emB));
check("B3 metrics updated (critical count +1)", st.metrics.critical_emergencies === critBefore + 1 && st.event_seq >= evB.seq);
// drain queue front so the new one is assessable
while (true) {
  st = (await http("GET", "/api/state")).json;
  if (st.queue[0] === emB) break;
  await terminal(srv, "assess", "EMERGENCY_ASSESSED");
}
t = await terminal(srv, `assess ${emB}`, "EMERGENCY_ASSESSED");
const evAssess = await nextEvent(sub, (e) => e.type === "EMERGENCY_ASSESSED" && e.entity === emB && e.source === "TERMINAL");
st = (await http("GET", "/api/state")).json;
check("B4 terminal assess -> frontend queue/heap updated", !!evAssess && !st.queue.includes(emB) && st.heap.includes(emB) && evAssess.payload.heap_trace.length > 0);
// make emB the heap root: it is Critical; dispatch whatever root is until it is emB
let evDispatch;
for (let i = 0; i < 6; i++) {
  st = (await http("GET", "/api/state")).json;
  const root = st.heap[0];
  await terminal(srv, `dispatch ${root}`, "== [");
  evDispatch = await nextEvent(sub, (e) => (e.type === "TEAM_ASSIGNED" || e.type === "DISPATCH_FAILED") && e.source === "TERMINAL" && e.entity === root);
  if (root === emB) break;
}
st = (await http("GET", "/api/state")).json;
const opB = st.operations.find((o) => o.emergency_id === emB);
check("B5 terminal dispatch -> team assigned + route visible to frontend",
  evDispatch?.type === "TEAM_ASSIGNED" && !!opB && st.teams.some((tm) => tm.name === opB.team && tm.availability !== "Available"));
check("B6 dispatch event carries greedy + dijkstra traces", evDispatch?.payload?.greedy?.candidates?.length > 0 && evDispatch?.payload?.dijkstra?.steps?.length > 0);
const roadB = st.roads.find((x) => x.status === "Open" && ((x.from === opB.route[0] && x.to === opB.route[1]) || (x.to === opB.route[0] && x.from === opB.route[1])));
t = await terminal(srv, `block-road ${roadB.code}`, "ROAD_BLOCKED");
st = (await http("GET", "/api/state")).json;
check("B7 terminal block-road -> frontend road Blocked + route flagged",
  st.roads.find((x) => x.code === roadB.code).status === "Blocked" && st.operations.find((o) => o.emergency_id === emB).route_blocked === true);
check("B8 ROAD_BLOCKED event names the road code", !!(await nextEvent(sub, (e) => e.type === "ROAD_BLOCKED" && e.source === "TERMINAL" && e.entity === roadB.code)));

// ---- C: mixed
console.log("\n-- C. mixed: reroute from frontend, complete from terminal");
r = await http("POST", `/api/emergencies/${emB}/reroute`);
check("C1 frontend reroute after terminal block", r.status === 200 && !r.json.operation.route_blocked);
t = await terminal(srv, `complete ${emB}`, "RESCUE_COMPLETED");
st = (await http("GET", "/api/state")).json;
check("C2 terminal complete -> frontend status + completed count", st.emergencies.find((e) => e.id === emB).status === "Completed" &&
  st.metrics.completed_rescues === st.history_size && st.history_size >= 3 && !st.operations.some((o) => o.emergency_id === emB));
const hist = (await http("GET", "/api/structures/history")).json;
check("C3 linked list contains the record", JSON.stringify(hist).includes(emB));

// ---- D: concurrency
console.log("\n-- D. concurrent terminal + frontend operations");
const before = (await http("GET", "/api/state")).json;
const seqBefore = before.event_seq;
const reqs = [];
for (let i = 0; i < 25; i++) {
  reqs.push(http("POST", "/api/emergencies", { location_id: 9, severity: "Low", description: `http ${i}` }));
  srv.stdin.write(`report quarry medium "cli ${i}"\n`);
}
const res = await Promise.all(reqs);
check("D1 all 25 HTTP reports accepted", res.every((x) => x.status === 201));
await waitFor(async () => (await http("GET", "/api/state")).json.metrics.total_emergencies === before.metrics.total_emergencies + 50, 8000, 100);
const after = (await http("GET", "/api/state")).json;
const ids = after.emergencies.map((e) => e.id);
check("D2 50 new emergencies, all IDs unique", after.metrics.total_emergencies === before.metrics.total_emergencies + 50 && new Set(ids).size === ids.length);
check("D3 exactly one event per operation", after.event_seq === seqBefore + 50, `(${after.event_seq - seqBefore})`);
check("D4 queue holds them all in FIFO order", after.queue.length === before.queue.length + 50);
// concurrent dispatching: never two operations on one team
for (let i = 0; i < 8; i++) {
  srv.stdin.write("assess\nprocess-next\n");
  const f = (await http("GET", "/api/state")).json.queue[0];
  if (f) await http("POST", `/api/emergencies/${f}/assess`);
  await http("POST", "/api/simulation/dispatch");
}
await sleep(600);
const ds = (await http("GET", "/api/state")).json;
const teamIds = ds.operations.map((o) => o.team);
check("D5 no team assigned twice", new Set(teamIds).size === teamIds.length && ds.metrics.available_teams === ds.metrics.total_teams - ds.operations.length);

// ---- E: reconnection
console.log("\n-- E. reconnection");
const lastSeen = sub.events.at(-1).seq;
sub.close();
await sleep(200);
await terminal(srv, "add-team Foxtrot Lowmarsh", "TEAM_ADDED");
await terminal(srv, "start", "SIMULATION_STARTED");
const sub2 = subscribe(lastSeen);
await waitFor(() => sub2.hello !== null);
check("E1 reconnect replays missed terminal events (Last-Event-ID)",
  !!(await nextEvent(sub2, (e) => e.type === "TEAM_ADDED" && e.source === "TERMINAL")) &&
  !!(await nextEvent(sub2, (e) => e.type === "SIMULATION_STARTED")));
st = (await http("GET", "/api/state")).json;
check("E2 full state refetch shows terminal changes", st.teams.some((x) => x.name === "Foxtrot") && st.simulation.status === "running");
check("E3 tick progress events stream while running", !!(await nextEvent(sub2, (e) => e.type === "SIMULATION_PROGRESS", 5000)));

// ---- F: persistence across restart
console.log("\n-- F. persistence");
await terminal(srv, "pause", "SIMULATION_PAUSED");
const snapshot = (await http("GET", "/api/state")).json;
srv.stdin.write("exit\n");
check("F1 exit command stops the server and saves", await waitFor(() => srv.exitCode !== null, 5000) && out.includes("State saved"));
sub2.close();
out = "";
srv = startServer(false);
await waitFor(() => out.includes(PROMPT));
const restored = (await http("GET", "/api/state")).json;
check("F2 state restored after restart", restored.metrics.total_emergencies === snapshot.metrics.total_emergencies &&
  restored.metrics.completed_rescues === snapshot.metrics.completed_rescues && restored.teams.some((x) => x.name === "Foxtrot"));
check("F3 road code still blocked", restored.roads.find((x) => x.code === roadB.code).status === "Blocked");

// ---- M: the numbered menu drives the same simulator
console.log("\n-- M. numbered terminal menu (keys typed into the backend window)");
const sub3 = subscribe();
await waitFor(() => sub3.hello !== null);
async function keys(lines, expect, ms = 4000) {
  const mk = outMark();
  srv.stdin.write(lines.map((l) => l + "\n").join(""));
  const ok = await waitFor(() => outSince(mk).includes(expect), ms);
  return { ok, text: outSince(mk) };
}
const evCount = () => sub3.events.length;
const beforeM = (await http("GET", "/api/state")).json;

// M1: the menu waits at a prompt -> HTTP and frontend operations keep working, logs appear, prompt is redrawn
let k = await keys(["1"], "Location [1-");
check("M1 option 1 asks for the location (pick-list)", k.ok && k.text.includes("Old Town"));
let t0 = Date.now();
r = await http("GET", "/api/state");
check("M2 HTTP answers while the menu waits for input", r.status === 200 && Date.now() - t0 < 1000, `${Date.now() - t0} ms`);
m = outMark();
r = await http("POST", "/api/emergencies", { location_id: 3, severity: "Low", description: "Frontend while menu waits" });
check("M3 frontend report during a terminal prompt -> saved in C, prompt left untouched",
  r.status === 201 && await terminalSilent(m) && (await http("GET", "/api/state")).json.emergencies.some((e) => e.id === r.json.emergency.id));
const frontId = r.json.emergency.id;
let n0 = evCount();
k = await keys(["6", "1", "Menu report from terminal"], PROMPT);
let evM = await nextEvent(sub3, (e) => e.type === "EMERGENCY_CREATED" && e.source === "TERMINAL" && e.seq > beforeM.event_seq);
st = (await http("GET", "/api/state")).json;
check("M4 menu report (1 -> Old Town, Critical) -> event + frontend state",
  !!evM && st.emergencies.some((e) => e.id === evM.entity && e.severity === "Critical" && e.location === "Old Town" && e.status === "Queued") &&
  st.metrics.total_emergencies === beforeM.metrics.total_emergencies + 2 && k.text.includes("Result: SUCCESS"));

// M5: assess the FRONT (Enter accepts it)
const front = st.queue[0];
k = await keys(["2", "3", "", "0"], PROMPT);
evM = await nextEvent(sub3, (e) => e.type === "EMERGENCY_ASSESSED" && e.source === "TERMINAL" && e.entity === front);
st = (await http("GET", "/api/state")).json;
check("M5 menu assess (2 -> 3, Enter = FRONT) -> queue/heap/status in frontend state",
  !!evM && !st.queue.includes(front) && st.heap.includes(front) &&
  st.emergencies.find((e) => e.id === front).status === "Prioritised");

// M6: process highest priority
const root = st.heap[0];
k = await keys(["2", "4", "0"], "RESCUE TEAM ASSIGNED");
await waitFor(() => out.slice(-300).includes(PROMPT));
evM = await nextEvent(sub3, (e) => e.type === "TEAM_ASSIGNED" && e.source === "TERMINAL" && e.entity === root);
st = (await http("GET", "/api/state")).json;
check("M6 menu process-next (2 -> 4) -> heap root dispatched, route + team in frontend state",
  !!evM && st.operations.some((o) => o.emergency_id === root) && !st.heap.includes(root) &&
  k.text.includes("[GREEDY]") && k.text.includes("RESCUE TEAM ASSIGNED"));

// M7: block an open road (answer the reroute question if the road is on an active route)
const openRoad = st.roads.find((x) => x.status !== "Blocked");
k = await keys(["3", "2", openRoad.code], "Result: ");
if (k.text.includes("Result: SUCCESS")) await waitFor(() => outSince(outMark() - 400).includes("Recalculate") || outSince(outMark() - 200).includes(PROMPT), 1500);
if (out.slice(-300).includes("Recalculate it now?")) await keys(["y"], PROMPT);
await keys(["0"], PROMPT);
evM = await nextEvent(sub3, (e) => e.type === "ROAD_BLOCKED" && e.source === "TERMINAL" && e.entity === openRoad.code);
st = (await http("GET", "/api/state")).json;
check("M7 menu block road (3 -> 2) -> road blocked in frontend state (3D map data)",
  !!evM && st.roads.find((x) => x.code === openRoad.code).status === "Blocked");

// M8: reopen it
k = await keys(["3", "3", openRoad.code, "0"], PROMPT);
st = (await http("GET", "/api/state")).json;
check("M8 menu reopen road (3 -> 3)", !!(await nextEvent(sub3, (e) => e.type === "ROAD_REOPENED" && e.entity === openRoad.code)) &&
  st.roads.find((x) => x.code === openRoad.code).status !== "Blocked");

// M9: Dijkstra from the menu shows the detailed trace and reaches the Lab via the event payload
k = await keys(["5", "1", "fenwick", "cedar heights", "0"], PROMPT);
evM = await nextEvent(sub3, (e) => e.type === "ROUTE_CALCULATED" && e.source === "TERMINAL");
check("M9 menu Dijkstra (5 -> 1) -> relax/prev/visit-order logs + event payload with path",
  !!evM && k.text.includes("prev[") && k.text.includes("visit order") && JSON.stringify(evM.payload).includes("path_names"));

// M10: complete the dispatched rescue
const hist0 = st.metrics.completed_rescues;
k = await keys(["2", "6", root, "0"], PROMPT);
evM = await nextEvent(sub3, (e) => e.type === "RESCUE_COMPLETED" && e.source === "TERMINAL" && e.entity === root);
st = (await http("GET", "/api/state")).json;
check("M10 menu complete (2 -> 6) -> completed, team released, history grows",
  !!evM && st.metrics.completed_rescues === hist0 + 1 && st.emergencies.find((e) => e.id === root).status === "Completed" &&
  k.text.includes("[LINKED LIST]"));

// M11: invalid input publishes nothing; views publish nothing
n0 = evCount();
k = await keys(["99", "5", "4", "3", "0", "0", "2", "1", "7", "10", "0"], PROMPT);
await sleep(300);
check("M11 invalid choice + views -> helpful error, no events", k.text.includes('Invalid choice "99"') && evCount() === n0);
// M12: frontend dispatch and algorithm run while the menu is idle -> executed and published, terminal silent
m = outMark();
const st2 = (await http("GET", "/api/state")).json;
n0 = evCount();
if (st2.heap.length) {
  r = await http("POST", "/api/simulation/dispatch");
  const r2 = await http("POST", "/api/algorithms/dijkstra", { source: 0, target: 9 });
  check("M12 frontend dispatch + Dijkstra while menu is idle -> events published, terminal silent",
    r.status === 200 && r2.status === 200 && await waitFor(() => evCount() >= n0 + 2) && await terminalSilent(m));
} else check("M12 frontend dispatch (heap empty - skipped)", true);
check("M13 frontend report earlier still present", st.emergencies.some((e) => e.id === frontId));

// M14: 0 -> close the menu only; HTTP server keeps serving
k = await keys(["6", "1"], "terminal menu is closed");
r = await http("GET", "/api/state");
check("M14 exit option 1 closes the menu, HTTP keeps serving", k.ok && r.status === 200 && srv.exitCode === null);
sub3.close();
srv.kill();
await waitFor(() => srv.exitCode !== null || srv.signalCode !== null, 5000);
if (existsSync(STATE)) rmSync(STATE);
if (existsSync(STATE + ".replay")) rmSync(STATE + ".replay");

// ---- Q: default clean terminal (no --trace): result screens, no internal logs, sync unchanged
console.log("\n-- Q. clean terminal (default) - same operations, events and state");
const QPORT = PORT + 1, QSTATE = "data/e2e_clean_state.txt", QBASE = `http://127.0.0.1:${QPORT}`;
if (existsSync(QSTATE)) rmSync(QSTATE);
out = "";
srv = startServer(true, [], QPORT, QSTATE);
await waitFor(() => out.includes(PROMPT));
const qh = (method, path, body) => fetch(QBASE + path, {
  method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined,
}).then(async (x) => ({ status: x.status, json: await x.json() }));
const qEvents = [];
const qctl = new AbortController();
(async () => {
  try {
    const rr = await fetch(QBASE + "/api/events", { signal: qctl.signal });
    const rd = rr.body.getReader(), dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await rd.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const fr = buf.slice(0, i); buf = buf.slice(i + 2);
        if (fr.includes("event: drs")) qEvents.push(JSON.parse(fr.split("\n").find((l) => l.startsWith("data: ")).slice(6)));
      }
    }
  } catch { /* aborted */ }
})();
await sleep(300);
const TS = /\d\d:\d\d:\d\d\.\d\d\d/;
const qStart = outMark();
k = await keys(["1", "6", "1", "Building collapse"], PROMPT);
let qs = (await qh("GET", "/api/state")).json;
const qNew = qs.emergencies.find((e) => e.description === "Building collapse");
check("Q1 terminal report -> clean result screen with real values",
  k.text.includes("EMERGENCY REPORTED SUCCESSFULLY") && !!qNew && k.text.includes(`Emergency ID      : ${qNew.id}`) &&
  k.text.includes("Location          : Old Town") && k.text.includes("Status            : Queued"));
check("Q2 ... and it reaches the frontend (event + state)",
  await waitFor(() => qEvents.some((e) => e.type === "EMERGENCY_CREATED" && e.source === "TERMINAL" && e.entity === qNew.id)));
m = outMark();
r = await qh("POST", "/api/emergencies", { location_id: 7, severity: "High", description: "Frontend clean report" });
check("Q3 frontend report -> executes in C and reaches SSE, terminal visually unchanged",
  r.status === 201 && await terminalSilent(m) &&
  await waitFor(() => qEvents.some((e) => e.source === "FRONTEND" && e.type === "EMERGENCY_CREATED")) &&
  (await qh("GET", "/api/state")).json.emergencies.some((e) => e.id === r.json.emergency.id));
k = await keys(["2", "3", "", "4", "0"], PROMPT);
await waitFor(() => out.slice(-2000).includes("RESCUE TEAM ASSIGNED"));
check("Q4 assess + process -> EMERGENCY ASSESSED / RESCUE TEAM ASSIGNED screens",
  outSince(qStart).includes("EMERGENCY ASSESSED") && outSince(qStart).includes("RESCUE TEAM ASSIGNED") && outSince(qStart).includes("Distance          :"));
qs = (await qh("GET", "/api/state")).json;
const qRoad = qs.roads.find((x) => x.status !== "Blocked");
k = await keys(["3", "2", qRoad.code], "ROAD BLOCKED SUCCESSFULLY");
if (await waitFor(() => out.slice(-400).includes("Recalculate the route"), 800)) await keys(["y"], PROMPT);
await keys(["0"], PROMPT);
qs = (await qh("GET", "/api/state")).json;
check("Q5 block road -> clean screen + blocked in frontend state",
  k.ok && qs.roads.find((x) => x.code === qRoad.code).status === "Blocked" && qEvents.some((e) => e.type === "ROAD_BLOCKED" && e.entity === qRoad.code));
k = await keys(["3", "3", qRoad.code, "0"], "ROAD REOPENED SUCCESSFULLY");
qs = (await qh("GET", "/api/state")).json;
check("Q6 reopen road -> clean screen + open in frontend state", k.ok && qs.roads.find((x) => x.code === qRoad.code).status !== "Blocked");
const qHist = qs.metrics.completed_rescues;
k = await keys(["2", "6", qs.operations[0].emergency_id], "RESCUE COMPLETED");
await waitFor(() => out.slice(-600).includes("Completed rescues"));
qs = (await qh("GET", "/api/state")).json;
check("Q7 complete rescue -> clean screen, history grows in frontend state",
  k.ok && qs.metrics.completed_rescues === qHist + 1 && outSince(qStart).includes("Team availability : Available"));
k = await keys(["10", "0"], PROMPT);
check("Q8 rescue history view lists the linked list", k.text.includes("RESCUE HISTORY") && k.text.includes("-> NULL"));
check("Q9 normal operation printed no timestamped/internal logs",
  !TS.test(outSince(qStart)) && !outSince(qStart).includes("[HASH TABLE]") && !outSince(qStart).includes("[MIN HEAP]") &&
  !outSince(qStart).includes("[EVENT]") && !outSince(qStart).includes("state persisted"));
k = await keys(["5", "1", "fenwick", "cedar heights", "y", "0"], PROMPT);
check("Q10 detailed trace still available on request (Dijkstra relax/prev steps)",
  k.text.includes("relax ") && k.text.includes("prev[") && k.text.includes("SHORTEST PATH (DIJKSTRA)"));
k = await keys(["verbose on"], PROMPT);
m = outMark();
r = await qh("POST", "/api/emergencies", { location_id: 2, severity: "Low", description: "Traced" });
check("Q11 even with 'verbose on', frontend requests print nothing in the terminal",
  r.status === 201 && await terminalSilent(m) && await waitFor(() => qEvents.some((e) => e.source === "FRONTEND" && e.entity === r.json.emergency.id)));
k = await keys(["show heap"], "MIN HEAP");
check("Q12 terminal text commands still print their own results", k.ok);
await keys(["verbose off"], PROMPT);
// ---- R: Disaster Replay recording (same server, read-only API)
console.log("\n-- R. Disaster Replay recording");
const rp = (await qh("GET", "/api/replay?after=0&limit=250")).json;
const rTypes = rp.frames.map((f) => `${f.type}/${f.source}`);
check("R1 terminal and frontend operations are recorded as replay frames",
  rTypes.includes("EMERGENCY_CREATED/TERMINAL") && rTypes.includes("EMERGENCY_CREATED/FRONTEND") &&
  rTypes.includes("ROAD_BLOCKED/TERMINAL") && rTypes.includes("RESCUE_COMPLETED/TERMINAL"));
const assigned = rp.frames.find((f) => f.type === "TEAM_ASSIGNED");
check("R2 recorded assignment carries the real Dijkstra route (path + distance)",
  !!assigned && assigned.snapshot.ops.length > 0 && assigned.snapshot.ops[0][2].length >= 2 && assigned.snapshot.ops[0][3] > 0);
check("R3 snapshots are ordered and carry the heap extraction order",
  rp.frames.every((f, i) => i === 0 || f.seq > rp.frames[i - 1].seq) && Array.isArray(rp.frames[0].snapshot.order));
const sBefore = JSON.stringify((await qh("GET", "/api/state")).json);
await qh("GET", "/api/replay?after=0&limit=250");
await qh("GET", "/api/replay?after=3&limit=2");
const sAfter = JSON.stringify((await qh("GET", "/api/state")).json);
check("R4 reading the replay never changes the live simulation", sBefore === sAfter);
check("R5 paging: after/limit honoured", (await qh("GET", "/api/replay?after=3&limit=2")).json.frames.map((f) => f.seq).join(",") === "4,5");

qctl.abort();
srv.kill();
await waitFor(() => srv.exitCode !== null || srv.signalCode !== null, 5000);
if (existsSync(QSTATE)) rmSync(QSTATE);
if (existsSync(QSTATE + ".replay")) rmSync(QSTATE + ".replay");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
