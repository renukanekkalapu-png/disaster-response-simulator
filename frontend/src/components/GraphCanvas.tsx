import { motion } from "motion/react";
import type { Location, Road } from "../types/api";

export interface NodeStyle {
  fill?: string;
  stroke?: string;
  ring?: string;          // outer highlight ring colour
  label?: string;         // small value shown above the node (e.g. distance)
  dim?: boolean;
  pulse?: boolean;
}
export interface EdgeStyle {
  color?: string;
  width?: number;
  dash?: string;
  opacity?: number;
}
export interface Marker {
  key: string;
  x: number;
  y: number;
  color: string;
  label?: string;
  shape?: "diamond" | "circle";
}

const KIND_FILL: Record<string, string> = {
  rescue_centre: "#356A48",
  hospital: "#9B4A25",
  junction: "#77766F",
  town: "#3E7D7D",
};

/** Scales backend map coordinates (x 0–100, y 0–70) into the SVG viewBox. */
export function GraphCanvas({
  locations, roads, nodeStyle, edgeStyle, path, markers = [], showWeights = true, showLabels = true,
  onNodeClick, onEdgeClick, selectedNode, className = "", height = 420, compact = false,
}: {
  locations: Location[];
  roads: Road[];
  nodeStyle?: (id: number) => NodeStyle | undefined;
  edgeStyle?: (r: Road) => EdgeStyle | undefined;
  path?: number[];
  markers?: Marker[];
  showWeights?: boolean;
  showLabels?: boolean;
  onNodeClick?: (id: number) => void;
  onEdgeClick?: (r: Road) => void;
  selectedNode?: number | null;
  className?: string;
  height?: number | string;
  compact?: boolean;
}) {
  const S = 10; // scale factor
  const byId = new Map(locations.map((l) => [l.id, l]));
  const pathEdges = new Set<string>();
  if (path) for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i], b = path[i + 1];
    pathEdges.add(`${Math.min(a, b)}-${Math.max(a, b)}`);
  }
  const r = compact ? 9 : 12;

  return (
    <svg viewBox={`-60 -60 ${100 * S + 120} ${70 * S + 120}`} className={`w-full select-none ${className}`} style={{ height }}>
      {/* edges */}
      {roads.map((road) => {
        const a = byId.get(road.from), b = byId.get(road.to);
        if (!a || !b) return null;
        const key = `${Math.min(road.from, road.to)}-${Math.max(road.from, road.to)}`;
        const onPath = pathEdges.has(key);
        const blocked = road.status === "Blocked";
        const st = edgeStyle?.(road) ?? {};
        const color = st.color ?? (onPath ? "#9B4A25" : blocked ? "#9B4A25" : "#B9B2A4");
        const width = st.width ?? (onPath ? 7 : blocked ? 3 : 3.5);
        const mx = ((a.x + b.x) / 2) * S, my = ((a.y + b.y) / 2) * S;
        return (
          <g key={road.id} className={onEdgeClick ? "cursor-pointer" : ""} onClick={() => onEdgeClick?.(road)}>
            <line x1={a.x * S} y1={a.y * S} x2={b.x * S} y2={b.y * S} stroke="transparent" strokeWidth={22} />
            <motion.line initial={false} animate={{ stroke: color, strokeWidth: width, opacity: st.opacity ?? 1 }}
              x1={a.x * S} y1={a.y * S} x2={b.x * S} y2={b.y * S} strokeLinecap="round"
              strokeDasharray={st.dash ?? (blocked ? "10 9" : undefined)} />
            {blocked && (
              <g transform={`translate(${mx} ${my})`}>
                <circle r={11} fill="#fff" stroke="#9B4A25" strokeWidth={2} />
                <path d="M-5 -5 L5 5 M5 -5 L-5 5" stroke="#9B4A25" strokeWidth={2.4} strokeLinecap="round" />
              </g>
            )}
            {showWeights && !blocked && (
              <g transform={`translate(${mx} ${my})`}>
                <rect x={-14} y={-11} width={28} height={22} rx={6} fill="#fff" stroke={onPath ? "#9B4A25" : "#E5DFD4"} />
                <text textAnchor="middle" dy={5} fontSize={14} className="num" fill={onPath ? "#9B4A25" : "#77766F"} fontWeight={600}>{road.distance}</text>
              </g>
            )}
          </g>
        );
      })}

      {/* nodes */}
      {locations.map((l) => {
        const st = nodeStyle?.(l.id) ?? {};
        const fill = st.fill ?? KIND_FILL[l.kind] ?? "#3E7D7D";
        const sel = selectedNode === l.id;
        return (
          <g key={l.id} transform={`translate(${l.x * S} ${l.y * S})`} opacity={st.dim ? 0.35 : 1}
            className={onNodeClick ? "cursor-pointer" : ""} onClick={() => onNodeClick?.(l.id)}>
            {(st.ring || sel) && (
              <motion.circle initial={{ r: r }} animate={{ r: r + 9 }} fill="none" stroke={st.ring ?? "#292B28"} strokeWidth={3} opacity={0.8} />
            )}
            {st.pulse && (
              <motion.circle r={r} fill="none" stroke={st.ring ?? fill} strokeWidth={2}
                animate={{ r: [r, r + 22], opacity: [0.7, 0] }} transition={{ duration: 1.6, repeat: Infinity }} />
            )}
            {l.kind === "rescue_centre" ? (
              <motion.rect initial={false} animate={{ fill }} x={-r} y={-r} width={r * 2} height={r * 2} rx={4} stroke={st.stroke ?? "#fff"} strokeWidth={3} />
            ) : l.kind === "hospital" ? (
              <g>
                <motion.circle initial={false} animate={{ fill }} r={r} stroke={st.stroke ?? "#fff"} strokeWidth={3} />
                <path d={`M0 ${-r / 2} V${r / 2} M${-r / 2} 0 H${r / 2}`} stroke="#fff" strokeWidth={2.6} />
              </g>
            ) : (
              <motion.circle initial={false} animate={{ fill }} r={l.kind === "junction" ? r * 0.75 : r} stroke={st.stroke ?? "#fff"} strokeWidth={3} />
            )}
            {st.label !== undefined && (
              <g transform={`translate(0 ${-r - 22})`}>
                <rect x={-20} y={-12} width={40} height={22} rx={11} fill="#292B28" />
                <text textAnchor="middle" dy={4} fontSize={13} fill="#fff" className="num" fontWeight={600}>{st.label}</text>
              </g>
            )}
            {showLabels && (
              <text y={r + 22} textAnchor="middle" fontSize={compact ? 17 : 15} fill="#292B28" fontWeight={500}
                stroke="#F5F1E9" strokeWidth={5} paintOrder="stroke">
                {l.name}
              </text>
            )}
            <text y={4.5} textAnchor="middle" fontSize={11} fill="#fff" className="num" fontWeight={700} pointerEvents="none">
              {l.kind === "hospital" ? "" : l.id}
            </text>
          </g>
        );
      })}

      {/* markers (teams / emergencies) */}
      {markers.map((m) => (
        <motion.g key={m.key} initial={false} animate={{ x: m.x * S, y: m.y * S }} transition={{ type: "spring", stiffness: 60, damping: 18 }}>
          {m.shape === "circle" ? (
            <circle r={7} fill={m.color} stroke="#fff" strokeWidth={2.5} />
          ) : (
            <rect x={-7} y={-7} width={14} height={14} transform="rotate(45)" fill={m.color} stroke="#fff" strokeWidth={2.5} />
          )}
          {m.label && (
            <text x={12} y={-10} fontSize={13} fontWeight={600} fill={m.color} stroke="#F5F1E9" strokeWidth={4} paintOrder="stroke">{m.label}</text>
          )}
        </motion.g>
      ))}
    </svg>
  );
}
