// Types mirroring the JSON produced by backend/src/api.c

export type Severity = "Critical" | "High" | "Medium" | "Low";
export type EmergencyStatus = "Reported" | "Queued" | "Prioritised" | "Assigned" | "In Progress" | "Completed";
export type LocationKind = "town" | "rescue_centre" | "hospital" | "junction";

export interface Location {
  id: number;
  name: string;
  x: number;
  y: number;
  kind: LocationKind;
  degree: number;
}

export interface Road {
  id: string;
  /** Stable road code shared with the terminal CLI (R01, R02, ...). */
  code: string;
  from: number;
  to: number;
  distance: number;
  status: "Open" | "Blocked";
}

export interface Emergency {
  id: string;
  number: number;
  location_id: number;
  location: string;
  severity: Severity;
  priority: number;
  description: string;
  status: EmergencyStatus;
  people: number;
  seq: number;
  team: string | null;
}

export interface Team {
  id: number;
  name: string;
  location_id: number;
  location: string;
  availability: "Available" | "Assigned";
  assignment: string | null;
}

export interface Operation {
  emergency_id: string;
  team_id: number;
  team: string | null;
  route: number[];
  route_names: string[];
  distance: number;
  progress: number;
  arrived: boolean;
  route_blocked: boolean;
  position: { x: number; y: number };
  last_vertex: number;
  status: EmergencyStatus;
}

export interface SimEvent {
  id: number;
  tick: number;
  level: "info" | "success" | "warning" | "critical";
  text: string;
}

export interface Metrics {
  total_emergencies: number;
  critical_emergencies: number;
  pending_emergencies: number;
  active_operations: number;
  available_teams: number;
  total_teams: number;
  completed_rescues: number;
}

export interface SimState {
  ok: true;
  simulation: { status: "idle" | "running" | "paused"; tick: number };
  /** Sequence number of the latest live event when this snapshot was taken. */
  event_seq: number;
  metrics: Metrics;
  locations: Location[];
  roads: Road[];
  teams: Team[];
  emergencies: Emergency[];
  operations: Operation[];
  queue: string[];
  heap: string[];
  /** Heap extraction order (highest priority first), computed in C on a copy of the heap. */
  heap_order: string[];
  history_size: number;
  events: SimEvent[];
}

/* ---------- structures ---------- */

export interface AdjacencyRow {
  vertex: number;
  name: string;
  edges: { to: number; weight: number; blocked: boolean }[];
}

export interface GraphData {
  vertex_count: number;
  edge_count: number;
  locations: Location[];
  roads: Road[];
  adjacency: AdjacencyRow[];
}

export interface HeapItem {
  index: number;
  emergency_id: string;
  number: number;
  priority: number;
  key: number;
  seq: number;
  severity: Severity;
  location: string | null;
  parent: number;
  left: number;
  right: number;
}

export interface HeapData {
  size: number;
  capacity: number;
  items: HeapItem[];
}

export type HeapStep =
  | { type: "append"; index: number; emergency_id: string }
  | { type: "compare"; i: number; j: number; less: boolean }
  | { type: "swap"; i: number; j: number }
  | { type: "remove_root"; emergency_id: string }
  | { type: "move_last"; from: number; to: number }
  | { type: "update"; index: number; old_key: number; new_key: number }
  | { type: "settled"; index: number };

export interface QueueData {
  size: number;
  front: string | null;
  rear: string | null;
  items: Emergency[];
}

export interface QueueStep {
  type: "enqueue" | "dequeue";
  emergency_id: string;
  size: number;
}

export interface HashBucket {
  index: number;
  chain: { key: string; severity: Severity; status: EmergencyStatus }[];
}

export interface HashTableData {
  bucket_count: number;
  multiplier: number;
  size: number;
  buckets: HashBucket[];
  used_buckets: number;
  collisions: number;
  load_factor: number;
}

export type HashStep =
  | { type: "char"; index: number; char: string; code: number; before: number; after: number }
  | { type: "bucket"; bucket: number; chain_length: number }
  | { type: "compare"; bucket: number; position: number; match: boolean }
  | { type: "collision"; bucket: number; chain_length: number }
  | { type: "inserted"; bucket: number; position: number }
  | { type: "found"; bucket: number; position: number }
  | { type: "not_found"; bucket: number };

export interface HashTrace {
  key: string;
  bucket: number;
  steps: HashStep[];
}

export interface HistoryNode {
  index: number;
  emergency_id: string;
  team: string;
  route: string;
  status: string;
  next: number | null;
}

export interface HistoryData {
  size: number;
  head: number | null;
  nodes: HistoryNode[];
}

export interface ListStep {
  type: "visit" | "match" | "link" | "not_found" | "unlink";
  index: number;
}

