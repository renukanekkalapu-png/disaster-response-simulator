import { motion } from "motion/react";
import { useLayoutEffect, useRef, useState } from "react";
import { P } from "../styles/palette";
import { KIND_COLOR } from "./ui";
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
  x: number;              // map coordinates
  y: number;
  dx?: number;            // pixel offset, so markers sit beside a node and never on its name
  dy?: number;
  color: string;
  label?: string;
  shape?: "diamond" | "circle";
}

/**
 * How far a search has spread. Roads are lit outwards from every finalised place up to `reach`, in the same
 * units as road distances, so the light shows exactly what the algorithm has covered.
 */
export interface Wave {
  from: number;                  // start location
  to: number;                    // location finalised by the latest step
  reach: number;                 // distance covered so far
  dist: Map<number, number>;     // finalised locations and their distance
}

const FONT = 13;            // place names, in real pixels
const R = 11;               // node radius, in real pixels
const PAD = { x: 76, top: 44, bottom: 36 };
/** Places tried for a road badge: [fraction along the road, vertical offset]. */
const BADGE_SPOTS: [number, number][] = [[0.5, 0], [0.42, 0], [0.58, 0], [0.35, 0], [0.65, 0], [0.5, -20], [0.5, 20]];
const MAX_STRETCH = 1.7;    // horizontal stretch allowed so the graph fills wide panels

/** Tracks the rendered size, so the graph is drawn 1:1 and its text never shrinks. */
function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/** Fits the backend map coordinates to the panel, cropping empty margins around the network. */
function project(locations: Location[], w: number, h: number) {
  const xs = locations.map((l) => l.x), ys = locations.map((l) => l.y);
  const minX = Math.min(...xs), minY = Math.min(...ys);
  const spanX = Math.max(1, Math.max(...xs) - minX), spanY = Math.max(1, Math.max(...ys) - minY);
  const availW = Math.max(1, w - 2 * PAD.x), availH = Math.max(1, h - PAD.top - PAD.bottom);
  const sy = Math.min(availH / spanY, availW / spanX);
  const sx = Math.min(availW / spanX, sy * MAX_STRETCH);
  const ox = PAD.x + (availW - spanX * sx) / 2, oy = PAD.top + (availH - spanY * sy) / 2;
  return { px: (x: number) => ox + (x - minX) * sx, py: (y: number) => oy + (y - minY) * sy };
}

/** Heights for the 3D view: every place rises to its value, and `level` is how high the search has risen. */
export interface Relief {
  values: Map<number, number>;
  max: number;
  level: number | null;
  label: string;
}

export interface GraphProps {
  locations: Location[];
  roads: Road[];
  nodeStyle?: (id: number) => NodeStyle | undefined;
  edgeStyle?: (r: Road) => EdgeStyle | undefined;
  path?: number[];
  wave?: Wave;
  markers?: Marker[];
  showWeights?: boolean;
  onNodeClick?: (id: number) => void;
  onEdgeClick?: (r: Road) => void;
  selectedNode?: number | null;
  className?: string;
  height?: number | string;
  relief?: Relief;         // used by the 3D view only
}

export function GraphCanvas({
  locations, roads, nodeStyle, edgeStyle, path, wave, markers = [], showWeights = true,
  onNodeClick, onEdgeClick, selectedNode, className = "", height = 420,
}: GraphProps) {
  const [ref, { w, h }] = useSize();
  const ready = w > 0 && h > 0 && locations.length > 0;

  return (
    <div ref={ref} className={`w-full ${className}`} style={{ height }}>
      {ready && <GraphSvg {...{ locations, roads, nodeStyle, edgeStyle, path, wave, markers, showWeights, onNodeClick, onEdgeClick, selectedNode, w, h }} />}
    </div>
  );
}

