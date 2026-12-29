import { P } from "../styles/palette";
import { useEffect, useMemo, useState } from "react";
import { GraphCanvas } from "../components/GraphCanvas";
import { Button } from "../components/ui";
import { api } from "../services/api";
import { useSim } from "../state/SimulationContext";
import type { GraphData, Road } from "../types/api";
import { Callout, LAB_GRAPH_HEIGHT, LabSection, PlayerControls, StepLog, useTracePlayer } from "./common";

export default function GraphViz() {
  const { state, actions, busy } = useSim();
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [vertex, setVertex] = useState(3);
  const roadsKey = state?.roads.map((r) => r.status[0]).join("") ?? "";

  useEffect(() => { api.graph().then((r) => setGraph(r.graph)).catch(() => {}); }, [roadsKey]);

  const row = graph?.adjacency.find((a) => a.vertex === vertex);
  const edges = row?.edges ?? [];
  const player = useTracePlayer(edges.length);
  const cur = player.index >= 0 ? edges[player.index] : undefined;
  const name = (id: number) => graph?.locations[id]?.name ?? String(id);

  const lines = useMemo(() => edges.map((e) =>
    `Visit edge node → ${name(e.to)} (weight ${e.weight})${e.blocked ? " — BLOCKED, ignored by BFS/Dijkstra" : ""}`), [edges, graph]); // eslint-disable-line

  if (!graph) return <div className="py-16 text-center text-sm text-muted">Loading graph…</div>;

  const visited = new Set(edges.slice(0, player.index + 1).map((e) => e.to));
  const toggle = (r: Road) => actions.setRoad(r.from, r.to, r.status !== "Blocked");

  return (
    <LabSection title="Graph — adjacency list" source="graph.c"
      summary={<>Locations are vertices and roads are weighted, undirected edges. Each vertex holds a linked list of edge nodes. Select a vertex to walk its adjacency list; click any road to block or reopen it in the C graph.</>}
      complexity={[{ label: "Add vertex", value: "O(1)" }, { label: "Add / find edge", value: "O(deg)" }, { label: "Neighbours", value: "O(deg)" }, { label: "Space", value: "O(V + E)" }]}
      controls={<PlayerControls player={player} count={edges.length} />}
      visual={
        <GraphCanvas locations={graph.locations} roads={graph.roads} height={LAB_GRAPH_HEIGHT}
          selectedNode={vertex}
          onNodeClick={setVertex}
          onEdgeClick={toggle}
          nodeStyle={(id) => id === vertex ? { ring: P.ink } : cur?.to === id ? { ring: P.gold, pulse: true } : visited.has(id) ? { ring: P.glowDim } : row && !row.edges.some((e) => e.to === id) ? { dim: true } : undefined}
          edgeStyle={(r) => {
            const touches = (r.from === vertex || r.to === vertex);
            if (!touches) return { opacity: 0.45 };
            const other = r.from === vertex ? r.to : r.from;
            if (cur && cur.to === other) return { color: P.gold, width: 8 };
            if (visited.has(other) && r.status !== "Blocked") return { color: P.glowDim, width: 6 };
            return undefined;
          }} />
      }
      side={<>
        <div className="panel p-4">
          <div className="eyebrow mb-2">Vertex</div>
          <select className="input" value={vertex} onChange={(e) => setVertex(Number(e.target.value))}>
            {graph.locations.map((l) => <option key={l.id} value={l.id}>{l.id} · {l.name}</option>)}
          </select>
          <div className="mt-3 text-[13px] text-muted"><span className="num">{graph.vertex_count}</span> vertices · <span className="num">{graph.edge_count}</span> roads · degree <span className="num">{row?.edges.length}</span></div>
        </div>
        <div className="panel p-4">
          <div className="eyebrow mb-3">Walk</div>
          <StepLog lines={lines} index={player.index} />
        </div>
        <div className="panel p-4">
          <div className="eyebrow mb-3">Adjacency list (from C)</div>
          <div className="max-h-[340px] space-y-1 overflow-y-auto">
            {graph.adjacency.map((a) => (
              <button key={a.vertex} onClick={() => setVertex(a.vertex)}
                className={`flex w-full flex-wrap items-center gap-1 rounded-md px-2 py-1 text-left text-xs ${a.vertex === vertex ? "bg-glow/10" : "hover:bg-well"}`}>
                <span className="num w-7 font-semibold">[{a.vertex}]</span>
                {a.edges.map((e, i) => (
                  <span key={i} className={`num rounded border px-1 ${e.blocked ? "border-coral/40 text-coral line-through" : "border-line"} ${a.vertex === vertex && cur?.to === e.to ? "border-gold bg-gold/20" : ""}`}>
                    {e.to}:{e.weight}
                  </span>
                ))}
                <span className="num text-muted">→ ∅</span>
              </button>
            ))}
          </div>
        </div>
        {row && (
          <Callout>Blocked roads stay in the list (flagged), so reopening is O(deg). BFS and Dijkstra simply skip them.
            <div className="mt-2 flex flex-wrap gap-1.5">
              {graph.roads.filter((r) => r.from === vertex || r.to === vertex).map((r) => (
                <Button key={r.id} size="sm" variant={r.status === "Blocked" ? "success" : "danger"} disabled={busy} onClick={() => toggle(r)}>
                  {r.status === "Blocked" ? "Reopen" : "Block"} → {name(r.from === vertex ? r.to : r.from)}
                </Button>
              ))}
            </div>
          </Callout>
        )}
      </>} />
  );
}