/* ---------- algorithms ---------- */

export type DijkstraStep =
  | { type: "init"; source: number; target: number }
  | { type: "visit"; vertex: number; distance: number }
  | { type: "relax"; from: number; to: number; weight: number; old: number | null; new: number }
  | { type: "no_improve"; from: number; to: number; weight: number; current: number; candidate: number }
  | { type: "skip_blocked"; from: number; to: number; weight: number }
  | { type: "skip_visited"; from: number; to: number }
  | { type: "target_reached"; vertex: number; distance: number }
  | { type: "unreachable"; vertex: number };

export interface DijkstraResult {
  source: number;
  target: number;
  reachable: boolean;
  total_distance: number | null;
  path: number[];
  path_names: string[];
  visit_order: number[];
  distances: (number | null)[];
  predecessors: number[];
  steps: DijkstraStep[];
  truncated: boolean;
}

export type BFSStep =
  | { type: "enqueue"; vertex: number; from: number; level: number }
  | { type: "dequeue"; vertex: number; level: number }
  | { type: "skip_blocked"; from: number; to: number }
  | { type: "skip_visited"; from: number; to: number };

export interface BFSResult {
  source: number;
  order: number[];
  order_names: string[];
  levels: number[];
  parents: number[];
  unreachable: number[];
  reachable_count: number;
  steps: BFSStep[];
}

export interface GreedyCandidate {
  team_id: number;
  team: string;
  location_id: number;
  location: string;
  available: boolean;
  reachable: boolean;
  distance: number | null;
  path: number[];
  path_names: string[];
  selected: boolean;
  reason: string;
}

export interface GreedyResult {
  target: number;
  target_name: string;
  candidates: GreedyCandidate[];
  selected_index: number;
  tie_count: number;
  explanation: string;
}

/* ---------- mutation responses ---------- */

export interface ReportResponse {
  ok: true;
  emergency: Emergency;
  hash: HashTrace;
  queue_trace: QueueStep[];
  queue: QueueData;
  hash_table: HashTableData;
}

export interface AssessResponse {
  ok: true;
  emergency: Emergency;
  queue_trace: QueueStep[];
  heap_before: HeapItem[];
  heap_trace: HeapStep[];
  heap: HeapData;
  queue: QueueData;
}

export interface DispatchResponse {
  ok: true;
  emergency: Emergency;
  team: Team;
  operation: Operation;
  greedy: GreedyResult;
  dijkstra: DijkstraResult;
  heap_before: HeapItem[];
  heap_trace: HeapStep[];
  heap: HeapData;
}

export interface CompleteResponse {
  ok: true;
  emergency: Emergency;
  list_trace: ListStep[];
  history: HistoryData;
  teams: Team[];
}

export interface HeapTraceResponse {
  ok: true;
  heap_before: HeapItem[];
  heap_trace: HeapStep[];
  heap?: HeapData;
  heap_after?: HeapItem[];
  extracted?: string;
  emergency?: Emergency;
}

/** Interface that triggered an operation. SIMULATION = automatic tick. */
export type EventOrigin = "TERMINAL" | "FRONTEND" | "SIMULATION";

/** One live event from GET /api/events (Server-Sent Events) or GET /api/activity. */
export interface LiveEventMeta {
  seq: number;
  type: string;
  operation: string;
  source: EventOrigin;
  entity: string | null;
  ok: boolean;
  status: number;
  message: string;
  timestamp: number;
}

export interface LiveEvent extends LiveEventMeta {
  /** The exact JSON response of the C operation (traces included), or null. */
  payload: unknown;
}

/* ---------------- Disaster Replay ---------------- */

/** Compact snapshot recorded by the C backend (replay.c) after each state change / moving tick. */
export interface ReplaySnapshot {
  tick: number;
  status: "idle" | "running" | "paused";
  /** [id, name, location_id, available(0|1)] */
  teams: [number, string, number, number][];
  /** [number, location_id, severity, status, description] */
  emergencies: [number, number, Severity, EmergencyStatus, string][];
  /** [emergency number, team id, path, distance, progress, arrived(0|1), route_blocked(0|1)] */
  ops: [number, number, number[], number, number, number, number][];
  /** Road codes that are blocked. */
  blocked: string[];
  queue: number[];
  heap: number[];
  /** Heap extraction order, highest priority first. */
  order: number[];
  completed: number;
}

export interface ReplayFrame {
  seq: number;
  tick: number;
  /** Wall-clock time of recording, ms since epoch. */
  time: number;
  kind: "event" | "tick";
  type: string;
  source: string;
  entity: string;
  text: string;
  snapshot: ReplaySnapshot;
}

export interface ReplayPage {
  ok: true;
  oldest: number;
  latest: number;
  count: number;
  frames: ReplayFrame[];
}
