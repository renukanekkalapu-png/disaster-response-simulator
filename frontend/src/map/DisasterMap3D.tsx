import { P } from "../styles/palette";
import { Line, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { Line2 } from "three-stdlib";
import { SEVERITY_COLOR } from "../components/ui";
import { MapLabel } from "./MapLabel";
import type { Emergency, Location, Operation, Road, Team } from "../types/api";
import { buildTerrainGeometry, drapedLine, groundAt, TERRAIN_D, TERRAIN_W, toWorld, WATER_LEVEL } from "./terrain";

export type MapSelection = { type: "location"; id: number } | { type: "road"; id: string } | null;

export interface MapProps {
  locations: Location[];
  roads: Road[];
  teams: Team[];
  emergencies: Emergency[];
  operations: Operation[];
  selection: MapSelection;
  onSelect: (s: MapSelection) => void;
  highlightRoute?: number[] | null;     // active route (solid glow)
  previewRoute?: number[] | null;       // proposed route (dashed sky)
  selectedEmergency?: string | null;
  onSelectEmergency?: (id: string) => void;
}

function Terrain() {
  const geo = useMemo(() => buildTerrainGeometry(), []);
  return (
    <group>
      <mesh geometry={geo} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.95} metalness={0} flatShading={false} />
      </mesh>
      {/* water */}
      <mesh position={[0, WATER_LEVEL, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[TERRAIN_W - 0.1, TERRAIN_D - 0.1]} />
        <meshStandardMaterial color="#1D4C63" transparent opacity={0.7} roughness={0.25} metalness={0.1} />
      </mesh>
      {/* base slab */}
      <mesh position={[0, -0.75, 0]}>
        <boxGeometry args={[TERRAIN_W, 1.2, TERRAIN_D]} />
        <meshStandardMaterial color={P.well} roughness={1} />
      </mesh>
    </group>
  );
}

function RoadLine({ road, a, b, selected, hovered, onHover, onClick, onRoute }: {
  road: Road; a: Location; b: Location; selected: boolean; hovered: boolean; onRoute: boolean;
  onHover: (id: string | null) => void; onClick: () => void;
}) {
  const [ax, az] = toWorld(a.x, a.y), [bx, bz] = toWorld(b.x, b.y);
  const pts = useMemo(() => drapedLine(ax, az, bx, bz), [ax, az, bx, bz]);
  const blocked = road.status === "Blocked";
  const mid = pts[Math.floor(pts.length / 2)];
  const color = blocked ? P.coral : selected || hovered ? P.ink : P.muted;
  return (
    <group>
      {/* wide invisible hit area */}
      <Line points={pts} lineWidth={14} transparent opacity={0} depthWrite={false}
        onPointerOver={(e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); onHover(road.id); document.body.style.cursor = "pointer"; }}
        onPointerOut={() => { onHover(null); document.body.style.cursor = ""; }}
        onClick={(e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onClick(); }} />
      {!blocked && <Line points={pts} color={P.night} lineWidth={onRoute ? 0 : 5.5} transparent opacity={0.35} />}
      <Line points={pts} color={color} lineWidth={selected || hovered ? 4 : blocked ? 3 : 3}
        dashed={blocked} dashSize={0.25} gapSize={0.18} />
      {blocked && (
        <group position={[mid[0], mid[1] + 0.18, mid[2]]}>
          <mesh rotation={[0, Math.PI / 4, 0]}><boxGeometry args={[0.42, 0.08, 0.09]} /><meshStandardMaterial color={P.coral} /></mesh>
          <mesh rotation={[0, -Math.PI / 4, 0]}><boxGeometry args={[0.42, 0.08, 0.09]} /><meshStandardMaterial color={P.coral} /></mesh>
        </group>
      )}
      {(hovered || selected) && (
        <group position={[mid[0], mid[1], mid[2]]}>
          <MapLabel front y={0.45} text={`${road.code} · ${a.name} to ${b.name} · ${road.distance} km · ${road.status}`}
            className="rounded-md bg-raised px-2 py-1 text-xs text-ink shadow" />
        </group>
      )}
    </group>
  );
}

