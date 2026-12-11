import { Pause, Play, RotateCcw, Sparkles } from "lucide-react";
import { useState } from "react";
import { useSim } from "../state/SimulationContext";
import { Button } from "./ui";

export function SimControls({ showDemo = true }: { showDemo?: boolean }) {
  const { state, actions, busy, connected } = useSim();
  const [confirmReset, setConfirmReset] = useState(false);
  const st = state?.simulation.status ?? "idle";
  return (
    <div className="flex flex-wrap items-center gap-2">
      {st === "running" ? (
        <Button size="sm" icon={<Pause size={14} />} onClick={actions.pause} disabled={busy || !connected}>Pause</Button>
      ) : st === "paused" ? (
        <Button size="sm" variant="success" icon={<Play size={14} />} onClick={actions.resume} disabled={busy || !connected}>Resume</Button>
      ) : (
        <Button size="sm" variant="success" icon={<Play size={14} />} onClick={actions.start} disabled={busy || !connected}>Start simulation</Button>
      )}
      {showDemo && (
        <Button size="sm" icon={<Sparkles size={14} />} onClick={actions.demoEvent} disabled={busy || !connected} title="Report a scripted demonstration emergency">
          Demo event
        </Button>
      )}
      {confirmReset ? (
        <span className="inline-flex items-center gap-1">
          <Button size="sm" variant="danger" onClick={() => { setConfirmReset(false); actions.reset(); }} disabled={busy}>Confirm reset</Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirmReset(false)}>Cancel</Button>
        </span>
      ) : (
        <Button size="sm" variant="ghost" icon={<RotateCcw size={14} />} onClick={() => setConfirmReset(true)} disabled={busy || !connected}>Reset</Button>
      )}
    </div>
  );
}
