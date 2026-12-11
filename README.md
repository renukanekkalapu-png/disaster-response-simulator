# Disaster Response Simulator — "Kestrel Command"

A data-structures-and-algorithms course project. It has **two complete
interfaces to one simulator**: an interactive terminal CLI in the C backend
window and a React frontend. Both stay in sync live (see
[docs/cli.md](docs/cli.md)).

 It simulates how an emergency
coordination centre takes in reports, ranks them, and sends rescue teams across
a road network that floods can block.

All five data structures and three algorithms are written by hand in **C11**.
A small C HTTP server exposes them as a JSON API. A **React + Three.js** frontend
shows the simulation on a 3D terrain map. Its **DSA Laboratory** replays the
step-by-step traces the C code records while it runs. The frontend never
reimplements the algorithms.
The **Disaster Replay** page shows the live C simulation and plays back, read-only,
every recorded operation and team movement.

## Problem statement

When a disaster hits, a coordination centre has to:

1. take in reports as they arrive, fairly and in order;
2. assess them and always deal with the most severe one first;
3. find any record by its ID straight away;
4. send the nearest available team along the shortest open road;
5. reroute when roads are blocked, and keep a permanent log of finished operations.

Each of these needs maps directly to a classic data structure or algorithm.

## Objectives

- Implement a graph, min-heap, queue, hash table and linked list from scratch, with no library containers.
- Implement Dijkstra, BFS and a greedy nearest-team assignment on top of them.
- Make every operation observable: the C code records traces and the UI animates them.
- Keep the scope moderate: no auth, no database, flat-file persistence.

## Mapping of structures and algorithms to the problem

| Need | Structure / algorithm | Where |
|---|---|---|
| Road network | Adjacency-list **graph** (undirected, weighted, blockable edges) | `backend/src/graph.c` |
| Incoming reports, first come first served | Linked-list **FIFO queue** | `backend/src/queue.c` |
| Most severe first | Array **min-heap** keyed on −severity score, ties broken by arrival order | `backend/src/min_heap.c` |
| O(1) lookup by ID | Separate-chaining **hash table** (7 buckets, `h = h*31 + c`) | `backend/src/hashmap.c` |
| Permanent operation log | Singly **linked list** | `backend/src/linked_list.c` |
| Shortest route | **Dijkstra** (skips blocked roads) | `backend/src/dijkstra.c` |
| Reachability / affected area | **BFS** using the hand-written queue | `backend/src/bfs.c` |
| Which team goes | **Greedy** nearest available team by Dijkstra distance | `backend/src/greedy.c` |

## Lifecycle of an emergency

```
Report ──► hash insert + enqueue ──► [Queued]
Assess (queue front only) ──► dequeue + heap insert ──► [Prioritised]
Dispatch ──► heap peek → greedy team choice (Dijkstra) → heap extract ──► [Assigned]
Simulation tick (1 km per second) ──► [In Progress] ──► arrives
Complete ──► append to history list, team freed ──► [Completed]
```

If a road on a team's remaining route gets blocked, the operation is flagged.
**Reroute** then runs Dijkstra again from the last junction the team passed.

## Architecture

```
┌──────────────── Browser (React 19, Vite) ────────────────┐
│ Overview · 3D Map · Emergencies · Teams · History · Lab  │
│      polls GET /api/state every 1 s, replays traces      │
└───────────────┬──────────────────────────────────────────┘
                │  /api/*  (Vite dev proxy → 127.0.0.1:8080)
┌───────────────▼──────────────────────────────────────────┐
│ C11 server: http_server.c → api.c (router + JSON)        │
│   simulation.c  (lifecycle, ticks, events)               │
│   graph · min_heap · queue · hashmap · linked_list       │
│   dijkstra · bfs · greedy        trace.c (step recorder) │
│   persistence.c ──► data/state.txt                       │
└──────────────────────────────────────────────────────────┘
```

More detail: [docs/cli.md](docs/cli.md) (terminal interface and live sync), [docs/architecture.md](docs/architecture.md),
[docs/dsa-explanation.md](docs/dsa-explanation.md), [docs/api.md](docs/api.md),
[docs/testing.md](docs/testing.md).

## Tech stack

- **Backend:** C11, GCC (tested with MinGW GCC 6.3 on Windows), Winsock / BSD sockets, no third-party libraries.
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Three.js with React Three Fiber and Drei, Motion, Lucide icons, React Router.

## Install and run

Prerequisites: GCC on the PATH, and Node 20 or later.

**1. Backend + terminal CLI** (Windows PowerShell):

```powershell
cd backend; .\build.ps1 run
```

If PowerShell says running scripts is disabled, use
`powershell -ExecutionPolicy Bypass -File .\build.ps1 run` (this bypasses the
policy for that one command only).

This window is now the HTTP server **and** a numbered terminal menu.
The main menu has six options: 1 Report Emergency, 2 Manage Emergencies & Rescue,
3 Manage Roads & Locations, 4 View Simulation Status, 5 DSA Demonstration, 6 Exit.
The terminal shows only its own actions; frontend activity is processed silently
(it still updates the shared simulation and reaches the browser over SSE).

On Linux or macOS use `cd backend && make run`, or `./build.sh run`.
The server listens on `http://127.0.0.1:8080`. Useful flags:

- `--port N` picks another port.
- `--state path` sets the state file.
- `--fresh` ignores saved state and loads the seed scenario.

**2. Frontend** (in a second terminal):

```powershell
cd frontend; npm install; npm run dev
```

Then open http://localhost:5173.

**Tests:**

```powershell
cd backend; .\build.ps1 test
```

See [docs/testing.md](docs/testing.md) for the end-to-end script.

## Project structure

```
backend/
  include/        headers for every module
  src/            data structures, algorithms, simulation, API, HTTP server
  tests/          test_main.c (unit and integration), e2e_demo.sh (curl walkthrough)
  build.ps1 build.sh Makefile CMakeLists.txt
  data/           state.txt is written here
frontend/
  src/pages       Overview, MapPage, Emergencies, Teams, History, Replay, Lab
  src/replay      Disaster Replay view model (snapshot -> view, route positions)
  src/map         3D terrain and map scene
  src/visualizers one replay component per structure/algorithm
  src/state       SimulationContext (polling, actions, last traces)
  src/services    typed API client
docs/             architecture, DSA explanation, API reference, testing
```

## Seed scenario: "Kestrel Valley flood"

- 12 locations: 3 rescue centres, 2 hospitals, a junction, and settlements.
- 18 roads, 2 of them blocked: Kestrel Bridge–Riverside General and Millbrook–Ridge Rescue Centre.
- 6 rescue teams.
- 8 emergencies: 4 Prioritised, 3 Queued, 1 Completed (already in the history list).
- **Reset** on the Overview page restores this scenario at any time.
