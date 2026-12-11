import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { Button, SEVERITY_COLOR } from "../components/ui";
import { api } from "../services/api";
import { useSim } from "../state/SimulationContext";
import type { HeapItem, HeapStep, Severity } from "../types/api";
import { Callout, LabSection, PlayerControls, StepLog, useTracePlayer } from "./common";

interface Cell { id: string; priority: number; severity: Severity; seq: number }
interface Scenario { label: string; before: HeapItem[]; steps: HeapStep[]; after: HeapItem[]; note: string }

const toCell = (h: HeapItem): Cell => ({ id: h.emergency_id, priority: h.priority, severity: h.severity, seq: h.seq });

/** Applies recorded heap operations (append / swap / move_last …) to the "before" array. */
function replay(sc: Scenario, k: number, lookup: (id: string) => Cell) {
  let arr: (Cell | null)[] = sc.before.map(toCell);
  let hi: number[] = [];
  let kind: HeapStep["type"] | null = null;
  let extracted: Cell | null = null;
  for (let i = 0; i <= k && i < sc.steps.length; i++) {
    const s = sc.steps[i];
    kind = s.type;
    switch (s.type) {
      case "append": arr[s.index] = lookup(s.emergency_id); hi = [s.index]; break;
      case "compare": hi = [s.i, s.j]; break;
      case "swap": { const t = arr[s.i]; arr[s.i] = arr[s.j]; arr[s.j] = t; hi = [s.i, s.j]; break; }
      case "remove_root": extracted = arr[0]; arr = arr.length === 1 ? [] : [null, ...arr.slice(1)]; hi = [0]; break;
      case "move_last": arr[s.to] = arr[s.from]; arr.length = s.from; hi = [s.to]; break;
      case "update": { const c = arr[s.index]; if (c) arr[s.index] = { ...c, priority: -s.new_key }; hi = [s.index]; break; }
      case "settled": hi = [s.index]; break;
    }
  }
  return { arr, hi, kind, extracted };
}

function describe(s: HeapStep, arr: (Cell | null)[]): string {
  const at = (i: number) => arr[i]?.id ?? `[${i}]`;
  switch (s.type) {
    case "append": return `Append ${s.emergency_id} at index ${s.index} (next free leaf).`;
    case "compare": return `Compare index ${s.i} (${at(s.i)}) with ${s.j} (${at(s.j)}): ${s.less ? "higher priority → swap" : "order is fine"}.`;
    case "swap": return `Swap indices ${s.i} ↔ ${s.j}.`;
    case "remove_root": return `Remove root ${s.emergency_id} — the highest-priority emergency.`;
    case "move_last": return `Move last element (index ${s.from}) to the root, then heapify down.`;
    case "update": return `Update key at index ${s.index}: ${s.old_key} → ${s.new_key} (priority ${-s.new_key}).`;
    case "settled": return `Settled at index ${s.index}. Heap property restored.`;
  }
}

