// Procedural terrain for the 3D map. Purely visual: graph data (positions,
// roads, distances) always comes from the C backend.
import * as THREE from "three";

export const MAP_SCALE = 0.22;
export const WATER_LEVEL = -0.12;
export const TERRAIN_W = 30;
export const TERRAIN_D = 22;

/** Backend map coordinates (x 0–100, y 0–70) → world XZ. */
export function toWorld(x: number, y: number): [number, number] {
  return [(x - 50) * MAP_SCALE, (y - 35) * MAP_SCALE];
}

function riverZ(x: number) {
  return 1.2 + 0.3 * x + 1.1 * Math.sin(x * 0.33 + 0.6);
}

/** Smooth height field: ridges to the north, a river valley through the south-east. */
export function rawHeight(x: number, z: number) {
  let h = 0.55 * Math.sin(x * 0.33 + 1.3) * Math.cos(z * 0.31 - 0.4)
    + 0.28 * Math.sin(x * 0.81 + z * 0.57)
    + 0.14 * Math.cos(x * 1.7 - z * 1.3)
    + 0.07 * Math.sin(x * 3.1 + z * 2.3);
  h += 1.7 * Math.exp(-((x - 8.5) ** 2 + (z + 5.5) ** 2) / 14);   // Ridge massif (north-east)
  h += 1.1 * Math.exp(-((x + 7) ** 2 + (z + 7) ** 2) / 20);       // northern hills
  h += 0.9 * Math.exp(-((x + 9) ** 2 + (z - 6.5) ** 2) / 9);      // quarry hill (south-west)
  const d = z - riverZ(x);
  h -= 1.05 * Math.exp(-(d * d) / 1.4);                          // river valley
  return h * 0.85 + 0.55;
}

/** Terraced height used for the geometry, giving the layered contour look. */
export function heightAt(x: number, z: number) {
  const h = rawHeight(x, z);
  const step = 0.22;
  const q = Math.round(h / step) * step;
  return h + (q - h) * 0.45;
}

/** Height at which markers and roads sit (never below the water). */
export function groundAt(x: number, z: number) {
  return Math.max(heightAt(x, z), WATER_LEVEL + 0.04);
}

const RAMP: [number, THREE.Color][] = [
  [-0.6, new THREE.Color("#6d8f88")],
  [0.15, new THREE.Color("#a7b48f")],
  [0.7, new THREE.Color("#8f9d70")],
  [1.25, new THREE.Color("#b49a6f")],
  [1.9, new THREE.Color("#cdb58f")],
  [2.6, new THREE.Color("#efe7d8")],
];

function rampColor(h: number, out: THREE.Color) {
  if (h <= RAMP[0][0]) return out.copy(RAMP[0][1]);
  for (let i = 1; i < RAMP.length; i++) {
    if (h <= RAMP[i][0]) {
      const t = (h - RAMP[i - 1][0]) / (RAMP[i][0] - RAMP[i - 1][0]);
      return out.copy(RAMP[i - 1][1]).lerp(RAMP[i][1], t);
    }
  }
  return out.copy(RAMP[RAMP.length - 1][1]);
}

export function buildTerrainGeometry(segX = 180, segZ = 132) {
  const geo = new THREE.PlaneGeometry(TERRAIN_W, TERRAIN_D, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  const contour = new THREE.Color("#5b5a4c");
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const raw = rawHeight(x, z);
    const h = heightAt(x, z);
    // soften the rim so the block reads as a cut-out of land
    const edge = Math.min(1, Math.min(TERRAIN_W / 2 - Math.abs(x), TERRAIN_D / 2 - Math.abs(z)) / 1.2);
    pos.setY(i, h * (0.35 + 0.65 * edge) - (1 - edge) * 0.15);
    rampColor(raw, c);
    // thin contour lines every 0.22 units
    const f = Math.abs(raw / 0.22 - Math.round(raw / 0.22));
    if (f < 0.06) c.lerp(contour, 0.22);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Samples a road segment so it drapes over the terrain. */
export function drapedLine(ax: number, az: number, bx: number, bz: number, lift = 0.07, samples = 24): [number, number, number][] {
  const pts: [number, number, number][] = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
    pts.push([x, groundAt(x, z) + lift, z]);
  }
  return pts;
}
