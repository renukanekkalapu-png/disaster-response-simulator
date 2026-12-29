import { P } from "../styles/palette";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { GraphCanvas } from "../components/GraphCanvas";
import { Button } from "../components/ui";
import { api } from "../services/api";
import { useSim } from "../state/SimulationContext";
import type { GreedyResult } from "../types/api";
import { Callout, LAB_GRAPH_HEIGHT, LabSection, PlayerControls, StepLog, useLiveAdopt, useTracePlayer } from "./common";

export default function GreedyViz() {
  const { state, traces, live } = useSim();
  const open = (state?.emergencies ?? []).filter((e) => e.status === "Prioritised" || e.status === "Queued");
  const [emId, setEmId] = useState<string>("");
  const [result, setResult] = useState<GreedyResult | null>(null);
  const [label, setLabel] = useState("");

  const run = async (id = emId) => {
    if (!id) return;
    try { const r = await api.greedy({ emergency_id: id }); setResult(r.result); setLabel(`Dry run for ${id}`); } catch { /* ignore */ }
  };
  useEffect(() => {
    if (!emId && state?.heap[0]) { setEmId(state.heap[0]); run(state.heap[0]); }
  }, [state?.heap[0]]); // eslint-disable-line react-hooks/exhaustive-deps
  useLiveAdopt(live.greedy, (l) => { setResult(l.result); setLabel(l.label); });

  const cands = result?.candidates ?? [];
  // one step per candidate, plus a final "select" step
  const count = cands.length ? cands.length + 1 : 0;
  const player = useTracePlayer(count);
  const shown = player.index;
  const cur = shown >= 0 && shown < cands.length ? cands[shown] : null;
  const final = shown >= cands.length && cands.length > 0;
  const maxDist = Math.max(1, ...cands.map((c) => c.distance ?? 0));

  const lines = [
    ...cands.map((c) => !c.available ? `${c.team}: assigned — skip.` : !c.reachable ? `${c.team} at ${c.location}: Dijkstra finds no open route — skip.` : `${c.team} at ${c.location}: Dijkstra distance ${c.distance} km.`),
    ...(cands.length ? [result!.explanation] : []),
  ];

  if (!state) return null;
  const path = final ? cands[result!.selected_index]?.path : cur?.path;

  return (
    <LabSection title="Greedy nearest-team selection" source="greedy.c"
      summary={<>For each available team, run Dijkstra to the emergency and keep the smallest distance (ties → alphabetical team name). A locally optimal choice per emergency — fast and explainable, but not a global optimum across all emergencies.</>}
      complexity={[{ label: "Time", value: "O(T · (V² + E))" }, { label: "Space", value: "O(T + V)" }]}
      controls={<div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-[13px]"><span className="text-muted">Emergency</span>
            <select className="input w-auto" value={emId} onChange={(e) => { setEmId(e.target.value); run(e.target.value); }}>
              <option value="">Select…</option>
              {open.map((e) => <option key={e.id} value={e.id}>{e.id} · {e.location} · {e.severity}</option>)}
            </select></label>
          <Button variant="primary" onClick={() => run()} disabled={!emId}>Run in C (dry run)</Button>
          {traces.dispatch && <Button onClick={() => { setResult(traces.dispatch!.greedy); setLabel(`Actual dispatch of ${traces.dispatch!.emergency.id}`); }}>Last dispatch</Button>}
          {traces.dispatchFailure && <Button onClick={() => { setResult(traces.dispatchFailure!.greedy); setLabel("Failed dispatch"); }}>Last failure</Button>}
        </div>
        <PlayerControls player={player} count={count} />
      </div>}
      visual={result ? (
        <GraphCanvas locations={state.locations} roads={state.roads} height={LAB_GRAPH_HEIGHT} path={path}
          nodeStyle={(id) => {
            if (id === result.target) return { ring: P.coral, pulse: true, label: "SOS" };
            const here = cands.filter((c, i) => c.location_id === id && i <= shown);
            if (here.some((c) => c.reachable)) return { ring: P.green };
            return undefined;
          }} />
      ) : <div className="py-20 text-center text-sm text-muted">Select an emergency to evaluate.</div>}
      side={<>
        {result && (
          <Callout tone={final ? (result.selected_index >= 0 ? "ok" : "warn") : "info"}>
            <span className="eyebrow mr-2">{label}</span>
            {final ? result.explanation : `Target: ${result.target_name}. Evaluating ${cands.length} teams one by one.`}
          </Callout>
        )}
        <div className="panel p-4">
          <div className="eyebrow mb-3">Candidates</div>
          <ul className="space-y-2">
            {cands.map((c, i) => {
              const seen = i <= shown;
              const isBest = final && c.selected;
              return (
                <motion.li key={c.team_id} animate={{ opacity: seen ? 1 : 0.4 }}
                  className={`rounded-lg border px-3 py-2 text-[13px] ${isBest ? "border-green bg-green/[0.06]" : i === shown ? "border-gold bg-gold/10" : "border-line"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{c.team}</span>
                    <span className="num text-xs">{seen ? (c.distance !== null ? `${c.distance} km` : "—") : "?"}</span>
                  </div>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
                    <motion.div className={`h-full ${isBest ? "bg-green" : "bg-amber/60"}`} initial={{ width: 0 }}
                      animate={{ width: seen && c.distance !== null ? `${Math.max(4, (c.distance / maxDist) * 100)}%` : 0 }} />
                  </div>
                  {seen && <div className="mt-1 text-xs text-muted">{c.location} · {c.reason}</div>}
                </motion.li>
              );
            })}
          </ul>
        </div>
        <div className="panel p-4">
          <div className="eyebrow mb-3">Execution trace</div>
          <StepLog lines={lines} index={player.index} />
        </div>
      </>} />
  );
}
