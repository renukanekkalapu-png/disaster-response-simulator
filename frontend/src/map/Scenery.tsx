import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Location, Road } from "../types/api";
import { toWorld } from "./terrain";

/** Repeatable random numbers, so the scenery is the same on every visit. */
function seeded(seed: number) {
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
    const at = new Map(locations.map((l) => [l.id, toWorld(l.x, l.y)]));
    const lines = roads.flatMap((r) => { const a = at.get(r.from), b = at.get(r.to); return a && b ? [[a, b]] : []; });
    const random = seeded(7), place = new THREE.Object3D(), tint = new THREE.Color();
    let n = 0;
    for (let tries = 0; n < count && tries < count * 40; tries++) {
      const x = (random() - 0.5) * area[0], z = (random() - 0.5) * area[1];
      const clump = Math.sin(x * 0.9 + 1.7) * Math.cos(z * 1.1 - 0.6) + 0.6 * Math.sin(x * 2.3 - z * 1.9);
      if (clump < 0.15 + random() * 0.5) continue;
      if ([...at.values()].some(([a, b]) => Math.hypot(x - a, z - b) < 1.05)) continue;
      if (lines.some(([a, b]) => distanceToSegment(x, z, a, b) < 0.5)) continue;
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
