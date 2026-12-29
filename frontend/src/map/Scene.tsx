import { PerformanceMonitor, RoundedBox } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { P } from "../styles/palette";
import type { LocationKind } from "../types/api";

// Rendered at twice the layout size (more on denser screens), then scaled down, so edges stay clean.
const MAX_SCALE = Math.max(2, Math.min(window.devicePixelRatio, 3));
let scale = MAX_SCALE;

/** The render scale this computer has managed so far, kept while moving between pages. */
export const renderScale = () => scale;

/** Lowers the resolution if the graphics chip cannot keep up, and raises it again when it can. */
function KeepSmooth() {
  const setDpr = useThree((s) => s.setDpr);
  const change = (by: number) => {
    scale = Math.min(MAX_SCALE, Math.max(1, scale + by));
    setDpr(scale);
  };
  return <PerformanceMonitor bounds={() => [40, 56]} flipflops={3} onDecline={() => change(-0.35)} onIncline={() => change(0.35)} />;
}

/** Shared canvas settings. High performance asks the browser for the laptop's faster graphics chip. */
export const GL = { antialias: false, powerPreference: "high-performance", toneMapping: THREE.NeutralToneMapping } as const;

/** A colour brighter than white can show. Only these bloom, so light means something is active. */
export const bright = (color: string, amount: number) => new THREE.Color(color).multiplyScalar(amount);

/** Bloom, then tone mapping. Takes over drawing the scene from the default renderer. */
export function Glow({ strength = 0.55 }: { strength?: number }) {
  const { gl, scene, camera, size } = useThree();
  const dpr = useThree((s) => s.viewport.dpr);
  const composer = useMemo(() => {
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    const c = new EffectComposer(gl, target);
    c.addPass(new RenderPass(scene, camera));
    c.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), strength, 0.7, 1));
    c.addPass(new OutputPass());
    return c;
  }, [gl, scene, camera, strength]);
  useEffect(() => {
    composer.setPixelRatio(dpr);
    composer.setSize(size.width, size.height);
  }, [composer, dpr, size]);
  useEffect(() => () => { composer.passes.forEach((p) => p.dispose()); composer.dispose(); }, [composer]);
  useFrame((_, dt) => composer.render(dt), 1);
  return <KeepSmooth />;
}

/** Glides the camera into place when a view opens. Dragging takes over at once. */
export function Arrive({ from }: { from: [number, number, number] }) {
  const { camera, gl } = useThree();
  const run = useRef<{ t: number; to: THREE.Vector3; from: THREE.Vector3 } | null>(null);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const to = camera.position.clone();
    run.current = { t: 0, to, from: to.clone().add(new THREE.Vector3(...from)) };
    const stop = () => { run.current = null; };
    gl.domElement.addEventListener("pointerdown", stop);
    return () => { gl.domElement.removeEventListener("pointerdown", stop); if (run.current) camera.position.copy(to); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useFrame((_, dt) => {
    const r = run.current;
    if (!r) return;
    r.t = Math.min(1, r.t + Math.min(dt, 0.05) / 1.8);
    camera.position.lerpVectors(r.from, r.to, 1 - (1 - r.t) ** 3);
    if (r.t === 1) run.current = null;
  });
  return null;
}

/** Moonlight with soft shadows, shared by every 3D view. */
export function NightLights({ range = 17 }: { range?: number }) {
  return (
    <>
      <hemisphereLight args={["#C3D6E4", "#1B2A36", 1.5]} />
      <directionalLight position={[-11, 14, 7]} intensity={2.6} color="#CFE2F4" castShadow
        shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004} shadow-normalBias={0.04} shadow-radius={4}
        shadow-camera-left={-range} shadow-camera-right={range} shadow-camera-top={range} shadow-camera-bottom={-range}
        shadow-camera-near={1} shadow-camera-far={45} />
    </>
  );
}

const WINDOW = bright("#FFE3B8", 1.5);

/** A lit row of windows on the front of a building. */
function Windows({ width, y, z }: { width: number; y: number; z: number }) {
  return (
    <>
      {[-0.36, -0.12, 0.12, 0.36].map((x) => (
        <mesh key={x} position={[x * width, y, z]}><planeGeometry args={[width * 0.13, 0.07]} /><meshBasicMaterial color={WINDOW} /></mesh>
      ))}
    </>
  );
}

// x, z, height
const HOUSES = [
  [-0.24, -0.16, 0.32], [-0.02, -0.3, 0.42], [0.2, -0.18, 0.5], [0.36, 0.02, 0.26], [0.18, 0.1, 0.3],
  [-0.04, 0.02, 0.36], [-0.36, 0.06, 0.22], [-0.2, 0.24, 0.2], [0.06, 0.32, 0.18], [0.3, 0.28, 0.2],
];

/** A small building group for each kind of place, standing on y = 0. */
export function Building({ kind, color, glow = 0 }: { kind: LocationKind; color: string; glow?: number }) {
  const paint = <meshStandardMaterial color={color} emissive={color} emissiveIntensity={glow} roughness={0.55} />;
  if (kind === "rescue_centre")
    return (
      <>
        <RoundedBox args={[0.62, 0.36, 0.5]} radius={0.04} position={[0, 0.18, 0]} castShadow receiveShadow>{paint}</RoundedBox>
        <RoundedBox args={[0.2, 0.62, 0.2]} radius={0.03} position={[0.2, 0.31, -0.12]} castShadow>{paint}</RoundedBox>
        <Windows width={0.56} y={0.2} z={0.252} />
        <mesh position={[-0.1, 0.366, 0.03]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[0.11, 0.15, 40]} /><meshBasicMaterial color={P.ink} /></mesh>
      </>
    );
  if (kind === "hospital")
    return (
      <>
        <RoundedBox args={[0.66, 0.42, 0.5]} radius={0.04} position={[0, 0.21, 0]} castShadow receiveShadow>
          <meshStandardMaterial color={glow ? color : P.ink} emissive={glow ? color : P.ink} emissiveIntensity={glow} roughness={0.55} />
        </RoundedBox>
        <Windows width={0.6} y={0.27} z={0.252} />
        <Windows width={0.6} y={0.13} z={0.252} />
        <mesh position={[0, 0.44, 0]}><boxGeometry args={[0.32, 0.05, 0.1]} /><meshBasicMaterial color={P.coral} /></mesh>
        <mesh position={[0, 0.44, 0]}><boxGeometry args={[0.1, 0.05, 0.32]} /><meshBasicMaterial color={P.coral} /></mesh>
      </>
    );
  if (kind === "junction")
    return <mesh position={[0, 0.07, 0]} castShadow><cylinderGeometry args={[0.24, 0.28, 0.14, 40]} />{paint}</mesh>;
  return (
    <>
      {HOUSES.map(([x, z, h]) => (
        <group key={x} position={[x, 0, z]}>
          <mesh position={[0, h / 2, 0]} castShadow receiveShadow><boxGeometry args={[0.15, h, 0.15]} />{paint}</mesh>
          <mesh position={[0, h * 0.62, 0.077]}><planeGeometry args={[0.05, 0.05]} /><meshBasicMaterial color={WINDOW} /></mesh>
          <mesh position={[0, h + 0.05, 0]} rotation={[0, Math.PI / 4, 0]} castShadow><coneGeometry args={[0.125, 0.1, 4]} />{paint}</mesh>
        </group>
      ))}
    </>
  );
}
