import { motion } from "motion/react";
import { lazy, Suspense } from "react";
import { useSearchParams } from "react-router";

const TABS = [
  { id: "graph", label: "Graph", group: "Data structures", C: lazy(() => import("../visualizers/GraphViz")) },
  { id: "heap", label: "Min Heap", group: "Data structures", C: lazy(() => import("../visualizers/HeapViz")) },
  { id: "queue", label: "Queue", group: "Data structures", C: lazy(() => import("../visualizers/QueueViz")) },
  { id: "hash", label: "Hash Table", group: "Data structures", C: lazy(() => import("../visualizers/HashViz")) },
  { id: "list", label: "Linked List", group: "Data structures", C: lazy(() => import("../visualizers/ListViz")) },
  { id: "dijkstra", label: "Dijkstra", group: "Algorithms", C: lazy(() => import("../visualizers/DijkstraViz")) },
  { id: "bfs", label: "BFS", group: "Algorithms", C: lazy(() => import("../visualizers/BFSViz")) },
  { id: "greedy", label: "Greedy", group: "Algorithms", C: lazy(() => import("../visualizers/GreedyViz")) },
] as const;

export default function Lab() {
  const [params, setParams] = useSearchParams();
  const active = TABS.find((t) => t.id === params.get("tab")) ?? TABS[0];
  const Active = active.C;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 border-b border-line">
        <h1 className="pb-2 text-[28px] font-normal leading-tight">DSA Laboratory</h1>
        <div role="tablist" className="flex flex-wrap items-center gap-x-1">
        {TABS.map((t, i) => (
          <span key={t.id} className="flex items-center">
            {i === 5 && <span className="mx-3 h-5 w-px bg-line" aria-hidden />}
            <button role="tab" aria-selected={t.id === active.id} onClick={() => setParams({ tab: t.id })}
              className={`relative px-3 pb-3 pt-1 text-sm transition-colors ${t.id === active.id ? "font-medium text-charcoal" : "text-muted hover:text-charcoal"}`}>
              {t.label}
              {t.id === active.id && <motion.span layoutId="lab-tab" className="absolute inset-x-2 -bottom-px h-[2px] rounded bg-chestnut" />}
            </button>
          </span>
        ))}
        </div>
      </div>

      <Suspense fallback={<div className="py-16 text-center text-sm text-muted">Loading visualiser…</div>}>
        <motion.div key={active.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
          <Active />
        </motion.div>
      </Suspense>
    </>
  );
}
