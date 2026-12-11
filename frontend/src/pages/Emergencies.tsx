import { AnimatePresence, motion } from "motion/react";
import { Hash, Search, X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { CoordinatorActions } from "../components/CoordinatorActions";
import { LifecycleStepper } from "../components/Lifecycle";
import { ReportForm } from "../components/ReportEmergencyModal";
import { Button, EmptyState, PageHeader, Panel, SeverityBadge, StatusBadge, STATUS_ORDER } from "../components/ui";
import { api } from "../services/api";
import { useSim } from "../state/SimulationContext";
import type { EmergencyStatus, HashTrace, Severity } from "../types/api";

const SEVS: (Severity | "All")[] = ["All", "Critical", "High", "Medium", "Low"];

export default function Emergencies() {
  const { state, actions, busy, selectedEmergency, setSelectedEmergency } = useSim();
  const [sev, setSev] = useState<Severity | "All">("All");
  const [status, setStatus] = useState<EmergencyStatus | "All">("All");
  const [query, setQuery] = useState("");
  const [lookup, setLookup] = useState<{ found: boolean; hash: HashTrace; id: string } | null>(null);

  const list = useMemo(() => (state?.emergencies ?? [])
    .filter((e) => (sev === "All" || e.severity === sev) && (status === "All" || e.status === status))
    .sort((a, b) => b.seq - a.seq), [state, sev, status]);

  const selected = state?.emergencies.find((e) => e.id === selectedEmergency) ?? null;
  const op = state?.operations.find((o) => o.emergency_id === selectedEmergency);
  const atFront = selected && state?.queue[0] === selected.id;
  const atRoot = selected && state?.heap[0] === selected.id;

  const search = async (ev: FormEvent) => {
    ev.preventDefault();
    let id = query.trim().toUpperCase();
    if (!id) return;
    if (/^\d+$/.test(id)) id = `EM-${id}`;
    try {
      const r = await api.getEmergency(id);
      setLookup({ found: true, hash: r.hash, id });
      setSelectedEmergency(id);
    } catch (e) {
      const body = (e as { body?: { hash?: HashTrace } }).body;
      setLookup({ found: false, hash: body?.hash ?? { key: id, bucket: -1, steps: [] }, id });
    }
  };

  const comparisons = lookup?.hash.steps.filter((s) => s.type === "compare").length ?? 0;

  return (
    <>
      <PageHeader eyebrow="Steps 1–7 · Emergency lifecycle" title="Emergencies"
        description="Every record lives in the C hash table. New reports join the FIFO queue; assessment moves them into the min heap; dispatch pops the heap root." />

      <div className="mb-6"><CoordinatorActions /></div>

      <div className="grid gap-6 xl:grid-cols-[1fr_400px]">
        <div className="space-y-6">
          <Panel bodyClass="p-0">
            <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-4">
              <form onSubmit={search} className="relative min-w-[240px] flex-1">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <input className="input num pl-9 pr-24" placeholder="Search by ID, e.g. EM-1004" value={query} onChange={(e) => setQuery(e.target.value)} />
                <button type="submit" className="absolute right-1.5 top-1/2 inline-flex h-7 -translate-y-1/2 items-center gap-1 rounded-md bg-charcoal px-2.5 text-xs font-medium text-white">
                  <Hash size={12} /> Hash lookup
                </button>
              </form>
              <select className="input w-auto" value={sev} onChange={(e) => setSev(e.target.value as Severity | "All")} aria-label="Filter severity">
                {SEVS.map((s) => <option key={s} value={s}>{s === "All" ? "All severities" : s}</option>)}
              </select>
              <select className="input w-auto" value={status} onChange={(e) => setStatus(e.target.value as EmergencyStatus | "All")} aria-label="Filter status">
                <option value="All">All statuses</option>
                {STATUS_ORDER.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>

            <AnimatePresence>
              {lookup && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden border-b border-line bg-paper">
                  <div className="flex items-start gap-3 px-5 py-3 text-[13px]">
                    <Hash size={16} className="mt-0.5 text-teal" />
                    <div className="flex-1">
                      {lookup.found ? <strong className="num">{lookup.id}</strong> : <strong className="num text-chestnut">{lookup.id} not found</strong>}
                      <span className="text-muted"> — hash(“{lookup.hash.key}”) = <span className="num text-charcoal">{lookup.hash.bucket}</span>,
                        {" "}{comparisons} key comparison{comparisons === 1 ? "" : "s"} in that bucket’s chain. </span>
                      <Link to="/lab?tab=hash" className="text-teal hover:underline">Step through it</Link>
                    </div>
                    <button onClick={() => setLookup(null)} className="text-muted hover:text-charcoal" aria-label="Close"><X size={14} /></button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left">
                    <th className="eyebrow px-5 py-3 font-semibold">ID</th>
                    <th className="eyebrow px-3 py-3 font-semibold">Location</th>
                    <th className="eyebrow px-3 py-3 font-semibold">Severity</th>
                    <th className="eyebrow px-3 py-3 font-semibold">Status</th>
                    <th className="eyebrow px-5 py-3 text-right font-semibold">Team</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((e) => (
                    <tr key={e.id} onClick={() => setSelectedEmergency(e.id)}
                      className={`cursor-pointer border-b border-line transition-colors last:border-0 ${selectedEmergency === e.id ? "bg-copper/[0.07]" : "hover:bg-paper"}`}>
                      <td className="num px-5 py-3 font-semibold">{e.id}</td>
                      <td className="px-3 py-3">{e.location}</td>
                      <td className="px-3 py-3"><SeverityBadge severity={e.severity} /></td>
                      <td className="px-3 py-3"><StatusBadge status={e.status} /></td>
                      <td className="px-5 py-3 text-right text-muted">{e.team ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {list.length === 0 && <div className="p-5"><EmptyState title="No matching emergencies" /></div>}
            </div>
          </Panel>
        </div>

        <div className="space-y-6">
          <AnimatePresence mode="wait">
            {selected ? (
              <motion.div key={selected.id} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }}>
                <Panel eyebrow="Emergency record" title={<span className="num">{selected.id}</span>}
                  action={<button onClick={() => setSelectedEmergency(null)} className="text-muted hover:text-charcoal" aria-label="Close"><X size={16} /></button>}>
                  <div className="mb-5"><LifecycleStepper status={selected.status} /></div>
                  <dl className="grid grid-cols-[110px_1fr] gap-y-2.5 text-sm">
                    <dt className="text-muted">Location</dt><dd>{selected.location}</dd>
                    <dt className="text-muted">Severity</dt>
                    <dd className="flex items-center gap-2">
                      <SeverityBadge severity={selected.severity} />
                      <span className="num text-xs text-muted">score {selected.priority}</span>
                    </dd>
                    <dt className="text-muted">Status</dt><dd><StatusBadge status={selected.status} /></dd>
                    <dt className="text-muted">Description</dt><dd className="leading-relaxed">{selected.description}</dd>
                    {selected.people > 0 && <><dt className="text-muted">People</dt><dd className="num">{selected.people}</dd></>}
                    {op && <><dt className="text-muted">Team</dt><dd>{op.team}</dd>
                      <dt className="text-muted">Route</dt><dd className="leading-relaxed">{op.route_names.join(" → ")} <span className="num text-muted">({op.distance} km)</span></dd></>}
                  </dl>

                  <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
                    {selected.status === "Queued" && (
                      <Button size="sm" disabled={!atFront || busy} onClick={() => actions.assess(selected.id)}
                        title={atFront ? "" : `FIFO: ${state?.queue[0]} must be assessed first`}>
                        {atFront ? "Assess & prioritise" : `Waiting behind ${state?.queue.indexOf(selected.id)} in queue`}
                      </Button>
                    )}
                    {selected.status === "Prioritised" && (
                      <Button size="sm" variant="primary" disabled={!atRoot || busy} onClick={() => actions.dispatch()}
                        title={atRoot ? "" : "Only the heap root (highest priority) can be dispatched"}>
                        {atRoot ? "Dispatch nearest team" : "Not the highest priority yet"}
                      </Button>
                    )}
                    {(selected.status === "Assigned" || selected.status === "In Progress") && (
                      <>
                        {op?.route_blocked && <Button size="sm" onClick={() => actions.reroute(selected.id)} disabled={busy}>Recalculate route</Button>}
                        <Button size="sm" variant="success" onClick={() => actions.complete(selected.id)} disabled={busy}>Complete rescue</Button>
                        <Link to="/map"><Button size="sm" variant="ghost">View route</Button></Link>
                      </>
                    )}
                    {selected.status !== "Completed" && (
                      <select className="input h-8 w-auto py-0 text-[13px]" value="" disabled={busy}
                        onChange={(e) => e.target.value && actions.setSeverity(selected.id, e.target.value as Severity)} aria-label="Change severity">
                        <option value="">Change severity…</option>
                        {(["Critical", "High", "Medium", "Low"] as Severity[]).filter((s) => s !== selected.severity).map((s) => <option key={s}>{s}</option>)}
                      </select>
                    )}
                  </div>
                </Panel>
              </motion.div>
            ) : (
              <motion.div key="none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <Panel eyebrow="Emergency record" title="Nothing selected">
                  <p className="text-sm text-muted">Select a row, or look up an ID, to see its lifecycle and actions.</p>
                </Panel>
              </motion.div>
            )}
          </AnimatePresence>

          <Panel eyebrow="Step 1" title="Report emergency">
            <ReportForm compact />
          </Panel>
        </div>
      </div>
    </>
  );
}
