import { useCallback, useState } from "react";
import type { Emergency, Road, Team } from "../types/api";

/**
 * The disaster film: how the valley got into the state the simulation starts from. It only changes what is drawn.
 * Roads, emergencies and teams come from the backend, are held back, and appear at their moment in the story.
 */
export const LENGTH = 40;
const LANDED = 22.6;      // rocks reach the roads
const ALARMS = 26.5;      // first emergency is reported
const ALARM_EVERY = 0.65;
const TEAMS = 34;

/** Moves with the clock. Read every frame, so it is kept out of React state. */
export interface Film { t: number; paused: boolean }

/** The parts of the story that switch rather than flow. */
export interface Cut { scene: number; slid: boolean; alarms: number; teams: boolean }

const SCENES = [0, 5.5, 11.5, 19, 26, TEAMS];

export function cutAt(t: number): Cut {
  return {
    scene: SCENES.filter((s) => s <= t).length - 1,
    slid: t >= LANDED,
    alarms: Math.max(0, Math.floor((t - ALARMS) / ALARM_EVERY) + 1),
    teams: t >= TEAMS,
  };
}

export const ramp = (t: number, from: number, to: number) => {
  const k = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return k * k * (3 - 2 * k);
};

export const SLIDE = { from: 19.6, landed: LANDED };
export const STRIKES = [7.6, 10, 13.2];

export const calm = (t: number) => 1 - ramp(t, 4, 9);
export const rain = (t: number) => ramp(t, 5, 9) * (1 - ramp(t, 28, 35));
/** Water height: a low river, then the flood, then the level the live map shows. */
export const waterLevel = (t: number) => -0.45 + 0.67 * ramp(t, 7, 15) - 0.34 * ramp(t, 25, 33);
/** Extra water pouring out over Lowmarsh. */
export const breach = (t: number) => 0.72 * ramp(t, 12, 15.5) * (1 - ramp(t, 20, 29));

/** Fades in and out quickly after each lightning strike. */
export const flash = (t: number) => Math.max(0, ...STRIKES.map((s) => (t < s ? 0 : Math.exp(-(t - s) * 5))));

export function useFilm() {
  const [film, setFilm] = useState<Film | null>(null);
  const [cut, setCut] = useState<Cut>(() => cutAt(0));
  const play = useCallback(() => { setCut(cutAt(0)); setFilm({ t: 0, paused: false }); }, []);
  const stop = useCallback(() => setFilm(null), []);
  return { film, cut, setCut, play, stop };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Title and explanation for each scene, worded from the live data. */
export function captions(places: number, roads: Road[], emergencies: Emergency[], teams: Team[]): [string, string][] {
  const blocked = roads.filter((r) => r.status === "Blocked").length;
  const open = emergencies.filter((e) => e.status !== "Completed").length;
  const ready = teams.filter((t) => !t.assignment).length;
  return [
    ["Kestrel Valley", `${places} places joined by ${roads.length} roads. In our program, a weighted graph.`],
    ["The storm arrives", "Heavy rain falls on the hills and the river begins to rise."],
    ["The levee breaks at Lowmarsh", "Water pours through the town and families climb onto their rooftops."],
    ["The hillsides give way", blocked ? `Landslides leave ${plural(blocked, "road", "roads")} blocked. BFS and Dijkstra must find a way around.` : "Landslides come down on the quarry and the hills."],
    [`${plural(open, "emergency", "emergencies")} waiting`, "Reports join a FIFO queue. Once assessed, a min-heap keeps the most urgent one at the root."],
    [`${plural(ready, "team is", "teams are")} ready`, "Dijkstra measures the roads and the nearest team is sent. Now it is our turn."],
  ];
}
