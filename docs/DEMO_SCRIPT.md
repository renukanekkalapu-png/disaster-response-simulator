# Kestrel Command — Live Demo Script for the Evaluation

About 12–15 minutes. **Do** = what you click or type. **Say** = what you tell the evaluator. **Expect** = what should appear.

Three people? Split it: one person drives the terminal, one drives the browser, one explains. Swap at each Part.

---

## Quick card — Reset, Add and Show (keep this next to the keyboard)

**Reset to the clean starting scenario** (do this right before the evaluator watches):

| From | Steps |
|---|---|
| Terminal | `4` View Simulation Status → `5` Reset Simulation → `y` → Enter → `0` |
| Browser | **Overview** page → **Reset** button |

After a reset: 8 emergencies, 6 teams, roads R05 and R11 blocked, simulation idle at tick 0.
For a completely empty Replay timeline as well: shut the backend down (`6` → `2`), delete `backend\data\state.txt.replay`, and start it again.

**Add things** (and where to show them):

| Add | Terminal steps | Show it in the browser |
|---|---|---|
| Emergency | `1` → location number (e.g. `6` Old Town) → severity (`1` Critical … `4` Low) → description | Bell icon, **Emergencies** page, queue panel on **Disaster Replay** |
| Emergency from the browser | **+ Report emergency** (top right) → location, severity, description → submit | Then in the terminal: `2` → `1` View All Emergencies — it is listed |
| Rescue team | `2` → `8` Add Rescue Team → name (e.g. `Echo Unit`) → location number | **Rescue Teams** page, team marker on the map |
| Move a team | `2` → `9` Update Team Location → team → new location | **Rescue Teams** page, map |
| Road block | `3` → `2` Block Road → road (e.g. `R03`) | Red dashed road on **Disaster Map** / **Disaster Replay** |

Remember: after each result press **Enter** (you stay in the submenu), and `0` returns to the main menu. Frontend actions never print in the terminal — show them with the terminal's **View** options instead.

---

## Part 0 — Before the evaluator arrives (10 min, do this alone)

**0.1 Stop any old backend.** In the window where the backend is running, type `6` (Exit) → `2` (Shut down the backend), or press Ctrl+C. (An older backend uses `0` → `2`.)
> If the backend from an earlier session is still running, the Replay page shows "Endpoint not found." Always restart it with step 0.2.

**0.2 Build and start the backend** (Terminal window 1):

```powershell
cd C:\Users\renuk\dsa_el\backend
powershell -ExecutionPolicy Bypass -File .\build.ps1 run
```

Expect: `Build OK`, then the status block (`12 locations, 18 roads, 6 teams, 8 emergencies`) and the compact **MAIN MENU** with six options:

```
 1. Report Emergency
 2. Manage Emergencies & Rescue
 3. Manage Roads & Locations
 4. View Simulation Status
 5. DSA Demonstration
 6. Exit
```

How the menu works: options 2–5 open a submenu. After each result, press **Enter**; you stay in that submenu. `0` returns to the main menu.

**0.3 Start the frontend** (Terminal window 2), if it is not already running:

```powershell
cd C:\Users\renuk\dsa_el\frontend
npm run dev
```

Open **http://localhost:5173** in the browser.

**0.4 Reset to the clean scenario.** In the backend menu type `4` (View Simulation Status) → `5` (Reset Simulation) → `y` → Enter → `0` (back to main menu).

**0.5 Check replay works.** Open http://localhost:5173/replay. There must be **no** red "Endpoint not found." line.

**0.6 Arrange the screen.** Put the terminal on the left half and the browser on the right half, so the evaluator sees both at once. Zoom the terminal font a bit (Ctrl + mouse wheel).

**0.7 (Optional) Pre-run the tests** in a third window so the result is ready to show:

```powershell
cd C:\Users\renuk\dsa_el\backend; .\build\drs_tests.exe
```

Expect: `578 checks, 0 failures`. (This test program can be rebuilt while the server runs; the server program cannot.)

**What the clean scenario contains** (useful to know while presenting):

