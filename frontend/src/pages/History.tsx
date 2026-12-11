import { motion } from "motion/react";
import { ArrowRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { EmptyState, PageHeader, Panel } from "../components/ui";
import { api } from "../services/api";
import { useSim } from "../state/SimulationContext";
import type { HistoryData } from "../types/api";

export default function History() {
  const { state } = useSim();
  const [history, setHistory] = useState<HistoryData | null>(null);
  const size = state?.history_size;

  useEffect(() => {
    api.history().then((r) => setHistory(r.history)).catch(() => setHistory(null));
  }, [size]);

  return (
    <>
      <PageHeader eyebrow="Singly linked list" title="Rescue history"
        description="Each completed operation is appended to the tail of a singly linked list in C. The list below is a traversal from HEAD."
        actions={<Link to="/lab?tab=list" className="text-sm text-teal hover:underline">Visualise in the laboratory →</Link>} />

      {history && history.nodes.length > 0 && (
        <div className="mb-6 overflow-x-auto pb-2">
          <div className="flex min-w-max items-center gap-2">
            <span className="eyebrow mr-1">Head</span>
            {history.nodes.map((n) => (
              <div key={n.index} className="flex items-center gap-2">
                <span className="num rounded-md border border-line bg-white px-2.5 py-1 text-xs font-semibold">{n.emergency_id}</span>
                <ArrowRight size={14} className="text-muted" />
              </div>
            ))}
            <span className="num text-xs text-muted">NULL</span>
          </div>
        </div>
      )}

      <Panel bodyClass="p-0">
        {!history || history.nodes.length === 0 ? (
          <div className="p-5"><EmptyState title="No completed rescues yet" /></div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <th className="eyebrow px-5 py-3 font-semibold">#</th>
                <th className="eyebrow px-3 py-3 font-semibold">Emergency</th>
                <th className="eyebrow px-3 py-3 font-semibold">Rescue team</th>
                <th className="eyebrow px-3 py-3 font-semibold">Route</th>
                <th className="eyebrow px-5 py-3 text-right font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {history.nodes.map((n, i) => (
                <motion.tr key={n.index} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}
                  className="border-b border-line last:border-0">
                  <td className="num px-5 py-3 text-muted">{n.index}</td>
                  <td className="num px-3 py-3 font-semibold">{n.emergency_id}</td>
                  <td className="px-3 py-3">{n.team}</td>
                  <td className="px-3 py-3 text-muted">{n.route.split(" -> ").join(" → ")}</td>
                  <td className="px-5 py-3 text-right"><span className="rounded-full bg-green/10 px-2 py-0.5 text-xs font-medium text-green">{n.status}</span></td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </>
  );
}
