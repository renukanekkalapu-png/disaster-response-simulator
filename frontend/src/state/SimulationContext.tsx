import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError } from "../services/api";
import type {
  AssessResponse, BFSResult, CompleteResponse, DijkstraResult, DispatchResponse, Emergency, GreedyResult, HashTrace,
  HeapItem, HeapStep, LiveEvent, LiveEventMeta, ReportResponse, Severity, SimState,
} from "../types/api";

export interface Toast {
  id: number;
  tone: "success" | "error" | "info" | "warning";
  title: string;
  detail?: string;
}

/** The most recent traces returned by mutating backend calls, reused by the DSA Laboratory. */
export interface LastTraces {
  report?: ReportResponse;
  assess?: AssessResponse;
  dispatch?: DispatchResponse;
  dispatchFailure?: { error: string; greedy: GreedyResult };
  complete?: CompleteResponse;
  heapUpdate?: { emergency_id: string; heap_before: HeapItem[]; heap_trace: HeapStep[]; heap_after: HeapItem[] };
  reroute?: DijkstraResult;
}

/**
 * Algorithm results pushed by live events that the Lab tabs adopt automatically
 * (e.g. "dijkstra ..." typed in the terminal). seq identifies the event.
 */
export interface LiveResults {
  dijkstra?: { seq: number; result: DijkstraResult; label: string };
  bfs?: { seq: number; result: BFSResult; label: string };
  greedy?: { seq: number; result: GreedyResult; label: string };
  hashSearch?: { seq: number; key: string; hash: HashTrace; label: string };
}

export type SyncStatus = "connecting" | "live" | "offline";

export interface SyncInfo {
  status: SyncStatus;
  lastEventAt: number | null;
  lastEvent: LiveEventMeta | null;
  lastSeq: number;
}

/** Applies one event's payload (the exact C response) to the trace slots the Lab already uses. */
function tracesFromEvent(ev: LiveEvent, prev: LastTraces): LastTraces | null {
  const p = ev.payload as Record<string, unknown> | null;
  if (ev.type === "SIMULATION_RESET" && ev.ok) return {};
  if (!p) return null;
  switch (ev.type) {
    case "EMERGENCY_CREATED": return ev.ok ? { ...prev, report: p as unknown as ReportResponse } : null;
    case "EMERGENCY_ASSESSED": return ev.ok ? { ...prev, assess: p as unknown as AssessResponse } : null;
    case "TEAM_ASSIGNED": return ev.ok ? { ...prev, dispatch: p as unknown as DispatchResponse, dispatchFailure: undefined } : null;
    case "DISPATCH_FAILED":
      return "greedy" in p ? { ...prev, dispatchFailure: { error: String(p.error ?? ev.message), greedy: p.greedy as GreedyResult } } : null;
    case "RESCUE_COMPLETED": return ev.ok ? { ...prev, complete: p as unknown as CompleteResponse } : null;
    case "PRIORITY_UPDATED": {
      if (!ev.ok) return null;
      const r = p as { emergency: Emergency; heap_before: HeapItem[]; heap_trace: HeapStep[]; heap?: { items: HeapItem[] } };
      return { ...prev, heapUpdate: { emergency_id: r.emergency.id, heap_before: r.heap_before, heap_trace: r.heap_trace, heap_after: r.heap?.items ?? [] } };
    }
    case "ROUTE_RECALCULATED": return ev.ok ? { ...prev, reroute: (p as { dijkstra: DijkstraResult }).dijkstra } : null;
    default: return null;
  }
}

