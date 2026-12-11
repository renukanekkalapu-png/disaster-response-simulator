import { motion } from "motion/react";
import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { AvailabilityBadge, Button, Field, PageHeader, Panel } from "../components/ui";
import { useSim } from "../state/SimulationContext";

export default function Teams() {
  const { state, actions, busy } = useSim();
  const [name, setName] = useState("");
  const [loc, setLoc] = useState<number | "">("");
  const [err, setErr] = useState<string | null>(null);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setErr("Enter a team name.");
    if (loc === "") return setErr("Choose a starting location.");
    setErr(null);
    if (await actions.addTeam(name.trim(), loc)) { setName(""); setLoc(""); }
  };

  return (
    <>
      <PageHeader eyebrow="Resources" title="Rescue teams"
        description="Greedy selection considers only teams marked Available. A team on an operation is locked until its rescue is completed." />
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <Panel bodyClass="p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <th className="eyebrow px-5 py-3 font-semibold">Team</th>
                <th className="eyebrow px-3 py-3 font-semibold">Current location</th>
                <th className="eyebrow px-3 py-3 font-semibold">Availability</th>
                <th className="eyebrow px-5 py-3 text-right font-semibold">Operation</th>
              </tr>
            </thead>
            <tbody>
              {state?.teams.map((t, i) => {
                const locked = !!t.assignment;
                return (
                  <motion.tr key={t.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.03 }}
                    className="border-b border-line last:border-0 hover:bg-paper">
                    <td className="px-5 py-3 font-medium">{t.name}</td>
                    <td className="px-3 py-2">
                      <select className="input h-8 max-w-[220px] py-0 text-[13px]" value={t.location_id} disabled={locked || busy}
                        onChange={(e) => actions.updateTeam(t.id, { location_id: Number(e.target.value) })} aria-label={`Location of ${t.name}`}>
                        {state.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                      </select>
                    </td>
                    <td className="px-3 py-2">
                      {locked ? <AvailabilityBadge value="Assigned" /> : (
                        <button disabled={busy} onClick={() => actions.updateTeam(t.id, { availability: t.availability === "Available" ? "Assigned" : "Available" })}
                          title="Toggle availability" className="rounded-full transition hover:opacity-80">
                          <AvailabilityBadge value={t.availability} />
                        </button>
                      )}
                    </td>
                    <td className="num px-5 py-3 text-right">{t.assignment ? <span className="font-semibold text-chestnut">{t.assignment}</span> : <span className="text-muted">—</span>}</td>
                  </motion.tr>
                );
              })}
            </tbody>
          </table>
        </Panel>

        <Panel eyebrow="New resource" title="Add a team">
          <form onSubmit={add} className="space-y-4">
            <Field label="Team name" hint="Up to 40 characters, must be unique.">
              <input className="input" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Echo Unit" />
            </Field>
            <Field label="Current location">
              <select className="input" value={loc} onChange={(e) => setLoc(e.target.value === "" ? "" : Number(e.target.value))}>
                <option value="">Select…</option>
                {state?.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </Field>
            {err && <p className="text-sm text-chestnut">{err}</p>}
            <Button type="submit" variant="primary" icon={<Plus size={15} />} disabled={busy} className="w-full">Add team</Button>
          </form>
        </Panel>
      </div>
    </>
  );
}