function RouteLine({ route, byId, color, dashed }: { route: number[]; byId: Map<number, Location>; color: string; dashed?: boolean }) {
  const ref = useRef<Line2>(null);
  const pts = useMemo(() => {
    const out: [number, number, number][] = [];
    for (let i = 0; i + 1 < route.length; i++) {
      const a = byId.get(route[i]), b = byId.get(route[i + 1]);
      if (!a || !b) continue;
      const [ax, az] = toWorld(a.x, a.y), [bx, bz] = toWorld(b.x, b.y);
      const seg = drapedLine(ax, az, bx, bz, 0.16);
      out.push(...(i === 0 ? seg : seg.slice(1)));
    }
    return out;
  }, [route, byId]);
  useFrame((_, dt) => {
    const m = ref.current?.material as unknown as { dashOffset: number } | undefined;
    if (m) m.dashOffset -= dt * 0.8;
  });
  if (pts.length < 2) return null;
  return (
    <group>
      <Line points={pts} color={color} lineWidth={9} transparent opacity={0.18} />
      <Line ref={ref} points={pts} color={color} lineWidth={4.5} dashed dashSize={dashed ? 0.25 : 0.6} gapSize={dashed ? 0.2 : 0.12} />
    </group>
  );
}

function LocationMarker({ loc, selected, hovered, onHover, onClick, emergencyCount }: {
  loc: Location; selected: boolean; hovered: boolean; emergencyCount: number;
  onHover: (id: number | null) => void; onClick: () => void;
}) {
  const [x, z] = toWorld(loc.x, loc.y);
  const y = groundAt(x, z);
  const ref = useRef<THREE.Group>(null);
  useFrame(() => {
    if (!ref.current) return;
    const s = THREE.MathUtils.lerp(ref.current.scale.x, hovered || selected ? 1.25 : 1, 0.18);
    ref.current.scale.setScalar(s);
  });
  const handlers = {
    onPointerOver: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); onHover(loc.id); document.body.style.cursor = "pointer"; },
    onPointerOut: () => { onHover(null); document.body.style.cursor = ""; },
    onClick: (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onClick(); },
  };
  return (
    <group position={[x, y, z]}>
      <group ref={ref} {...handlers}>
        {loc.kind === "rescue_centre" && (
          <>
            <mesh position={[0, 0.22, 0]} castShadow><boxGeometry args={[0.5, 0.44, 0.5]} /><meshStandardMaterial color={P.green} roughness={0.6} /></mesh>
            <mesh position={[0, 0.5, 0]}><boxGeometry args={[0.56, 0.06, 0.56]} /><meshStandardMaterial color={P.ink} /></mesh>
          </>
        )}
        {loc.kind === "hospital" && (
          <>
            <mesh position={[0, 0.2, 0]}><cylinderGeometry args={[0.3, 0.32, 0.4, 24]} /><meshStandardMaterial color={P.ink} roughness={0.7} /></mesh>
            <mesh position={[0, 0.42, 0]}><boxGeometry args={[0.34, 0.06, 0.1]} /><meshStandardMaterial color={P.coral} /></mesh>
            <mesh position={[0, 0.42, 0]}><boxGeometry args={[0.1, 0.06, 0.34]} /><meshStandardMaterial color={P.coral} /></mesh>
          </>
        )}
        {loc.kind === "town" && (
          <mesh position={[0, 0.2, 0]}><cylinderGeometry args={[0.22, 0.3, 0.4, 6]} /><meshStandardMaterial color={P.slate} roughness={0.7} /></mesh>
        )}
        {loc.kind === "junction" && (
          <mesh position={[0, 0.14, 0]}><sphereGeometry args={[0.18, 20, 16]} /><meshStandardMaterial color={P.muted} /></mesh>
        )}
        {selected && (
          <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[0.45, 0.55, 40]} /><meshBasicMaterial color={P.ink} /></mesh>
        )}
      </group>
      <MapLabel y={0.95} text={loc.name} count={emergencyCount}
        className={`rounded-md px-2 py-0.5 text-xs font-medium shadow-sm ${hovered || selected ? "bg-raised text-ink" : "bg-glass/90 text-ink"}`} />
    </group>
  );
}

