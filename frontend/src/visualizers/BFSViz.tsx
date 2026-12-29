import { P } from "../styles/palette";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { GraphView } from "../components/GraphView";
import { Button } from "../components/ui";
import { api } from "../services/api";
import { useSim } from "../state/SimulationContext";
import type { BFSResult } from "../types/api";
import { Callout, LAB_GRAPH_HEIGHT, LabSection, PlayerControls, StepLog, useLiveAdopt, useTracePlayer } from "./common";

const LEVEL_COLORS = [P.glow, P.green, P.sky, P.gold, P.amber, P.coral, P.muted];

function frameAt(r: BFSResult, k: number) {
  const queue: number[] = [];
  const discovered = new Map<number, number>(); // vertex -> level
  const order: number[] = [];
  let current: number | null = null;
  let edge: { from: number; to: number; kind: string } | null = null;
  for (let i = 0; i <= k && i < r.steps.length; i++) {
    const s = r.steps[i];
    edge = null;
    if (s.type === "enqueue") { queue.push(s.vertex); discovered.set(s.vertex, s.level); if (s.from >= 0) edge = { from: s.from, to: s.vertex, kind: "tree" }; }
    else if (s.type === "dequeue") { queue.shift(); order.push(s.vertex); current = s.vertex; }
    else edge = { from: s.from, to: s.to, kind: s.type };
  }
  return { queue, discovered, order, current, edge };
}

export default function BFSViz() {
  const { state, live } = useSim();
  const [source, setSource] = useState(0);
  const [result, setResult] = useState<BFSResult | null>(null);
  const roadsKey = state?.roads.map((r) => r.status[0]).join("") ?? "";
  const name = (id: number) => state?.locations[id]?.name ?? `#${id}`;

  const run = async (s = source) => { try { setResult((await api.bfs(s)).result); } catch { /* shown by offline banner */ } };
  useEffect(() => { if (state) run(); }, [roadsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useLiveAdopt(live.bfs, (l) => { setResult(l.result); setSource(l.result.source); });

  const steps = result?.steps ?? [];
  const player = useTracePlayer(steps.length);
  const f = result ? frameAt(result, player.index) : null;
  const done = player.done && steps.length > 0;
  const level = f && f.current !== null ? f.discovered.get(f.current) ?? null : null;
  const relief = f && result ? { values: f.discovered, max: 5, level, label: `Level ${level}` } : undefined;

  const lines = useMemo(() => steps.map((s) => {
    switch (s.type) {
      case "enqueue": return s.from < 0 ? `Enqueue start ${name(s.vertex)} (level 0), mark visited.` : `Discover ${name(s.vertex)} from ${name(s.from)} → enqueue (level ${s.level}).`;
      case "dequeue": return `Dequeue ${name(s.vertex)} (level ${s.level}) and scan its roads.`;
      case "skip_blocked": return `Road ${name(s.from)} – ${name(s.to)} blocked. Ignore.`;
      case "skip_visited": return `${name(s.to)} already visited.`;
    }
  }), [steps, state]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state) return null;

  return (
    <LabSection title="Breadth-first search" source="bfs.c"
      summary={<>Explores the road network level by level from a start location using the linked-list queue from <span className="num">queue.c</span>. Only open roads are followed, so it shows exactly which places rescue teams can reach.</>}
      complexity={[{ label: "Time", value: "O(V + E)" }, { label: "Space", value: "O(V)" }]}
      controls={<div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-[13px]"><span className="text-muted">Start location</span>
            <select className="input w-auto" value={source} onChange={(e) => { const v = Number(e.target.value); setSource(v); run(v); }}>
              {state.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select></label>
          <Button variant="primary" onClick={() => run()}>Run in C</Button>
          <span className="text-xs text-muted">Re-runs automatically when a road is blocked or reopened.</span>
        </div>
        <PlayerControls player={player} count={steps.length} />
      </div>}
      visual={result && f ? (
        <GraphView locations={state.locations} roads={state.roads} height={LAB_GRAPH_HEIGHT} showWeights={false} relief={relief}
          nodeStyle={(id) => {
            const lvl = f.discovered.get(id);
            if (lvl === undefined) return done ? { dim: true } : { fill: P.slate };
            return { fill: LEVEL_COLORS[Math.min(lvl, LEVEL_COLORS.length - 1)], label: `L${lvl}`, ring: id === f.current ? P.gold : undefined, pulse: id === f.current };
          }}
          edgeStyle={(r) => {
            const e = f.edge;
            if (e && ((r.from === e.from && r.to === e.to) || (r.from === e.to && r.to === e.from)))
              return { color: e.kind === "skip_blocked" ? P.coral : e.kind === "tree" ? P.gold : P.muted, width: 8 };
            if (result.parents[r.to] === r.from && f.discovered.has(r.to)) return { color: P.glowDim, width: 5 };
            if (result.parents[r.from] === r.to && f.discovered.has(r.from)) return { color: P.glowDim, width: 5 };
            return undefined;
          }} />
      ) : <div className="py-20 text-center text-sm text-muted">Running…</div>}
      side={<>
        <div className="panel p-4">
          <div className="mb-2 flex items-center justify-between"><span className="eyebrow">Queue</span><span className="num text-xs text-muted">size {f?.queue.length ?? 0}</span></div>
          <div className="flex min-h-[44px] flex-wrap items-center gap-1.5 rounded-lg bg-well p-2">
            <span className="eyebrow text-xs">Front</span>
            <AnimatePresence initial={false}>
              {f?.queue.map((v) => (
                <motion.span key={v} layout initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, x: -12 }}
                  className="rounded-md border border-line bg-glass px-2 py-1 text-xs">{name(v)}</motion.span>
              ))}
            </AnimatePresence>
            <span className="eyebrow ml-auto text-xs">Rear</span>
          </div>
        </div>
        <div className="panel p-4">
          <div className="eyebrow mb-2">Visiting order</div>
          <div className="flex flex-wrap gap-1.5">
            {f?.order.map((v, i) => <span key={v} className="rounded-md bg-ink/5 px-2 py-0.5 text-xs"><span className="num text-muted">{i + 1}.</span> {name(v)}</span>)}
          </div>
        </div>
        {done && result && (
          <Callout tone={result.unreachable.length ? "warn" : "ok"}>
            <span className="num font-semibold">{result.reachable_count}</span> of {state.locations.length} locations reachable from {name(result.source)}.
            {result.unreachable.length > 0 && <> Cut off: {result.unreachable.map(name).join(", ")}.</>}
          </Callout>
        )}
        <div className="panel p-4">
          <div className="eyebrow mb-3">Execution trace</div>
          <StepLog lines={lines as string[]} index={player.index} />
        </div>
      </>} />
  );
}
