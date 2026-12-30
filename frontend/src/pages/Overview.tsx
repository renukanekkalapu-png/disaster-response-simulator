import { P } from "../styles/palette";
import { lazy, Suspense } from "react";
import { motion } from "motion/react";
import { ArrowUpRight, CheckCircle2 } from "lucide-react";
import { Link } from "react-router";
import { buildMarkers, CoordinatorActions, latestRoute, teamRoutes } from "../components/CoordinatorActions";
import { ActivityFeed } from "../components/LiveSync";
import { GraphCanvas } from "../components/GraphCanvas";
import { MapErrorBoundary, useViewMode, ViewToggle } from "../map/support";
import { SimControls } from "../components/SimControls";
import { Button, EmptyState, PageHeader, Panel, SeverityBadge, StatusBadge } from "../components/ui";
import { useSim } from "../state/SimulationContext";

const DisasterMap3D = lazy(() => import("../map/DisasterMap3D"));
const MAP_HEIGHT = "max(280px, calc(100dvh - 506px))";

function Metric({ label, value, tone, sub, i }: { label: string; value: number | string; tone: string; sub?: string; i: number }) {
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.04 * i }}
      className="relative overflow-hidden rounded-xl border border-line bg-glass px-4 py-3">
      <span className="absolute left-0 top-0 h-full w-[3px]" style={{ background: tone }} />
      <div className="eyebrow">{label}</div>
      <div className="mt-1 flex items-baseline gap-2">
        <motion.span key={String(value)} initial={{ opacity: 0.3, y: -4 }} animate={{ opacity: 1, y: 0 }} className="num text-[28px] font-medium leading-none">
          {value}
        </motion.span>
        {sub && <span className="text-xs text-muted">{sub}</span>}
      </div>
    </motion.div>
  );
}

export default function Overview() {
  const { state, actions, setSelectedEmergency, busy } = useSim();
  const [mode, setMode] = useViewMode();
  const m = state?.metrics;
  const recent = [...(state?.emergencies ?? [])].sort((a, b) => b.seq - a.seq).slice(0, 6);
  const flatMap = state && (
    <GraphCanvas locations={state.locations} roads={state.roads} markers={buildMarkers(state)} path={latestRoute(state.operations)} height={MAP_HEIGHT} showWeights={false} />
  );

  return (
    <>
      <PageHeader eyebrow="Kestrel Valley flood · Command overview" title="Situation overview"
        description="The valley is under flood and landslide conditions. Assess reports, then dispatch the nearest team."
        actions={<SimControls />} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Metric i={0} label="Total emergencies" value={m?.total_emergencies ?? "–"} tone={P.muted} />
        <Metric i={1} label="Critical" value={m?.critical_emergencies ?? "–"} tone={P.coral} sub="open" />
        <Metric i={2} label="Pending" value={m?.pending_emergencies ?? "–"} tone={P.gold} sub="queued + prioritised" />
        <Metric i={3} label="Available teams" value={m ? `${m.available_teams}` : "–"} tone={P.green} sub={m ? `of ${m.total_teams}` : undefined} />
        <Metric i={4} label="Completed rescues" value={m?.completed_rescues ?? "–"} tone={P.glow} />
      </div>

      <div className="mt-4">
        <CoordinatorActions />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Panel eyebrow="Live graph from the C backend" title="Valley map"
          action={<Link to="/map" className="inline-flex items-center gap-1 text-sm text-sky hover:underline">Open full map <ArrowUpRight size={14} /></Link>}
          bodyClass="p-2">
          {state ? (
            <div className="relative mb-2 overflow-hidden rounded-lg" style={{ height: MAP_HEIGHT }}>
              {mode === "3d" ? (
                <MapErrorBoundary fallback={flatMap}>
                  <Suspense fallback={null}>
                    <DisasterMap3D embedded locations={state.locations} roads={state.roads} teams={state.teams} emergencies={state.emergencies}
                      operations={state.operations} routes={teamRoutes(state.operations)} selection={null} onSelect={() => {}} />
                  </Suspense>
                </MapErrorBoundary>
              ) : flatMap}
              <ViewToggle mode={mode} onChange={setMode} className="absolute bottom-2 right-2 z-10" />
            </div>
          ) : <div className="h-[280px]" />}
          <div className="flex flex-wrap gap-x-5 gap-y-1 px-4 pb-3 text-xs text-muted">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-green" /> Rescue centre</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full border-[3px] border-coral bg-ink" /> Hospital</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rotate-45 bg-green" /> Team (available)</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rotate-45 bg-amber" /> Team (on a rescue)</span>
            <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-gold" /> Emergency</span>
            <span className="flex items-center gap-1.5"><span className="h-[2px] w-4 border-t-2 border-dashed border-coral" /> Blocked road</span>
          </div>
        </Panel>

        {/* as tall as the map beside it: a long list scrolls instead of stretching the row */}
        <div className="relative">
          <Panel eyebrow={`${state?.operations.length ?? 0} active`} title="Rescue operations"
            className="flex flex-col xl:absolute xl:inset-0" bodyClass="min-h-0 flex-1 overflow-y-auto p-4">
            {state && state.operations.length === 0 && (
              <EmptyState title="No teams deployed">Dispatch the highest-priority emergency to start an operation.</EmptyState>
            )}
            <ul className="space-y-3">
              {state?.operations.map((op) => {
                const pct = op.distance ? Math.min(100, (op.progress / op.distance) * 100) : 100;
                return (
                  <li key={op.emergency_id} className="rounded-lg border border-line p-3">
                    <div className="flex items-center justify-between gap-2">
                      <button className="num text-sm font-semibold hover:text-glow" onClick={() => setSelectedEmergency(op.emergency_id)}>{op.emergency_id}</button>
                      <StatusBadge status={op.status} onScene={op.arrived} />
                    </div>
                    <div className="mt-1 text-[13px] text-muted">{op.team} · {op.route_names.join(" → ")}</div>
                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-line">
                      <motion.div className={`h-full ${op.route_blocked ? "bg-gold" : "bg-amber"}`} initial={false} animate={{ width: `${pct}%` }} />
                    </div>
                    <div className="mt-2 flex items-center justify-between text-xs">
                      <span className="num text-muted">{op.progress.toFixed(0)} / {op.distance} km{op.arrived ? " · on scene" : ""}{op.route_blocked ? " · route blocked" : ""}</span>
                      <div className="flex gap-1.5">
                        {op.route_blocked && <Button size="sm" onClick={() => actions.reroute(op.emergency_id)} disabled={busy}>Reroute</Button>}
                        <Button size="sm" variant="success" icon={<CheckCircle2 size={13} />} onClick={() => actions.complete(op.emergency_id)} disabled={busy}>Complete</Button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </div>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Panel eyebrow="Newest first" title="Recent emergencies"
          action={<Link to="/emergencies" className="inline-flex items-center gap-1 text-sm text-sky hover:underline">All emergencies <ArrowUpRight size={14} /></Link>}
          bodyClass="p-0">
          <table className="w-full text-sm">
            <tbody>
              {recent.map((e) => (
                <tr key={e.id} className="border-b border-line last:border-0 hover:bg-well">
                  <td className="num px-5 py-3 font-semibold">{e.id}</td>
                  <td className="px-3 py-3">{e.location}</td>
                  <td className="hidden max-w-[260px] truncate px-3 py-3 text-muted 2xl:table-cell">{e.description}</td>
                  <td className="px-3 py-3"><SeverityBadge severity={e.severity} /></td>
                  <td className="px-5 py-3 text-right"><StatusBadge status={e.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <ActivityFeed />
      </div>
    </>
  );
}
