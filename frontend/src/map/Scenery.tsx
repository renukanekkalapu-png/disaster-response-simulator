import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Location, Road } from "../types/api";
import { bright } from "./Scene";
import { heightAt, toWorld, WATER_LEVEL } from "./terrain";

/** Repeatable random numbers, so the scenery is the same on every visit. */
export function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function distanceToSegment(px: number, pz: number, [ax, az]: number[], [bx, bz]: number[]) {
  const dx = bx - ax, dz = bz - az;
  const t = Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

type Point = [number, number];

function network(locations: Location[], roads: Road[]) {
  const at = new Map(locations.map((l): [number, Point] => [l.id, toWorld(l.x, l.y)]));
  const lines = roads.flatMap((r): { road: Road; a: Point; b: Point }[] => {
    const a = at.get(r.from), b = at.get(r.to);
    return a && b ? [{ road: r, a, b }] : [];
  });
  return { places: [...at.values()], lines };
}

/**
 * Ground for the Lab: level along every road and place, so tower heights compare fairly, with the valley's hills
 * rising in between. Lakes are level too and painted on by the land material.
 */
export function levelledGround(locations: Location[], roads: Road[]) {
  const { places, lines } = network(locations, roads);
  return (x: number, z: number) => {
    const near = Math.min(...lines.map(({ a, b }) => distanceToSegment(x, z, a, b) - 0.45), ...places.map(([a, b]) => Math.hypot(x - a, z - b) - 1));
    const t = Math.min(1, Math.max(0, near / 1.5));
    return -0.05 + Math.max(0, heightAt(x, z) - WATER_LEVEL) * 0.62 * t * t * (3 - 2 * t);
  };
}

const LAMP = bright("#FFD9A0", 2.2);

/** Street lamps along the open roads. A blocked road goes dark. */
export function StreetLamps({ locations, roads, ground, offset = 0.3 }: {
  locations: Location[]; roads: Road[]; ground: (x: number, z: number) => number; offset?: number;
}) {
  const poles = useRef<THREE.InstancedMesh>(null), bulbs = useRef<THREE.InstancedMesh>(null), pools = useRef<THREE.InstancedMesh>(null);
  const key = roads.map((r) => r.id + r.status).join();
  useLayoutEffect(() => {
    const place = new THREE.Object3D();
    let n = 0;
    for (const { road, a, b } of network(locations, roads).lines) {
      if (road.status === "Blocked") continue;
      const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
      const steps = Math.floor((length - 1.4) / 0.75);
      for (let i = 0; i <= steps && n < 400; i++) {
        const t = (0.7 + ((length - 1.4) * i) / Math.max(1, steps)) / length, side = i % 2 ? offset : -offset;
        const x = a[0] + dx * t - (dz / length) * side, z = a[1] + dz * t + (dx / length) * side, y = ground(x, z);
        for (const [mesh, lift] of [[poles, 0.13], [bulbs, 0.27], [pools, 0.03]] as const) {
          place.position.set(x, y + lift, z);
          place.updateMatrix();
          mesh.current?.setMatrixAt(n, place.matrix);
        }
        n++;
      }
    }
    for (const mesh of [poles, bulbs, pools]) {
      if (!mesh.current) continue;
      mesh.current.count = n;
      mesh.current.instanceMatrix.needsUpdate = true;
      mesh.current.computeBoundingSphere();
    }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // warm in the middle and black at the rim; added to the ground, black disappears, so the light has no edge
  const pool = useMemo(() => {
    const g = new THREE.RingGeometry(0, 0.42, 28, 6).rotateX(-Math.PI / 2);
    const pos = g.attributes.position, warm = new THREE.Color("#FFB469"), colors: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      const k = 0.3 * Math.max(0, 1 - Math.hypot(pos.getX(i), pos.getZ(i)) / 0.42) ** 2.2;
      colors.push(warm.r * k, warm.g * k, warm.b * k);
    }
    return g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  }, []);
  return (
    <>
      <instancedMesh ref={poles} args={[undefined, undefined, 400]} raycast={() => null}><cylinderGeometry args={[0.009, 0.012, 0.26, 6]} /><meshStandardMaterial color="#8CA0AE" /></instancedMesh>
      <instancedMesh ref={bulbs} args={[undefined, undefined, 400]} raycast={() => null}><sphereGeometry args={[0.028, 12, 10]} /><meshBasicMaterial color={LAMP} /></instancedMesh>
      <instancedMesh ref={pools} args={[pool, undefined, 400]} raycast={() => null}>
        <meshBasicMaterial vertexColors transparent depthWrite={false} blending={THREE.AdditiveBlending} />
      </instancedMesh>
    </>
  );
}

/** Pine trees in natural clumps, kept clear of every road and place. `ground` returns null where nothing grows. */
export function Forest({ locations, roads, area, count, size = 1, ground }: {
  locations: Location[]; roads: Road[]; area: [number, number]; count: number; size?: number; ground: (x: number, z: number) => number | null;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const geometry = useMemo(() => {
    const tier = (r: number, h: number, y: number) => new THREE.ConeGeometry(r, h, 7).translate(0, y, 0);
    return mergeGeometries([new THREE.CylinderGeometry(0.02, 0.03, 0.1, 5).translate(0, 0.05, 0), tier(0.14, 0.24, 0.2), tier(0.11, 0.2, 0.32), tier(0.07, 0.17, 0.43)]);
  }, []);
  const layout = locations.map((l) => `${l.id}:${l.x},${l.y}`).join() + roads.map((r) => r.id).join();

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const { places, lines } = network(locations, roads);
    const random = seeded(7), place = new THREE.Object3D(), tint = new THREE.Color();
    let n = 0;
    for (let tries = 0; n < count && tries < count * 40; tries++) {
      const x = (random() - 0.5) * area[0], z = (random() - 0.5) * area[1];
      const clump = Math.sin(x * 0.9 + 1.7) * Math.cos(z * 1.1 - 0.6) + 0.6 * Math.sin(x * 2.3 - z * 1.9);
      if (clump < 0.15 + random() * 0.5) continue;
      if (places.some(([a, b]) => Math.hypot(x - a, z - b) < 1.05)) continue;
      if (lines.some(({ a, b }) => distanceToSegment(x, z, a, b) < 0.5)) continue;
      const y = ground(x, z);
      if (y === null) continue;
      const s = size * (0.65 + random() * 0.7);
      place.position.set(x, y, z);
      place.rotation.y = random() * 6.28;
      place.scale.set(s, s * (0.9 + random() * 0.35), s);
      place.updateMatrix();
      mesh.setMatrixAt(n, place.matrix);
      mesh.setColorAt(n, tint.setHSL(0.44 + random() * 0.05, 0.34, 0.15 + random() * 0.1));
      n++;
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [layout]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <instancedMesh ref={ref} args={[geometry, undefined, count]} castShadow receiveShadow raycast={() => null}>
      <meshStandardMaterial roughness={0.95} flatShading />
    </instancedMesh>
  );
}

const ROCKS = [[-0.34, -0.12, 0.13], [-0.16, 0.13, 0.17], [0.02, -0.08, 0.21], [0.2, 0.12, 0.15], [0.35, -0.1, 0.12], [0.08, 0.22, 0.1], [-0.05, -0.25, 0.11], [0.26, -0.24, 0.08]];

/** Fallen rock across a blocked road. */
export function Rockfall() {
  return (
    <>
      {ROCKS.map(([x, z, r], i) => (
        <mesh key={i} position={[x, r * 0.55, z]} rotation={[i, i * 2.1, i * 0.7]} castShadow receiveShadow raycast={() => null}>
          <dodecahedronGeometry args={[r]} />
          <meshStandardMaterial color={i % 2 ? "#5B6B78" : "#71818D"} roughness={0.95} flatShading />
        </mesh>
      ))}
    </>
  );
}
