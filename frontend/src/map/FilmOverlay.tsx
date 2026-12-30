import { AnimatePresence, motion } from "motion/react";
import { Pause, Play, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LENGTH, type Cut, type Film } from "./film";

/** Captions and controls over the disaster film. Also keeps clicks off the map underneath. */
export function FilmOverlay({ film, cut, captions, onStop }: { film: Film; cut: Cut; captions: [string, string][]; onStop: () => void }) {
  const [paused, setPaused] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const toggle = () => { film.paused = !film.paused; setPaused(film.paused); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onStop();
      if (e.key === " ") { e.preventDefault(); toggle(); }
    };
    let frame = requestAnimationFrame(function draw() {
      if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, film.t / LENGTH)})`;
      frame = requestAnimationFrame(draw);
    });
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); cancelAnimationFrame(frame); };
  }, [film, onStop]); // eslint-disable-line react-hooks/exhaustive-deps

  const [title, text] = captions[cut.scene];
  const control = "inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-glass/80 px-4 text-sm font-medium text-ink backdrop-blur transition hover:bg-raised";
  return (
    <div className="absolute inset-0 z-[3000]" role="dialog" aria-label="Disaster film">
      <motion.div className="pointer-events-none absolute inset-0 bg-night" initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ duration: 1.4, ease: "easeOut" }} />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-72 bg-gradient-to-t from-night via-night/70 to-transparent" />
      <div className="absolute right-6 top-6 flex gap-2">
        <button className={control} onClick={(e) => { e.currentTarget.blur(); toggle(); }}>{paused ? <Play size={15} /> : <Pause size={15} />} {paused ? "Play" : "Pause"}</button>
        <button className={control} onClick={onStop}><X size={15} /> Skip</button>
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-14 px-8 text-center" aria-live="polite">
        <AnimatePresence mode="wait">
          <motion.div key={cut.scene} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}>
            <h2 className="text-[44px] font-medium leading-tight tracking-tight text-ink">{title}</h2>
            <p className="mx-auto mt-2 max-w-3xl text-balance text-xl text-ink/80">{text}</p>
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="absolute inset-x-0 bottom-0 h-1 bg-line/60"><div ref={bar} className="h-full origin-left bg-glow" style={{ transform: "scaleX(0)" }} /></div>
    </div>
  );
}
