import { AnimatePresence, motion } from "motion/react";
import { Box, Layers, Lock, LockOpen, Route, Square } from "lucide-react";
import { Component, lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { buildMarkers } from "../components/CoordinatorActions";
import { GraphCanvas } from "../components/GraphCanvas";
import { Button, kindLabel, LocationKindDot, PageHeader, Panel, SeverityBadge, StatusBadge } from "../components/ui";
import type { MapSelection } from "../map/DisasterMap3D";
import { api } from "../services/api";
import { useSim } from "../state/SimulationContext";

const DisasterMap3D = lazy(() => import("../map/DisasterMap3D"));

function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

/** Falls back to 2D if the 3D scene throws (e.g. WebGL context failure). */
class MapErrorBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export default function MapPage() {
  const { state, actions, busy, selectedEmergency, setSelectedEmergency } = useSim();
  const hasGL = useMemo(webglAvailable, []);
  const [mode, setMode] = useState<"3d" | "2d">(hasGL ? "3d" : "2d");
  const [selection, setSelection] = useState<MapSelection>(null);
  const [preview, setPreview] = useState<{ id: string; route: number[]; text: string } | null>(null);

  useEffect(() => { setPreview((p) => (p && p.id !== selectedEmergency ? null : p)); }, [selectedEmergency]);

  if (!state) return <PageHeader eyebrow="Disaster map" title="Connecting to the backend…" />;

  const byId = new Map(state.locations.map((l) => [l.id, l]));
  const selEm = state.emergencies.find((e) => e.id === selectedEmergency) ?? null;
  const selOp = state.operations.find((o) => o.emergency_id === selectedEmergency) ?? null;
  const highlight = selOp?.route ?? null;
  const selRoad = selection?.type === "road" ? state.roads.find((r) => r.id === selection.id) : undefined;
  const selLoc = selection?.type === "location" ? byId.get(selection.id) : undefined;
  const open = state.emergencies.filter((e) => e.status !== "Completed").sort((a, b) => b.priority - a.priority || a.seq - b.seq);
  const blockedOps = state.operations.filter((o) => o.route_blocked);

  const previewRoute = async (id: string) => {
    try {
      const r = await api.greedy({ emergency_id: id });
      const sel = r.result.candidates[r.result.selected_index];
      if (!sel) setPreview({ id, route: [], text: r.result.explanation });
      else setPreview({ id, route: sel.path, text: `${sel.team}: ${sel.path_names.join(" → ")} (${sel.distance} km)` });
    } catch (e) {
      setPreview({ id, route: [], text: e instanceof Error ? e.message : "Failed" });
    }
  };

  const toggleRoad = (from: number, to: number, blocked: boolean) => actions.setRoad(from, to, !blocked);

  const map2d = (
    <GraphCanvas locations={state.locations} roads={state.roads} markers={buildMarkers(state)}
      path={highlight ?? preview?.route} height="calc(100% - 48px)"
      selectedNode={selLoc?.id ?? null}
      edgeStyle={(r) => (selRoad?.id === r.id ? { color: "#292B28", width: 6 } : undefined)}
      onNodeClick={(id) => setSelection({ type: "location", id })}
      onEdgeClick={(r) => setSelection({ type: "road", id: r.id })} />
  );

  return (
    <>
      <PageHeader eyebrow="Graph · adjacency list in C" title="Disaster map"
        description="Click a road to block or reopen it. BFS and Dijkstra skip blocked roads."
        actions={
          <div className="inline-flex rounded-lg border border-line bg-white p-1">
            <button onClick={() => setMode("3d")} disabled={!hasGL}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition ${mode === "3d" ? "bg-charcoal text-white" : "text-muted hover:text-charcoal disabled:opacity-40"}`}>
              <Box size={14} /> 3D terrain
            </button>
            <button onClick={() => setMode("2d")}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition ${mode === "2d" ? "bg-charcoal text-white" : "text-muted hover:text-charcoal"}`}>
              <Square size={14} /> 2D plan
            </button>
          </div>
        } />

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className={`relative h-[calc(100dvh-208px)] min-h-[460px] overflow-hidden rounded-xl border border-line ${mode === "3d" ? "bg-ivory" : "bg-white"}`}>
          {mode === "3d" ? (
            <MapErrorBoundary fallback={<div className="h-full p-2">{map2d}</div>}>
              <Suspense fallback={<div className="flex h-full items-center justify-center text-sm text-muted">Building terrain…</div>}>
                <DisasterMap3D locations={state.locations} roads={state.roads} teams={state.teams}
                  emergencies={state.emergencies} operations={state.operations}
                  selection={selection} onSelect={setSelection}
                  highlightRoute={highlight} previewRoute={!highlight ? preview?.route : null}
                  selectedEmergency={selectedEmergency} onSelectEmergency={setSelectedEmergency} />
              </Suspense>
            </MapErrorBoundary>
          ) : <div className="h-full p-2">{map2d}</div>}

          {mode === "3d" && (
            <div className="pointer-events-none absolute left-3 top-3 rounded-lg border border-line bg-white/90 px-3 py-2 text-xs text-muted backdrop-blur">
              Drag to rotate · right-drag to pan · scroll to zoom
            </div>
          )}
          <div className="pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-4 whitespace-nowrap rounded-lg border border-line bg-white/90 px-3 py-2 text-xs backdrop-blur">
            <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm bg-green" /> Rescue centre</div>
            <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full border-2 border-chestnut bg-white" /> Hospital</div>
            <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 bg-teal [clip-path:polygon(25%_0,75%_0,100%_50%,75%_100%,25%_100%,0_50%)]" /> Settlement</div>
            <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rotate-45 bg-green" /> Team · <span className="h-2.5 w-2.5 rotate-45 bg-copper" /> en route</div>
            <div className="flex items-center gap-2"><span className="w-4 border-t-2 border-dashed border-chestnut" /> Blocked road</div>
            <div className="flex items-center gap-2"><span className="w-4 border-t-[3px] border-chestnut" /> Active route</div>
          </div>
        </div>

        <div className="space-y-4 xl:max-h-[calc(100dvh-208px)] xl:overflow-y-auto">
          <AnimatePresence>
            {blockedOps.map((o) => (
              <motion.div key={o.emergency_id} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                className="rounded-xl border border-ochre/50 bg-ochre/10 p-3 text-sm">
                <div className="font-medium">Route blocked for <span className="num">{o.emergency_id}</span></div>
                <div className="mt-0.5 text-[13px] text-muted">{o.team} stopped near {byId.get(o.last_vertex)?.name}.</div>
                <Button size="sm" className="mt-2" icon={<Route size={13} />} onClick={() => actions.reroute(o.emergency_id)} disabled={busy}>Recalculate with Dijkstra</Button>
              </motion.div>
            ))}
          </AnimatePresence>

          <Panel eyebrow="Inspector" title={selRoad ? `Road ${selRoad.code ?? ""}` : selLoc ? selLoc.name : "Nothing selected"}>
            {selRoad && (() => {
              const a = byId.get(selRoad.from)!, b = byId.get(selRoad.to)!;
              const blocked = selRoad.status === "Blocked";
              return (
                <div className="space-y-3 text-sm">
                  <div>{a.name} <span className="text-muted">↔</span> {b.name}</div>
                  <div className="flex items-center gap-3">
                    <span className="num text-muted">{selRoad.distance} km</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${blocked ? "bg-chestnut/10 text-chestnut" : "bg-green/10 text-green"}`}>{selRoad.status}</span>
                  </div>
                  <Button variant={blocked ? "success" : "danger"} icon={blocked ? <LockOpen size={14} /> : <Lock size={14} />} className="w-full"
                    onClick={() => toggleRoad(selRoad.from, selRoad.to, blocked)} disabled={busy}>
                    {blocked ? "Reopen road" : "Block road"}
                  </Button>
                </div>
              );
            })()}
            {selLoc && (
              <div className="space-y-3 text-sm">
                <div className="flex items-center gap-2 text-muted"><LocationKindDot kind={selLoc.kind} /> {kindLabel(selLoc.kind)} · <span className="num">vertex {selLoc.id}</span></div>
                <div>
                  <div className="eyebrow mb-1.5">Roads (adjacency list)</div>
                  <ul className="space-y-1">
                    {state.roads.filter((r) => r.from === selLoc.id || r.to === selLoc.id).map((r) => {
                      const other = byId.get(r.from === selLoc.id ? r.to : r.from)!;
                      const blocked = r.status === "Blocked";
                      return (
                        <li key={r.id} className="flex items-center justify-between gap-2 rounded-md px-2 py-1 hover:bg-paper">
                          <span className={blocked ? "text-chestnut line-through decoration-chestnut/50" : ""}>{other.name} <span className="num text-xs text-muted">{r.distance} km</span></span>
                          <button onClick={() => toggleRoad(r.from, r.to, blocked)} disabled={busy}
                            className={`text-xs font-medium ${blocked ? "text-green" : "text-chestnut"} hover:underline`}>{blocked ? "Reopen" : "Block"}</button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
                <div>
                  <div className="eyebrow mb-1.5">Teams here</div>
                  <div className="text-[13px] text-muted">{state.teams.filter((t) => t.location_id === selLoc.id && !t.assignment).map((t) => t.name).join(", ") || "None"}</div>
                </div>
              </div>
            )}
            {!selRoad && !selLoc && <p className="text-sm text-muted">Hover and click a location or road on the map.</p>}
          </Panel>

          <Panel eyebrow={`${open.length} open · by priority`} title="Emergencies" bodyClass="p-2">
            <ul className="max-h-[360px] overflow-y-auto">
              {open.map((e) => {
                const active = e.id === selectedEmergency;
                return (
                  <li key={e.id}>
                    <button onClick={() => setSelectedEmergency(active ? null : e.id)}
                      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition ${active ? "bg-copper/10" : "hover:bg-paper"}`}>
                      <span className="num w-[68px] shrink-0 font-semibold">{e.id}</span>
                      <span className="min-w-0 flex-1 truncate">{e.location}</span>
                      <SeverityBadge severity={e.severity} />
                    </button>
                  </li>
                );
              })}
            </ul>
            {selEm && (
              <div className="mx-1 mb-1 mt-2 rounded-lg border border-line bg-paper p-3 text-[13px]">
                <div className="mb-1.5 flex items-center justify-between"><span className="num font-semibold">{selEm.id}</span><StatusBadge status={selEm.status} /></div>
                <p className="text-muted">{selEm.description}</p>
                {selOp ? (
                  <p className="mt-2"><Layers size={12} className="mr-1 inline text-chestnut" />{selOp.team}: {selOp.route_names.join(" → ")} <span className="num text-muted">({selOp.distance} km)</span></p>
                ) : (
                  <>
                    <Button size="sm" className="mt-2" icon={<Route size={13} />} onClick={() => previewRoute(selEm.id)}>Preview nearest-team route</Button>
                    {preview?.id === selEm.id && <p className="mt-2 text-teal">{preview.text}</p>}
                  </>
                )}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
