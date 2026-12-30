import { Line } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { Emergency, Location, Road } from "../types/api";
import { breach, calm, cutAt, flash, LENGTH, rain, ramp, SLIDE, STRIKES, waterLevel, type Cut, type Film } from "./film";
import { bright } from "./Scene";
import { seeded } from "./Scenery";
import { groundAt, heightAt, toWorld, type Flood } from "./terrain";

type Vec = [number, number, number];
const HOME = { position: [0, 17, 18.5] as Vec, target: [0, 0, 0.8] as Vec };
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Site { x: number; z: number; dx: number; dz: number; drop: number }

/** A place the hillside comes down on, with the direction the rocks come from: the steepest way up. */
function siteAt(x: number, z: number): Site {
  let best: Site = { x, z, dx: 1, dz: 0, drop: -Infinity };
  for (let i = 0; i < 24; i++) {
    const dx = Math.cos((i * Math.PI) / 12), dz = Math.sin((i * Math.PI) / 12);
    const drop = heightAt(x + dx * 2, z + dz * 2) - heightAt(x, z);
    if (drop > best.drop) best = { x, z, dx, dz, drop };
  }
  return best;
}

function slideSites(locations: Location[], roads: Road[], emergencies: Emergency[]) {
  const at = new Map(locations.map((l) => [l.id, toWorld(l.x, l.y)]));
  const sites: Site[] = [];
  for (const r of roads) {
    const a = at.get(r.from), b = at.get(r.to);
    if (r.status === "Blocked" && a && b) sites.push(siteAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2));
  }
  for (const e of emergencies) {
    const p = at.get(e.location_id);
    if (!p || !/landslide/i.test(e.description)) continue;
    const s = siteAt(p[0], p[1]);
    sites.push({ ...s, x: s.x + s.dx * 0.95, z: s.z + s.dz * 0.95 });   // beside the place, not on top of it
  }
  return sites.sort((a, b) => b.drop - a.drop);   // the steepest one is filmed
}

/** Camera path: a time, where the camera is, and what it looks at. */
function shots(town: [number, number], slide?: Site): { t: number; p: Vec; look: Vec }[] {
  const [x, z] = town;
  const s = slide ?? { x: 0, z: 0 };
  return [
    { t: 0, p: [-10, 5.5, 12], look: [-1, 0.3, 0.5] },
    { t: 5, p: [-5.5, 5, 12.5], look: [0, 0.3, 1] },
    { t: 10, p: [0.5, 4.6, 13], look: [1.8, 0.5, 3] },
    { t: 13, p: [x - 1.6, 3.5, z + 6], look: [x, 0.6, z] },
    { t: 18, p: [x + 1.6, 3, z + 5.2], look: [x, 0.6, z] },
    { t: 20.8, p: [s.x - 2.6, 4.6, s.z + 6.4], look: [s.x + 0.2, 1.3, s.z - 0.3] },
    { t: 25, p: [s.x - 1.2, 4.3, s.z + 6], look: [s.x, 1.2, s.z] },
    { t: 31, p: HOME.position, look: HOME.target },
    { t: LENGTH, p: HOME.position, look: HOME.target },
  ];
}

/** Smooth path through the shots: a cubic curve per section, with matching speed where two sections meet. */
function along(keys: { t: number; v: Vec }[], t: number, out: THREE.Vector3) {
  const last = keys.length - 1;
  const i = Math.max(0, Math.min(last - 1, keys.findIndex((k) => k.t > t) - 1));
  if (t >= keys[last].t) return out.set(...keys[last].v);
  const a = keys[i], b = keys[i + 1], span = b.t - a.t, u = (t - a.t) / span;
  // slow down whenever the direction turns back, so the camera never overshoots
  const speed = (k: number, axis: number) => {
    if (k === 0 || k === last) return 0;
    const before = (keys[k].v[axis] - keys[k - 1].v[axis]) / (keys[k].t - keys[k - 1].t);
    const after = (keys[k + 1].v[axis] - keys[k].v[axis]) / (keys[k + 1].t - keys[k].t);
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  };
  const at = (axis: number) => {
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * a.v[axis] + (u3 - 2 * u2 + u) * span * speed(i, axis)
      + (-2 * u3 + 3 * u2) * b.v[axis] + (u3 - u2) * span * speed(i + 1, axis);
  };
  return out.set(at(0), at(1), at(2));
}

