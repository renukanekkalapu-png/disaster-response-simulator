import { useMemo } from "react";
import DisasterMap3D from "../map/DisasterMap3D";
import type { Emergency, Location, Operation, Road, Team } from "../types/api";
import { C, code, pointOnRoute, roadKey, TEAM_COLOR, teamStatus, type View } from "./model";

export type ReplaySelection = { kind: "location" | "emergency" | "team"; id: number } | null;

const SEVERITY_RANK = { Critical: 4, High: 3, Medium: 2, Low: 1 } as const;

/** Shows a live or recorded View on the 3D terrain, by describing it in the map's own terms. */
export default function ReplayMap3D({ view, locations, roads, selection, onSelect }: {
  view: View; locations: Location[]; roads: Road[]; selection: ReplaySelection; onSelect: (s: ReplaySelection) => void;
}) {
  const locs = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const roadMap = useMemo(() => new Map(roads.map((r) => [roadKey(r.from, r.to), r])), [roads]);
  const name = (id: number) => locs.get(id)?.name ?? "";
  const teamName = (id: number) => view.teams.find((t) => t.id === id)?.name ?? null;

  // roads as they were at this moment, not as they are now
  const roadsThen = roads.map((r): Road => ({ ...r, status: view.blocked.has(r.code) ? "Blocked" : "Open" }));

  const emergencies = view.emergencies.map((e, seq): Emergency => ({
    id: e.id, number: e.num, location_id: e.loc, location: name(e.loc), severity: e.severity, priority: SEVERITY_RANK[e.severity],
    description: e.desc, status: e.status, people: 0, seq, team: null,
  }));

  const operations = view.ops.flatMap((o): Operation[] => {
    const at = pointOnRoute(o.path, o.progress, locs, roadMap);
    return at ? [{
      emergency_id: code(o.em), team_id: o.team, team: teamName(o.team), route: o.path, route_names: o.path.map(name),
      distance: o.distance, progress: o.progress, arrived: o.arrived, route_blocked: o.routeBlocked,
      position: { x: at.x, y: at.y }, last_vertex: o.path[at.edge], status: "In Progress",
    }] : [];
  });

  const teams = view.teams.map((t): Team => ({
    id: t.id, name: t.name, location_id: t.loc, location: name(t.loc), availability: t.available ? "Available" : "Assigned", assignment: null,
  }));

  return (
    <DisasterMap3D locations={locations} roads={roadsThen} teams={teams} emergencies={emergencies} operations={operations}
      routes={view.ops.filter((o) => !o.arrived).map((o) => ({ path: o.path, color: o.routeBlocked ? C.busy : C.enroute }))}
      teamColor={(id) => TEAM_COLOR[teamStatus(view, id).status]}
      selection={selection?.kind === "location" ? { type: "location", id: selection.id } : null}
      onSelect={(s) => { if (!s) onSelect(null); else if (s.type === "location") onSelect({ kind: "location", id: s.id }); }}
      selectedEmergency={selection?.kind === "emergency" ? code(selection.id) : null}
      onSelectEmergency={(id) => onSelect({ kind: "emergency", id: Number(id.replace("EM-", "")) })}
      onSelectTeam={(id) => onSelect({ kind: "team", id })} />
  );
}
