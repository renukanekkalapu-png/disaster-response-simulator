import { useFrame, useThree } from "@react-three/fiber";
import { useLayoutEffect, useRef, useState } from "react";
import * as THREE from "three";

const point = new THREE.Vector3();

/**
 * Text label pinned to a 3D object. It is one plain DOM element rather than drei's <Html>, which mounts a
 * separate React root per label and throws a removeChild error whenever the map is closed.
 */
export function MapLabel({ y, text, value, count = 0, color, className, front = false }: {
  y: number; text: string; value?: string; count?: number; color?: string; className: string; front?: boolean;
}) {
  const anchor = useRef<THREE.Group>(null);
  const canvas = useThree((s) => s.gl.domElement);
  const [el] = useState(() => document.createElement("div"));

  useLayoutEffect(() => {
    canvas.parentElement?.appendChild(el);
    return () => el.remove();
  }, [canvas, el]);

  useLayoutEffect(() => {
    el.className = `pointer-events-none absolute left-0 top-0 whitespace-nowrap ${className}`;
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
  }, [el, text, value, count, color, className]);

  useFrame(({ camera, size }) => {
    if (!anchor.current) return;
    anchor.current.getWorldPosition(point).project(camera);
    el.style.visibility = point.z > 1 ? "hidden" : "visible";   // behind the camera
    el.style.zIndex = front ? "2000" : String(Math.round((1 - point.z) * 1000));  // nearer labels on top
    el.style.transform =
      `translate(${((point.x + 1) / 2) * size.width}px, ${((1 - point.y) / 2) * size.height}px) translate(-50%, -50%)`;
  });

  return <group ref={anchor} position={[0, y, 0]} />;
}
