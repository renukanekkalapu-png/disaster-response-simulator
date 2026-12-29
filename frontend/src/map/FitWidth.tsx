import { useThree } from "@react-three/fiber";
import { useLayoutEffect } from "react";
import * as THREE from "three";

/** Widens the view when the panel is narrower than `aspect`, so places at the edges are never cut off. */
export function FitWidth({ fov, aspect }: { fov: number; aspect: number }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const { width, height } = useThree((s) => s.size);
  useLayoutEffect(() => {
    const half = Math.tan(THREE.MathUtils.degToRad(fov / 2)) * Math.max(1, aspect / (width / height));
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(half));
    camera.updateProjectionMatrix();
  }, [camera, width, height, fov, aspect]);
  return null;
}
