import { P } from "../styles/palette";
// Disaster Replay - live monitoring and historical replay of the C simulation.
//
// LIVE mode renders the current /api/state (kept fresh by the SSE live events)
// and animates teams smoothly along their real Dijkstra routes as the backend
// advances their progress. REPLAY mode plays the frames recorded by the C
// backend (replay.c) in their recorded order; seeking jumps to a recorded
// snapshot. Replay only ever reads (GET /api/replay) - it never calls an
// operation, so it cannot change the live simulation.

import { AnimatePresence, motion } from "motion/react";
import {
  Activity, ChevronRight, CircleDot, Pause, Play, Radio, RotateCcw, Truck, X,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MapErrorBoundary, useViewMode, ViewToggle } from "../map/support";
import { api } from "../services/api";
import { useSim } from "../state/SimulationContext";
import type { Location, ReplayFrame, Road } from "../types/api";
import {
  C, SEVERITY_COLOR, TEAM_COLOR, code, eventLabel, interpolateView, pointOnRoute, roadKey, teamStatus,
  viewFromSnapshot, viewFromState, type TeamStatus, type View, type VOp,
} from "../replay/model";
import type { ReplaySelection } from "../replay/ReplayMap3D";

const ReplayMap3D = lazy(() => import("../replay/ReplayMap3D"));

type Mode = "live" | "replay";
type Selection = ReplaySelection;

const SPEEDS = [1, 2, 4] as const;
const TICK_MS = 1000;       // one recorded simulation tick = 1 s at 1x (the live tick rate)
const EVENT_MS = 1300;      // dwell time on an event frame at 1x

/* ------------------------------------------------------------------ */
/* Recording: all frames from the backend, appended as live events come */
/* ------------------------------------------------------------------ */

function useRecording() {
  const { sync } = useSim();
  const [frames, setFrames] = useState<ReplayFrame[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const last = useRef(0);
  const busy = useRef(false);
  const again = useRef(false);

  const fetchNew = useCallback(async () => {
    if (busy.current) { again.current = true; return; }
    busy.current = true;
    try {
      do {
        again.current = false;
        let after = last.current;
        let acc: ReplayFrame[] = [];
        let reset = false;
        for (;;) {
          const page = await api.replay(after, 250);
          if (page.latest < last.current) {      // backend recording was cleared / restarted fresh
            reset = true;
            last.current = 0;
            after = 0;
            acc = [];
            continue;
          }
          const fresh = page.frames.filter((f) => f.seq > after);
          acc = acc.concat(fresh);
          if (fresh.length) after = fresh[fresh.length - 1].seq;
          if (fresh.length < 250) break;
        }
        if (acc.length || reset) {
          last.current = after;
          setFrames((prev) => {
            const base = reset ? [] : prev;
            const known = base.length ? base[base.length - 1].seq : 0;
            return base.concat(acc.filter((f) => f.seq > known));   // dedupe by seq
          });
        }
      } while (again.current);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      busy.current = false;
      setLoaded(true);
    }
  }, []);

  useEffect(() => { fetchNew(); }, [fetchNew]);
  // every live event (terminal or frontend), and every reconnect, may have recorded new frames
  useEffect(() => { if (sync.lastSeq) fetchNew(); }, [sync.lastSeq, sync.status, fetchNew]);
  return { frames, loaded, error, refetch: fetchNew };
}

/* ------------------------------------------------------------------ */
/* Animation clock                                                     */
/* ------------------------------------------------------------------ */

function useAnimationFrame(active: boolean, cb: (dt: number, now: number) => void) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (!active) return;
    // Timed from the first frame, not from performance.now(): a frame's timestamp can be earlier than this effect,
    // and a negative step would move the replay to frame -1.
    let raf = 0, prev: number | null = null;
    const loop = (now: number) => {
      ref.current(prev === null ? 0 : Math.min(now - prev, 100), now);
      prev = now;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [active]);
}

