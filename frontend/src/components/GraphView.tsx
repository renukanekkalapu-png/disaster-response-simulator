import { lazy, Suspense } from "react";
import { MapErrorBoundary, useViewMode, ViewToggle } from "../map/support";
import { GraphCanvas, type GraphProps } from "./GraphCanvas";

const Graph3D = lazy(() => import("../map/Graph3D"));

/** The road network in 3D or 2D. Both views take the same props, so an algorithm is described once. */
export function GraphView(props: GraphProps) {
  const [mode, setMode] = useViewMode();
  const flat = <GraphCanvas {...props} />;
  return (
    <div className="relative">
      {mode === "3d" ? (
        <MapErrorBoundary fallback={flat}>
          <Suspense fallback={<div style={{ height: props.height }} />}>
            <Graph3D {...props} />
          </Suspense>
        </MapErrorBoundary>
      ) : flat}
      <ViewToggle mode={mode} onChange={setMode} className="absolute bottom-2 right-2 z-10" />
    </div>
  );
}
