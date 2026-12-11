// Disaster Replay view model.
//
// Live mode and replay mode render the same "View": either built from the live
// /api/state response or from a snapshot recorded by the C backend. Nothing
// here decides anything about the simulation: routes, progress, statuses,
// queue and heap order all come from the backend. The only computation is
// geometry - placing a marker at the recorded progress along the recorded
// Dijkstra path, using the real road lengths (the same rule as the backend's
// sim_operation_position).

import type {
  EmergencyStatus, Location, ReplayFrame, ReplaySnapshot, Road, Severity, SimState,
} from "../types/api";

export interface VEmergency {
  num: number;
  id: string;
  loc: number;
  severity: Severity;
  status: EmergencyStatus;
  desc: string;
}
export interface VTeam {
  id: number;
  name: string;
  loc: number;
  available: boolean;
}
export interface VOp {
  em: number;
  team: number;
  path: number[];
  distance: number;
  progress: number;
  arrived: boolean;
  routeBlocked: boolean;
}
export interface View {
  tick: number;
  status: "idle" | "running" | "paused";
  emergencies: VEmergency[];
  teams: VTeam[];
  ops: VOp[];
  blocked: Set<string>;
  queue: number[];
  order: number[];
  completed: number;
}

export type TeamStatus = "Available" | "Assigned" | "En Route" | "On Scene" | "Unavailable";

const num = (code: string) => Number(code.replace(/^EM-/, ""));
export const code = (n: number) => `EM-${n}`;

export function viewFromState(s: SimState): View {
  return {
    tick: s.simulation.tick,
    status: s.simulation.status,
    emergencies: s.emergencies.map((e) => ({
      num: e.number, id: e.id, loc: e.location_id, severity: e.severity, status: e.status, desc: e.description,
    })),
    teams: s.teams.map((t) => ({ id: t.id, name: t.name, loc: t.location_id, available: t.availability === "Available" })),
    ops: s.operations.map((o) => ({
      em: num(o.emergency_id), team: o.team_id, path: o.route, distance: o.distance, progress: o.progress,
      arrived: o.arrived, routeBlocked: o.route_blocked,
    })),
    blocked: new Set(s.roads.filter((r) => r.status === "Blocked").map((r) => r.code)),
    queue: s.queue.map(num),
    order: (s.heap_order ?? []).map(num),
    completed: s.history_size,
  };
}

export function viewFromSnapshot(snap: ReplaySnapshot): View {
  return {
    tick: snap.tick,
    status: snap.status,
    emergencies: snap.emergencies.map(([n, loc, severity, status, desc]) => ({
      num: n, id: code(n), loc, severity, status, desc,
    })),
    teams: snap.teams.map(([id, name, loc, av]) => ({ id, name, loc, available: av === 1 })),
    ops: snap.ops.map(([em, team, path, distance, progress, arrived, rb]) => ({
      em, team, path, distance, progress, arrived: arrived === 1, routeBlocked: rb === 1,
    })),
    blocked: new Set(snap.blocked),
    queue: snap.queue,
    order: snap.order ?? [],
    completed: snap.completed,
  };
}

/** Recorded progress between two consecutive frames (movement replay). */
export function interpolateView(a: View, b: View | undefined, f: number): View {
  if (!b || f <= 0) return a;
  const next = new Map(b.ops.map((o) => [`${o.em}:${o.team}`, o]));
  return {
    ...a,
    ops: a.ops.map((o) => {
      const n = next.get(`${o.em}:${o.team}`);
      if (!n || n.path.join(",") !== o.path.join(",") || n.progress < o.progress) return o;
      return { ...o, progress: o.progress + (n.progress - o.progress) * f };
    }),
  };
}

export function teamStatus(v: View, teamId: number): { status: TeamStatus; op?: VOp } {
  const op = v.ops.find((o) => o.team === teamId);
  const team = v.teams.find((t) => t.id === teamId);
  if (op) {
    if (op.arrived) return { status: "On Scene", op };
    const e = v.emergencies.find((x) => x.num === op.em);
    return { status: e?.status === "Assigned" ? "Assigned" : "En Route", op };
  }
  return { status: team && !team.available ? "Unavailable" : "Available" };
}

export const roadKey = (a: number, b: number) => `${Math.min(a, b)}-${Math.max(a, b)}`;

/** Point at `progress` km along `path`, measured with the real road lengths. */
export function pointOnRoute(
  path: number[], progress: number, locs: Map<number, Location>, roads: Map<string, Road>,
): { x: number; y: number; edge: number } | null {
  if (!path.length) return null;
  const first = locs.get(path[0]);
  if (!first) return null;
  if (path.length === 1 || progress <= 0) return { x: first.x, y: first.y, edge: 0 };
  let left = progress;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = locs.get(path[i]), b = locs.get(path[i + 1]);
    const len = roads.get(roadKey(path[i], path[i + 1]))?.distance ?? 1;
    if (!a || !b) return null;
    if (left <= len) {
      const f = len > 0 ? left / len : 1;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, edge: i };
    }
    left -= len;
  }
  const last = locs.get(path[path.length - 1])!;
  return { x: last.x, y: last.y, edge: path.length - 2 };
}

export const EVENT_LABEL: Record<string, string> = {
  EMERGENCY_CREATED: "Emergency reported",
  EMERGENCY_ASSESSED: "Added to priority queue",
  PRIORITY_UPDATED: "Priority updated",
  TEAM_ASSIGNED: "Team assigned · route calculated",
  ROUTE_RECALCULATED: "Route recalculated",
  ROAD_BLOCKED: "Road blocked",
  ROAD_REOPENED: "Road reopened",
  TEAM_EN_ROUTE: "Team en route",
  TEAM_ARRIVED: "Team reached destination",
  RESCUE_COMPLETED: "Rescue completed",
  TEAM_ADDED: "Team added",
  TEAM_UPDATED: "Team updated",
  SIMULATION_STARTED: "Simulation started",
  SIMULATION_PAUSED: "Simulation paused",
  SIMULATION_RESUMED: "Simulation resumed",
  SIMULATION_RESET: "Simulation reset",
  SIMULATION_PROGRESS: "Simulation progress",
  TEAM_MOVED: "Team moved",
};

export const eventLabel = (f: ReplayFrame) => EVENT_LABEL[f.type] ?? f.type.replace(/_/g, " ").toLowerCase();

/** Dark-map palette derived from the project palette (raised in lightness for contrast on charcoal). */
export const C = {
  bg: "#1B1C1A",
  panel: "#232421",
  line: "#3A3B37",
  road: "#5E5D56",
  text: "#F5F1E9",
  muted: "#9C9A92",
  critical: "#D2503A",
  high: "#D98230",
  medium: "#C6AF21",
  low: "#8D8B83",
  available: "#4E9A68",
  enroute: "#6F9CC4",
  onscene: "#4FA3A3",
  blocked: "#D2503A",
  chestnut: "#9B4A25",
  copper: "#B56928",
};

export const SEVERITY_COLOR: Record<Severity, string> = {
  Critical: C.critical, High: C.high, Medium: C.medium, Low: C.low,
};
export const TEAM_COLOR: Record<TeamStatus, string> = {
  Available: C.available, Assigned: C.copper, "En Route": C.enroute, "On Scene": C.onscene, Unavailable: C.muted,
};
