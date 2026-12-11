import { motion } from "motion/react";
import type { EmergencyStatus } from "../types/api";
import { STATUS_ORDER } from "./ui";

const STRUCTURE: Record<EmergencyStatus, string> = {
  Reported: "Hash Table",
  Queued: "FIFO Queue",
  Prioritised: "Min Heap",
  Assigned: "Greedy + Dijkstra",
  "In Progress": "Route on Graph",
  Completed: "Linked List",
};

/** Reported → Queued → Prioritised → Assigned → In Progress → Completed */
export function LifecycleStepper({ status, compact = false }: { status?: EmergencyStatus; compact?: boolean }) {
  const current = status ? STATUS_ORDER.indexOf(status) : -1;
  return (
    <ol className="flex w-full items-start">
      {STATUS_ORDER.map((s, i) => {
        const done = i < current, active = i === current;
        return (
          <li key={s} className="relative flex flex-1 flex-col items-center text-center">
            {i > 0 && (
              <span className="absolute right-1/2 top-[9px] h-[2px] w-full bg-line">
                <motion.span className="block h-full bg-green" initial={false} animate={{ width: i <= current ? "100%" : "0%" }} transition={{ duration: 0.4 }} />
              </span>
            )}
            <motion.span initial={false}
              animate={{ scale: active ? 1.15 : 1, backgroundColor: done ? "#356A48" : active ? "#9B4A25" : "#FFFFFF" }}
              className={`relative z-[1] flex h-5 w-5 items-center justify-center rounded-full border-2 ${done ? "border-green" : active ? "border-chestnut" : "border-line"}`}>
              {done && <svg viewBox="0 0 12 12" className="h-2.5 w-2.5"><path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="white" strokeWidth="1.8" /></svg>}
            </motion.span>
            <span className={`mt-2 text-[11.5px] leading-tight ${active ? "font-semibold text-charcoal" : done ? "text-charcoal" : "text-muted"}`}>{s}</span>
            {!compact && <span className="mt-0.5 text-[10.5px] text-muted">{STRUCTURE[s]}</span>}
          </li>
        );
      })}
    </ol>
  );
}
