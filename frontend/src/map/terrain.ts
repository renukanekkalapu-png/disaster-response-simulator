// Procedural terrain for the 3D map. Purely visual: graph data (positions,
// roads, distances) always comes from the C backend.
import * as THREE from "three";

export const MAP_SCALE = 0.22;
export const WATER_LEVEL = -0.12;
export const TERRAIN_W = 38;
export const TERRAIN_D = 29;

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

/** Height of the land, used by the geometry and by everything standing on it. */
export const heightAt = rawHeight;

/** Height at which markers and roads sit (never below the water). */
export function groundAt(x: number, z: number) {
  return Math.max(heightAt(x, z), WATER_LEVEL + 0.04);
}

export function buildTerrainGeometry(surface?: (x: number, z: number) => number, segX = 304, segZ = 232) {
  const geo = new THREE.PlaneGeometry(TERRAIN_W, TERRAIN_D, segX, segZ);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const land = new Float32Array(pos.count);   // true height, which colours the land even where it is flattened
  for (let i = 0; i < pos.count; i++) {
    land[i] = heightAt(pos.getX(i), pos.getZ(i));
    pos.setY(i, land[i]);
  }
  geo.setAttribute("land", new THREE.BufferAttribute(land, 1));
  geo.computeVertexNormals();
  if (surface) for (let i = 0; i < pos.count; i++) pos.setY(i, surface(pos.getX(i), pos.getZ(i)));
  return geo;
}

const RIPPLE = `
  float ripple(vec2 p) {
    return noise(p * 2.6 + vec2(uTime * 0.35, uTime * 0.2)) + 0.5 * noise(p * 6.0 - vec2(uTime * 0.5, uTime * 0.28));
  }`;
const RIPPLE_NORMAL = `
  vec2 q = vPlace.xz;
  float r0 = ripple(q);
  vec3 wave = normalize(vec3(r0 - ripple(q + vec2(0.05, 0.0)), 0.42, r0 - ripple(q + vec2(0.0, 0.05))));
  vec3 waterNormal = normalize((viewMatrix * vec4(wave, 0.0)).xyz);`;

/** Shared by the land and the water, so mist drifts across both and both fade into the night together. */
const ATMOSPHERE = `
  varying vec3 vPlace;
  varying float vLand;
  uniform float uTime;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float cloud(vec2 p) { return noise(p) * 0.55 + noise(p * 2.1 + 7.0) * 0.3 + noise(p * 4.3 + 19.0) * 0.15; }
  vec3 atmosphere(vec3 lit) {
    float drift = cloud(vPlace.xz * 0.32 + vec2(uTime * 0.05, uTime * 0.018));
    float mist = smoothstep(0.36, 0.78, drift) * (1.0 - smoothstep(0.0, 1.0, vLand));
    lit = mix(lit, vec3(0.16, 0.27, 0.32), mist * 0.5);
    vec2 e = abs(vPlace.xz) / vec2(${(TERRAIN_W / 2).toFixed(1)}, ${(TERRAIN_D / 2).toFixed(1)});
    float edge = pow(pow(e.x, 4.0) + pow(e.y, 4.0), 0.25);
    return mix(lit, uNight, smoothstep(0.66, 0.97, edge));
  }`;

export type AnimatedMaterial = THREE.MeshStandardMaterial & { userData: { time: { value: number } } };

function atmospheric(parameters: THREE.MeshStandardMaterialParameters, night: string, helpers: string, color: string, normal = "") {
  const m = new THREE.MeshStandardMaterial(parameters) as AnimatedMaterial;
  m.userData.time = { value: 0 };
  m.customProgramCacheKey = () => color + normal;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = m.userData.time;
    shader.uniforms.uNight = { value: new THREE.Color(night) };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float land;\nvarying vec3 vPlace;\nvarying float vLand;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLand = land;\nvPlace = (modelMatrix * vec4(position, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform vec3 uNight;\n${ATMOSPHERE}\n${helpers}`)
      .replace("#include <color_fragment>", color)
      .replace("#include <normal_fragment_maps>", normal)
      .replace("#include <opaque_fragment>", "outgoingLight = atmosphere(outgoingLight);\n#include <opaque_fragment>");
  };
  return m;
}

/**
 * Land material. Elevation colour and contour lines are worked out for every pixel rather than stored on the
 * mesh, so they stay crisp at any zoom. `painted` also draws the lakes, for land that has no water surface.
 */
export const createLandMaterial = (night: string, painted = false) => atmospheric({ roughness: 0.9 }, night, `${RIPPLE}
  float contour(float h, float every, float width) {
    float f = h / every;
    return 1.0 - smoothstep(width * 0.5, width * 0.5 + 1.0, abs(fract(f - 0.5) - 0.5) / max(fwidth(f), 1e-5));
  }`, `
  float h = vLand;
  vec3 land = mix(vec3(0.022, 0.050, 0.066), vec3(0.040, 0.082, 0.100), smoothstep(-0.2, 0.9, h));
  land = mix(land, vec3(0.095, 0.155, 0.180), smoothstep(0.9, 1.9, h));
  land = mix(land, vec3(0.420, 0.520, 0.560), smoothstep(1.8, 2.8, h));
  land *= 0.86 + 0.28 * cloud(vPlace.xz * 3.0);
  float lines = max(contour(h, 0.2, 0.4) * 0.10, contour(h, 1.0, 1.0) * 0.26);
  land = mix(land, vec3(0.42, 0.62, 0.66), lines);
  float shore = 1.0 - smoothstep(0.0, 0.06, abs(h - (${WATER_LEVEL.toFixed(3)})));
  diffuseColor.rgb = mix(land, vec3(0.22, 0.50, 0.56), shore * 0.6);
  float wet = ${painted ? "1.0 - smoothstep(-0.02, 0.0, h - (" + WATER_LEVEL.toFixed(3) + "))" : "0.0"};
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.006, 0.040, 0.072), wet);`,
  `${RIPPLE_NORMAL}\nnormal = normalize(mix(normal, waterNormal, wet));\nroughnessFactor = mix(roughnessFactor, 0.25, wet);`);

/** Flood water: small moving ripples that catch the moonlight. */
export const createWaterMaterial = (night: string) => atmospheric(
  { color: "#0F3A50", transparent: true, opacity: 0.86, roughness: 0.22, metalness: 0.1 }, night, RIPPLE, "",
  `${RIPPLE_NORMAL}\nnormal = waterNormal;`);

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