| Structure | Contents after reset |
|---|---|
| Queue (FIFO, awaiting assessment) | FRONT → EM-1005 Cedar Heights (Low), EM-1006 Kestrel Bridge (High), EM-1007 Millbrook (Medium) ← REAR |
| Min-heap (assessed) | Root EM-1001 Lowmarsh (Critical), then EM-1004 Fenwick Quarry (Critical), EM-1002 Ashford Farms (High), EM-1003 Old Town (Medium) |
| History (linked list) | EM-1008 Riverside General, completed by Alpha Unit |
| Blocked roads | R05 Millbrook–Ridge Rescue Centre, R11 Kestrel Bridge–Riverside General |
| Teams | Alpha (Riverside General), Bravo (North Rescue Centre), Coastal and Delta (Harbour Rescue Centre), Ridge (Ridge Rescue Centre), Medic (St. Elsa Hospital) |

---

## Part 1 — Introduction (1 min)

**Say:** "Our project is Kestrel Command, a disaster-response simulator for a flooded valley. The whole engine is written in C with no libraries. It uses five data structures we built ourselves — a graph, a queue, a min-heap, a hash table and a linked list — and three algorithms: Dijkstra, BFS and a greedy team assignment. The same simulation can be controlled from this terminal and from this web app at the same time, and they always stay in sync."

**Do:** In the browser, click through **Overview** and **Disaster Map** (3D terrain).

**Say (on the map):** "Every location, road and distance on this map comes from the graph in C. The red dashed roads are blocked."

---

## Part 2 — Report an emergency from the terminal: Hash table + Queue (2 min)

**Do (terminal):** `1` (Report Emergency) → location `6` (Old Town) → severity `1` (Critical) → description `Building collapse near the market`.

**Expect:** `EMERGENCY REPORTED SUCCESSFULLY`, ID **EM-1009**, status **Queued**.

**Say:** "The new record was inserted into the hash table, and its ID went to the **rear of the FIFO queue**. Notice the browser updated at the same moment — no refresh."

**Do (browser):** Point at the bell and the **Emergencies** page, which now show EM-1009.

**Do (terminal):** `5` (DSA Demonstration) → `4` (View Data Structures) → `2` (FIFO Queue). Then `0` → `0` back to the main menu.

**Say:** "FRONT is EM-1005, which arrived first; EM-1009 is at the REAR. Enqueue and dequeue are O(1) because we keep front and rear pointers."

---

## Part 3 — Report from the browser: two-way sync (1 min)

**Do (browser):** Click **+ Report emergency** → any location (e.g. Cedar Heights), severity High, a short description → submit.

**Expect:** the new emergency (EM-1010) appears in the browser at once. **The terminal does not change at all** — that is deliberate.

**Say:** "That went the other way: the browser called our C HTTP server, which ran the same C function under the same lock. We keep the terminal visually clean — it shows only what the operator typed — but the shared state is updated. Let me prove it from the terminal."

**Do (terminal):** `2` (Manage Emergencies & Rescue) → `1` (View All Emergencies). EM-1010 is in the list, status Queued. Press Enter, then `0`.

---

## Part 4 — Assess: Queue → Min-heap, and a refused edge case (2 min)

**Do (terminal):** `2` (Manage Emergencies & Rescue) → `3` (Assess Emergency) → press **Enter** or `1` (the one marked `<- FRONT`).

**Expect:** EM-1005 (Cedar Heights, Low) is assessed → status **Prioritised**.

**Say:** "Assessment takes only the **front** of the queue — first come, first assessed — and inserts it into the min-heap. The key is minus the severity score, so the most severe emergency is always the root. Ties are broken by arrival order."

**Edge case — Do:** press Enter, then `3` again (you are still in the submenu), but this time pick EM-1007 from the list or type `EM-1007` (it is not at the front). Then Enter → `0`.

**Expect:** a refusal message; the queue is unchanged.

**Say:** "Skipping the queue is refused, so FIFO fairness cannot be bypassed."

**Do (browser):** **DSA Lab** → **Min Heap** tab.

**Say:** "This is the live heap from C: EM-1001 is the root, with the array underneath showing key and arrival sequence. Insert and extract are O(log n), peek is O(1)."

---

## Part 5 — Hash table lookup and a collision (1 min)

**Do (terminal):** `2` → `2` (Search Emergency) → `EM-1008` → answer `y` to "Show the detailed step-by-step execution trace?". Then Enter → `0`.