function liveFromEvent(ev: LiveEvent, prev: LiveResults): LiveResults | null {
  const p = ev.payload as Record<string, unknown> | null;
  if (!p || !ev.ok) return null;
  const origin = ev.source === "TERMINAL" ? "terminal" : "frontend";
  switch (ev.type) {
    case "ROUTE_CALCULATED": {
      const r = p.result as DijkstraResult;
      return { ...prev, dijkstra: { seq: ev.seq, result: r, label: `Run from the ${origin}` } };
    }
    case "BFS_COMPLETED": return { ...prev, bfs: { seq: ev.seq, result: p.result as BFSResult, label: `Run from the ${origin}` } };
    case "GREEDY_EVALUATED": {
      const em = p.emergency as Emergency | null;
      return { ...prev, greedy: { seq: ev.seq, result: p.result as GreedyResult, label: `Dry run${em ? ` for ${em.id}` : ""} from the ${origin}` } };
    }
    case "TEAM_ASSIGNED": {
      const d = p as unknown as DispatchResponse;
      return {
        ...prev,
        dijkstra: { seq: ev.seq, result: d.dijkstra, label: `Route for ${d.emergency.id} (${origin} dispatch)` },
        greedy: { seq: ev.seq, result: d.greedy, label: `Actual dispatch of ${d.emergency.id} (${origin})` },
      };
    }
    case "ROUTE_RECALCULATED": {
      const d = p as { dijkstra: DijkstraResult };
      return { ...prev, dijkstra: { seq: ev.seq, result: d.dijkstra, label: `Reroute (${origin})` } };
    }
    case "HASH_SEARCH": {
      const h = p as { hash?: HashTrace & { key: string } };
      if (!h.hash) return null;
      return { ...prev, hashSearch: { seq: ev.seq, key: h.hash.key, hash: h.hash, label: `Search ${h.hash.key} (${origin})` } };
    }
    default: return null;
  }
}

interface Ctx {
  state: SimState | null;
  connected: boolean;
  error: string | null;
  traces: LastTraces;
  live: LiveResults;
  sync: SyncInfo;
  activity: LiveEventMeta[];
  toasts: Toast[];
  dismissToast: (id: number) => void;
  notify: (t: Omit<Toast, "id">) => void;
  refresh: () => Promise<void>;
  reportOpen: boolean;
  setReportOpen: (v: boolean) => void;
  selectedEmergency: string | null;
  setSelectedEmergency: (id: string | null) => void;
  busy: boolean;
  actions: {
    start: () => Promise<void>;
    pause: () => Promise<void>;
    resume: () => Promise<void>;
    reset: () => Promise<void>;
    demoEvent: () => Promise<void>;
    report: (b: { location_id: number; severity: Severity; description: string; people?: number }) => Promise<ReportResponse | null>;
    assess: (id: string) => Promise<AssessResponse | null>;
    dispatch: () => Promise<DispatchResponse | null>;
    complete: (id: string) => Promise<CompleteResponse | null>;
    setSeverity: (id: string, s: Severity) => Promise<void>;
    reroute: (id: string) => Promise<void>;
    setRoad: (from: number, to: number, blocked: boolean) => Promise<boolean>;
    addTeam: (name: string, location: number) => Promise<boolean>;
    updateTeam: (id: number, b: { location_id?: number; availability?: "Available" | "Assigned" }) => Promise<boolean>;
  };
}

const SimulationContext = createContext<Ctx | null>(null);

