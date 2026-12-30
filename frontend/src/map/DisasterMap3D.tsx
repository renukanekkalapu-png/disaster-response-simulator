import { P } from "../styles/palette";
import { Line, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, type ThreeEvent } from "@react-three/fiber";
import { useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { Line2 } from "three-stdlib";
import { KIND_COLOR, SEVERITY_COLOR } from "../components/ui";
import { FitWidth } from "./FitWidth";
import { LabelLayout, MapLabel } from "./MapLabel";
import { Arrive, bright, Building, GL, Glow, NightLights, renderScale } from "./Scene";
import type { Emergency, Location, Operation, Road, Team } from "../types/api";
import { buildTerrainGeometry, createLandMaterial, createWaterMaterial, drapedLine, Flood, groundAt, TERRAIN_D, TERRAIN_W, toWorld, WATER_LEVEL } from "./terrain";
import { Forest, Rockfall, StreetLamps } from "./Scenery";
import type { Cut, Film } from "./film";
import { Storm } from "./Storm";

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
  onSelectTeam?: (id: number) => void;
  teamColor?: (id: number) => string;   // defaults to busy / available
  routes?: { path: number[]; color: string }[];   // further active routes
  film?: { film: Film; cut: Cut; onCut: (c: Cut) => void; onEnd: () => void } | null;   // the disaster film, while it plays
  embedded?: boolean;                   // part of a scrolling page: closer view, no wheel zoom
}

/** Trees grow above the water and below the bare peaks. */
function growsAt(x: number, z: number) {
  const h = groundAt(x, z);
  return h > WATER_LEVEL + 0.15 && h < 2 ? h - 0.02 : null;
}

function Terrain({ flood }: { flood: Flood }) {
  const [geometry, surface, land, water] = useMemo(() => [
    buildTerrainGeometry(), new THREE.PlaneGeometry(TERRAIN_W, TERRAIN_D, 152, 116).rotateX(-Math.PI / 2),
    createLandMaterial(P.night, false, flood), createWaterMaterial(P.night, flood),
  ], [flood]);
  useFrame((_, dt) => { land.userData.time.value += dt; water.userData.time.value += dt; });
  return (
    <group>
      <mesh geometry={geometry} material={land} receiveShadow castShadow />
      <mesh geometry={surface} material={water} frustumCulled={false} receiveShadow />
    </group>
  );
}