**Say:** "The hash is h = h×31 + character, mod 7 buckets. EM-1008 lands in bucket 6 — the same bucket as EM-1001. That's a **collision**, resolved by **chaining**: we walk the chain comparing keys. Average lookup is O(1)."

**Do (browser, optional):** **DSA Lab** → **Hash Table** tab to show both IDs in bucket 6.

---

## Part 6 — Block a road, then dispatch: Graph + Greedy + Dijkstra (3 min) ★ main part

**Do (terminal):** `4` → `2` (Pause Simulation) → Enter → `0`. (Paused, so you can explain before the team moves.)

**Do (terminal):** `3` (Manage Roads & Locations) → `2` (Block Road) → choose **R03** (Harbour Rescue Centre – Lowmarsh). If asked to recalculate routes, answer `y`. Then Enter → `0`.

**Expect:** `ROAD BLOCKED SUCCESSFULLY`. In the browser the road turns red dashed.

**Say:** "Normally Lowmarsh's nearest team is Coastal Unit at Harbour Rescue Centre, just 3 km away on R03. We've just cut that road — the levee breach."

**Do (terminal):** `2` → `4` (Process Highest-Priority Emergency).

**Expect:** `RESCUE TEAM ASSIGNED`: **EM-1001** (Lowmarsh) → **Medic Unit**, route **St. Elsa Hospital → Kestrel Bridge → Lowmarsh, 9 km**.

**Say:** "Three things happened in C:
1. **Heap peek** — the root, EM-1001, is the most critical.
2. **Greedy** — for every available team we ran **Dijkstra** from the team to Lowmarsh, skipping blocked roads, and picked the smallest distance. Coastal Unit now needs 15 km, Medic Unit only 9 km, so Medic Unit wins.
3. **Heap extract** — EM-1001 left the heap; the new root is EM-1004 Fenwick Quarry."

**Do (terminal, optional):** Enter → `0`, then `5` (DSA Demonstration) → `3` (Run Greedy Allocation) on EM-1004 → `y` for the trace, to show each team's distance. Then Enter → `0`.

---

## Part 7 — Watch the team drive: Disaster Replay page (2 min)

**Do (browser):** Open **Disaster Replay**.

**Do (terminal):** `4` → `3` (Resume Simulation) → Enter → `0`. (If you are still inside a submenu, press Enter and `0` first.)

**Expect:** The Medic Unit marker moves along St. Elsa → Kestrel Bridge → Lowmarsh, 1 km per tick (about one per second). The live status panel shows *Teams en route*, then *Teams on scene*. The right panel lists the queue and heap in real priority order.

**Say:** "Each simulation tick moves the team one kilometre along its Dijkstra path. The priority panel shows exactly the order the C heap will release emergencies, and below that the FIFO queue."

**Do (browser):** Open **Disaster Map** and click road **R03** to **reopen** it.

**Expect:** the road turns grey (open) in the browser. The terminal stays exactly as it was.

**Say:** "We reopened the road from the browser. The terminal doesn't print anything — it stays clean — but the C graph has changed."

**Do (terminal, optional):** `3` → `1` (View Disaster Map) — R03 is listed as open. Enter → `0`.

---

## Part 8 — Complete the rescue: Linked list (1 min)

Wait until the Medic Unit shows **on scene** at Lowmarsh (about 9 seconds after resuming).

**Do (terminal):** `2` → `6` (Complete Rescue) → choose **EM-1001**.

**Expect:** `RESCUE COMPLETED`; Medic Unit is **Available** again.

**Do (terminal):** Enter → `10` (View Rescue History). Then Enter → `0`.

**Say:** "Completed rescues are appended to a singly linked list — HEAD → EM-1008 → EM-1001 → NULL. We deliberately walk from the head to the end so the pointer traversal is visible."

---

## Part 9 — Replay the whole scenario (1 min)

**Do (browser, Disaster Replay page):** Click **Play replay** → switch speed to **4x** → drag the slider back and forth → click one of the timeline cards → **Back to live**.

**Say:** "Every change and every tick was recorded as a snapshot. We can replay the whole incident — road block, dispatch, the drive, the completion — like an after-action review. Replay is **read-only**: the live simulation keeps running underneath and is not affected."

