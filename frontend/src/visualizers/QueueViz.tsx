import { AnimatePresence, motion } from "motion/react";
import { ArrowRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, SeverityBadge } from "../components/ui";
import { api } from "../services/api";
import { useSim } from "../state/SimulationContext";
import type { Emergency, QueueData, QueueStep } from "../types/api";
import { Callout, LabSection, PlayerControls, StepLog, useTracePlayer } from "./common";

interface Replay { label: string; before: Emergency[]; after: Emergency[]; step: QueueStep }

export default function QueueViz() {
  const { state, traces, actions, busy } = useSim();
  const [queue, setQueue] = useState<QueueData | null>(null);
  const [replay, setReplay] = useState<Replay | null>(null);
  const qKey = state?.queue.join(",") ?? "";

  useEffect(() => { api.queue().then((r) => setQueue(r.queue)).catch(() => {}); }, [qKey]);

  const player = useTracePlayer(replay ? 1 : 0);
  const items = replay ? (player.index >= 0 ? replay.after : replay.before) : queue?.items ?? [];
  const highlight = replay ? replay.step.emergency_id : null;

  const fromReport = () => {
    const r = traces.report;
    if (!r) return;
    const step = r.queue_trace[0];
    setReplay({ label: `Enqueue ${step.emergency_id}`, after: r.queue.items, before: r.queue.items.filter((e) => e.id !== step.emergency_id), step });
  };
  const fromAssess = () => {
    const r = traces.assess;
    if (!r) return;
    const step = r.queue_trace[0];
    setReplay({ label: `Dequeue ${step.emergency_id}`, after: r.queue.items, before: [r.emergency, ...r.queue.items], step });
  };

  return (
    <LabSection title="FIFO queue — incoming emergencies" source="queue.c"
      summary={<>A singly linked queue with FRONT and REAR pointers. New reports are enqueued at the rear; the coordinator can only assess the emergency at the front — first in, first out. The same structure drives BFS.</>}
      complexity={[{ label: "Enqueue", value: "O(1)" }, { label: "Dequeue", value: "O(1)" }, { label: "Peek / isEmpty", value: "O(1)" }, { label: "Space", value: "O(n)" }]}
      controls={<div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={!replay ? "primary" : "secondary"} onClick={() => setReplay(null)}>Live queue</Button>
          {traces.report && <Button size="sm" onClick={fromReport}>Replay last enqueue</Button>}
          {traces.assess && <Button size="sm" onClick={fromAssess}>Replay last dequeue</Button>}
          <span className="mx-1 w-px self-stretch bg-line" />
          <Button size="sm" disabled={busy} onClick={async () => { setReplay(null); await actions.demoEvent(); }}>Enqueue: report demo emergency</Button>
          <Button size="sm" variant="primary" disabled={!queue?.front || busy} onClick={async () => { setReplay(null); if (queue?.front) await actions.assess(queue.front); }}>
            Dequeue: assess {queue?.front ?? "—"}
          </Button>
        </div>
        {replay && <PlayerControls player={player} count={1} />}
      </div>}
      visual={
        <div className="min-h-[300px] py-6">
          <div className="mb-6 flex items-center gap-6 text-[13px]">
            <span>size <strong className="num">{items.length}</strong></span>
            <span>isEmpty <strong className="num">{items.length === 0 ? "true" : "false"}</strong></span>
            <span>peek <strong className="num">{items[0]?.id ?? "NULL"}</strong></span>
          </div>
          <div className="flex flex-wrap items-start gap-y-8 overflow-x-auto pb-4">
            <AnimatePresence initial={false} mode="popLayout">
              {items.map((e, i) => (
                <motion.div key={e.id} layout initial={{ opacity: 0, x: 40 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -40 }}
                  transition={{ type: "spring", stiffness: 300, damping: 28 }} className="flex items-center">
                  <div className="relative">
                    {i === 0 && <div className="num absolute -top-6 left-0 text-[11px] font-semibold tracking-wider text-teal">FRONT</div>}
                    {i === items.length - 1 && <div className="num absolute -top-6 right-0 text-[11px] font-semibold tracking-wider text-copper">REAR</div>}
                    <div className={`flex w-[150px] overflow-hidden rounded-lg border-2 bg-white ${highlight === e.id ? "border-ochre" : "border-line"}`}>
                      <div className="flex-1 px-2.5 py-2">
                        <div className="num text-[13px] font-semibold">{e.id}</div>
                        <div className="truncate text-[11px] text-muted">{e.location}</div>
                        <div className="mt-1"><SeverityBadge severity={e.severity} /></div>
                      </div>
                      <div className="num flex w-7 items-center justify-center border-l border-line bg-paper text-[9px] text-muted [writing-mode:vertical-rl]">next</div>
                    </div>
                  </div>
                  <ArrowRight size={18} className="mx-1.5 text-muted" />
                </motion.div>
              ))}
            </AnimatePresence>
            <span className="num self-center text-xs text-muted">NULL</span>
          </div>
        </div>
      }
      side={<>
        <Callout>
          {replay
            ? <><strong>{replay.label}.</strong> {player.index < 0 ? "Showing the queue before the operation — press play." : replay.step.type === "enqueue" ? "A new node was linked after REAR and REAR moved to it." : "FRONT moved to the next node and the old front was freed."}</>
            : <>Live queue from <span className="num">GET /api/structures/queue</span>. Assessing out of order is rejected by the C backend with HTTP 409.</>}
        </Callout>
        <div className="panel p-4">
          <div className="eyebrow mb-3">Execution trace</div>
          <StepLog lines={replay ? [`${replay.step.type === "enqueue" ? "Enqueue" : "Dequeue"} ${replay.step.emergency_id} → size ${replay.step.size}`] : []}
            index={player.index} empty="Replay a recorded enqueue or dequeue." />
        </div>
      </>} />
  );
}