/** Runs the clock, the camera and the water, and reports each cut. */
function Director({ film, flood, town, slide, onCut, onEnd }: {
  film: Film; flood: Flood; town: [number, number]; slide?: Site; onCut: (c: Cut) => void; onEnd: () => void;
}) {
  const { camera, gl } = useThree();
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  const keys = useMemo(() => shots(town, slide), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [positions, looks] = useMemo(() => [keys.map((k) => ({ t: k.t, v: k.p })), keys.map((k) => ({ t: k.t, v: k.look }))], [keys]);
  const look = useMemo(() => new THREE.Vector3(), []);
  const last = useRef("");
  const steady = useMemo(still, []);

  useEffect(() => {
    flood.at.value.set(...town);
    return () => {
      flood.reset();
      gl.toneMappingExposure = 1;
      camera.position.set(...HOME.position);
      controls?.target.set(...HOME.target);
      controls?.update();
    };
  }, [controls]); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame((_, dt) => {
    if (!film.paused) film.t += Math.min(dt, 0.05);
    const t = film.t;
    if (t >= LENGTH) return onEnd();
    const cut = cutAt(t), key = JSON.stringify(cut);
    if (key !== last.current) { last.current = key; onCut(cut); }
    flood.level.value = waterLevel(t);
    flood.breach.value = breach(t);
    flood.storm.value = rain(t);
    gl.toneMappingExposure = 1 + 0.2 * calm(t) - 0.16 * rain(t);
    along(positions, steady ? LENGTH : t, camera.position);
    along(looks, steady ? LENGTH : t, look);
    // the ground shakes a little as the rocks land
    const shake = steady ? 0 : 0.035 * ramp(t, SLIDE.from, SLIDE.landed) * (1 - ramp(t, SLIDE.landed, SLIDE.landed + 1.4));
    look.x += Math.sin(t * 47) * shake;
    look.y += Math.sin(t * 61) * shake;
    camera.lookAt(look);
  });
  return null;
}

const DROPS = 9000;

function Rain({ film }: { film: Film }) {
  const [geometry, material] = useMemo(() => {
    const random = seeded(3), position: number[] = [], end: number[] = [];
    for (let i = 0; i < DROPS; i++) {
      const p = [(random() - 0.5) * 30, random() * 11, (random() - 0.5) * 30];
      position.push(...p, ...p);
      end.push(0, 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute("end", new THREE.Float32BufferAttribute(end, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uAmount: { value: 0 } },
      vertexShader: `
        attribute float end; uniform float uTime; varying float vFade;
        void main() {
          float speed = 11.0 + 4.0 * fract(position.x * 7.31);
          vec3 p = position;
          p.y = mod(position.y - uTime * speed, 11.0) - 0.4;
          p += end * vec3(0.05, 0.38, 0.0);
          vFade = end;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `uniform float uAmount; varying float vFade;
        void main() { gl_FragColor = vec4(vec3(0.62, 0.78, 0.9) * uAmount * mix(0.34, 0.04, vFade), 1.0); }`,
    });
    return [g, m];
  }, []);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  useFrame(() => {
    material.uniforms.uTime.value = film.t;
    material.uniforms.uAmount.value = rain(film.t);
  });
  return <lineSegments geometry={geometry} material={material} frustumCulled={false} raycast={() => null} />;
}

const BOLT = bright("#CFE6FF", 5);
const BOLTS: [number, number][] = [[-3.5, -7.5], [4.5, -8], [8.5, -1.5]];

/** Three strikes, seconds apart and each fading once, so nothing flickers. */
function Lightning({ film }: { film: Film }) {
  const light = useRef<THREE.DirectionalLight>(null);
  const bolts = useRef<(THREE.Group | null)[]>([]);
  const paths = useMemo(() => BOLTS.map(([x, z], n) => {
    const random = seeded(11 + n), ground = groundAt(x, z);
    const jagged = (from: Vec, to: Vec, steps: number, spread: number) => Array.from({ length: steps + 1 }, (_, i): Vec => {
      const k = i / steps, wild = i === 0 || i === steps ? 0 : spread;
      return [from[0] + (to[0] - from[0]) * k + (random() - 0.5) * wild, from[1] + (to[1] - from[1]) * k, from[2] + (to[2] - from[2]) * k + (random() - 0.5) * wild];
    });
    const main = jagged([x + 1.2, 10, z - 1], [x, ground, z], 16, 0.7);
    const [bx, by, bz] = main[7];
    return [main, jagged([bx, by, bz], [bx + 1.7, by - 2.6, bz + 0.4], 7, 0.45)];
  }), []);
  const steady = useMemo(still, []);
  useFrame(() => {
    if (light.current) light.current.intensity = steady ? 0 : flash(film.t) * 5;
    bolts.current.forEach((g, i) => { if (g) g.visible = film.t >= STRIKES[i] && film.t < STRIKES[i] + 0.22; });
  });
  return (
    <>
      <directionalLight ref={light} position={[3, 12, -9]} intensity={0} color="#CFE2FF" />
      {!steady && paths.map(([main, branch], i) => (
        <group key={i} ref={(g) => { bolts.current[i] = g; }} visible={false}>
          <Line points={main} color={BOLT} lineWidth={3.5} />
          <Line points={branch} color={BOLT} lineWidth={2} />
        </group>
      ))}
    </>
  );
}

const ROCKS = 54, PUFFS = 70;

/** Rocks roll down the slope, bounce, and settle on the road in a cloud of dust. */
function Landslide({ film, site, seed }: { film: Film; site: Site; seed: number }) {
  const rocks = useRef<THREE.InstancedMesh>(null);
  const plan = useMemo(() => {
    const random = seeded(seed);
    return Array.from({ length: ROCKS }, () => {
      const side = (random() - 0.5) * 1.5, start = 1.7 + random() * 1.3, stop = (random() - 0.45) * 0.75;
      return {
        from: [site.x + site.dx * start - site.dz * side * 0.6, site.z + site.dz * start + site.dx * side * 0.6],
        to: [site.x + site.dx * stop - site.dz * side * 0.55, site.z + site.dz * stop + site.dx * side * 0.55],
        size: 0.045 + random() ** 2 * 0.125, begin: SLIDE.from + random() * 1.5, time: 1.5 + random() * 0.9, spin: 5 + random() * 9, tint: random(),
      };
    });
  }, [site, seed]);
  const [place, tint] = useMemo(() => [new THREE.Object3D(), new THREE.Color()], []);
  useLayoutEffect(() => {
    plan.forEach((r, i) => rocks.current?.setColorAt(i, tint.set("#54636F").lerp(new THREE.Color("#8A7C6C"), r.tint)));
  }, [plan, tint]);

  const [dust, haze] = useMemo(() => {
    const random = seeded(seed + 50), position: number[] = [], drift: number[] = [], born: number[] = [];
    for (let i = 0; i < PUFFS; i++) {
      const up = random() * 1.8 - 0.4, side = (random() - 0.5) * 1.3;
      const x = site.x + site.dx * up - site.dz * side, z = site.z + site.dz * up + site.dx * side;
      position.push(x, groundAt(x, z) + 0.08, z);
      drift.push((random() - 0.5) * 0.7, 0.35 + random() * 0.6, (random() - 0.5) * 0.7);
      born.push(SLIDE.from + 0.5 + (1 - up / 1.8) * 1.2 + random() * 0.9);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    g.setAttribute("drift", new THREE.Float32BufferAttribute(drift, 3));
    g.setAttribute("born", new THREE.Float32BufferAttribute(born, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uHeight: { value: 1 } },
      vertexShader: `
        attribute vec3 drift; attribute float born; uniform float uTime, uHeight; varying float vAge;
        void main() {
          vAge = clamp((uTime - born) / 3.4, 0.0, 1.0);
          float spread = 1.0 - pow(1.0 - vAge, 2.5);
          vec4 view = modelViewMatrix * vec4(position + drift * spread, 1.0);
          gl_Position = projectionMatrix * view;
          gl_PointSize = uTime < born ? 0.0 : (0.35 + 1.0 * spread) * uHeight * projectionMatrix[1][1] * 0.5 / -view.z;
        }`,
      fragmentShader: `varying float vAge;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float a = pow(max(0.0, 1.0 - r), 1.5) * (1.0 - vAge) * (1.0 - vAge) * 0.42;
          if (a < 0.003) discard;
          gl_FragColor = vec4(0.23, 0.22, 0.20, a);
        }`,
    });
    return [g, m];
  }, [site, seed]);
  useEffect(() => () => { dust.dispose(); haze.dispose(); }, [dust, haze]);

  useFrame(({ gl }) => {
    haze.uniforms.uTime.value = film.t;
    haze.uniforms.uHeight.value = gl.domElement.height;
    const mesh = rocks.current;
    if (!mesh) return;
    const leave = 1 - ramp(film.t, 28, 33);   // the live map's own rocks stay
    plan.forEach((r, i) => {
      const k = Math.min(1, Math.max(0, (film.t - r.begin) / r.time)), run = k * k * (1.6 - 0.6 * k);   // speeds up downhill, eases at the end
      const x = r.from[0] + (r.to[0] - r.from[0]) * run, z = r.from[1] + (r.to[1] - r.from[1]) * run;
      const hop = Math.abs(Math.sin(k * Math.PI * 3.5 + r.tint * 3)) * 0.3 * k * (1 - k) * 2;
      const s = r.size * Math.min(1, k * 8) * leave;
      place.position.set(x, groundAt(x, z) + r.size * 0.6 + hop, z);
      place.rotation.set(r.spin * run, r.tint * 6, r.spin * 0.6 * run);
      place.scale.setScalar(Math.max(s, 0.0001));
      place.updateMatrix();
      mesh.setMatrixAt(i, place.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <>
      <instancedMesh ref={rocks} args={[undefined, undefined, ROCKS]} castShadow receiveShadow frustumCulled={false} raycast={() => null}>
        <dodecahedronGeometry args={[1]} />
        <meshStandardMaterial roughness={0.95} flatShading />
      </instancedMesh>
      <points geometry={dust} material={haze} frustumCulled={false} raycast={() => null} />
    </>
  );
}

/** Low evening sun, gone once the storm is overhead. */
function Evening({ film }: { film: Film }) {
  const light = useRef<THREE.DirectionalLight>(null);
  useFrame(() => { if (light.current) light.current.intensity = 3.2 * calm(film.t); });
  return <directionalLight ref={light} position={[-14, 5, -4]} intensity={0} color="#FFB37A" />;
}

export function Storm({ film, flood, locations, roads, emergencies, onCut, onEnd }: {
  film: Film; flood: Flood; locations: Location[]; roads: Road[]; emergencies: Emergency[]; onCut: (c: Cut) => void; onEnd: () => void;
}) {
  // fixed when the film starts, so an update from the backend cannot move a landslide that is under way
  const sites = useMemo(() => slideSites(locations, roads, emergencies), []); // eslint-disable-line react-hooks/exhaustive-deps
  const town = locations.find((l) => l.name === "Lowmarsh") ?? locations[0];
  return (
    <>
      <Evening film={film} />
      <Rain film={film} />
      <Lightning film={film} />
      {sites.map((s, i) => <Landslide key={i} film={film} site={s} seed={20 + i} />)}
      <Director film={film} flood={flood} town={toWorld(town.x, town.y)} slide={sites[0]} onCut={onCut} onEnd={onEnd} />
    </>
  );
}