/** Live mode: tween each team's displayed progress to the backend's latest progress over one tick. */
function useLiveTween(view: View | null, enabled: boolean): View | null {
  const tweens = useRef(new Map<string, { from: number; to: number; start: number; path: string }>());
  const [now, setNow] = useState(() => performance.now());
  const [animating, setAnimating] = useState(false);

  useEffect(() => {
    if (!view) return;
    const t = performance.now();
    const live = new Set<string>();
    for (const o of view.ops) {
      const k = `${o.em}:${o.team}`, path = o.path.join(",");
      live.add(k);
      const cur = tweens.current.get(k);
      if (!cur || cur.path !== path || o.progress < cur.to) {
        tweens.current.set(k, { from: o.progress, to: o.progress, start: t, path });
      } else if (o.progress !== cur.to) {
        const shown = cur.from + (cur.to - cur.from) * Math.min(1, (t - cur.start) / TICK_MS);
        tweens.current.set(k, { from: shown, to: o.progress, start: t, path });
        setAnimating(true);
      }
    }
    for (const k of [...tweens.current.keys()]) if (!live.has(k)) tweens.current.delete(k);
  }, [view]);

  useAnimationFrame(enabled && animating, (_dt, t) => {
    setNow(t);
    let any = false;
    for (const tw of tweens.current.values()) if (t - tw.start < TICK_MS) any = true;
    if (!any) setAnimating(false);
  });

  return useMemo(() => {
    if (!view || !enabled) return view;
    return {
      ...view,
      ops: view.ops.map((o) => {
        const tw = tweens.current.get(`${o.em}:${o.team}`);
        if (!tw) return o;
        const f = Math.min(1, (now - tw.start) / TICK_MS);
        return { ...o, progress: tw.from + (tw.to - tw.from) * f };
      }),
    };
  }, [view, enabled, now]);
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function Replay() {
  const { state } = useSim();
  const { frames, loaded, error } = useRecording();
  const [mode, setMode] = useState<Mode>("live");
  const [viewMode, setViewMode] = useViewMode();
  const [cursor, setCursor] = useState(0);              // fractional frame index (replay)
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [selection, setSelection] = useState<Selection>(null);

  const liveView = useMemo(() => (state ? viewFromState(state) : null), [state]);
  const tweenedLive = useLiveTween(liveView, mode === "live");
  const frameViews = useMemo(() => frames.map((f) => viewFromSnapshot(f.snapshot)), [frames]);

  const lastIndex = Math.max(0, frames.length - 1);
  const idx = Math.min(Math.floor(cursor), lastIndex);
  const replayView = useMemo(() => {
    if (!frameViews.length) return null;
    return interpolateView(frameViews[idx], frameViews[idx + 1], cursor - idx);
  }, [frameViews, idx, cursor]);

  const view = mode === "live" ? tweenedLive : replayView;
  const currentFrame = mode === "replay" ? frames[idx] : frames[frames.length - 1];

  // playback: advance through recorded frames in order
  useAnimationFrame(mode === "replay" && playing, (dt) => {
    setCursor((c) => {
      const i = Math.floor(c);
      if (i >= lastIndex) { setPlaying(false); return lastIndex; }
      const dur = (frames[i]?.kind === "tick" ? TICK_MS : EVENT_MS) / speed;
      return Math.min(lastIndex, c + dt / dur);
    });
  });

  const enterReplay = (at: number, play: boolean) => {
    setMode("replay");
    setCursor(Math.max(0, Math.min(at, lastIndex)));
    setPlaying(play);
  };
  const goLive = () => { setMode("live"); setPlaying(false); };

  const togglePlay = () => {
    if (!frames.length) return;
    if (mode === "live") { enterReplay(0, true); return; }
    if (!playing && idx >= lastIndex) { setCursor(0); setPlaying(true); return; }
    setPlaying(!playing);
  };

  if (!state) {
    return <div className="flex h-full items-center justify-center text-sm" style={{ background: C.bg, color: C.muted }}>
      Connecting to the C backend…</div>;
  }

  return (
    <div className="flex min-h-full flex-col lg:h-full lg:min-h-[640px]" style={{ background: C.bg, color: C.text }}>
      <Header mode={mode} view={view} frame={currentFrame} onLive={goLive} framesCount={frames.length} />
      <div className="grid flex-1 grid-cols-1 lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="relative h-[420px] overflow-hidden border-b sm:h-[520px] lg:h-auto lg:border-b-0 lg:border-r" style={{ borderColor: C.line }}>
          {view && (viewMode === "3d" ? (
            <MapErrorBoundary fallback={<ReplayMap view={view} locations={state.locations} roads={state.roads} selection={selection} onSelect={setSelection} />}>
              <Suspense fallback={null}>
                <ReplayMap3D view={view} locations={state.locations} roads={state.roads} selection={selection} onSelect={setSelection} />
              </Suspense>
            </MapErrorBoundary>
          ) : (
            <ReplayMap view={view} locations={state.locations} roads={state.roads} selection={selection}
              onSelect={setSelection} />
          ))}
          <ViewToggle mode={viewMode} onChange={setViewMode} className="absolute bottom-3 right-3 z-10" />
          <AnimatePresence>
            {selection && view && (
              <Inspector view={view} selection={selection} locations={state.locations} roads={state.roads}
                onClose={() => setSelection(null)} />
            )}
          </AnimatePresence>
          <Legend />
          {mode === "replay" && (
            <div className="pointer-events-none absolute right-4 top-4 rounded-md px-2.5 py-1 text-xs font-medium uppercase tracking-[0.14em]"
              style={{ background: "rgba(127,224,208,0.12)", color: C.accent, border: "1px solid rgba(127,224,208,0.4)" }}>
              Historical replay · read-only
            </div>
          )}
        </div>
        {view && (
          <aside className="lg:min-h-0 lg:overflow-y-auto" style={{ background: C.panel }}>
            <StatsPanel view={view} />
            <PriorityPanel view={view} locations={state.locations} onSelect={(n) => setSelection({ kind: "emergency", id: n })} />
            <UnitsPanel view={view} locations={state.locations} onSelect={(id) => setSelection({ kind: "team", id })} />
          </aside>
        )}
      </div>
      <Timeline frames={frames} loaded={loaded} error={error} mode={mode} cursor={cursor} idx={idx} playing={playing}
        speed={speed} onSpeed={setSpeed} onToggle={togglePlay}
        onRestart={() => frames.length && enterReplay(0, true)}
        onSeek={(i) => enterReplay(i, false)} onLive={goLive} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Header                                                              */
/* ------------------------------------------------------------------ */

function clock(ms: number) {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function Header({ mode, view, frame, onLive, framesCount }: {
  mode: Mode; view: View | null; frame?: ReplayFrame; onLive: () => void; framesCount: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b px-5 py-3" style={{ borderColor: C.line }}>
      <div>
        <div className="text-xs uppercase tracking-[0.16em]" style={{ color: C.muted }}>Kestrel Valley · Disaster Replay</div>
        <h1 className="font-medium text-xl leading-tight" style={{ color: C.text }}>Live emergency simulation</h1>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {mode === "live" ? (
          <span className="flex items-center gap-2 font-medium" style={{ color: C.available }}>
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60" style={{ background: C.available }} />
              <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: C.available }} />
            </span>
            Live monitoring
          </span>
        ) : (
          <button onClick={onLive} className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition hover:brightness-125"
            style={{ background: "rgba(124,203,138,0.14)", color: C.available, border: "1px solid rgba(124,203,138,0.35)" }}>
            <Radio size={13} /> Back to live
          </button>
        )}
        <div className="text-right">
          <div className="font-mono text-lg leading-none tabular-nums" style={{ color: C.text }}>T+{view?.tick ?? 0}</div>
          <div className="mt-1 text-xs" style={{ color: C.muted }}>
            {mode === "replay" && frame ? `recorded ${clock(frame.time)}` : `simulation ${view?.status ?? "-"}`}
          </div>
        </div>
        <div className="hidden text-right text-xs sm:block" style={{ color: C.muted }}>
          <div>{framesCount} recorded frames</div>
          <div>1 tick = 1 km of travel</div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Map                                                                 */
/* ------------------------------------------------------------------ */

const S = 10;

function NodeShape({ loc, selected }: { loc: Location; selected: boolean }) {
  const x = loc.x * S, y = loc.y * S;
  const stroke = selected ? C.text : C.muted;
  const fill = P.raised;
  if (loc.kind === "rescue_centre")
    return <rect x={x - 8} y={y - 8} width={16} height={16} rx={3} fill={fill} stroke={selected ? C.text : C.available} strokeWidth={1.6} />;
  if (loc.kind === "hospital")
    return (
      <g>
        <circle cx={x} cy={y} r={9} fill={fill} stroke={selected ? C.text : C.critical} strokeWidth={1.6} />
        <path d={`M${x - 4} ${y}h8M${x} ${y - 4}v8`} stroke={C.critical} strokeWidth={1.8} strokeLinecap="round" />
      </g>
    );
  if (loc.kind === "junction") return <circle cx={x} cy={y} r={4.5} fill={C.road} stroke={stroke} strokeWidth={1.2} />;
  return <circle cx={x} cy={y} r={7} fill={fill} stroke={stroke} strokeWidth={1.4} />;
}

function ReplayMap({ view, locations, roads, selection, onSelect }: {
  view: View; locations: Location[]; roads: Road[]; selection: Selection; onSelect: (s: Selection) => void;
}) {
  const locs = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const roadMap = useMemo(() => new Map(roads.map((r) => [roadKey(r.from, r.to), r])), [roads]);
  // fit the view to the real extent of the city graph
  const box = useMemo(() => {
    const xs = locations.map((l) => l.x * S), ys = locations.map((l) => l.y * S);
    const pad = 70;
    const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
    return { x0, y0, w: Math.max(...xs) - x0 + pad, h: Math.max(...ys) - y0 + pad + 40 };   // extra room keeps the legend off the map
  }, [locations]);

  // active incidents grouped per location so markers never overlap
  const incidents = view.emergencies.filter((e) => e.status !== "Completed");
  const perLoc = new Map<number, typeof incidents>();
  for (const e of incidents) perLoc.set(e.loc, [...(perLoc.get(e.loc) ?? []), e]);

  // teams: position from the recorded/live route progress, otherwise their base location
  const idleAt = new Map<number, number[]>();
  const teamPos = view.teams.map((t) => {
    const { status, op } = teamStatus(view, t.id);
    if (op && status !== "Assigned") {
      const p = pointOnRoute(op.path, op.progress, locs, roadMap);
      if (p) return { t, status, op, x: p.x * S, y: p.y * S, moving: status === "En Route" };
    }
    const list = idleAt.get(t.loc) ?? [];
    list.push(t.id);
    idleAt.set(t.loc, list);
    const l = locs.get(t.loc);
    return { t, status, op, x: (l?.x ?? 0) * S, y: (l?.y ?? 0) * S, moving: false, slot: list.length - 1 };
  });
  const placeIdle = (p: (typeof teamPos)[number]) => {
    if (p.slot === undefined) return { x: p.x, y: p.y + (p.status === "On Scene" ? 15 : 0) };
    const n = idleAt.get(p.t.loc)?.length ?? 1;
    const spread = (p.slot - (n - 1) / 2) * 15;
    return { x: p.x + spread, y: p.y + 17 };
  };

  return (
    <svg viewBox={`${box.x0} ${box.y0} ${box.w} ${box.h}`} preserveAspectRatio="xMidYMid meet"
      className="h-full w-full select-none" role="img" aria-label="Disaster map">
      <defs>
        <pattern id="rp-grid" width="50" height="50" patternUnits="userSpaceOnUse">
          <path d="M50 0H0V50" fill="none" stroke={P.well} strokeWidth="1" />
        </pattern>
      </defs>
      <rect x={box.x0 - 400} y={box.y0 - 400} width={box.w + 800} height={box.h + 800} fill="url(#rp-grid)" />

      {/* roads */}
      {roads.map((r) => {
        const a = locs.get(r.from), b = locs.get(r.to);
        if (!a || !b) return null;
        const blocked = view.blocked.has(r.code);
        const mx = ((a.x + b.x) / 2) * S, my = ((a.y + b.y) / 2) * S;
        return (
          <g key={r.code}>
            <line x1={a.x * S} y1={a.y * S} x2={b.x * S} y2={b.y * S} stroke={blocked ? C.blocked : C.road}
              strokeWidth={blocked ? 2 : 1.4} strokeDasharray={blocked ? "7 6" : undefined} strokeLinecap="round"
              opacity={blocked ? 0.95 : 0.85} />
            <text x={mx} y={blocked ? my - 8 : my + 5} textAnchor="middle" fontSize={15} fill={blocked ? C.blocked : C.muted}
              className="font-mono" stroke={C.bg} strokeWidth={5} strokeLinejoin="round" style={{ paintOrder: "stroke" }}>{blocked ? `${r.code} blocked` : `${r.distance} km`}</text>
          </g>
        );
      })}

      {/* active routes (real Dijkstra paths from the backend) */}
      {view.ops.map((o) => <RouteLine key={`${o.em}:${o.team}`} op={o} locs={locs} roadMap={roadMap} view={view} />)}

      {/* locations */}
      {locations.map((l) => (
        <g key={l.id} className="cursor-pointer" onClick={() => onSelect({ kind: "location", id: l.id })}>
          <circle cx={l.x * S} cy={l.y * S} r={18} fill="transparent" />
          <NodeShape loc={l} selected={selection?.kind === "location" && selection.id === l.id} />
          <text x={l.x * S} y={l.y * S - 17} textAnchor="middle" fontSize={17} fontWeight={500} fill={C.text} style={{ paintOrder: "stroke" }}
            stroke={C.bg} strokeWidth={4} strokeLinejoin="round">{l.name}</text>
        </g>
      ))}

      {/* incidents */}
      {[...perLoc.entries()].map(([locId, list]) => {
        const l = locs.get(locId);
        if (!l) return null;
        return list.map((e, i) => {
          const x = l.x * S + (i - (list.length - 1) / 2) * 16 + 15, y = l.y * S - 2;
          const color = SEVERITY_COLOR[e.severity];
          const strong = e.severity === "Critical" || e.severity === "High";
          const sel = selection?.kind === "emergency" && selection.id === e.num;
          return (
            <g key={e.num} className="cursor-pointer" onClick={() => onSelect({ kind: "emergency", id: e.num })}>
              {strong && (
                <circle cx={x} cy={y} r={6} fill="none" stroke={color} strokeWidth={1.4}>
                  <animate attributeName="r" values="6;15" dur={e.severity === "Critical" ? "1.8s" : "2.6s"} repeatCount="indefinite" />
                  <animate attributeName="opacity" values="0.75;0" dur={e.severity === "Critical" ? "1.8s" : "2.6s"} repeatCount="indefinite" />
                </circle>
              )}
              <path d={`M${x} ${y - 7}L${x + 7} ${y}L${x} ${y + 7}L${x - 7} ${y}Z`} fill={color}
                stroke={sel ? C.text : C.bg} strokeWidth={sel ? 2 : 1.5}
                opacity={e.severity === "Low" ? 0.85 : 1} />
            </g>
          );
        });
      })}

      {/* rescue teams */}
      {teamPos.map((p) => {
        const pos = p.moving ? { x: p.x, y: p.y } : placeIdle(p);
        const color = TEAM_COLOR[p.status];
        const sel = selection?.kind === "team" && selection.id === p.t.id;
        return (
          <g key={p.t.id} className="cursor-pointer" onClick={() => onSelect({ kind: "team", id: p.t.id })}
            transform={`translate(${pos.x} ${pos.y})`}>
            {p.moving && (
              <circle r={7} fill="none" stroke={color} strokeWidth={1.2}>
                <animate attributeName="r" values="7;13" dur="1.4s" repeatCount="indefinite" />
                <animate attributeName="opacity" values="0.7;0" dur="1.4s" repeatCount="indefinite" />
              </circle>
            )}
            <circle r={sel ? 8 : 6.5} fill={color} stroke={sel ? C.text : C.bg} strokeWidth={2} />
            <title>{p.t.name} · {p.status}</title>
          </g>
        );
      })}
    </svg>
  );
}

function RouteLine({ op, locs, roadMap, view }: {
  op: VOp; locs: Map<number, Location>; roadMap: Map<string, Road>; view: View;
}) {
  const pts = op.path.map((v) => locs.get(v)).filter(Boolean) as Location[];
  if (pts.length < 2) return null;
  const at = pointOnRoute(op.path, op.progress, locs, roadMap);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${p.x * S} ${p.y * S}`).join("");
  // remaining part of the route: from the team's position to the destination
  const rest = at
    ? `M${at.x * S} ${at.y * S}` + pts.slice(at.edge + 1).map((p) => `L${p.x * S} ${p.y * S}`).join("")
    : d;
  const blockedOnRoute = op.path.some((v, i) => {
    if (i + 1 >= op.path.length) return false;
    const r = roadMap.get(roadKey(v, op.path[i + 1]));
    return r ? view.blocked.has(r.code) : false;
  });
  const color = op.arrived ? C.onscene : blockedOnRoute || op.routeBlocked ? C.busy : C.enroute;
  return (
    <g pointerEvents="none">
      <path d={d} fill="none" stroke={color} strokeWidth={6} opacity={0.12} strokeLinecap="round" strokeLinejoin="round" />
      {!op.arrived && (
        <path d={rest} fill="none" stroke={color} strokeWidth={2.2} strokeDasharray="2 7" strokeLinecap="round"
          strokeLinejoin="round" className="rp-flow" />
      )}
    </g>
  );
}

function Legend() {
  const item = (node: ReactNode, label: string) => (
    <span className="flex items-center gap-1.5">{node}<span>{label}</span></span>
  );
  const diamond = (c: string) => <svg width="10" height="10" viewBox="-6 -6 12 12"><path d="M0 -5L5 0L0 5L-5 0Z" fill={c} /></svg>;
  const dot = (c: string) => <span className="inline-block h-2 w-2 rounded-full" style={{ background: c }} />;
  return (
    <div className="pointer-events-none absolute bottom-3 left-3 hidden gap-x-3 whitespace-nowrap rounded-md px-3 py-2 text-xs md:flex"
      style={{ background: "rgba(17,26,34,0.9)", color: C.muted, border: `1px solid ${C.line}` }}>
      {item(diamond(C.critical), "Critical")}
      {item(diamond(C.high), "High")}
      {item(diamond(C.medium), "Medium")}
      {item(diamond(C.low), "Low")}
      {item(dot(C.available), "Available")}
      {item(dot(C.enroute), "En route")}
      {item(dot(C.onscene), "On scene")}
      {item(<svg width="18" height="6"><line x1="0" y1="3" x2="18" y2="3" stroke={C.blocked} strokeWidth="2" strokeDasharray="4 3" /></svg>, "Blocked road")}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Inspector                                                           */
/* ------------------------------------------------------------------ */

function Inspector({ view, selection, locations, roads, onClose }: {
  view: View; selection: NonNullable<Selection>; locations: Location[]; roads: Road[]; onClose: () => void;
}) {
  const name = (id: number) => locations.find((l) => l.id === id)?.name ?? `#${id}`;
  let title = "", rows: [string, ReactNode][] = [];
  if (selection.kind === "location") {
    const l = locations.find((x) => x.id === selection.id);
    title = l?.name ?? "Location";
    const connected = roads.filter((r) => r.from === selection.id || r.to === selection.id);
    rows = [
      ["Type", (l?.kind ?? "").replace("_", " ")],
      ["Roads", (
        <div className="space-y-0.5">
          {connected.map((r) => {
            const other = r.from === selection.id ? r.to : r.from;
            const blocked = view.blocked.has(r.code);
            return (
              <div key={r.code} className="flex justify-between gap-3">
                <span><span className="font-mono" style={{ color: C.muted }}>{r.code}</span> {name(other)}</span>
                <span className="font-mono" style={{ color: blocked ? C.blocked : C.muted }}>{blocked ? "blocked" : `${r.distance} km`}</span>
              </div>
            );
          })}
        </div>
      )],
      ["Incidents", String(view.emergencies.filter((e) => e.loc === selection.id && e.status !== "Completed").length)],
    ];
  } else if (selection.kind === "emergency") {
    const e = view.emergencies.find((x) => x.num === selection.id);
    const op = view.ops.find((o) => o.em === selection.id);
    const team = op ? view.teams.find((t) => t.id === op.team) : undefined;
    title = e ? e.id : code(selection.id);
    rows = e ? [
      ["Location", name(e.loc)],
      ["Severity", <span style={{ color: SEVERITY_COLOR[e.severity] }}>{e.severity}</span>],
      ["Description", e.desc],
      ["Status", e.status],
      ["Assigned team", team ? team.name : "-"],
      ...(op ? [["Route", op.path.map(name).join(" → ")] as [string, ReactNode],
        ["Progress", `${op.progress.toFixed(1)} / ${op.distance} km`] as [string, ReactNode]] : []),
    ] : [["Status", "Not present at this point of the recording"]];
  } else {
    const t = view.teams.find((x) => x.id === selection.id);
    const { status, op } = teamStatus(view, selection.id);
    title = t?.name ?? "Team";
    rows = t ? [
      ["Status", <StatusBadge status={status} />],
      ["Current location", op && status !== "Assigned" ? (op.arrived ? name(op.path[op.path.length - 1]) : `between stops, ${op.progress.toFixed(1)} km travelled`) : name(t.loc)],
      ["Availability", t.available ? "Available" : "Unavailable"],
      ["Assigned emergency", op ? code(op.em) : "-"],
      ...(op ? [["Destination", name(op.path[op.path.length - 1])] as [string, ReactNode]] : []),
    ] : [["Status", "Not present at this point of the recording"]];
  }
  return (
    <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.18 }}
      className="absolute left-3 top-3 z-10 w-[300px] max-w-[calc(100%-24px)] rounded-lg p-4 text-[13px] shadow-2xl"
      style={{ background: "rgba(23,33,43,0.97)", border: `1px solid ${C.line}` }}>
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <div className="text-xs uppercase tracking-[0.14em]" style={{ color: C.muted }}>{selection.kind}</div>
          <div className="font-medium text-lg leading-tight">{title}</div>
        </div>
        <button onClick={onClose} aria-label="Close" className="rounded p-1 transition hover:bg-glass/5" style={{ color: C.muted }}><X size={15} /></button>
      </div>
      <dl className="space-y-2">
        {rows.map(([k, v]) => (
          <div key={k} className="grid grid-cols-[104px_1fr] gap-2">
            <dt style={{ color: C.muted }}>{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
      </dl>
    </motion.div>
  );
}

/* ------------------------------------------------------------------ */
/* Right panel                                                         */
/* ------------------------------------------------------------------ */

function Section({ title, icon, children, aside }: { title: string; icon: ReactNode; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="border-b px-5 py-4" style={{ borderColor: C.line }}>
      <div className="mb-3 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em]" style={{ color: C.muted }}>
        {icon}{title}<span className="ml-auto normal-case tracking-normal">{aside}</span>
      </div>
      {children}
    </section>
  );
}

function StatsPanel({ view }: { view: View }) {
  const waiting = view.emergencies.filter((e) => e.status === "Queued" || e.status === "Prioritised" || e.status === "Reported").length;
  const inProgress = view.emergencies.filter((e) => e.status === "Assigned" || e.status === "In Progress").length;
  const statuses = view.teams.map((t) => teamStatus(view, t.id).status);
  const stats: [string, number, string][] = [
    ["Waiting", waiting, C.high],
    ["In progress", inProgress, C.enroute],
    ["En route", statuses.filter((s) => s === "En Route").length, C.enroute],
    ["On scene", statuses.filter((s) => s === "On Scene").length, C.onscene],
    ["Completed", view.completed, C.available],
    ["Blocked roads", view.blocked.size, C.blocked],
  ];
  return (
    <Section title="Live status" icon={<Activity size={13} />}>
      <div className="grid grid-cols-3 gap-x-4 gap-y-4">
        {stats.map(([label, value, color]) => (
          <div key={label}>
            <motion.div key={value} initial={{ opacity: 0.4, y: -3 }} animate={{ opacity: 1, y: 0 }}
              className="font-mono text-[26px] leading-none tabular-nums" style={{ color: value ? color : C.low }}>
              {value}
            </motion.div>
            <div className="mt-1.5 text-xs" style={{ color: C.muted }}>{label}</div>
          </div>
        ))}
      </div>
    </Section>
  );
}

function PriorityPanel({ view, locations, onSelect }: { view: View; locations: Location[]; onSelect: (n: number) => void }) {
  const byNum = new Map(view.emergencies.map((e) => [e.num, e]));
  const name = (id: number) => locations.find((l) => l.id === id)?.name ?? "";
  return (
    <Section title="Priority queue" icon={<CircleDot size={13} />} aside={<span>min heap · {view.order.length}</span>}>
      {view.order.length === 0 && <p className="text-[13px]" style={{ color: C.low }}>No assessed emergencies waiting.</p>}
      <ol className="space-y-1">
        {view.order.map((n, i) => {
          const e = byNum.get(n);
          if (!e) return null;
          const top = i === 0;
          return (
            <motion.li layout key={n} onClick={() => onSelect(n)}
              className="flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 text-[13px] transition hover:bg-glass/[0.04]"
              style={top ? { background: "rgba(240,138,108,0.10)", boxShadow: `inset 2px 0 0 ${SEVERITY_COLOR[e.severity]}` } : undefined}>
              <span className="w-4 font-mono text-xs" style={{ color: C.muted }}>{i + 1}</span>
              <span className="h-2 w-2 rotate-45" style={{ background: SEVERITY_COLOR[e.severity] }} />
              <span className="font-mono">{e.id}</span>
              <span className="min-w-0 flex-1 truncate" style={{ color: C.muted }}>{name(e.loc)}</span>
              <span className="text-xs" style={{ color: SEVERITY_COLOR[e.severity] }}>{top ? "NEXT" : e.severity}</span>
            </motion.li>
          );
        })}
      </ol>
      {view.queue.length > 0 && (
        <div className="mt-3 border-t pt-3 text-xs" style={{ borderColor: C.line, color: C.muted }}>
          <span className="uppercase tracking-[0.12em] text-xs">Awaiting assessment (FIFO)</span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {view.queue.map((n, i) => {
              const e = byNum.get(n);
              return (
                <button key={n} onClick={() => onSelect(n)} className="rounded px-1.5 py-0.5 font-mono text-xs transition hover:brightness-125"
                  style={{ border: `1px solid ${C.line}`, color: e ? SEVERITY_COLOR[e.severity] : C.muted }}
                  title={i === 0 ? "Front of the queue" : undefined}>
                  {code(n)}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </Section>
  );
}

function StatusBadge({ status }: { status: TeamStatus }) {
  const color = TEAM_COLOR[status];
  return (
    <span className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium"
      style={{ color, background: `${color}1F`, border: `1px solid ${color}55` }}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />{status}
    </span>
  );
}

function UnitsPanel({ view, locations, onSelect }: { view: View; locations: Location[]; onSelect: (id: number) => void }) {
  const name = (id: number) => locations.find((l) => l.id === id)?.name ?? "";
  return (
    <Section title="Rescue units" icon={<Truck size={13} />} aside={<span>{view.teams.length}</span>}>
      <ul className="space-y-1">
        {view.teams.map((t) => {
          const { status, op } = teamStatus(view, t.id);
          const where = op ? `${status === "On Scene" ? "at" : "→"} ${name(op.path[op.path.length - 1])}` : name(t.loc);
          return (
            <li key={t.id} onClick={() => onSelect(t.id)}
              className="grid cursor-pointer grid-cols-[1fr_auto] items-center gap-x-3 rounded-md px-2.5 py-1.5 transition hover:bg-glass/[0.04]">
              <div className="min-w-0">
                <div className="truncate text-[13px]">{t.name}</div>
                <div className="truncate text-xs" style={{ color: C.muted }}>
                  {where}{op ? ` · ${code(op.em)}` : ""}
                </div>
              </div>
              <StatusBadge status={status} />
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/* ------------------------------------------------------------------ */
/* Timeline + playback                                                 */
/* ------------------------------------------------------------------ */

const TYPE_COLOR = (t: string) =>
  t === "ROAD_BLOCKED" ? C.blocked
    : t === "ROAD_REOPENED" ? C.muted
      : t === "EMERGENCY_CREATED" ? C.high
        : t === "RESCUE_COMPLETED" ? C.available
          : t === "TEAM_ARRIVED" ? C.onscene
            : t.startsWith("TEAM") || t === "ROUTE_RECALCULATED" ? C.enroute
              : t === "EMERGENCY_ASSESSED" ? C.medium : C.muted;

function Timeline({ frames, loaded, error, mode, cursor, idx, playing, speed, onSpeed, onToggle, onRestart, onSeek, onLive }: {
  frames: ReplayFrame[]; loaded: boolean; error: string | null; mode: Mode; cursor: number; idx: number; playing: boolean;
  speed: number; onSpeed: (s: (typeof SPEEDS)[number]) => void; onToggle: () => void; onRestart: () => void;
  onSeek: (i: number) => void; onLive: () => void;
}) {
  const events = useMemo(() => frames.map((f, i) => ({ f, i })).filter((x) => x.f.kind === "event"), [frames]);
  const listRef = useRef<HTMLDivElement>(null);
  const activeEvent = mode === "live" ? events.length - 1 : (() => {
    let k = -1;
    for (let j = 0; j < events.length; j++) if (events[j].i <= idx) k = j;
    return k;
  })();

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-ev="${activeEvent}"]`);
    el?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [activeEvent]);

  const n = frames.length;
  const pos = mode === "live" ? 1 : n > 1 ? cursor / (n - 1) : 0;
  const label = mode === "live" ? "Play replay" : playing ? "Pause" : idx > 0 && idx < n - 1 ? "Resume" : "Play";

  return (
    <div className="border-t" style={{ borderColor: C.line, background: P.well }}>
      <div className="flex flex-wrap items-center gap-3 px-5 pt-3">
        <button onClick={onToggle} disabled={!n}
          className="flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition hover:brightness-110 disabled:opacity-40"
          style={{ background: C.accent, color: P.night }} aria-label={label}>
          {mode === "replay" && playing ? <Pause size={14} /> : <Play size={14} />}{label}
        </button>
        <button onClick={onRestart} disabled={!n} aria-label="Restart replay"
          className="flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[13px] transition hover:bg-glass/5 disabled:opacity-40"
          style={{ border: `1px solid ${C.line}`, color: C.text }}>
          <RotateCcw size={13} /> Restart
        </button>
        <div className="flex h-8 items-center rounded-md p-0.5" style={{ border: `1px solid ${C.line}` }} role="group" aria-label="Playback speed">
          {SPEEDS.map((s) => (
            <button key={s} onClick={() => onSpeed(s)} aria-pressed={speed === s}
              className="h-full rounded px-2.5 font-mono text-xs transition"
              style={speed === s ? { background: "rgba(234,241,245,0.12)", color: C.text } : { color: C.muted }}>
              {s}x
            </button>
          ))}
        </div>
        <div className="min-w-[200px] flex-1">
          <div className="relative h-8">
            {/* event marks on the scrubber */}
            <div className="pointer-events-none absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded" style={{ background: C.line }} />
            <div className="pointer-events-none absolute left-0 top-1/2 h-[3px] -translate-y-1/2 rounded"
              style={{ width: `${pos * 100}%`, background: mode === "live" ? C.available : C.accent }} />
            {n > 1 && events.map(({ f, i }) => (
              <span key={f.seq} className="pointer-events-none absolute top-1/2 h-2.5 w-[2px] -translate-y-1/2"
                style={{ left: `${(i / (n - 1)) * 100}%`, background: TYPE_COLOR(f.type), opacity: 0.85 }} />
            ))}
            <input type="range" min={0} max={Math.max(0, n - 1)} step={1} value={mode === "live" ? Math.max(0, n - 1) : idx}
              onChange={(e) => onSeek(Number(e.target.value))} disabled={n < 2}
              aria-label="Timeline scrubber" className="rp-range absolute inset-0 w-full" />
          </div>
        </div>
        <div className="w-[150px] text-right font-mono text-xs tabular-nums" style={{ color: C.muted }}>
          {mode === "live" ? (
            <button onClick={onLive} className="inline-flex items-center gap-1" style={{ color: C.available }}><Radio size={12} /> LIVE</button>
          ) : (
            <>frame {Math.min(idx + 1, n)} / {n}</>
          )}
        </div>
      </div>

      <div ref={listRef} className="flex gap-2 overflow-x-auto px-5 pb-3 pt-2.5" style={{ scrollbarWidth: "thin" }}>
        {!loaded && <span className="py-3 text-[13px]" style={{ color: C.muted }}>Loading the recording…</span>}
        {error && <span className="py-3 text-[13px]" style={{ color: C.blocked }}>{error}</span>}
        {loaded && !events.length && !error && (
          <span className="py-3 text-[13px]" style={{ color: C.muted }}>
            No events recorded yet. Operations from the terminal menu or the frontend will appear here as they happen.
          </span>
        )}
        {events.map(({ f, i }, k) => {
          const active = k === activeEvent;
          return (
            <button key={f.seq} data-ev={k} onClick={() => onSeek(i)}
              className="group w-[248px] shrink-0 rounded-md px-3 py-2 text-left transition"
              style={{
                background: active ? "rgba(234,241,245,0.07)" : "transparent",
                border: `1px solid ${active ? C.road : C.line}`,
                opacity: mode === "replay" && i > idx ? 0.5 : 1,
              }}>
              <div className="flex items-center gap-1.5 whitespace-nowrap font-mono text-xs" style={{ color: C.muted }}>
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: TYPE_COLOR(f.type) }} />
                T+{f.tick} · {clock(f.time)}
                <span className="ml-auto rounded px-1 text-xs uppercase tracking-wider"
                  style={{ color: f.source === "TERMINAL" ? C.medium : f.source === "FRONTEND" ? C.enroute : C.muted, border: `1px solid ${C.line}` }}>
                  {f.source === "SIMULATION" ? "sim" : f.source.toLowerCase()}
                </span>
              </div>
              <div className="mt-1 flex min-w-0 items-baseline gap-1.5 text-[13px] font-medium">
                <span className="truncate">{eventLabel(f)}</span>
                {f.entity && <span className="shrink-0 whitespace-nowrap font-mono text-xs font-normal" style={{ color: C.muted }}>{f.entity}</span>}
              </div>
              <div className="mt-0.5 line-clamp-2 text-xs leading-snug" style={{ color: C.muted }}>{f.text}</div>
            </button>
          );
        })}
        {events.length > 0 && mode === "replay" && (
          <button onClick={onLive} className="flex w-[110px] shrink-0 items-center justify-center gap-1 rounded-md text-xs"
            style={{ border: `1px dashed ${C.line}`, color: C.available }}>
            Live <ChevronRight size={13} />
          </button>
        )}
      </div>
    </div>
  );
}
