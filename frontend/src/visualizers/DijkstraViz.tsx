import { P } from "../styles/palette";
import { motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { GraphView } from "../components/GraphView";
import { Button } from "../components/ui";
import { api } from "../services/api";
import { useSim } from "../state/SimulationContext";
import type { DijkstraResult, DijkstraStep } from "../types/api";
import { LAB_GRAPH_HEIGHT, LabSection, PlayerControls, StepLog, useLiveAdopt, Tile, useTracePlayer } from "./common";

interface Frame {
  dist: (number | null)[];
  prev: number[];
  visited: Set<number>;
  current: number | null;
  edge: { from: number; to: number; kind: DijkstraStep["type"] } | null;
  changed: number | null;
}

/** Replays the C trace up to step k (no algorithm logic, just applies recorded updates). */
function frameAt(r: DijkstraResult, k: number, n: number): Frame {
  const f: Frame = { dist: Array(n).fill(null), prev: Array(n).fill(-1), visited: new Set(), current: null, edge: null, changed: null };
  f.dist[r.source] = 0;
  for (let i = 0; i <= k && i < r.steps.length; i++) {
    const s = r.steps[i];
    f.edge = null; f.changed = null;
    if (s.type === "visit") { f.visited.add(s.vertex); f.current = s.vertex; }
    else if (s.type === "relax") { f.dist[s.to] = s.new; f.prev[s.to] = s.from; f.edge = { from: s.from, to: s.to, kind: s.type }; f.changed = s.to; }
    else if (s.type === "no_improve" || s.type === "skip_blocked" || s.type === "skip_visited") f.edge = { from: s.from, to: s.to, kind: s.type };
  }
  return f;
}

/** Light reaches as far as the last finalised vertex: Dijkstra finalises places in order of distance. */
function waveOf(r: DijkstraResult, f: Frame) {
  if (f.current === null) return undefined;
  const dist = new Map([...f.visited].map((v) => [v, f.dist[v] ?? 0]));
  return { from: r.source, to: f.current, reach: Math.max(...dist.values()), dist };
}

/** In 3D a place stands as high as its distance; the light rises to the last finalised distance. */
function reliefOf(f: Frame, max: number, level: number | null) {
  return { values: new Map(f.dist.flatMap((d, id) => (d === null ? [] : [[id, d] as [number, number]]))), max, level, label: `Search level ${level} km` };
}

export default function DijkstraViz() {
  const { state, traces, live } = useSim();
  const [source, setSource] = useState(0);
  const [target, setTarget] = useState(9);
  const [result, setResult] = useState<DijkstraResult | null>(null);
  const [label, setLabel] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const n = state?.locations.length ?? 0;
  const name = (id: number) => state?.locations[id]?.name ?? `#${id}`;

  const run = async (s = source, t = target) => {
    try {
      const r = await api.dijkstra(s, t);
      setResult(r.result); setLabel("Live run"); setErr(null);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  useEffect(() => { if (state && !result) run(); }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
  useLiveAdopt(live.dijkstra, (l) => {
    setResult(l.result); setLabel(l.label); setErr(null);
    setSource(l.result.source); if (l.result.target >= 0) setTarget(l.result.target);
  });

  const steps = result?.steps ?? [];
  const player = useTracePlayer(steps.length);
  const frame = result ? frameAt(result, player.index, n) : null;
  const done = player.done && steps.length > 0;
  const wave = result && frame ? waveOf(result, frame) : undefined;
  // fixed scale for the whole run, taken from the final distances
  const tallest = useMemo(() => (result ? Math.max(...frameAt(result, result.steps.length - 1, n).dist.map((d) => d ?? 0)) : 0), [result, n]);

  const lines = useMemo(() => steps.map((s) => {
    switch (s.type) {
      case "init": return `Initialise: dist[${name(s.source)}] = 0, every other vertex = ∞.`;
      case "visit": return `Extract min: ${name(s.vertex)} (dist ${s.distance}). Mark visited.`;
      case "relax": return `Relax ${name(s.from)} → ${name(s.to)}: ${s.old ?? "∞"} > ${s.new - s.weight} + ${s.weight} → dist = ${s.new}, prev = ${name(s.from)}.`;
      case "no_improve": return `Edge ${name(s.from)} → ${name(s.to)}: ${s.candidate} ≥ ${s.current}, no change.`;
      case "skip_blocked": return `Road ${name(s.from)} – ${name(s.to)} is blocked. Skipped.`;
      case "skip_visited": return `${name(s.to)} already finalised. Skipped.`;
      case "target_reached": return `Target ${name(s.vertex)} finalised at ${s.distance} km. Stop early.`;
      case "unreachable": return `Target ${name(s.vertex)} is unreachable with current road closures.`;
    }
  }), [steps, state]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state) return null;

  return (
    <LabSection title="Dijkstra’s shortest path" source="dijkstra.c"
      summary={<>Repeatedly finalises the unvisited vertex with the smallest tentative distance, then relaxes its open roads. Predecessors rebuild the route. Blocked roads are never relaxed. This implementation scans an array for the minimum.</>}
      complexity={[{ label: "Time", value: "O(V² + E)" }, { label: "Space", value: "O(V)" }, { label: "With a binary heap", value: "O((V+E) log V)" }]}
      controls={<div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-[13px]"><span className="text-muted">Start</span>
            <select className="input w-auto" value={source} onChange={(e) => setSource(Number(e.target.value))}>
              {state.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select></label>
          <label className="flex items-center gap-2 text-[13px]"><span className="text-muted">Destination</span>
            <select className="input w-auto" value={target} onChange={(e) => setTarget(Number(e.target.value))}>
              {state.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select></label>
          <Button variant="primary" onClick={() => run()}>Run in C</Button>
          {traces.dispatch && <Button onClick={() => { setResult(traces.dispatch!.dijkstra); setLabel(`Route for ${traces.dispatch!.emergency.id}`); }}>Last dispatch route</Button>}
          {traces.reroute && <Button onClick={() => { setResult(traces.reroute!); setLabel("Last reroute"); }}>Last reroute</Button>}
        </div>
        <PlayerControls player={player} count={steps.length} />
      </div>}
      visual={result && frame ? (
        <GraphView locations={state.locations} roads={state.roads} height={LAB_GRAPH_HEIGHT}
          wave={wave} relief={reliefOf(frame, tallest, wave?.reach ?? null)}
          path={done && result.reachable ? result.path : undefined}
          nodeStyle={(id) => {
            const d = frame.dist[id];
            const st = { label: d === null ? "∞" : String(d) } as { label: string; fill?: string; ring?: string; pulse?: boolean; dim?: boolean };
            if (frame.visited.has(id)) st.fill = P.glow;
            if (id === frame.current) { st.ring = P.gold; st.pulse = true; }
            if (id === result.target) st.ring = st.ring ?? P.ink;
            if (done && d === null) st.dim = true;
            return st;
          }}
          edgeStyle={(r) => {
            const e = frame.edge;
            if (e && ((r.from === e.from && r.to === e.to) || (r.from === e.to && r.to === e.from))) {
              return { color: e.kind === "relax" ? P.gold : e.kind === "skip_blocked" ? P.coral : P.muted, width: 9 };
            }
            const a = r.from, b = r.to;
            if (frame.prev[b] === a || frame.prev[a] === b) return { color: P.glowDim, width: 4 };
            return undefined;
          }} />
      ) : <div className="py-20 text-center text-sm text-muted">{err ?? "Running…"}</div>}
      side={frame && result && (
        <div className="space-y-3">
          <div className="grid grid-cols-4 gap-3">
            <Tile label={`To ${name(result.target)}`} className="col-span-2">
              <span className={`text-[32px] ${done && result.reachable ? "text-glow" : ""}`}>{frame.dist[result.target] ?? "∞"}</span>
              {frame.dist[result.target] !== null && <span className="ml-1.5 text-sm text-muted">km</span>}
            </Tile>
            <Tile label="Visited"><span className="text-[24px]">{frame.visited.size}</span></Tile>
            <Tile label="Step"><span className="text-[24px]">{Math.max(0, player.index + 1)}</span></Tile>
          </div>

          <div className={`panel min-h-[88px] p-4 ${done && result.reachable ? "border-glow/40" : ""}`}>
            <div className="eyebrow mb-1">{label}</div>
            <p className="text-[13px] leading-snug">
              {done
                ? result.reachable ? <>Shortest route: {result.path_names.join(" → ")}</>
                  : <>No open route from {name(result.source)} to {name(result.target)}.</>
                : lines[player.index] ?? <>Press play to replay {steps.length} steps recorded by the C implementation.</>}
            </p>
          </div>

          <div className="panel px-4 py-3">
            <div className="eyebrow mb-1">dist[] and prev[]</div>
            <table className="w-full table-fixed text-[13px]">
              <tbody>
                {state.locations.map((l) => (
                  <tr key={l.id} className={`border-b border-line/60 last:border-0 ${l.id === frame.current ? "text-gold" : frame.visited.has(l.id) ? "" : "text-muted"}`}>
                    <td className="truncate py-1">{l.name}</td>
                    <td className="num w-10 py-1 text-right">
                      <motion.span key={`${l.id}-${frame.dist[l.id]}`} initial={frame.changed === l.id ? { backgroundColor: `${P.gold}99` } : false}
                        animate={{ backgroundColor: `${P.gold}00` }} transition={{ duration: 0.8 }} className="rounded px-1">
                        {frame.dist[l.id] ?? "∞"}
                      </motion.span>
                    </td>
                    <td className="w-[124px] truncate py-1 pl-2 text-right text-xs text-muted">{frame.prev[l.id] >= 0 ? `← ${name(frame.prev[l.id]).replace(" Rescue Centre", "")}` : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="panel p-4">
            <div className="eyebrow mb-3">Execution trace</div>
            <StepLog lines={lines as string[]} index={player.index} />
          </div>
        </div>
      )} />
  );
}
