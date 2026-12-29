import { P } from "../styles/palette";
import { SyncIndicator } from "./LiveSync";
import { AnimatePresence, motion } from "motion/react";
import {
  Bell, ChevronsLeft, ChevronsRight, Clapperboard, FlaskConical, History, LayoutDashboard, Map, Plus, Siren, Truck, WifiOff, X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router";
import { useSim } from "../state/SimulationContext";
import { ErrorBoundary } from "./ErrorBoundary";
import { Button } from "./ui";
import { ReportEmergencyModal } from "./ReportEmergencyModal";
import { Toasts } from "./Toasts";

const NAV = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/map", label: "Disaster Map", icon: Map },
  { to: "/emergencies", label: "Emergencies", icon: Siren },
  { to: "/teams", label: "Rescue Teams", icon: Truck },
  { to: "/history", label: "History", icon: History },
  { to: "/replay", label: "Disaster Replay", icon: Clapperboard },
  { to: "/lab", label: "DSA Laboratory", icon: FlaskConical },
];

function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  return (
    <motion.aside
      animate={{ width: collapsed ? 76 : 248 }}
      transition={{ type: "spring", stiffness: 320, damping: 34 }}
      className="relative z-20 flex h-full shrink-0 flex-col border-r border-line bg-well text-ink"
    >
      <div className="flex h-16 items-center gap-3 overflow-hidden px-5">
        <svg viewBox="0 0 32 32" className="h-8 w-8 shrink-0">
          <rect width="32" height="32" rx="8" fill={P.raised} />
          <path d="M6 22 L13 12 L18 18 L21 14 L26 22 Z" fill={P.glow} />
          <circle cx="21" cy="9" r="2.5" fill={P.ink} />
        </svg>
        <AnimatePresence>
          {!collapsed && (
            <motion.div initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -6 }} className="whitespace-nowrap">
              <div className="font-medium text-[17px] leading-none">Kestrel Command</div>
              <div className="mt-1 text-xs tracking-wide text-muted">Disaster Response Simulator</div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <nav className="mt-4 flex-1 space-y-1 px-3">
        {NAV.map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end={to === "/"} title={collapsed ? label : undefined}
            className={({ isActive }) =>
              `group relative flex h-10 items-center gap-3 rounded-lg px-3 text-sm transition-colors ${isActive ? "text-ink" : "text-muted hover:bg-ink/5 hover:text-ink"}`}>
            {({ isActive }) => (
              <>
                {isActive && (
                  <motion.span layoutId="nav-active" className="absolute inset-0 rounded-lg bg-ink/[0.08]"
                    transition={{ type: "spring", stiffness: 400, damping: 34 }} />
                )}
                {isActive && <span className="absolute left-0 top-2.5 h-5 w-[3px] rounded-r bg-glow" />}
                <Icon size={18} strokeWidth={1.75} className="relative shrink-0" />
                {!collapsed && <span className="relative whitespace-nowrap">{label}</span>}
              </>
            )}
          </NavLink>
        ))}
      </nav>

      <button onClick={onToggle}
        className="m-3 flex h-9 items-center gap-2 rounded-lg px-3 text-xs text-muted transition hover:bg-ink/5 hover:text-ink"
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
        {collapsed ? <ChevronsRight size={16} /> : <><ChevronsLeft size={16} /> Collapse</>}
      </button>
    </motion.aside>
  );
}

function StatusPill() {
  const { state, connected } = useSim();
  if (!connected) {
    return <span className="inline-flex items-center gap-2 rounded-full bg-coral/10 px-3 py-1 text-xs font-medium text-coral"><WifiOff size={13} /> Backend offline</span>;
  }
  const st = state?.simulation.status ?? "idle";
  const color = st === "running" ? "bg-green" : st === "paused" ? "bg-gold" : "bg-muted";
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-line bg-glass px-3 py-1 text-xs font-medium">
      <span className="relative flex h-2 w-2">
        {st === "running" && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green opacity-60" />}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${color}`} />
      </span>
      <span className="capitalize">{st}</span>
      <span className="num text-muted">T+{state?.simulation.tick ?? 0}</span>
    </span>
  );
}

