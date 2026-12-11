import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Search } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "../components/ui";
import { api } from "../services/api";
import { useSim } from "../state/SimulationContext";
import type { HistoryData, ListStep } from "../types/api";
import { Callout, LabSection, PlayerControls, StepLog, useTracePlayer } from "./common";

export default function ListViz() {
  const { state, traces } = useSim();
  const [history, setHistory] = useState<HistoryData | null>(null);
  const [run, setRun] = useState<{ label: string; steps: ListStep[]; data: HistoryData; found?: boolean } | null>(null);
  const [query, setQuery] = useState("");
  const size = state?.history_size;

  const traverse = async () => {
    const r = await api.history();
    setHistory(r.history);
    setRun({ label: "Traverse from HEAD", steps: r.traversal ?? [], data: r.history });
  };
  useEffect(() => { traverse().catch(() => {}); }, [size]); // eslint-disable-line react-hooks/exhaustive-deps

  const search = async (e?: FormEvent) => {
    e?.preventDefault();
    let id = query.trim().toUpperCase();
    if (/^\d+$/.test(id)) id = `EM-${id}`;
    if (!id) return;
    const r = await api.history(id);
    setRun({ label: `Search ${id}`, steps: r.search?.steps ?? [], data: r.history, found: r.search?.found });
  };

  const steps = run?.steps ?? [];
  const player = useTracePlayer(steps.length);
  const data = run?.data ?? history;
  const linkStep = steps.find((s) => s.type === "link");
  const linked = linkStep && steps.slice(0, player.index + 1).some((s) => s.type === "link");
  const cur = player.index >= 0 ? steps[player.index] : null;
  const nodes = (data?.nodes ?? []).filter((n) => !(linkStep && n.index === linkStep.index && !linked));

  const lines = steps.map((s) => {
    const n = data?.nodes[s.index];
    switch (s.type) {
      case "visit": return `Visit node ${s.index}${n ? ` (${n.emergency_id})` : ""}, follow next.`;
      case "match": return `Match at node ${s.index}: ${n?.emergency_id}.`;
      case "link": return s.index === 0 ? "List empty: HEAD → new node." : `Tail found. node ${s.index - 1}.next → new node ${n?.emergency_id}.`;
      case "not_found": return "Reached NULL — not found.";
      case "unlink": return `Unlink node ${s.index}.`;
    }
  });

  return (
    <LabSection title="Singly linked list — rescue history" source="linked_list.c"
      summary={<>Completed operations are appended at the tail. With only a HEAD pointer, insert-at-end walks the whole list first; searching is a linear traversal following each <span className="num">next</span> pointer until NULL.</>}
      complexity={[{ label: "Insert at end", value: "O(n)" }, { label: "Search / delete", value: "O(n)" }, { label: "Traverse", value: "O(n)" }, { label: "Space", value: "O(n)" }]}
      controls={<div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => traverse()}>Traverse</Button>
          <form onSubmit={search} className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input className="input num w-[180px] pl-8" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="EM-1001" />
          </form>
          <Button size="sm" variant="primary" onClick={() => search()} disabled={!query.trim()}>Search in C</Button>
          {traces.complete && <Button size="sm" onClick={() => setRun({ label: `Insert ${traces.complete!.emergency.id}`, steps: traces.complete!.list_trace, data: traces.complete!.history })}>Last insertion</Button>}
        </div>
        <PlayerControls player={player} count={steps.length} />
      </div>}
      visual={
        <div className="min-h-[260px] overflow-x-auto py-6">
          <div className="flex min-w-max items-center gap-1">
            <div className="mr-1 flex flex-col items-center">
              <span className="eyebrow text-[10px]">Head</span>
              <ArrowRight size={18} className="text-charcoal" />
            </div>
            <AnimatePresence initial={false}>
              {nodes.map((n) => {
                const active = cur && cur.index === n.index;
                const color = active ? (cur.type === "match" ? "#356A48" : cur.type === "link" ? "#356A48" : "#C6AF21") : "#E5DFD4";
                return (
                  <motion.div key={n.emergency_id + n.index} layout initial={{ opacity: 0, y: -16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="flex items-center gap-1">
                    <div className="flex overflow-hidden rounded-lg border-2 bg-white transition-colors" style={{ borderColor: color }}>
                      <div className="w-[170px] px-3 py-2">
                        <div className="flex items-center justify-between"><span className="num text-[13px] font-semibold">{n.emergency_id}</span><span className="num text-[10px] text-muted">#{n.index}</span></div>
                        <div className="text-[12px]">{n.team}</div>
                        <div className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-muted">{n.route.split(" -> ").join(" → ")}</div>
                        <div className="mt-1 text-[10.5px] font-medium text-green">{n.status}</div>
                      </div>
                      <div className="num flex w-8 items-center justify-center border-l border-line bg-paper text-[9px] text-muted [writing-mode:vertical-rl]">next</div>
                    </div>
                    <ArrowRight size={18} className="text-muted" />
                  </motion.div>
                );
              })}
            </AnimatePresence>
            <span className={`num rounded px-1.5 text-xs ${cur?.type === "not_found" ? "bg-ochre/25 text-charcoal" : "text-muted"}`}>NULL</span>
          </div>
        </div>
      }
      side={<>
        <Callout tone={run?.found === false && player.done ? "warn" : "info"}>
          <strong>{run?.label ?? "History"}.</strong> {data?.size ?? 0} node(s) in the C list.
          {run?.found !== undefined && player.done && (run.found ? " Found." : " Not found.")}
        </Callout>
        <div className="panel p-4">
          <div className="eyebrow mb-3">Execution trace</div>
          <StepLog lines={lines as string[]} index={player.index} empty="The list is empty — complete a rescue to add a node." />
        </div>
      </>} />
  );
}
