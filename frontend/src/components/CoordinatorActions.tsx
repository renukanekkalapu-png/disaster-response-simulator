import { P } from "../styles/palette";
import { ArrowRight, ListOrdered, Send } from "lucide-react";
import { useSim } from "../state/SimulationContext";
import type { Operation, SimState } from "../types/api";
import type { Marker } from "./GraphCanvas";
import { Button, SEVERITY_COLOR } from "./ui";

/** The two lifecycle actions the coordinator drives: assess the FIFO front, dispatch the heap root. */
export function CoordinatorActions({ layout = "row" }: { layout?: "row" | "stack" }) {
  const { state, actions, busy, connected } = useSim();
  const front = state?.queue[0];
  const top = state?.heap[0];
  const em = (id?: string) => state?.emergencies.find((e) => e.id === id);
  const f = em(front), t = em(top);
  return (
    <div className={layout === "row" ? "grid gap-3 md:grid-cols-2" : "space-y-3"}>
      <div className="flex items-center gap-3 rounded-lg border border-line bg-well p-3">
        <ListOrdered size={18} className="shrink-0 text-sky" />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium">Assess queue front</div>
          <div className="truncate text-xs text-muted">
            {f ? <><span className="num">{f.id}</span> · {f.location}</> : "Incoming queue is empty"}
          </div>
        </div>
        <Button size="sm" disabled={!f || busy || !connected} onClick={() => f && actions.assess(f.id)} icon={<ArrowRight size={14} />}>Assess</Button>
      </div>
      <div className="flex items-center gap-3 rounded-lg border border-line bg-well p-3">
        <Send size={18} className="shrink-0 text-glow" />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium">Dispatch highest priority</div>
          <div className="truncate text-xs text-muted">
            {t ? <><span className="num">{t.id}</span> · <span style={{ color: SEVERITY_COLOR[t.severity] }}>{t.severity}</span> · {t.location}</> : "Priority heap is empty"}
          </div>
        </div>
        <Button size="sm" variant="primary" disabled={!t || busy || !connected} onClick={() => actions.dispatch()}>Dispatch</Button>
      </div>
    </div>
  );
}

/** The route of every team out on a rescue: bright while it travels, dimmer once it is on scene. */
export const teamRoutes = (operations: Operation[]) =>
  operations.map((o) => ({ path: o.route, color: o.arrived ? P.glowDim : P.glow }));

/** The 2D plan has room for one route: the latest team still on the road, or else the latest one sent. */
export const latestRoute = (operations: Operation[]) =>
  (operations.filter((o) => !o.arrived).at(-1) ?? operations.at(-1))?.route;

export function buildMarkers(state: SimState | null, opts: { teams?: boolean; emergencies?: boolean } = { teams: true, emergencies: true }): Marker[] {
  if (!state) return [];
  const loc = new Map(state.locations.map((l) => [l.id, l]));
  const out: Marker[] = [];
  if (opts.emergencies) {
    const counts = new Map<number, number>();
    for (const e of state.emergencies) {
      if (e.status === "Completed") continue;
      const l = loc.get(e.location_id);
      if (!l) continue;
      const n = counts.get(l.id) ?? 0;
      counts.set(l.id, n + 1);
      out.push({ key: `e-${e.id}`, x: l.x, y: l.y, dx: 20 + n * 13, dy: -10, color: SEVERITY_COLOR[e.severity], shape: "circle" });
    }
  }
  if (opts.teams) {
    const assigned = new Map(state.operations.map((o) => [o.team_id, o]));
    const counts = new Map<number, number>();
    for (const t of state.teams) {
      const op = assigned.get(t.id);
      if (op) {
        out.push({ key: `t-${t.id}`, x: op.position.x, y: op.position.y, dx: op.arrived ? -22 : 0, dy: op.arrived ? -10 : 0, color: P.amber, label: t.name.replace(" Unit", "") });
      } else {
        const l = loc.get(t.location_id);
        if (!l) continue;
        const n = counts.get(l.id) ?? 0;
        counts.set(l.id, n + 1);
        out.push({ key: `t-${t.id}`, x: l.x, y: l.y, dx: -20 - n * 14, dy: -10, color: P.green });
      }
    }
  }
  return out;
}
