import { useFrame, useThree } from "@react-three/fiber";
import { useLayoutEffect, useRef, useState } from "react";
import * as THREE from "three";

const point = new THREE.Vector3();

interface Entry { el: HTMLElement; x: number; y: number; z: number; w: number; h: number; front: boolean; minor: boolean; shift: number; spots: [number, number][] }
const SPOTS = [0, 0.07, -0.07, 0.14, -0.14, 0.21, -0.21, 0.27, -0.27];   // tried from the middle outwards
const labels = new WeakMap<HTMLElement, Set<Entry>>();   // every label of one canvas

/** False once the place itself is behind the camera or well off the edge, so its name does not cling to the edge. */
const inView = (e: Entry, size: { width: number; height: number }) =>
  e.z <= 1 && e.x > -20 && e.x < size.width + 20 && e.y > -20 && e.y < size.height + 20;

/** Keeps labels readable: names move up until they are clear of each other, and road lengths slide along their road. */
export function LabelLayout() {
  useFrame(({ gl, size }) => {
    const all = [...(labels.get(gl.domElement) ?? [])];
    // lowest on screen first: it keeps its spot, and those behind it move up
    const names = all.filter((e) => !e.minor && inView(e, size)).sort((a, b) => Number(b.front) - Number(a.front) || b.y - a.y);
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    const clash = (a: { x: number; y: number; w: number; h: number }) =>
      placed.find((p) => Math.abs(p.x - a.x) < (p.w + a.w) / 2 + 3 && Math.abs(p.y - a.y) < (p.h + a.h) / 2 + 2);
    for (const e of names) {
      const box = { x: Math.min(Math.max(e.x, e.w / 2 + 6), size.width - e.w / 2 - 6), y: e.y, w: e.w, h: e.h };
      for (let i = 0, hit = clash(box); hit && i < 8; i++, hit = clash(box)) box.y = hit.y - (hit.h + box.h) / 2 - 3;
      placed.push(box);
      e.shift += (box.y - e.y - e.shift) * 0.2;
      move(e, box.x, e.y + e.shift);
    }
    for (const e of all) {
      e.el.style.visibility = inView(e, size) ? "visible" : "hidden";
      if (!e.minor) continue;
      const spots = e.spots.map(([x, y]) => ({ x, y, w: e.w, h: e.h })).filter((s) => !clash(s));
      // best is a spot that is also off the buildings just below each name
      const free = spots.find((s) => !names.some((n) => Math.abs(n.x - s.x) < 30 && s.y > n.y && s.y - n.y < 44)) ?? spots[0];
      e.el.style.opacity = free ? "1" : "0";
      if (free) placed.push(free);
      move(e, free?.x ?? e.x, free?.y ?? e.y);
    }
  });
  return null;
}

function move(e: Entry, x: number, y: number) {
  e.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
}

/**
 * Text label pinned to a 3D object. It is one plain DOM element rather than drei's <Html>, which mounts a
 * separate React root per label and throws a removeChild error whenever the map is closed.
 */
export function MapLabel({ y, text, value, count = 0, color, className, front = false, minor = false, slide = 0 }: {
  y: number; text: string; value?: string; count?: number; color?: string; className: string; front?: boolean; minor?: boolean;
  slide?: number;   // length of the road a minor label may move along to stay visible
}) {
  const anchor = useRef<THREE.Group>(null);
  const canvas = useThree((s) => s.gl.domElement);
  const [entry] = useState((): Entry => ({ el: document.createElement("div"), x: 0, y: 0, z: 2, w: 0, h: 0, front, minor, shift: 0, spots: [] }));
  const el = entry.el;

  useLayoutEffect(() => {
    canvas.parentElement?.appendChild(el);
    const group = labels.get(canvas) ?? new Set();
    labels.set(canvas, group.add(entry));
    return () => { group.delete(entry); el.remove(); };
  }, [canvas, el, entry]);

  useLayoutEffect(() => {
    el.className = `pointer-events-none absolute left-0 top-0 whitespace-nowrap transition-opacity ${className}`;
    el.style.background = color ?? "";
    el.textContent = text;
    if (value !== undefined) {
      const v = document.createElement("span");
      v.className = "num ml-2 text-[13px] font-semibold text-glow";
      v.textContent = value;
      el.appendChild(v);
    }
    if (count > 0) {
      const badge = document.createElement("span");
      badge.className = "num ml-1.5 text-coral";
      badge.textContent = `●${count}`;
      el.appendChild(badge);
    }
    entry.w = el.offsetWidth;
    entry.h = el.offsetHeight;
  }, [entry, el, text, value, count, color, className]);

  useFrame(({ camera, size }) => {
    if (!anchor.current) return;
    anchor.current.getWorldPosition(point).project(camera);
    el.style.zIndex = front ? "2000" : String(Math.round((1 - point.z) * 1000));  // nearer labels on top
    entry.x = ((point.x + 1) / 2) * size.width;
    entry.y = ((1 - point.y) / 2) * size.height;
    entry.z = point.z;
    if (!minor) return;
    entry.spots = (slide ? SPOTS : [0]).map((t) => {
      anchor.current!.localToWorld(point.set(t * slide, 0, 0)).project(camera);
      return [((point.x + 1) / 2) * size.width, ((1 - point.y) / 2) * size.height];
    });
  });

  return <group ref={anchor} position={[0, y, 0]} />;
}
