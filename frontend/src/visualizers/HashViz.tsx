import { P } from "../styles/palette";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Search } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Button, SEVERITY_COLOR } from "../components/ui";
import { api } from "../services/api";
import { useSim } from "../state/SimulationContext";
import type { HashStep, HashTableData, HashTrace } from "../types/api";
import { Callout, LabSection, PlayerControls, StepLog, useLiveAdopt, useTracePlayer } from "./common";

export default function HashViz() {
  const { state, traces, live } = useSim();
  const [table, setTable] = useState<HashTableData | null>(null);
  const [trace, setTrace] = useState<{ label: string; t: HashTrace; insert: boolean } | null>(null);
  const [query, setQuery] = useState("EM-1004");
  const key = state?.emergencies.map((e) => e.id + e.status[0] + e.severity[0]).join("") ?? "";

  useEffect(() => { api.hashTable().then((r) => setTable(r.hash_table)).catch(() => {}); }, [key]);

  const search = async (e?: FormEvent) => {
    e?.preventDefault();
    let id = query.trim().toUpperCase();
    if (/^\d+$/.test(id)) id = `EM-${id}`;
    if (!id) return;
    try {
      const r = await api.getEmergency(id);
      setTrace({ label: `Search ${id}`, t: r.hash, insert: false });
    } catch (err) {
      const body = (err as { body?: { hash?: HashTrace } }).body;
      if (body?.hash) setTrace({ label: `Search ${id}`, t: body.hash, insert: false });
    }
  };

  useLiveAdopt(live.hashSearch, (l) => { setTrace({ label: l.label, t: l.hash, insert: false }); setQuery(l.key); });

  const steps = trace?.t.steps ?? [];
  const player = useTracePlayer(steps.length);
  const M = table?.multiplier ?? 31, B = table?.bucket_count ?? 7;

  // derive highlight from steps 0..index
  let bucket = -1, pos = -1, result: "found" | "not_found" | "inserted" | null = null, collision = false, charIdx = -1;
  for (let i = 0; i <= player.index && i < steps.length; i++) {
    const s = steps[i];
    if (s.type === "char") charIdx = s.index;
    if (s.type === "bucket") bucket = s.bucket;
    if (s.type === "collision") collision = true;
    if (s.type === "compare") pos = s.position;
    if (s.type === "found") { result = "found"; pos = s.position; }
    if (s.type === "not_found") result = "not_found";
    if (s.type === "inserted") { result = "inserted"; pos = s.position; }
  }
  const insertedAt = trace?.insert ? steps.find((s): s is Extract<HashStep, { type: "inserted" }> => s.type === "inserted") : undefined;

  const lines = useMemo(() => steps.map((s) => {
    switch (s.type) {
      case "char": return `'${s.char}' (${s.code}): h = (${s.before} × ${M} + ${s.code}) mod ${B} = ${s.after}`;
      case "bucket": return `hash = ${s.bucket} → bucket ${s.bucket} (chain length ${s.chain_length})`;
      case "collision": return `Collision: bucket ${s.bucket} already holds ${s.chain_length} record(s). Chain it.`;
      case "compare": return `Compare key at chain position ${s.position}: ${s.match ? "match" : "no match"}`;
      case "inserted": return `Link new node at chain position ${s.position}.`;
      case "found": return `Found at bucket ${s.bucket}, position ${s.position}.`;
      case "not_found": return `Reached end of chain — key not present.`;
    }
  }), [steps, M, B]);

  const chars = steps.filter((s): s is Extract<HashStep, { type: "char" }> => s.type === "char");

  return (
    <LabSection title="Hash table — emergency records" source="hashmap.c"
      summary={<>The primary store for every emergency. A polynomial hash maps the ID string to one of {B} buckets; collisions are resolved by separate chaining (a linked list per bucket). With {table?.size ?? "n"} records in {B} buckets, collisions are guaranteed.</>}
      complexity={[{ label: "Insert / search / delete", value: "O(1) avg · O(n) worst" }, { label: "Hash", value: "O(key length)" }, { label: "Space", value: "O(n + buckets)" }]}
      controls={<div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={search} className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input className="input num w-[200px] pl-8" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="EM-1004" />
          </form>
          <Button size="sm" variant="primary" onClick={() => search()}>Search in C</Button>
          {traces.report && <Button size="sm" onClick={() => setTrace({ label: `Insert ${traces.report!.emergency.id}`, t: traces.report!.hash, insert: true })}>Last insertion</Button>}
        </div>
        {trace && <PlayerControls player={player} count={steps.length} />}
      </div>}
      visual={
        <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
          <div>
            <div className="num mb-2 text-[13px] text-muted">h = (h × {M} + c) mod {B}</div>
            <div className="num rounded-lg border border-line bg-well p-2 text-xs">
              {chars.length === 0 && <div className="p-3 text-center text-muted">Search a key to compute its hash.</div>}
              {chars.map((c) => (
                <div key={c.index} className={`flex items-center justify-between rounded px-2 py-0.5 transition-colors ${c.index === charIdx && bucket < 0 ? "bg-gold/25" : c.index <= charIdx ? "" : "opacity-30"}`}>
                  <span><span className="font-semibold">'{c.char}'</span> <span className="text-muted">{c.code}</span></span>
                  <span className="text-muted">({c.before}·{M}+{c.code})%{B}</span>
                  <span className="font-semibold">{c.after}</span>
                </div>
              ))}
              {bucket >= 0 && <div className="mt-1 border-t border-line px-2 pt-1 text-right font-semibold text-sky">bucket = {bucket}</div>}
            </div>
          </div>
          <div className="space-y-1.5">
            {table?.buckets.map((b) => (
              <div key={b.index} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors ${b.index === bucket ? (collision && result !== "found" ? "bg-gold/15" : "bg-sky/10") : ""}`}>
                <span className={`num flex h-8 w-8 shrink-0 items-center justify-center rounded-md border text-xs font-semibold ${b.index === bucket ? "border-sky bg-sky text-night" : "border-line bg-glass"}`}>{b.index}</span>
                <div className="flex flex-wrap items-center gap-1">
                  <AnimatePresence initial={false}>
                    {b.chain.map((n, i) => {
                      const hiddenUntilInsert = insertedAt && insertedAt.bucket === b.index && insertedAt.position === i && result !== "inserted";
                      if (hiddenUntilInsert) return null;
                      const active = b.index === bucket && i === pos;
                      const color = active ? (result === "found" || result === "inserted" ? P.green : P.gold) : P.line;
                      return (
                        <motion.span key={n.key} layout initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} className="flex items-center gap-1">
                          <ArrowRight size={12} className="text-muted" />
                          <span className="num flex items-center gap-1.5 rounded-md border-2 bg-glass px-2 py-1 text-xs" style={{ borderColor: color }}>
                            <span className="h-1.5 w-1.5 rounded-full" style={{ background: SEVERITY_COLOR[n.severity] }} />{n.key}
                          </span>
                        </motion.span>
                      );
                    })}
                  </AnimatePresence>
                  <span className="num pl-1 text-xs text-muted">→ NULL</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      }
      side={<>
        {table && (
          <div className="panel grid grid-cols-3 divide-x divide-line p-0 text-center">
            <div className="p-3"><div className="eyebrow">Records</div><div className="num text-xl">{table.size}</div></div>
            <div className="p-3"><div className="eyebrow">Collisions</div><div className="num text-xl">{table.collisions}</div></div>
            <div className="p-3"><div className="eyebrow">Load <span className="normal-case">α</span></div><div className="num text-xl">{table.load_factor.toFixed(2)}</div></div>
          </div>
        )}
        {trace && player.done && (
          <Callout tone={result === "not_found" ? "warn" : "ok"}>
            {result === "found" && <>Found <strong className="num">{trace.t.key}</strong> after {steps.filter((s) => s.type === "compare").length} comparison(s) — no linear scan of all records.</>}
            {result === "not_found" && <><strong className="num">{trace.t.key}</strong> is not in the table.</>}
            {result === "inserted" && <>Inserted <strong className="num">{trace.t.key}</strong> into bucket {bucket}{collision ? " — a collision resolved by chaining." : "."}</>}
          </Callout>
        )}
        <div className="panel p-4">
          <div className="eyebrow mb-3">Execution trace{trace ? ` · ${trace.label}` : ""}</div>
          <StepLog lines={lines as string[]} index={player.index} empty="Search for an ID or replay the last insertion." />
        </div>
      </>} />
  );
}