function GraphSvg({
  locations, roads, nodeStyle, edgeStyle, path, wave, markers, showWeights, onNodeClick, onEdgeClick, selectedNode, w, h,
}: {
  locations: Location[]; roads: Road[]; markers: Marker[]; showWeights: boolean; w: number; h: number;
  nodeStyle?: (id: number) => NodeStyle | undefined;
  edgeStyle?: (r: Road) => EdgeStyle | undefined;
  path?: number[];
  wave?: Wave;
  onNodeClick?: (id: number) => void;
  onEdgeClick?: (r: Road) => void;
  selectedNode?: number | null;
}) {
  const { px, py } = project(locations, w, h);
  const byId = new Map(locations.map((l) => [l.id, l]));
  const pathEdges = new Set<string>();
  if (path) for (let i = 0; i + 1 < path.length; i++) {
    pathEdges.add(`${Math.min(path[i], path[i + 1])}-${Math.max(path[i], path[i + 1])}`);
  }
  /** Slides a name sideways when every road below its node leaves on one side, so it does not cover them. */
  const nameShift = new Map(locations.map((l) => {
    const sides = roads.filter((r) => r.from === l.id || r.to === l.id)
      .map((r) => byId.get(r.from === l.id ? r.to : r.from))
      .filter((o): o is Location => !!o && o.y > l.y).map((o) => Math.sign(px(o.x) - px(l.x)));
    const away = sides.length && sides.every((s) => s === sides[0]) ? -sides[0] : 0;
    const half = l.name.length * 3.6 + 4, x = px(l.x);
    return [l.id, Math.min(w - half, Math.max(half, x + away * Math.max(0, half - 18))) - x];
  }));

  /** True when a road badge centred here would touch a place name. */
  const hitsName = (x: number, y: number) => locations.some((l) =>
    Math.abs(x - px(l.x) - nameShift.get(l.id)!) < l.name.length * 3.6 + 12 && Math.abs(y - (py(l.y) + R + 13)) < 17);
  const routePts = (path ?? []).map((id) => byId.get(id)).filter((l): l is Location => !!l);
  const routeD = routePts.map((l, i) => `${i ? "L" : "M"}${px(l.x)} ${py(l.y)}`).join(" ");

  return (
    <svg width={w} height={h} className="block select-none">
      {wave && <SearchWave wave={wave} roads={roads} at={(id) => { const l = byId.get(id); return l && { x: px(l.x), y: py(l.y) }; }} />}

      {/* edges */}
      {roads.map((road) => {
        const a = byId.get(road.from), b = byId.get(road.to);
        if (!a || !b) return null;
        const blocked = road.status === "Blocked";
        const st = edgeStyle?.(road) ?? {};
        const line = { x1: px(a.x), y1: py(a.y), x2: px(b.x), y2: py(b.y) };
        return (
          <g key={road.id} className={onEdgeClick ? "cursor-pointer" : ""} onClick={() => onEdgeClick?.(road)}>
            <line {...line} stroke="transparent" strokeWidth={18} />
            <motion.line initial={false}
              animate={{ stroke: st.color ?? (blocked ? P.coral : P.road), strokeWidth: st.width ?? 2.5, opacity: st.opacity ?? 1 }}
              {...line} strokeLinecap="round" strokeDasharray={st.dash ?? (blocked ? "7 6" : undefined)} />
          </g>
        );
      })}

      {/* the chosen route draws itself from the team to the emergency */}
      {routePts.length > 1 && (
        <motion.path key={path!.join("-")} d={routeD} fill="none" stroke={P.glow} strokeWidth={5} style={{ filter: `drop-shadow(0 0 7px ${P.glow})` }} strokeLinecap="round" strokeLinejoin="round"
          initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.45 * routePts.length, ease: "easeInOut" }} pointerEvents="none" />
      )}

      {/* road badges: closed sign or distance */}
      {roads.map((road) => {
        const a = byId.get(road.from), b = byId.get(road.to);
        if (!a || !b) return null;
        const onPath = pathEdges.has(`${Math.min(road.from, road.to)}-${Math.max(road.from, road.to)}`);
        const x1 = px(a.x), y1 = py(a.y), x2 = px(b.x), y2 = py(b.y);
        const spots = BADGE_SPOTS.map(([t, dy]) => [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t + dy] as const);
        const [bx, by] = spots.find(([x, y]) => !hitsName(x, y)) ?? spots[0];
        const at = `translate(${bx} ${by})`;
        if (road.status === "Blocked") return (
          <g key={road.id} transform={at} pointerEvents="none">
            <circle r={8} fill={P.glass} stroke={P.coral} strokeWidth={1.75} />
            <path d="M-3.5 -3.5 L3.5 3.5 M3.5 -3.5 L-3.5 3.5" stroke={P.coral} strokeWidth={2} strokeLinecap="round" />
          </g>
        );
        return showWeights && (
          <g key={road.id} transform={at} pointerEvents="none">
            <rect x={-11} y={-9} width={22} height={18} rx={4} fill={P.glass} stroke={onPath ? P.glow : P.line} />
            <text textAnchor="middle" dy={4.5} fontSize={12} className="num" fill={onPath ? P.glow : P.muted} fontWeight={600}>{road.distance}</text>
          </g>
        );
      })}

      {/* nodes */}
      {locations.map((l) => {
        const st = nodeStyle?.(l.id) ?? {};
        const fill = st.fill ?? KIND_COLOR[l.kind] ?? P.slate;
        const ring = st.ring ?? (selectedNode === l.id ? P.ink : undefined);
        return (
          <g key={l.id} transform={`translate(${px(l.x)} ${py(l.y)})`} opacity={st.dim ? 0.4 : 1}
            className={onNodeClick ? "cursor-pointer" : ""} onClick={() => onNodeClick?.(l.id)}>
            {ring && <motion.circle initial={{ r: R }} animate={{ r: R + 5 }} fill="none" stroke={ring} strokeWidth={2} />}
            {st.pulse && (
              <motion.circle r={R} fill="none" stroke={ring ?? fill} strokeWidth={2}
                animate={{ r: [R, R + 16], opacity: [0.7, 0] }} transition={{ duration: 1.6, repeat: Infinity }} />
            )}
            {l.kind === "rescue_centre"
              ? <motion.rect initial={false} animate={{ fill }} x={-R} y={-R} width={R * 2} height={R * 2} rx={4} stroke={st.stroke ?? P.glass} strokeWidth={2} />
              : <motion.circle initial={false} animate={{ fill }} r={R} stroke={st.stroke ?? P.glass} strokeWidth={2} />}
            {l.kind === "hospital"
              ? <path d="M0 -5 V5 M-5 0 H5" stroke={st.fill ? P.night : P.coral} strokeWidth={2.5} />
              : <text y={4} textAnchor="middle" fontSize={12} fill={P.night} className="num" fontWeight={600} pointerEvents="none">{l.id}</text>}
            {st.label !== undefined && (
              <g transform={`translate(0 ${-R - 17})`}>
                <rect x={-17} y={-10} width={34} height={20} rx={10} fill={P.raised} />
                <text textAnchor="middle" dy={4.5} fontSize={13} fill={P.ink} className="num" fontWeight={600}>{st.label}</text>
              </g>
            )}
            <text x={nameShift.get(l.id)} y={R + 17} textAnchor="middle" fontSize={FONT} fill={P.ink} fontWeight={500} stroke={P.glass} strokeWidth={4} strokeLinejoin="round" paintOrder="stroke">
              {l.name}
            </text>
          </g>
        );
      })}

      {/* markers (teams / emergencies) */}
      {[...markers].sort((a, b) => Number(!!a.label) - Number(!!b.label)).map((m) => (
        <motion.g key={m.key} initial={false} animate={{ x: px(m.x) + (m.dx ?? 0), y: py(m.y) + (m.dy ?? 0) }} transition={{ type: "spring", stiffness: 60, damping: 18 }} pointerEvents="none">
          {m.shape === "circle"
            ? <circle r={5.5} fill={m.color} stroke={P.glass} strokeWidth={1.5} />
            : <rect x={-5} y={-5} width={10} height={10} transform="rotate(45)" fill={m.color} stroke={P.glass} strokeWidth={1.5} />}
          {m.label && (
            <text y={-12} textAnchor="middle" fontSize={12} fontWeight={650} fill={m.color} stroke={P.glass} strokeWidth={4} strokeLinejoin="round" paintOrder="stroke">{m.label}</text>
          )}
        </motion.g>
      ))}
    </svg>
  );
}