function RoadLine({ road, a, b, selected, hovered, onHover, onClick }: {
  road: Road; a: Location; b: Location; selected: boolean; hovered: boolean;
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
      <Line points={pts} color={color} lineWidth={selected || hovered ? 4 : 3}
        dashed={blocked} dashSize={0.25} gapSize={0.18} />
      {blocked && (
        <group position={[mid[0], mid[1] + 0.18, mid[2]]}>
          <group position={[0, -0.24, 0]}><Rockfall /></group>
          <mesh rotation={[0, Math.PI / 4, 0]} position={[0, 0.28, 0]}><boxGeometry args={[0.42, 0.08, 0.09]} /><meshStandardMaterial color={P.coral} /></mesh>
          <mesh rotation={[0, -Math.PI / 4, 0]} position={[0, 0.28, 0]}><boxGeometry args={[0.42, 0.08, 0.09]} /><meshStandardMaterial color={P.coral} /></mesh>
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
      <Line ref={ref} points={pts} color={bright(color, 2.2)} lineWidth={4.5} dashed dashSize={dashed ? 0.25 : 0.6} gapSize={dashed ? 0.2 : 0.12} />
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
        <group scale={1.15}><Building kind={loc.kind} color={KIND_COLOR[loc.kind] ?? P.slate} /></group>
        {selected && (
          <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[0.55, 0.65, 64]} /><meshBasicMaterial color={P.ink} /></mesh>
        )}
      </group>
      <MapLabel y={0.95} text={loc.name} count={emergencyCount}
        className={`rounded-md px-2 py-0.5 text-xs font-medium shadow-sm ${hovered || selected ? "bg-raised text-ink" : "bg-glass/90 text-ink"}`} />
    </group>
  );
}

function EmergencyBeacon({ em, x, z, selected, onClick }: { em: Emergency; x: number; z: number; selected: boolean; onClick: () => void }) {
  const ring = useRef<THREE.Mesh>(null);
  const pin = useRef<THREE.Group>(null);
  const y = groundAt(x, z);
  const color = SEVERITY_COLOR[em.severity];
  const height = em.severity === "Critical" ? 1.5 : em.severity === "High" ? 1.2 : em.severity === "Medium" ? 0.95 : 0.75;
  useFrame(({ clock }) => {
    pin.current?.scale.setScalar(THREE.MathUtils.lerp(pin.current.scale.x, 1, 0.12));   // springs up when reported
    if (!ring.current) return;
    const t = (clock.getElapsedTime() * (em.severity === "Critical" ? 0.9 : 0.55)) % 1;
    ring.current.scale.setScalar(0.4 + t * 1.6);
    (ring.current.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.7;
  });
  return (
    <group ref={pin} scale={0.01} position={[x, y, z]} onClick={(e) => { e.stopPropagation(); onClick(); }}>
      <mesh position={[0, height / 2, 0]}><cylinderGeometry args={[0.03, 0.03, height, 16]} /><meshStandardMaterial color={color} /></mesh>
      <mesh position={[0, height, 0]}><sphereGeometry args={[selected ? 0.17 : 0.13, 32, 24]} /><meshStandardMaterial color={color} emissive={color} emissiveIntensity={1.7} /></mesh>
      <mesh ref={ring} position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.35, 0.4, 64]} />
        <meshBasicMaterial color={color} transparent opacity={0.6} depthWrite={false} depthTest={false} />
      </mesh>
      {selected && <MapLabel front y={height + 1.1} text={em.id} color={color} className="num rounded-md px-2 py-0.5 text-xs font-semibold text-night" />}
    </group>
  );
}

function TeamMarker({ x, z, color, label, onClick }: { x: number; z: number; color: string; label?: string; onClick?: () => void }) {
  const ref = useRef<THREE.Group>(null);
  const target = useMemo(() => new THREE.Vector3(), []);
  const [start] = useState((): [number, number, number] => [x, groundAt(x, z) + 2.4, z]);   // flies in from above, then glides to each new place
  useFrame(({ clock }) => {
    if (!ref.current) return;
    target.set(x, groundAt(x, z) + 0.42 + Math.sin(clock.getElapsedTime() * 2) * 0.04, z);
    ref.current.position.lerp(target, 0.08);
    ref.current.rotation.y += 0.02;
  });
  return (
    <group ref={ref} position={start} onClick={onClick && ((e) => { e.stopPropagation(); onClick(); })}>
      <mesh><octahedronGeometry args={[0.2]} /><meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.45} roughness={0.4} /></mesh>
      {label && <MapLabel y={-0.55} text={label} color={color} className="rounded px-1.5 py-0.5 text-xs font-semibold text-night" />}
    </group>
  );
}

