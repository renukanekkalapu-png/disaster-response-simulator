import { Box, Square } from "lucide-react";
import { Component, useState, type ReactNode } from "react";

export type ViewMode = "3d" | "2d";

const KEY = "kestrel.view";
const hasWebGL = (() => {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
})();

/** 3D or 2D, remembered across pages so one switch changes every map. */
export function useViewMode() {
  const [mode, set] = useState<ViewMode>(() => (hasWebGL && localStorage.getItem(KEY) !== "2d" ? "3d" : "2d"));
  return [mode, (m: ViewMode) => { localStorage.setItem(KEY, m); set(m); }] as const;
}

export function ViewToggle({ mode, onChange, labels = ["3D", "2D"], className = "" }: {
  mode: ViewMode; onChange: (m: ViewMode) => void; labels?: [string, string]; className?: string;
}) {
  const button = (m: ViewMode, icon: ReactNode, label: string) => (
    <button onClick={() => onChange(m)} disabled={m === "3d" && !hasWebGL} aria-pressed={mode === m}
      className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition disabled:opacity-40 ${mode === m ? "bg-raised text-ink" : "text-muted hover:text-ink"}`}>
      {icon} {label}
    </button>
  );
  return (
    <div className={`inline-flex rounded-lg border border-line bg-glass p-1 ${className}`}>
      {button("3d", <Box size={14} />, labels[0])}
      {button("2d", <Square size={14} />, labels[1])}
    </div>
  );
}

/** Falls back to 2D if the 3D scene throws (e.g. WebGL context failure). */
export class MapErrorBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}
