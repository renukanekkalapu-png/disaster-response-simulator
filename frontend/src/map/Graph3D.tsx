import { Line, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, type ThreeEvent } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { litFraction, type EdgeStyle, type GraphProps, type NodeStyle } from "../components/GraphCanvas";
import { KIND_COLOR } from "../components/ui";
import { P } from "../styles/palette";
import type { Location, Road } from "../types/api";
import { FitWidth } from "./FitWidth";
import { LabelLayout, MapLabel } from "./MapLabel";
import { Arrive, bright, Building, GL, Glow, NightLights, renderScale } from "./Scene";
import { Forest, levelledGround, Rockfall, StreetLamps } from "./Scenery";
import { buildTerrainGeometry, createLandMaterial, heightAt, toWorld, WATER_LEVEL } from "./terrain";

const TOP = 3;              // world height of the largest relief value
const FLOOR_W = 21, FLOOR_D = 15;
const damp = THREE.MathUtils.damp;
type V3 = [number, number, number];

/**
 * The road network as a 3D scene. With `relief`, each place rises to its value (Dijkstra: distance, BFS: level)
 * and a sheet of light rises with the search, so a place is finalised at the moment the light reaches its top.
 */
export default function Graph3D({
  locations, roads, nodeStyle, edgeStyle, path, wave, relief, showWeights = true, onNodeClick, onEdgeClick, selectedNode, className = "", height = 420,
}: GraphProps) {
  const byId = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const unit = relief ? TOP / Math.max(1, relief.max) : 0;
  const found = !!path && path.length > 1;   // the answer is on screen, so the search steps back
  const topOf = (id: number) => (relief?.values.get(id) ?? 0) * unit;

  return (
    <div className={`relative w-full overflow-hidden rounded-lg ${className}`} style={{ height }}>
      <Canvas className="isolate" camera={{ position: [0, 18, 12.5], fov: 37 }} dpr={renderScale()} shadows="soft" gl={GL}>
        <color attach="background" args={[P.night]} />
        <fog attach="fog" args={[P.night, 22, 40]} />
        <Glow strength={0.3} />
        <Arrive from={[-4, 4, 5]} />
        <NightLights range={14} />

        <Valley locations={locations} roads={roads} />

        {relief && <Ruler max={relief.max} unit={unit} />}

        {roads.map((r) => {
          const a = byId.get(r.from), b = byId.get(r.to);
          return a && b && (
            <RoadBar key={r.id} road={r} a={a} b={b} style={edgeStyle?.(r)} showWeight={showWeights} quiet={found}
              litA={wave && r.status === "Open" ? litFraction(wave, r.from, r.distance) : 0}
              litB={wave && r.status === "Open" ? litFraction(wave, r.to, r.distance) : 0}
              onClick={onEdgeClick && (() => onEdgeClick(r))} />
          );
        })}

        {locations.map((l) => (
          <Place key={l.id} loc={l} top={topOf(l.id)} unit={unit} style={nodeStyle?.(l.id) ?? {}} selected={selectedNode === l.id}
            onClick={onNodeClick && (() => onNodeClick(l.id))} />
        ))}

        {relief && relief.level !== null && <LightSheet y={relief.level * unit} label={relief.label} />}
        {path && path.length > 1 && (
          <Route key={path.join("-")} points={path.map((id) => byId.get(id)).filter((l): l is Location => !!l)
            .map((l) => { const [x, z] = toWorld(l.x, l.y); return [x, topOf(l.id) + 0.22, z]; })} />
        )}

        <LabelLayout />
        <FitWidth fov={37} aspect={1.86} />
        {/* wheel zoom is off so the page still scrolls over the graph */}
        <OrbitControls enableDamping dampingFactor={0.08} enableZoom={false} enablePan={false}
          maxPolarAngle={1.2} minPolarAngle={0.1} target={[0, 0.6, 0.2]} />
      </Canvas>
      <div className="pointer-events-none absolute bottom-3 left-3 text-xs text-muted">Drag to rotate</div>
    </div>
  );
}