export default function DisasterMap3D(props: MapProps) {
  const { locations, operations, selection, onSelect, selectedEmergency, onSelectEmergency, onSelectTeam, teamColor, embedded, film } = props;
  const [flood] = useState(() => new Flood());
  // while the film plays, the backend's data is held back until its moment in the story
  const cut = film?.cut;
  const roads = useMemo(() => (cut && !cut.slid ? props.roads.map((r) => ({ ...r, status: "Open" as const })) : props.roads), [props.roads, cut?.slid, !cut]);
  const teams = cut && !cut.teams ? [] : props.teams;
  const { highlightRoute, previewRoute, routes }: Partial<MapProps> = film ? {} : props;
  const [hoverLoc, setHoverLoc] = useState<number | null>(null);
  const [hoverRoad, setHoverRoad] = useState<string | null>(null);
  const byId = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);

  const open = props.emergencies.filter((e) => e.status !== "Completed");
  const openEmergencies = cut ? open.sort((a, b) => a.seq - b.seq).slice(0, cut.alarms) : open;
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
    <Canvas className="isolate" camera={embedded ? { position: [0, 13, 16.5], fov: 34 } : { position: [0, 17, 18.5], fov: 37 }} dpr={renderScale()} shadows="soft" onPointerMissed={() => onSelect(null)}
      gl={GL}>
      <color attach="background" args={[P.night]} />
      <NightLights />

      <Terrain flood={flood} />
      <Forest locations={locations} roads={roads} area={[27, 20]} count={1400} ground={growsAt} />
      <StreetLamps locations={locations} roads={roads} ground={groundAt} offset={0.18} />
      <Glow />
      <Arrive from={[-5, 5, 7]} />
      {film && <Storm film={film.film} flood={flood} locations={locations} roads={props.roads} emergencies={open} onCut={film.onCut} onEnd={film.onEnd} />}

      {roads.map((r) => {
        const a = byId.get(r.from), b = byId.get(r.to);
        if (!a || !b) return null;
        return (
          <RoadLine key={r.id} road={r} a={a} b={b}
            selected={selection?.type === "road" && selection.id === r.id}
            hovered={hoverRoad === r.id} onHover={setHoverRoad} onClick={() => onSelect({ type: "road", id: r.id })} />
        );
      })}

      {highlightRoute && highlightRoute.length > 1 && <RouteLine route={highlightRoute} byId={byId} color={P.glow} />}
      {routes?.map((r, i) => <RouteLine key={`${i}:${r.path.join("-")}`} route={r.path} byId={byId} color={r.color} />)}
      {previewRoute && previewRoute.length > 1 && <RouteLine route={previewRoute} byId={byId} color={P.sky} dashed />}

      {locations.map((l) => (
        <LocationMarker key={l.id} loc={l} emergencyCount={perLoc.get(l.id) ?? 0}
          selected={selection?.type === "location" && selection.id === l.id}
          hovered={hoverLoc === l.id} onHover={setHoverLoc} onClick={() => onSelect({ type: "location", id: l.id })} />
      ))}

      {beacons.map(({ em, x, z }) => (
        <EmergencyBeacon key={em.id} em={em} x={x} z={z} selected={!film && selectedEmergency === em.id} onClick={() => onSelectEmergency?.(em.id)} />
      ))}

      {teams.map((t) => {
        const op = opByTeam.get(t.id);
        if (op) {
          const [x, z] = toWorld(op.position.x, op.position.y);
          // once on scene, park in front of the place so the team tag never covers its name
          const [ox, oz] = op.arrived ? [-0.7, 0.7] : [0, 0];
          return <TeamMarker key={t.id} x={x + ox} z={z + oz} color={teamColor?.(t.id) ?? P.amber} label={t.name.replace(" Unit", "")} onClick={onSelectTeam && (() => onSelectTeam(t.id))} />;
        }
        const l = byId.get(t.location_id);
        if (!l) return null;
        const n = idleCount.get(l.id) ?? 0;
        idleCount.set(l.id, n + 1);
        const [x, z] = toWorld(l.x, l.y);
        const ang = 2.5 - n * 0.55;   // in front of the place, clear of its name and of the beacons
        return <TeamMarker key={t.id} x={x + Math.cos(ang) * 0.8} z={z + Math.sin(ang) * 0.8} color={teamColor?.(t.id) ?? P.green} onClick={onSelectTeam && (() => onSelectTeam(t.id))} />;
      })}

      <LabelLayout />
      <FitWidth fov={embedded ? 34 : 37} aspect={embedded ? 2 : 1.35} />
      <OrbitControls makeDefault enabled={!film} enableDamping dampingFactor={0.08} minDistance={8} maxDistance={34} enableZoom={!embedded} enablePan={!embedded}
        maxPolarAngle={Math.PI / 2.25} minPolarAngle={0.15} target={[0, 0, 0.8]} />
    </Canvas>
  );
}
