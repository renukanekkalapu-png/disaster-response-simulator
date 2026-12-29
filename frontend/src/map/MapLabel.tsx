import { useFrame, useThree } from "@react-three/fiber";
import { useLayoutEffect, useRef, useState } from "react";
import * as THREE from "three";

const point = new THREE.Vector3();

interface Entry { el: HTMLElement; x: number; y: number; z: number; w: number; h: number; front: boolean; minor: boolean; shift: number }
const labels = new WeakMap<HTMLElement, Set<Entry>>();   // every label of one canvas

/** Keeps labels readable: names move up until they are clear of each other, and road lengths hide behind names. */
export function LabelLayout() {
  useFrame(({ gl, size }) => {
    const all = [...(labels.get(gl.domElement) ?? [])];
    // lowest on screen first: it keeps its spot, and those behind it move up
    const names = all.filter((e) => !e.minor && e.z <= 1).sort((a, b) => Number(b.front) - Number(a.front) || b.y - a.y);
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
      e.el.style.visibility = e.z > 1 ? "hidden" : "visible";   // behind the camera
      if (!e.minor) continue;
      e.el.style.opacity = clash(e) ? "0" : "1";
      move(e, e.x, e.y);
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
export function MapLabel({ y, text, value, count = 0, color, className, front = false, minor = false }: {
  y: number; text: string; value?: string; count?: number; color?: string; className: string; front?: boolean; minor?: boolean;
}) {
  const anchor = useRef<THREE.Group>(null);
  const canvas = useThree((s) => s.gl.domElement);
  const [entry] = useState((): Entry => ({ el: document.createElement("div"), x: 0, y: 0, z: 2, w: 0, h: 0, front, minor, shift: 0 }));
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
  });

  return <group ref={anchor} position={[0, y, 0]} />;
}