function EmergencyBeacon({ em, x, z, selected, onClick }: { em: Emergency; x: number; z: number; selected: boolean; onClick: () => void }) {
  const ring = useRef<THREE.Mesh>(null);
  const y = groundAt(x, z);
  const color = SEVERITY_COLOR[em.severity];
  const height = em.severity === "Critical" ? 1.5 : em.severity === "High" ? 1.2 : em.severity === "Medium" ? 0.95 : 0.75;
  useFrame(({ clock }) => {
    if (!ring.current) return;
    const t = (clock.getElapsedTime() * (em.severity === "Critical" ? 0.9 : 0.55)) % 1;
    ring.current.scale.setScalar(0.4 + t * 1.6);
    (ring.current.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.7;
  });
  return (
    <group position={[x, y, z]} onClick={(e) => { e.stopPropagation(); onClick(); }}>
      <mesh position={[0, height / 2, 0]}><cylinderGeometry args={[0.035, 0.035, height, 8]} /><meshStandardMaterial color={color} /></mesh>
      <mesh position={[0, height, 0]}><sphereGeometry args={[selected ? 0.17 : 0.12, 16, 12]} /><meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.35} /></mesh>
      <mesh ref={ring} position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.32, 0.4, 40]} />
        <meshBasicMaterial color={color} transparent opacity={0.6} depthWrite={false} />
      </mesh>
      {selected && <MapLabel front y={height + 1.1} text={em.id} color={color} className="num rounded-md px-2 py-0.5 text-xs font-semibold text-night" />}
    </group>
  );
}

function TeamMarker({ x, z, color, label }: { x: number; z: number; color: string; label?: string }) {
  const ref = useRef<THREE.Group>(null);
  const target = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    target.set(x, groundAt(x, z) + 0.42 + Math.sin(clock.getElapsedTime() * 2) * 0.04, z);
    ref.current.position.lerp(target, 0.08);
    ref.current.rotation.y += 0.02;
  });
  return (
    <group ref={ref} position={[x, groundAt(x, z) + 0.42, z]}>
      <mesh><octahedronGeometry args={[0.16]} /><meshStandardMaterial color={color} roughness={0.4} /></mesh>
      {label && <MapLabel y={-0.55} text={label} color={color} className="rounded px-1.5 py-0.5 text-xs font-semibold text-night" />}
    </group>
  );
}

const BASE_FOV = 41, BASE_ASPECT = 1.2;

/** Widens the view when the panel is tall and narrow, so places at the edges are never cut off. */
function FitWidth() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const { width, height } = useThree((s) => s.size);
  useLayoutEffect(() => {
    const half = Math.tan(THREE.MathUtils.degToRad(BASE_FOV / 2)) * Math.max(1, BASE_ASPECT / (width / height));
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(half));
    camera.updateProjectionMatrix();
  }, [camera, width, height]);
  return null;
}

