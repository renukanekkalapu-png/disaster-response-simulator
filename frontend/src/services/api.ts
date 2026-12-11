// Thin REST client for the C backend. Every call goes to /api (proxied by Vite).
import type {
  AssessResponse, BFSResult, CompleteResponse, DijkstraResult, DispatchResponse, Emergency,
  GraphData, GreedyResult, HashTableData, HashTrace, HeapData, HeapItem, HeapStep, HeapTraceResponse,
  HistoryData, ListStep, LiveEventMeta, Operation, QueueData, ReplayPage, ReportResponse, Severity, SimState, Team,
} from "../types/api";

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Cannot reach the C backend on port 8080. Is drs_server running?", null);
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    throw new ApiError(res.status, `Backend returned an invalid response (${res.status}).`, null);
  }
  if (!res.ok) {
    const msg = (data as { error?: string })?.error ?? `Request failed (${res.status})`;
    throw new ApiError(res.status, msg, data);
  }
  return data as T;
}

export const api = {
  health: () => request<{ ok: boolean }>("GET", "/health"),
  state: () => request<SimState>("GET", "/state"),
  activity: () => request<{ ok: true; latest_seq: number; events: LiveEventMeta[] }>("GET", "/activity"),
  /** Disaster Replay recording (read-only). */
  replay: (after = 0, limit = 250) => request<ReplayPage>("GET", `/replay?after=${after}&limit=${limit}`),

  start: () => request<SimState>("POST", "/simulation/start"),
  pause: () => request<SimState>("POST", "/simulation/pause"),
  resume: () => request<SimState>("POST", "/simulation/resume"),
  reset: () => request<SimState>("POST", "/simulation/reset"),
  demoEvent: () => request<ReportResponse>("POST", "/simulation/demo-event"),
  dispatch: () => request<DispatchResponse>("POST", "/simulation/dispatch"),

  report: (b: { location_id: number; severity: Severity; description: string; people?: number }) =>
    request<ReportResponse>("POST", "/emergencies", b),
  getEmergency: (id: string) =>
    request<{ ok: boolean; emergency: Emergency | null; hash: HashTrace; hash_table: HashTableData }>(
      "GET", `/emergencies/${encodeURIComponent(id)}`),
  assess: (id: string) => request<AssessResponse>("POST", `/emergencies/${encodeURIComponent(id)}/assess`),
  complete: (id: string) => request<CompleteResponse>("POST", `/emergencies/${encodeURIComponent(id)}/complete`),
  setSeverity: (id: string, severity: Severity) =>
    request<HeapTraceResponse & { emergency: Emergency }>("POST", `/emergencies/${encodeURIComponent(id)}/severity`, { severity }),
  reroute: (id: string) =>
    request<{ ok: true; operation: Operation; dijkstra: DijkstraResult }>("POST", `/emergencies/${encodeURIComponent(id)}/reroute`),

  graph: () => request<{ ok: true; graph: GraphData }>("GET", "/graph"),
  blockRoad: (from: number, to: number) => request<{ ok: true; graph: GraphData }>("POST", "/roads/block", { from, to }),
  reopenRoad: (from: number, to: number) => request<{ ok: true; graph: GraphData }>("POST", "/roads/reopen", { from, to }),

  teams: () => request<{ ok: true; teams: Team[] }>("GET", "/teams"),
  addTeam: (name: string, location_id: number) => request<{ ok: true; team: Team }>("POST", "/teams", { name, location_id }),
  updateTeam: (id: number, b: { location_id?: number; availability?: "Available" | "Assigned" }) =>
    request<{ ok: true; team: Team }>("PATCH", `/teams/${id}`, b),

  queue: () => request<{ ok: true; queue: QueueData }>("GET", "/structures/queue"),
  heap: () => request<{ ok: true; heap: HeapData }>("GET", "/structures/heap"),
  heapPreviewExtract: () =>
    request<{ ok: true; extracted: string; heap_before: HeapItem[]; heap_trace: HeapStep[]; heap_after: HeapItem[] }>(
      "POST", "/structures/heap/preview-extract"),
  hashTable: () => request<{ ok: true; hash_table: HashTableData }>("GET", "/structures/hash-table"),
  history: (search?: string) =>
    request<{
      ok: true; history: HistoryData; traversal?: ListStep[];
      search?: { key: string; found: boolean; index: number; steps: ListStep[] };
    }>("GET", `/structures/history${search ? `?search=${encodeURIComponent(search)}` : ""}`),

  dijkstra: (source: number, target: number) =>
    request<{ ok: true; result: DijkstraResult }>("POST", "/algorithms/dijkstra", { source, target }),
  bfs: (source: number) => request<{ ok: true; result: BFSResult }>("POST", "/algorithms/bfs", { source }),
  greedy: (b: { emergency_id?: string; location_id?: number }) =>
    request<{ ok: true; emergency: Emergency | null; result: GreedyResult }>("POST", "/algorithms/greedy", b),
};
