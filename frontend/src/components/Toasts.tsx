import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { useSim } from "../state/SimulationContext";

const ICON = { success: CheckCircle2, error: XCircle, info: Info, warning: AlertTriangle };
const COLOR = { success: "text-green", error: "text-chestnut", info: "text-teal", warning: "text-copper" };

export function Toasts() {
  const { toasts, dismissToast } = useSim();
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-[60] flex w-[360px] flex-col gap-2" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const Icon = ICON[t.tone];
          return (
            <motion.div key={t.id} layout initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }}
              className="pointer-events-auto flex gap-3 rounded-xl border border-line bg-white p-3.5 shadow-lg shadow-charcoal/10">
              <Icon size={18} className={`mt-0.5 shrink-0 ${COLOR[t.tone]}`} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{t.title}</div>
                {t.detail && <div className="mt-0.5 text-[13px] leading-snug text-muted">{t.detail}</div>}
              </div>
              <button onClick={() => dismissToast(t.id)} className="text-muted hover:text-charcoal" aria-label="Dismiss"><X size={14} /></button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