export default function DisasterMap3D(props: MapProps) {
  const { locations, roads, teams, emergencies, operations, selection, onSelect, highlightRoute, previewRoute, selectedEmergency, onSelectEmergency } = props;
  const [hoverLoc, setHoverLoc] = useState<number | null>(null);
  const [hoverRoad, setHoverRoad] = useState<string | null>(null);
  const byId = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);

  const routeEdges = useMemo(() => {
    const s = new Set<string>();
    const r = highlightRoute ?? [];
    for (let i = 0; i + 1 < r.length; i++) s.add(`${Math.min(r[i], r[i + 1])}-${Math.max(r[i], r[i + 1])}`);
    return s;
  }, [highlightRoute]);

  const openEmergencies = emergencies.filter((e) => e.status !== "Completed");
  const perLoc = new Map<number, number>();
  const beacons = openEmergencies.map((em) => {
    const l = byId.get(em.location_id)!;
    const n = perLoc.get(em.location_id) ?? 0;
    perLoc.set(em.location_id, n + 1);
    const [x, z] = toWorld(l.x, l.y);
    const ang = 0.8 + n * 1.1;
    return { em, x: x + Math.cos(ang) * 0.55, z: z + Math.sin(ang) * 0.55 };
  });

  const opByTeam = new Map(operations.map((o) => [o.team_id, o]));
  const idleCount = new Map<number, number>();

  return (
    <Canvas className="isolate" camera={{ position: [0, 20, 18.5], fov: BASE_FOV }} dpr={[1, 2]} onPointerMissed={() => onSelect(null)}
      gl={{ antialias: true, preserveDrawingBuffer: false }}>
      <color attach="background" args={[P.night]} />
      <fog attach="fog" args={[P.night, 28, 52]} />
      <hemisphereLight args={["#B9CCDA", "#1B2A36", 1.3]} />
      <directionalLight position={[-8, 14, 6]} intensity={1.9} color="#CFE0EE" />
      <directionalLight position={[10, 6, -8]} intensity={0.35} color="#7FA8C4" />

      <Terrain />

      {roads.map((r) => {
        const a = byId.get(r.from), b = byId.get(r.to);
        if (!a || !b) return null;
        const key = `${Math.min(r.from, r.to)}-${Math.max(r.from, r.to)}`;
        return (
          <RoadLine key={r.id} road={r} a={a} b={b} onRoute={routeEdges.has(key)}
            selected={selection?.type === "road" && selection.id === r.id}
            hovered={hoverRoad === r.id} onHover={setHoverRoad} onClick={() => onSelect({ type: "road", id: r.id })} />
        );
      })}

      {highlightRoute && highlightRoute.length > 1 && <RouteLine route={highlightRoute} byId={byId} color={P.glow} />}
      {previewRoute && previewRoute.length > 1 && <RouteLine route={previewRoute} byId={byId} color={P.sky} dashed />}

      {locations.map((l) => (
        <LocationMarker key={l.id} loc={l} emergencyCount={perLoc.get(l.id) ?? 0}
          selected={selection?.type === "location" && selection.id === l.id}
          hovered={hoverLoc === l.id} onHover={setHoverLoc} onClick={() => onSelect({ type: "location", id: l.id })} />
      ))}

      {beacons.map(({ em, x, z }) => (
        <EmergencyBeacon key={em.id} em={em} x={x} z={z} selected={selectedEmergency === em.id} onClick={() => onSelectEmergency?.(em.id)} />
      ))}

      {teams.map((t) => {
        const op = opByTeam.get(t.id);
        if (op) {
          const [x, z] = toWorld(op.position.x, op.position.y);
          // once on scene, park in front of the place so the team tag never covers its name
          const [ox, oz] = op.arrived ? [-0.7, 0.7] : [0, 0];
          return <TeamMarker key={t.id} x={x + ox} z={z + oz} color={P.amber} label={t.name.replace(" Unit", "")} />;
        }
        const l = byId.get(t.location_id);
        if (!l) return null;
        const n = idleCount.get(l.id) ?? 0;
        idleCount.set(l.id, n + 1);
        const [x, z] = toWorld(l.x, l.y);
        const ang = -2.2 - n * 0.9;
        return <TeamMarker key={t.id} x={x + Math.cos(ang) * 0.6} z={z + Math.sin(ang) * 0.6} color={P.green} />;
      })}

      <FitWidth />
      <OrbitControls makeDefault enableDamping dampingFactor={0.08} minDistance={8} maxDistance={34}
        maxPolarAngle={Math.PI / 2.25} minPolarAngle={0.15} target={[0, 0, 0.8]} />
    </Canvas>
  );
}