export default function HeapViz() {
  const { state, traces, actions, busy } = useSim();
  const [live, setLive] = useState<HeapItem[]>([]);
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const heapKey = state?.heap.join(",") ?? "";

  useEffect(() => { api.heap().then((r) => setLive(r.heap.items)).catch(() => {}); }, [heapKey]);

  const lookup = useMemo(() => {
    const m = new Map<string, Cell>();
    for (const e of state?.emergencies ?? []) m.set(e.id, { id: e.id, priority: e.priority, severity: e.severity, seq: e.seq });
    return (id: string) => m.get(id) ?? { id, priority: 0, severity: "Low" as Severity, seq: 0 };
  }, [state?.emergencies]);

  const steps = scenario?.steps ?? [];
  const player = useTracePlayer(steps.length);
  const frame = scenario ? replay(scenario, player.index, lookup) : { arr: live.map(toCell), hi: [] as number[], kind: null, extracted: null };
  const lines = useMemo(() => {
    if (!scenario) return [];
    return scenario.steps.map((s, i) => describe(s, replay(scenario, i - 1, lookup).arr));
  }, [scenario, lookup]);

  const preview = async () => {
    try {
      const r = await api.heapPreviewExtract();
      setScenario({ label: `Preview: extract ${r.extracted}`, before: r.heap_before, steps: r.heap_trace, after: r.heap_after, note: "Run on a copy of the C heap — the real heap is unchanged." });
    } catch { /* toast-less: empty heap */ }
  };

  const arr = frame.arr;
  const levels = Math.max(1, Math.ceil(Math.log2(arr.length + 1)));
  const W = 760, LH = 92;
  const pos = (i: number) => {
    const lvl = Math.floor(Math.log2(i + 1));
    const idx = i - (2 ** lvl - 1);
    return { x: ((idx + 0.5) / 2 ** lvl) * W, y: lvl * LH + 36 };
  };
  const hiColor = frame.kind === "swap" ? "#9B4A25" : frame.kind === "compare" ? "#C6AF21" : "#3E7D7D";

  return (
    <LabSection title="Min heap — emergency priority queue" source="min_heap.c"
      summary={<>An array-based binary heap. Each key is the <em>inverted</em> priority (key = −score: Critical −100, High −75, Medium −50, Low −25), so the minimum key is the most urgent emergency. Equal keys are ordered by report sequence. Parent of i is ⌊(i−1)/2⌋.</>}
      complexity={[{ label: "Insert", value: "O(log n)" }, { label: "Extract", value: "O(log n)" }, { label: "Peek", value: "O(1)" }, { label: "Update", value: "O(n) find + O(log n)" }, { label: "Space", value: "O(n)" }]}
      controls={<div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={!scenario ? "primary" : "secondary"} onClick={() => setScenario(null)}>Live heap</Button>
          <Button size="sm" onClick={preview} disabled={!live.length}>Preview extract (read-only)</Button>
          {traces.assess && <Button size="sm" onClick={() => setScenario({ label: `Insert ${traces.assess!.emergency.id}`, before: traces.assess!.heap_before, steps: traces.assess!.heap_trace, after: traces.assess!.heap.items, note: "Recorded when the emergency was assessed." })}>Last insert</Button>}
          {traces.dispatch && <Button size="sm" onClick={() => setScenario({ label: `Extract ${traces.dispatch!.emergency.id}`, before: traces.dispatch!.heap_before, steps: traces.dispatch!.heap_trace, after: traces.dispatch!.heap.items, note: "Recorded during the last dispatch." })}>Last extract</Button>}
          {traces.heapUpdate && <Button size="sm" onClick={() => setScenario({ label: `Update ${traces.heapUpdate!.emergency_id}`, before: traces.heapUpdate!.heap_before, steps: traces.heapUpdate!.heap_trace, after: traces.heapUpdate!.heap_after, note: "Recorded when severity was changed." })}>Last priority update</Button>}
          <span className="mx-1 w-px self-stretch bg-line" />
          <Button size="sm" disabled={!state?.queue[0] || busy} onClick={async () => {
            const r = await actions.assess(state!.queue[0]);
            if (r) setScenario({ label: `Insert ${r.emergency.id}`, before: r.heap_before, steps: r.heap_trace, after: r.heap.items, note: "Live insert into the C heap." });
          }}>Insert: assess {state?.queue[0] ?? "—"}</Button>
          <Button size="sm" variant="primary" disabled={!live.length || busy} onClick={async () => {
            const r = await actions.dispatch();
            if (r) setScenario({ label: `Extract ${r.emergency.id}`, before: r.heap_before, steps: r.heap_trace, after: r.heap.items, note: "Live extraction — the emergency was dispatched." });
          }}>Extract: dispatch</Button>
        </div>
        {scenario && <PlayerControls player={player} count={steps.length} />}
      </div>}
      visual={
        <div>
          <div className="relative mx-auto" style={{ width: W, maxWidth: "100%", height: levels * LH + 20 }}>
            <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 ${W} ${levels * LH + 20}`} preserveAspectRatio="none">
              {arr.map((_, i) => i > 0 && (
                <line key={i} x1={pos(i).x} y1={pos(i).y} x2={pos(Math.floor((i - 1) / 2)).x} y2={pos(Math.floor((i - 1) / 2)).y} stroke="#E5DFD4" strokeWidth={2} />
              ))}
            </svg>
            <AnimatePresence>
              {arr.map((c, i) => c && (
                <motion.div key={c.id} layout initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1, left: `${(pos(i).x / W) * 100}%`, top: pos(i).y }}
                  exit={{ opacity: 0, scale: 0.6, y: -20 }} transition={{ type: "spring", stiffness: 260, damping: 26 }}
                  className="absolute -translate-x-1/2 -translate-y-1/2">
                  <div className="flex w-[86px] flex-col items-center rounded-lg border-2 bg-white px-1.5 py-1 shadow-sm transition-colors"
                    style={{ borderColor: frame.hi.includes(i) ? hiColor : "#E5DFD4" }}>
                    <span className="num text-[12px] font-semibold">{c.id}</span>
                    <span className="flex items-center gap-1 text-[10.5px]" style={{ color: SEVERITY_COLOR[c.severity] }}>
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: SEVERITY_COLOR[c.severity] }} />
                      <span className="num">{-c.priority}</span>
                    </span>
                  </div>
                  <div className="num mt-0.5 text-center text-[10px] text-muted">[{i}]</div>
                </motion.div>
              ))}
            </AnimatePresence>
            {arr.length === 0 && <div className="absolute inset-0 flex items-center justify-center text-sm text-muted">Heap is empty</div>}
          </div>

          <div className="mt-4 border-t border-line pt-4">
            <div className="eyebrow mb-2">Underlying array (key = −priority, seq)</div>
            <div className="flex flex-wrap gap-1">
              {arr.map((c, i) => (
                <motion.div key={i} layout className="flex w-[74px] flex-col items-center rounded-md border px-1 py-1 text-[11px]"
                  style={{ borderColor: frame.hi.includes(i) ? hiColor : "#E5DFD4", background: frame.hi.includes(i) ? `${hiColor}14` : "#fff" }}>
                  <span className="num text-muted">{i}</span>
                  <span className="num font-semibold">{c ? c.id.replace("EM-", "") : "∅"}</span>
                  <span className="num text-muted">{c ? `${-c.priority}, ${c.seq}` : ""}</span>
                </motion.div>
              ))}
            </div>
          </div>
        </div>
      }
      side={<>
        <Callout tone={scenario ? "info" : "ok"}>
          {scenario ? <><strong>{scenario.label}.</strong> {scenario.note}</> : <>Showing the live heap from <span className="num">GET /api/structures/heap</span>. Root = next emergency to dispatch: <strong className="num">{live[0]?.emergency_id ?? "—"}</strong>.</>}
        </Callout>
        {frame.extracted && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="panel flex items-center justify-between p-4">
            <span className="eyebrow">Extracted</span>
            <span className="num font-semibold text-chestnut">{frame.extracted.id} · {frame.extracted.severity}</span>
          </motion.div>
        )}
        {scenario && (
          <div className="panel p-4">
            <div className="eyebrow mb-2">Before → after</div>
            <div className="space-y-1.5 text-[12px]">
              <div><span className="text-muted">before </span><span className="num">[{scenario.before.map((h) => h.emergency_id.replace("EM-", "")).join(", ")}]</span></div>
              <div><span className="text-muted">after&nbsp;&nbsp; </span><span className="num">[{scenario.after.map((h) => h.emergency_id.replace("EM-", "")).join(", ")}]</span></div>
            </div>
          </div>
        )}
        <div className="panel p-4">
          <div className="eyebrow mb-3">Execution trace</div>
          <StepLog lines={lines} index={player.index} empty="Choose a recorded operation, or insert / extract to generate a trace." />
        </div>
      </>} />
  );
}