function Valley({ locations, roads }: { locations: Location[]; roads: Road[] }) {
  const layout = locations.map((l) => `${l.id}:${l.x},${l.y}`).join() + roads.map((r) => r.id).join();
  const ground = useMemo(() => levelledGround(locations, roads), [layout]); // eslint-disable-line react-hooks/exhaustive-deps
  const geometry = useMemo(() => buildTerrainGeometry(ground), [ground]);
  const material = useMemo(() => createLandMaterial(P.night, true), []);
  useFrame((_, dt) => { material.userData.time.value += dt; });
  const grows = (x: number, z: number) => {
    const h = heightAt(x, z);
    return h > WATER_LEVEL + 0.12 && h < 2 ? ground(x, z) - 0.02 : null;
  };
  return (
    <>
      <mesh geometry={geometry} material={material} receiveShadow castShadow />
      <Forest locations={locations} roads={roads} area={[27, 20]} count={1300} size={0.85} ground={grows} />
      <StreetLamps locations={locations} roads={roads} ground={() => -0.05} />
    </>
  );
}

function RoadBar({ road, a, b, style = {}, showWeight, quiet, litA, litB, onClick }: {
  road: Road; a: Location; b: Location; style?: EdgeStyle; showWeight: boolean; quiet: boolean; litA: number; litB: number; onClick?: () => void;
}) {
  const [ax, az] = toWorld(a.x, a.y), [bx, bz] = toWorld(b.x, b.y);
  const length = Math.hypot(bx - ax, bz - az), angle = -Math.atan2(bz - az, bx - ax);
  const blocked = road.status === "Blocked";
  const color = style.color ?? (blocked ? P.coral : P.road);
  const width = style.width ? 0.05 + style.width * 0.018 : 0.08;
  const pointer = onClick && {
    onClick: (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onClick(); },
    onPointerOver: () => { document.body.style.cursor = "pointer"; },
    onPointerOut: () => { document.body.style.cursor = ""; },
  };
  return (
    <group position={[ax, 0, az]} rotation={[0, angle, 0]}>
      <mesh position={[length / 2, 0.05, 0]} {...pointer}>
        <boxGeometry args={[length, 0.1, 0.5]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {/* road surface with painted edges */}
      <mesh position={[length / 2, -0.03, 0]} receiveShadow>
        <boxGeometry args={[length, 0.05, 0.46]} /><meshStandardMaterial color="#24333F" roughness={0.85} />
      </mesh>
      {[-0.2, 0.2].map((z) => (
        <mesh key={z} position={[length / 2, 0, z]}><boxGeometry args={[length, 0.006, 0.018]} /><meshBasicMaterial color={P.road} /></mesh>
      ))}
      {blocked && <group position={[length / 2, 0, 0]}><Rockfall /></group>}
      {blocked
        ? <Line points={[[0, 0.06, 0], [length, 0.06, 0]]} color={color} lineWidth={3} dashed dashSize={0.25} gapSize={0.18} />
        : (
          <mesh position={[length / 2, 0.04, 0]}>
            <boxGeometry args={[length, 0.05, width]} />
            <meshBasicMaterial color={color} transparent opacity={(style.opacity ?? 1) * (quiet ? 0.45 : 1)} />
          </mesh>
        )}
      <Beam length={length} lit={litA} quiet={quiet} />
      <group position={[length, 0, 0]} rotation={[0, Math.PI, 0]}><Beam length={length} lit={litB} quiet={quiet} /></group>
      {blocked && [1, -1].map((s) => (
        <mesh key={s} position={[length / 2, 0.44, 0]} rotation={[0, (s * Math.PI) / 4 - angle, 0]}>
          <boxGeometry args={[0.42, 0.08, 0.09]} /><meshBasicMaterial color={P.coral} />
        </mesh>
      ))}
      {showWeight && !blocked && (
        <group position={[length / 2, 0, 0]}>
          <MapLabel minor y={0.12} slide={length} text={String(road.distance)} className="num rounded border border-line bg-glass px-1 text-xs text-muted" />
        </group>
      )}
    </group>
  );
}

/** Light running along a road from one end, as far as the search has reached. */
function Beam({ length, lit, quiet }: { length: number; lit: number; quiet: boolean }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame((_, dt) => {
    const m = ref.current;
    if (!m) return;
    const l = damp(m.scale.x, Math.max(0.0001, lit * length), 7, dt);
    m.scale.x = l;
    m.position.x = l / 2;
    m.visible = l > 0.01;
  });
  return (
    <mesh ref={ref} position={[0, 0.02, 0]} scale={[0.0001, 1, 1]}>
      <boxGeometry args={[1, 0.03, 0.34]} />
      <meshBasicMaterial color={bright(P.glow, 1.15)} transparent opacity={quiet ? 0.1 : 0.45} depthWrite={false} />
    </mesh>
  );
}

function Place({ loc, top, unit, style, selected, onClick }: {
  loc: Location; top: number; unit: number; style: NodeStyle; selected: boolean; onClick?: () => void;
}) {
  const [x, z] = toWorld(loc.x, loc.y);
  const column = useRef<THREE.Mesh>(null), head = useRef<THREE.Group>(null), ring = useRef<THREE.Mesh>(null);
  const color = style.dim ? P.road : style.fill ?? KIND_COLOR[loc.kind] ?? P.slate;
  const ringColor = style.ring ?? (selected ? P.ink : undefined);
  const lit = !!style.fill && !style.dim;
  const [bands] = useState(createBands);
  bands.uniform.value = unit;

  useFrame(({ clock }, dt) => {
    if (!column.current || !head.current) return;
    const h = damp(head.current.position.y, top, 6, dt);
    head.current.position.y = h;
    column.current.scale.y = Math.max(0.001, h);
    column.current.position.y = h / 2;
    if (ring.current) ring.current.scale.setScalar(style.pulse ? 1 + 0.18 * Math.sin(clock.elapsedTime * 5) : 1);
  });

  return (
    <group position={[x, 0, z]}
      onClick={onClick && ((e) => { e.stopPropagation(); onClick(); })}
      onPointerOver={onClick && (() => { document.body.style.cursor = "pointer"; })}
      onPointerOut={onClick && (() => { document.body.style.cursor = ""; })}>
      <mesh ref={column} scale={[1, 0.001, 1]} castShadow>
        <cylinderGeometry args={[0.4, 0.5, 1, 48]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={lit ? 0.22 : 0.04} roughness={0.6}
          onBeforeCompile={bands.compile} customProgramCacheKey={bandsKey} />
      </mesh>
      {/* paved square at the foot, and the platform the town stands on */}
      <mesh position={[0, -0.02, 0]} receiveShadow><cylinderGeometry args={[0.82, 0.86, 0.07, 56]} /><meshStandardMaterial color="#2C3D4A" roughness={0.8} /></mesh>
      <group ref={head}>
        <mesh position={[0, -0.02, 0]} castShadow receiveShadow><cylinderGeometry args={[0.72, 0.56, 0.09, 56]} /><meshStandardMaterial color="#33454F" roughness={0.7} /></mesh>
        <mesh position={[0, 0.028, 0]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[0.67, 0.7, 64]} /><meshBasicMaterial color={color} /></mesh>
        <group scale={1.3}><Building kind={loc.kind} color={color} glow={lit ? 0.4 : 0} /></group>
        {ringColor && (
          <mesh ref={ring} position={[0, 0.05, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.79, 0.035, 16, 80]} /><meshBasicMaterial color={bright(ringColor, ringColor === P.ink ? 0.9 : 1.5)} />
          </mesh>
        )}
        <MapLabel y={1.12} text={loc.name} value={style.label}
          className={`rounded-md px-2 py-0.5 text-xs font-medium ${style.dim ? "bg-well/70 text-muted" : "bg-night/85 text-ink"}`} />
      </group>
    </group>
  );
}

const bandsKey = () => "bands";

/** Paints a line around a tower at every kilometre (or BFS level), so its height can be counted. */
function createBands() {
  const uniform = { value: 0 };
  const compile = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uUnit = uniform;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vRise;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRise = (modelMatrix * vec4(position, 1.0)).y;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vRise;\nuniform float uUnit;")
      .replace("#include <opaque_fragment>", `
        if (uUnit > 0.0) {
          float k = vRise / uUnit;
          float line = 1.0 - smoothstep(0.06, 0.06 + fwidth(k) * 1.5, abs(fract(k - 0.5) - 0.5));
          outgoingLight = mix(outgoingLight, outgoingLight * 0.35, line);
        }
        #include <opaque_fragment>`);
  };
  return { uniform, compile };
}

/** Height scale at the back corner, in the same unit as the towers. */
function Ruler({ max, unit }: { max: number; unit: number }) {
  const every = max > 8 ? 5 : 1;
  const marks = Array.from({ length: Math.floor(max / every) + 1 }, (_, i) => i * every);
  return (
    <group position={[FLOOR_W / 2, 0, -FLOOR_D / 2]}>
      <mesh position={[0, (max * unit) / 2, 0]}><cylinderGeometry args={[0.02, 0.02, max * unit, 12]} /><meshBasicMaterial color={P.muted} /></mesh>
      {marks.map((m) => (
        <group key={m} position={[0, m * unit, 0]}>
          <mesh position={[-0.12, 0, 0]}><boxGeometry args={[0.24, 0.025, 0.025]} /><meshBasicMaterial color={P.muted} /></mesh>
          <group position={[0.4, 0, 0]}><MapLabel minor y={0} text={String(m)} className="num text-xs text-muted" /></group>
        </group>
      ))}
    </group>
  );
}

/** The search level: everything below it is finalised. */
function LightSheet({ y, label }: { y: number; label: string }) {
  const ref = useRef<THREE.Group>(null);
  useFrame((_, dt) => { if (ref.current) ref.current.position.y = damp(ref.current.position.y, y + 0.02, 5, dt); });
  const w = FLOOR_W / 2, d = FLOOR_D / 2;
  const edge: V3[] = [[-w, 0, -d], [w, 0, -d], [w, 0, d], [-w, 0, d], [-w, 0, -d]];
  return (
    <group ref={ref}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={2}>
        <planeGeometry args={[FLOOR_W, FLOOR_D]} />
        <meshBasicMaterial color={P.glow} transparent opacity={0.01} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      <Line points={edge} color={P.glow} lineWidth={1.5} transparent opacity={0.55} />
      <group position={[-w + 1.6, 0, -d]}>
        <MapLabel y={0.3} text={label} className="num rounded-md bg-night/85 px-2 py-0.5 text-xs text-glow" />
      </group>
    </group>
  );
}

/** The chosen route, drawn from start to destination across the tops of the places. */
function Route({ points }: { points: V3[] }) {
  const [core, halo] = useMemo(() => {
    const curve = new THREE.CurvePath<THREE.Vector3>();
    points.slice(1).forEach((p, i) => curve.add(new THREE.LineCurve3(new THREE.Vector3(...points[i]), new THREE.Vector3(...p))));
    return [0.1, 0.24].map((r) => new THREE.TubeGeometry(curve, points.length * 24, r, 10));
  }, [JSON.stringify(points)]); // eslint-disable-line react-hooks/exhaustive-deps
  const [start] = useState(() => performance.now());
  useLayoutEffect(() => () => { core.dispose(); halo.dispose(); }, [core, halo]);
  useFrame(() => {
    const t = Math.min(1, (performance.now() - start) / (450 * points.length));
    const eased = t * t * (3 - 2 * t);
    for (const g of [core, halo]) g.setDrawRange(0, Math.floor((eased * g.index!.count) / 60) * 60);
  });
  return (
    <>
      <mesh geometry={core}><meshBasicMaterial color={bright(P.glow, 2)} /></mesh>
      <mesh geometry={halo}><meshBasicMaterial color={P.glow} transparent opacity={0.12} depthWrite={false} /></mesh>
    </>
  );
}
