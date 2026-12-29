import { AnimatePresence, motion } from "motion/react";
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Steps through a backend execution trace.
 * index = -1 shows the initial state; index = count-1 shows the final state.
 */
export function useTracePlayer(count: number, speedMs = 700) {
  const [index, setIndex] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(speedMs);
  const countRef = useRef(count);
  countRef.current = count;

  useEffect(() => { setIndex(-1); setPlaying(false); }, [count]);

  useEffect(() => {
    if (!playing) return;
    const t = window.setInterval(() => {
      setIndex((i) => {
        if (i >= countRef.current - 1) { setPlaying(false); return i; }
        return i + 1;
      });
    }, speed);
    return () => window.clearInterval(t);
  }, [playing, speed]);

  const play = useCallback(() => {
    setIndex((i) => (i >= countRef.current - 1 ? -1 : i));
    setPlaying(true);
  }, []);
  return {
    index, playing, speed, setSpeed, setIndex,
    play,
    pause: () => setPlaying(false),
    reset: () => { setPlaying(false); setIndex(-1); },
    next: () => setIndex((i) => Math.min(countRef.current - 1, i + 1)),
    prev: () => setIndex((i) => Math.max(-1, i - 1)),
    end: () => { setPlaying(false); setIndex(countRef.current - 1); },
    done: index >= count - 1,
  };
}

export type Player = ReturnType<typeof useTracePlayer>;

export function PlayerControls({ player, count }: { player: Player; count: number }) {
  const disabled = count === 0;
  const base = "flex h-8 items-center justify-center rounded-md border transition disabled:opacity-40";
  const btn = `${base} w-8 border-line bg-glass text-ink hover:border-ink/30`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button className={btn} onClick={player.reset} disabled={disabled} aria-label="Reset" title="Reset"><RotateCcw size={14} /></button>
      <button className={btn} onClick={player.prev} disabled={disabled || player.index < 0} aria-label="Previous step" title="Previous step"><ChevronLeft size={15} /></button>
      {player.playing ? (
        <button className={`${base} gap-1.5 border-line bg-glass px-3 text-[13px] font-medium text-ink`} onClick={player.pause} disabled={disabled}><Pause size={14} /> Pause</button>
      ) : (
        <button className={`${base} gap-1.5 border-glow bg-glow px-3 text-[13px] font-medium text-night hover:bg-glow/85`} onClick={player.play} disabled={disabled}>
          <Play size={14} /> {player.done && count > 0 ? "Replay" : "Play"}
        </button>
      )}
      <button className={btn} onClick={player.next} disabled={disabled || player.done} aria-label="Next step" title="Next step"><ChevronRight size={15} /></button>
      <span className="num ml-1 text-xs text-muted">step {Math.max(0, player.index + 1)} / {count}</span>
      <select className="ml-auto h-8 rounded-md border border-line bg-glass px-2 text-xs" value={player.speed}
        onChange={(e) => player.setSpeed(Number(e.target.value))} aria-label="Speed">
        <option value={1200}>0.5×</option>
        <option value={700}>1×</option>
        <option value={350}>2×</option>
        <option value={150}>4×</option>
      </select>
    </div>
  );
}

export function Complexity({ items }: { items: { label: string; value: string }[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((c) => (
        <span key={c.label} className="inline-flex items-center gap-2 rounded-md border border-line bg-well px-2 py-1 text-xs">
          <span className="text-muted">{c.label}</span>
          <span className="num font-semibold text-ink">{c.value}</span>
        </span>
      ))}
    </div>
  );
}

/** Scrolling list of human-readable step descriptions with the current one highlighted. */
export function StepLog({ lines, index, empty = "Run an operation to see its trace." }: { lines: string[]; index: number; empty?: string }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>(`[data-i="${index}"]`);
    if (el && ref.current) ref.current.scrollTo({ top: el.offsetTop - ref.current.clientHeight / 2, behavior: "smooth" });
  }, [index]);
  if (lines.length === 0) return <div className="rounded-lg border border-dashed border-line p-4 text-center text-[13px] text-muted">{empty}</div>;
  return (
    <ol ref={ref} className="relative max-h-[300px] space-y-0.5 overflow-y-auto pr-1">
      {lines.map((l, i) => (
        <li key={i} data-i={i}
          className={`flex gap-2.5 rounded-md px-2 py-1.5 text-[13px] leading-snug transition-colors ${i === index ? "bg-raised text-ink" : i < index ? "text-ink" : "text-muted"}`}>
          <span className={`num w-6 shrink-0 text-right ${i === index ? "text-muted" : "text-muted"}`}>{i + 1}</span>
          <span>{l}</span>
        </li>
      ))}
    </ol>
  );
}

/** Height of a graph in the Lab: fills whatever the title, tabs and controls leave free. */
export const LAB_GRAPH_HEIGHT = "max(340px, calc(100dvh - 344px))";

export function LabSection({ title, summary, complexity, controls, visual, side, source }: {
  title: string; summary: ReactNode; complexity: { label: string; value: string }[];
  controls?: ReactNode; visual: ReactNode; side: ReactNode; source?: string;
}) {
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
      <div className="min-w-0 space-y-4">
        {/* title, controls and animation share one card so they are visible together on a laptop screen */}
        <div className="panel overflow-hidden p-4">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h2 className="text-xl">{title}</h2>
            <Complexity items={complexity} />
          </div>
          {controls && <div className="mt-3">{controls}</div>}
          <div className="mt-3 border-t border-line pt-1">{visual}</div>
        </div>
        <div className="panel p-4">
          <div className="mb-2 flex items-center justify-between gap-3">
            <span className="eyebrow">How it works</span>
            {source && <span className="num rounded-md bg-raised px-2 py-1 text-xs text-ink">{source}</span>}
          </div>
          <div className="text-sm leading-relaxed text-muted">{summary}</div>
        </div>
      </div>
      <div className="space-y-4">{side}</div>
    </div>
  );
}

/** Small fact tile. Its size in the grid shows how much the number matters. */
export function Tile({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`panel min-w-0 px-3 py-2 ${className}`}>
      <div className="truncate text-xs text-muted">{label}</div>
      <div className="num mt-1 flex h-10 items-baseline leading-10">{children}</div>
    </div>
  );
}

export function Callout({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" | "ok" }) {
  const cls = tone === "warn" ? "border-gold/50 bg-gold/10" : tone === "ok" ? "border-glow/30 bg-glow/[0.07]" : "border-sky/25 bg-sky/[0.06]";
  return (
    <AnimatePresence mode="wait">
      <motion.div key={String(children)} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        className={`rounded-lg border px-3 py-2 text-[13px] leading-relaxed ${cls}`}>
        {children}
      </motion.div>
    </AnimatePresence>
  );
}


/**
 * Calls adopt(item) whenever a NEW live result arrives (identified by seq) after
 * the component mounted - e.g. an algorithm run typed in the backend terminal.
 */
export function useLiveAdopt<T extends { seq: number }>(item: T | undefined, adopt: (item: T) => void) {
  const seen = useRef(item?.seq ?? 0);
  useEffect(() => {
    if (item && item.seq > seen.current) {
      seen.current = item.seq;
      adopt(item);
    }
  }, [item?.seq]); // eslint-disable-line react-hooks/exhaustive-deps
}