---

## Part 10 — Algorithms in the DSA Lab (1–2 min)

**Do (browser):** **DSA Lab** → **Dijkstra** → Start *North Rescue Centre*, Destination *Lowmarsh* → **Run in C** → **Play**.

**Say:** "The algorithm runs in C; the browser only replays the steps C recorded — visiting the closest unvisited node, relaxing edges, skipping blocked roads. Our version scans an array, O(V² + E), which is ideal for 12 nodes and easy to trace."

**Do:** **BFS** tab → start *Riverside General* → run.

**Say:** "BFS reuses our own queue. It shows which places are reachable and in how many hops. Because R11 is blocked, Kestrel Bridge is now further away from Riverside General."

---

## Part 11 — Proof it works: tests (30 s)

**Do:** Show the third window with the result from step 0.7 (or run it now):

```powershell
cd C:\Users\renuk\dsa_el\backend; .\build\drs_tests.exe
```

**Say:** "578 automated checks, 0 failures, covering every data structure, every algorithm, both interfaces at the same time, persistence and the replay recorder. It compiles with -Wall -Wextra and no warnings."

**Closing line:** "So: five hand-written data structures and three algorithms, combined into a realistic emergency workflow, controllable from two interfaces that never disagree. Thank you."

---

## Likely evaluator questions — short answers

| Question | Answer |
|---|---|
| Why a min-heap and not a sorted list? | Insert is O(log n) instead of O(n); we only ever need the highest-priority item. |
| How do you break ties between two Critical emergencies? | By arrival sequence number: EM-1001 comes before EM-1004. One comparison function used by both sift-up and sift-down. |
| Why a queue before the heap? | Reports must be assessed in arrival order (fairness). Only assessed reports compete by severity. |
| Why chaining instead of open addressing? | Chaining degrades gracefully as the table fills; deletion is simple. |
| Why 7 buckets? | A prime spreads the polynomial hash better. With 8 seed records a collision is guaranteed, which lets us demonstrate chaining. |
| Why Dijkstra and not BFS for routes? | Roads have different lengths (weights). BFS counts hops only, so we use BFS for reachability. |
| Why array-scan Dijkstra, not heap-based? | For V = 12 it is about 162 steps versus 107 — negligible, and simpler to trace. For a city map we would switch to a heap or A*. |
| Is greedy optimal? | Locally yes, globally no. With many emergencies waiting at once, the Hungarian method would minimise total distance. |
| What if no team can reach the emergency? | Dispatch is refused (HTTP 409) and the emergency stays in the heap. |
| What if a road is blocked while a team is driving on it? | The operation is flagged and Dijkstra is re-run from the last junction the team passed. |
| How do terminal and browser stay in sync? | Both call the same C function under one lock; each change publishes one numbered event, pushed to the browser with Server-Sent Events. |
| Why doesn't the terminal show what the browser did? | By design: frontend requests run silently, so the terminal shows only the operator's own actions. The C state, SSE events, replay and saving are unchanged — the terminal's View options show the up-to-date data. |
| What if the browser disconnects? | It reconnects with the last event number and receives what it missed (last 128 events), or reloads the full state. |
| Where is the data saved? | `backend/data/state.txt`, written atomically and validated on load; a corrupt file falls back to the seed scenario. |
| Did you use any libraries in C? | No — only the C standard library and the OS socket/thread APIs. |

---

## If something goes wrong

| Problem | Fix |
|---|---|
| Replay page says "Endpoint not found." | An old backend is running. Exit it (`6` → `2`, older versions `0` → `2`, or Ctrl+C) and redo step 0.2. |
| `build.ps1` says "Server build failed" | The old server is still running and locks `drs_server.exe`. Close it first. |
| Browser shows no data / "Live sync" not green | Backend is not running on port 8080. Start it (step 0.2) and reload the page. |
| Dispatch gives a different team | The scenario was not reset, or R03 was not blocked. Do `4` → `5` → `y`, then repeat Part 6. |
| Team does not move | Simulation is paused: `4` → `3` (Resume), or click **Resume** on the Overview page. |
| Port 5173 page does not load | Start the frontend: `cd C:\Users\renuk\dsa_el\frontend; npm run dev`. |