export function SimulationProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SimState | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [traces, setTraces] = useState<LastTraces>({});
  const [live, setLive] = useState<LiveResults>({});
  const [sync, setSync] = useState<SyncInfo>({ status: "connecting", lastEventAt: null, lastEvent: null, lastSeq: 0 });
  const [activity, setActivity] = useState<LiveEventMeta[]>([]);
  const lastSeq = useRef(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [reportOpen, setReportOpen] = useState(false);
  const [selectedEmergency, setSelectedEmergency] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toastId = useRef(0);

  const notify = useCallback((t: Omit<Toast, "id">) => {
    const id = ++toastId.current;
    setToasts((prev) => [...prev.slice(-3), { ...t, id }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), t.tone === "error" ? 6500 : 4000);
  }, []);
  const dismissToast = useCallback((id: number) => setToasts((p) => p.filter((t) => t.id !== id)), []);

  // Single-flight state refresh: an action's own response and its live event (or a
  // burst of events) both ask for a refresh; overlapping requests are merged into the
  // one in flight plus at most one trailing fetch, so the last fetch always starts
  // after the latest change and no redundant /api/state requests pile up.
  const inflight = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const refresh = useCallback((): Promise<void> => {
    if (inflight.current) {
      again.current = true;
      return inflight.current;
    }
    const p = (async () => {
      do {
        again.current = false;
        try {
          const s = await api.state();
          setState(s);
          setConnected(true);
          setError(null);
        } catch (e) {
          setConnected(false);
          setError(e instanceof Error ? e.message : String(e));
        }
      } while (again.current);
    })().finally(() => { inflight.current = null; });
    inflight.current = p;
    return p;
  }, []);

  // Polling stays as a fallback and drives team movement while the simulation runs;
  // every operation (terminal or frontend) additionally arrives instantly as a live event.
  const running = state?.simulation.status === "running";
  const liveOk = sync.status === "live";
  useEffect(() => {
    refresh();
    const t = window.setInterval(refresh, running || !liveOk ? 1000 : 4000);
    return () => window.clearInterval(t);
  }, [refresh, running, liveOk]);

  const loadActivity = useCallback(async () => {
    try {
      const r = await api.activity();
      setActivity((prev) => {
        const bySeq = new Map<number, LiveEventMeta>();
        for (const e of [...prev, ...r.events]) bySeq.set(e.seq, e);
        return [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-40);
      });
    } catch { /* offline banner covers it */ }
  }, []);

  // Live event subscription (Server-Sent Events from the C server).
  useEffect(() => {
    let es: EventSource | null = null;
    let retry: number | undefined;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      setSync((s) => ({ ...s, status: "connecting" }));
      es = new EventSource("/api/events");
      es.addEventListener("hello", (msg) => {
        const h = JSON.parse((msg as MessageEvent).data) as { latest_seq: number };
        // Server restarted (sequence went backwards): accept the new numbering.
        if (h.latest_seq < lastSeq.current) lastSeq.current = h.latest_seq;
        setSync((s) => ({ ...s, status: "live", lastSeq: lastSeq.current }));
        refresh();            // reconnect => fetch the latest complete state
        loadActivity();
      });
      es.addEventListener("resync", () => { refresh(); loadActivity(); });
      es.addEventListener("drs", (msg) => {
        const ev = JSON.parse((msg as MessageEvent).data) as LiveEvent;
        if (ev.seq <= lastSeq.current) return;   // duplicate (e.g. replay after reconnect)
        lastSeq.current = ev.seq;
        const { payload: _payload, ...meta } = ev;
        void _payload;
        setSync({ status: "live", lastEventAt: Date.now(), lastEvent: meta, lastSeq: ev.seq });
        setActivity((prev) => [...prev, meta].slice(-40));
        setTraces((prev) => tracesFromEvent(ev, prev) ?? prev);
        setLive((prev) => liveFromEvent(ev, prev) ?? prev);
        if (ev.type === "SIMULATION_RESET" && ev.ok) { setLive({}); setSelectedEmergency(null); }
        if (ev.source === "TERMINAL") {
          notify({
            tone: ev.ok ? (ev.type === "ROAD_BLOCKED" ? "warning" : "info") : "error",
            title: `Terminal · ${ev.operation}`,
            detail: ev.message,
          });
        }
        refresh();
      });
      es.onerror = () => {
        setSync((s) => ({ ...s, status: "offline" }));
        if (es && es.readyState === EventSource.CLOSED) {
          es.close();
          retry = window.setTimeout(connect, 2000);
        }
      };
    };
    connect();
    return () => {
      disposed = true;
      window.clearTimeout(retry);
      es?.close();
    };
  }, [refresh, loadActivity, notify]);

  /** Runs a backend call, shows a toast on failure, refreshes state afterwards. */
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, success?: (r: T) => string | null): Promise<T | null> => {
      setBusy(true);
      try {
        const r = await fn();
        const msg = success?.(r);
        if (msg) notify({ tone: "success", title: msg });
        return r;
      } catch (e) {
        notify({ tone: "error", title: "Action failed", detail: e instanceof Error ? e.message : String(e) });
        return null;
      } finally {
        setBusy(false);
        refresh();
      }
    },
    [notify, refresh],
  );

  const actions = useMemo<Ctx["actions"]>(() => ({
    start: async () => { await run(api.start, () => "Simulation started"); },
    pause: async () => { await run(api.pause, () => "Simulation paused"); },
    resume: async () => { await run(api.resume, () => "Simulation resumed"); },
    reset: async () => {
      const r = await run(api.reset, () => "Scenario restored to its original state");
      if (r) { setTraces({}); setSelectedEmergency(null); }
    },
    demoEvent: async () => {
      const r = await run(api.demoEvent, (x) => `${x.emergency.id} reported at ${x.emergency.location}`);
      if (r) setTraces((t) => ({ ...t, report: r }));
    },
    report: async (b) => {
      const r = await run(() => api.report(b), (x) => `${x.emergency.id} entered the incoming queue`);
      if (r) setTraces((t) => ({ ...t, report: r }));
      return r;
    },
    assess: async (id) => {
      const r = await run(() => api.assess(id), (x) => `${x.emergency.id} prioritised (score ${x.emergency.priority})`);
      if (r) setTraces((t) => ({ ...t, assess: r }));
      return r;
    },
    dispatch: async () => {
      setBusy(true);
      try {
        const r = await api.dispatch();
        setTraces((t) => ({ ...t, dispatch: r, dispatchFailure: undefined }));
        setSelectedEmergency(r.emergency.id);
        notify({ tone: "success", title: `${r.team.name} dispatched to ${r.emergency.id}`, detail: `${r.dijkstra.total_distance} km via ${r.dijkstra.path_names.join(" → ")}` });
        return r;
      } catch (e) {
        if (e instanceof ApiError && e.body && typeof e.body === "object" && "greedy" in e.body) {
          const b = e.body as { error: string; greedy: GreedyResult };
          setTraces((t) => ({ ...t, dispatchFailure: { error: b.error, greedy: b.greedy } }));
        }
        notify({ tone: "error", title: "Dispatch failed", detail: e instanceof Error ? e.message : String(e) });
        return null;
      } finally {
        setBusy(false);
        refresh();
      }
    },
    complete: async (id) => {
      const r = await run(() => api.complete(id), (x) => `${x.emergency.id} completed — added to history`);
      if (r) setTraces((t) => ({ ...t, complete: r }));
      return r;
    },
    setSeverity: async (id, s) => {
      const r = await run(() => api.setSeverity(id, s), () => `${id} severity set to ${s}`);
      if (r) setTraces((t) => ({ ...t, heapUpdate: { emergency_id: id, heap_before: r.heap_before, heap_trace: r.heap_trace, heap_after: r.heap?.items ?? [] } }));
    },
    reroute: async (id) => {
      const r = await run(() => api.reroute(id), (x) => `Route recalculated: ${x.dijkstra.total_distance} km`);
      if (r) setTraces((t) => ({ ...t, reroute: r.dijkstra }));
    },
    setRoad: async (from, to, blocked) => {
      const r = await run(() => (blocked ? api.blockRoad(from, to) : api.reopenRoad(from, to)),
        () => (blocked ? "Road blocked — graph updated" : "Road reopened — graph updated"));
      return !!r;
    },
    addTeam: async (name, loc) => !!(await run(() => api.addTeam(name, loc), (x) => `${x.team.name} added`)),
    updateTeam: async (id, b) => !!(await run(() => api.updateTeam(id, b), (x) => `${x.team.name} updated`)),
  }), [run, notify, refresh]);

  const value: Ctx = {
    state, connected, error, traces, live, sync, activity, toasts, dismissToast, notify, refresh, reportOpen, setReportOpen,
    selectedEmergency, setSelectedEmergency, busy, actions,
  };
  return <SimulationContext.Provider value={value}>{children}</SimulationContext.Provider>;
}

export function useSim() {
  const c = useContext(SimulationContext);
  if (!c) throw new Error("useSim must be used inside SimulationProvider");
  return c;
}
