import { motion } from "motion/react";
import { lazy, Suspense } from "react";
import { useSearchParams } from "react-router";
import { PageHeader } from "../components/ui";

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
      <PageHeader eyebrow="Academic workbench" title="DSA Laboratory"
        description="Every visual here replays an execution trace recorded by the C backend — the browser never re-runs the algorithms. Step through, pause, or trigger real operations." />

      <div role="tablist" className="mb-6 flex flex-wrap items-center gap-x-1 gap-y-2 border-b border-line">
        {TABS.map((t, i) => (
          <span key={t.id} className="flex items-center">
            {i === 5 && <span className="mx-3 h-5 w-px bg-line" aria-hidden />}
            <button role="tab" aria-selected={t.id === active.id} onClick={() => setParams({ tab: t.id })}
              className={`relative px-3.5 pb-3 pt-1 text-sm transition-colors ${t.id === active.id ? "font-medium text-charcoal" : "text-muted hover:text-charcoal"}`}>
              {t.label}
              {t.id === active.id && <motion.span layoutId="lab-tab" className="absolute inset-x-2 -bottom-px h-[2px] rounded bg-chestnut" />}
            </button>
          </span>
        ))}
        <span className="ml-auto hidden pb-3 text-xs text-muted md:block">5 data structures · 3 algorithms</span>
      </div>

      <Suspense fallback={<div className="py-16 text-center text-sm text-muted">Loading visualiser…</div>}>
        <motion.div key={active.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
          <Active />
        </motion.div>
      </Suspense>
    </>
  );
}