/** The signature motion: light travels along the roads as the search spreads, with a ring out to the newest place. */
function SearchWave({ wave, roads, at }: {
  wave: Wave; roads: Road[]; at: (id: number) => { x: number; y: number } | undefined;
}) {
  const start = at(wave.from), latest = at(wave.to);
  const beams = roads.filter((r) => r.status !== "Blocked").flatMap((r) => [[r.from, r.to], [r.to, r.from]].map(([u, v]) => ({
    key: `${r.id}:${u}`, a: at(u), b: at(v), lit: litFraction(wave, u, r.distance),
  })));
  return (
    <g pointerEvents="none">
      {beams.map(({ key, a, b, lit }) => a && b && (
        <motion.line key={key} x1={a.x} y1={a.y} stroke={P.glow} strokeWidth={13} strokeLinecap="round"
          initial={false} animate={{ x2: a.x + (b.x - a.x) * lit, y2: a.y + (b.y - a.y) * lit, opacity: lit > 0 ? 0.2 : 0 }}
          transition={{ duration: 0.5, ease: "easeOut" }} />
      ))}
      {start && latest && wave.from !== wave.to && (
        <motion.circle key={wave.to} cx={start.x} cy={start.y} fill="none" stroke={P.glow} strokeWidth={2}
          initial={{ r: R, opacity: 0.7 }} animate={{ r: Math.hypot(latest.x - start.x, latest.y - start.y), opacity: 0 }}
          transition={{ duration: 1.1, ease: "easeOut" }} />
      )}
    </g>
  );
}

/** Share of a road covered when leaving place `u`, from 0 to 1. */
export function litFraction(wave: Wave, u: number, distance: number) {
  const d = wave.dist.get(u);
  return d === undefined ? 0 : Math.min(1, Math.max(0, (wave.reach - d) / distance));
}