function Notifications() {
  const { state } = useSim();
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const events = state?.events ?? [];
  const latest = events[0]?.id ?? 0;
  const unread = events.filter((e) => e.id > seen).length;

  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const dot: Record<string, string> = { info: "bg-sky", success: "bg-green", warning: "bg-gold", critical: "bg-coral" };
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => { setOpen(!open); setSeen(latest); }}
        className="relative flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-glass transition hover:border-ink/30"
        aria-label="Notifications">
        <Bell size={17} strokeWidth={1.75} />
        {unread > 0 && !open && (
          <span className="num absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-coral px-1 text-xs font-semibold text-night">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6 }}
            className="absolute right-0 top-12 z-40 w-[360px] overflow-hidden rounded-xl border border-line bg-glass shadow-xl shadow-ink/10">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="font-medium text-[15px]">Operations log</span>
              <button onClick={() => setOpen(false)} className="text-muted hover:text-ink"><X size={15} /></button>
            </div>
            <ul className="max-h-[380px] overflow-y-auto py-1">
              {events.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">No events yet.</li>}
              {events.map((e) => (
                <li key={e.id} className="flex gap-3 px-4 py-2 text-[13px] leading-snug hover:bg-well">
                  <span className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${dot[e.level]}`} />
                  <span className="flex-1">{e.text}</span>
                  <span className="num shrink-0 text-xs text-muted">T+{e.tick}</span>
                </li>
              ))}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function TopBar() {
  const { state, setReportOpen } = useSim();
  const m = state?.metrics;
  return (
    <header className="sticky top-0 z-10 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-line bg-night/90 px-6 backdrop-blur">
      <div className="flex items-center gap-3">
        <StatusPill />
        <span className="hidden items-center gap-2 rounded-full border border-coral/25 bg-coral/[0.06] px-3 py-1 text-xs font-medium text-coral sm:inline-flex">
          <Siren size={13} /> <span className="num">{m?.critical_emergencies ?? "–"}</span> critical
        </span>
        <span className="hidden items-center gap-2 rounded-full border border-green/25 bg-green/[0.06] px-3 py-1 text-xs font-medium text-green md:inline-flex">
          <Truck size={13} /> <span className="num">{m ? `${m.available_teams}/${m.total_teams}` : "–"}</span> teams available
        </span>
      </div>
      <div className="flex items-center gap-2">
        <SyncIndicator />
        <Notifications />
        <Button variant="primary" icon={<Plus size={16} />} onClick={() => setReportOpen(true)}>
          <span className="hidden sm:inline">Report emergency</span>
        </Button>
      </div>
    </header>
  );
}

function OfflineBanner() {
  const { connected, error, state } = useSim();
  if (connected) return null;
  return (
    <div className="border-b border-coral/20 bg-coral/[0.06] px-6 py-3 text-sm text-coral">
      <strong className="font-semibold">{state ? "Connection to the C backend lost." : "Waiting for the C backend…"}</strong>{" "}
      {error} Start it with <code className="num rounded bg-night/60 px-1.5 py-0.5 text-xs">backend\build\drs_server.exe</code>.
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < 1100);
  const location = useLocation();
  return (
    <div className="flex h-full overflow-hidden">
      <Sidebar collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <OfflineBanner />
        <main className={`min-h-0 flex-1 ${location.pathname === "/replay" ? "overflow-y-auto bg-night" : "room-bg overflow-y-auto [scrollbar-gutter:stable]"}`}>
          <AnimatePresence mode="wait">
            <motion.div key={location.pathname}
              initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className={location.pathname === "/replay" ? "h-full" : "mx-auto max-w-[1440px] px-6 py-6 lg:px-8"}>
              <ErrorBoundary key={location.pathname}>{children}</ErrorBoundary>
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
      <ReportEmergencyModal />
      <Toasts />
    </div>
  );
}
