import { Monitor, Radio, Terminal, Timer } from "lucide-react";
import { useEffect, useState } from "react";
import { useSim } from "../state/SimulationContext";
import type { LiveEventMeta } from "../types/api";

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

function ago(ts: number, now: number) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`;
}

const SOURCE_LABEL: Record<string, string> = { TERMINAL: "Terminal", FRONTEND: "Frontend", SIMULATION: "Simulation" };

/** Compact top-bar indicator: backend link + live event stream + last event. */
export function SyncIndicator() {
  const { connected, sync } = useSim();
  const now = useNow();
  const live = connected && sync.status === "live";
  const tone = live ? "border-green/25 bg-green/[0.06] text-green" : "border-ochre/30 bg-ochre/[0.08] text-[#8a7a12]";
  const last = sync.lastEvent;
  const title = live
    ? `Backend connected · live sync active (Server-Sent Events)${last ? ` · last event #${last.seq} ${last.type} from ${SOURCE_LABEL[last.source] ?? last.source}` : ""}`
    : connected ? "Backend connected · live event stream reconnecting" : "Backend disconnected · reconnecting";
  return (
    <span title={title} className={`hidden items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium lg:inline-flex ${tone}`}>
      <span className="relative flex h-2 w-2">
        {live && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green opacity-50" />}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${live ? "bg-green" : "bg-ochre"}`} />
      </span>
      {live ? "Live sync" : connected ? "Sync reconnecting" : "Backend disconnected"}
      {live && (
        <span className="font-normal text-charcoal/60">
          · {last && sync.lastEventAt ? `${SOURCE_LABEL[last.source] ?? last.source} ${ago(sync.lastEventAt, now)}` : "no events yet"}
        </span>
      )}
    </span>
  );
}

function SourceIcon({ source }: { source: string }) {
  if (source === "TERMINAL") return <Terminal size={13} />;
  if (source === "SIMULATION") return <Timer size={13} />;
  return <Monitor size={13} />;
}

function line(e: LiveEventMeta) {
  return e.ok ? e.message : `Failed: ${e.message}`;
}

/** Compact feed of operations from both interfaces (Overview dashboard). */
export function ActivityFeed({ limit = 7 }: { limit?: number }) {
  const { activity, sync } = useSim();
  const now = useNow(5000);
  const items = [...activity].filter((e) => e.source !== "SIMULATION" || e.ok).reverse().slice(0, limit);
  return (
    <div className="panel p-5">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <div className="eyebrow">Live activity</div>
          <h3 className="font-serif text-lg leading-tight">Terminal & frontend operations</h3>
        </div>
        <span className={`inline-flex items-center gap-1.5 text-xs ${sync.status === "live" ? "text-green" : "text-muted"}`}>
          <Radio size={13} /> {sync.status === "live" ? "streaming" : "reconnecting"}
        </span>
      </div>
      {items.length === 0 ? (
        <p className="py-4 text-sm text-muted">
          No operations yet. Type a command in the backend terminal (e.g. <code className="num text-xs">report "Old Town" critical "Building collapse"</code>) or use any button here.
        </p>
      ) : (
        <ul className="divide-y divide-line/70">
          {items.map((e) => (
            <li key={e.seq} className="flex items-start gap-3 py-2 text-[13px] leading-snug">
              <span className={`mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide ${
                e.source === "TERMINAL" ? "bg-ochre/15 text-[#7a6b0e]" : e.source === "FRONTEND" ? "bg-teal/12 text-teal" : "bg-charcoal/5 text-muted"}`}>
                <SourceIcon source={e.source} /> {SOURCE_LABEL[e.source] ?? e.source}
              </span>
              <span className={`flex-1 ${e.ok ? "" : "text-chestnut"}`}>{line(e)}</span>
              <span className="num shrink-0 text-[11px] text-muted">{ago(e.timestamp, now)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
