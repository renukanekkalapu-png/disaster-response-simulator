# Architecture

## Overview

```
 Browser ─────────────────────────────────────────────────────────────
  React Router pages ── SimulationContext (poll /api/state @1s, actions,
        │                  last traces from mutations, toasts)
        ├── 3D map (R3F)    ├── DSA Lab visualizers (replay `steps`)
        └── services/api.ts (typed fetch, ApiError with status+body)
                       │  HTTP/JSON
 C server ────────────▼───────────────────────────────────────────────
  http_server.c   accept → read request → api_handle() → write response
  api.c           router, input validation, JSON serialisers
  simulation.c    owns all structures; lifecycle, tick, events, seed
  ├─ graph.c  min_heap.c  queue.c  hashmap.c  linked_list.c  resource.c
  ├─ dijkstra.c  bfs.c  greedy.c
  ├─ trace.c      append-only step log filled by the modules above
  └─ persistence.c  data/state.txt
```

## Backend

### Threads: HTTP server + terminal CLI

`main.c` starts two threads that share one `Simulation`:

- **main thread:** `http_serve()` handles requests, the 1 s simulation tick and SSE delivery.
- **input thread:** `menu.c` shows the numbered menu and reads choices from stdin; the simulation lock is taken only while an operation runs, never while waiting for input.

A single mutex (`g_lock`) is held for every request, tick and CLI command, so
operations from both interfaces are strictly serialised. Two dispatches can
never both take the same team or the same heap root, and every save writes a
consistent snapshot. Both interfaces call `api_execute()`, which runs the
operation, prints the terminal log group from the recorded traces, and
publishes one event to `eventbus.c`. The server copies event frames out of the
bus under the bus's own lock and writes them to SSE sockets after releasing the
simulation lock. Platform-specific code (Win32 threads / critical sections vs
pthreads, console colour setup) lives only in `platform.c`.

### Event loop

`http_server.c` runs a `select()` loop with a 100 ms timeout. It handles one
request per connection, then closes it (`Connection: close`). The exception is
`GET /api/events`, which stays open as a Server-Sent-Events stream (up to 16
clients, with a 2 s send timeout). Every 1000 ms the loop calls `sim_tick`.
After each iteration, pending events are flushed to the stream clients, so an
operation typed in the terminal reaches the browser within about 100 ms. Limits: 16 KB of headers and
a 64 KB body. CORS headers are sent so the built frontend can be served from
anywhere during development.

### Simulation ownership

One `Simulation` struct holds:

- `Graph graph`: locations and roads.
- `Queue incoming`: codes of reported but not-yet-assessed emergencies, stored as integer emergency numbers.
- `MinHeap priority`: assessed emergencies. `key = −severity score`; `seq` keeps arrival order among equal keys.
- `HashMap emergencies`: the only owner of `Emergency` records. The queue and heap hold emergency numbers, never pointers.
- `HistoryList history`: completed operations.
- `TeamRegistry teams`, `Operation ops[32]`, an event ring buffer of 40 entries, and `status` / `tick`.

Each lifecycle function (`sim_report`, `sim_assess`, `sim_dispatch_next`,
`sim_complete`, `sim_reroute`, …) validates the state and returns `SIM_OK` or a
`SIM_ERR_*` code. `api.c` maps those codes to 400, 404, 409 or 500.

### Traces

Each DS/algorithm function takes an optional `Trace *`. When it is not NULL,
the function appends fixed-shape records (`kind, a, b, c, d, e`) at the moment
the operation happens: a comparison, swap, relaxation, collision and so on.
`api.c` turns these into JSON objects with readable field names. The UI animates
exactly these records, so every visual step corresponds to a real line of C.

### Persistence

`persistence.c` writes pipe-delimited sections:

- `META`, `ROAD` (with its blocked flag), `TEAM`, `EM`, `QUEUE`, `HEAP`, `OP`, `HIST`

Locations themselves are fixed by the seed scenario.

It writes a `.tmp` file first, then replaces the real one. The server saves after
every mutating request and on SIGINT. On load, each line is validated. Any
error discards the file and reseeds, so a corrupt file cannot crash the server.
A simulation that was running when saved comes back paused.

## Frontend

| Layer | Files | Responsibility |
|---|---|---|
| Routing / shell | `App.tsx`, `components/Layout.tsx` | Sidebar, top bar (status, critical count, notifications), offline banner, page transitions |
| State | `state/SimulationContext.tsx` | Polls `/api/state`; exposes actions; stores the last trace from every mutation so the Lab can replay it |
| Pages | `pages/*` | Overview, Map, Emergencies, Teams, History, Disaster Replay, Lab |
| Replay | `pages/Replay.tsx`, `replay/model.ts` | Live monitoring + historical playback of frames recorded by `backend/src/replay.c` (`GET /api/replay`). Team positions use the real Dijkstra path and road distances; the priority panel shows the heap order computed in C. Replay is read-only. |
| 3D | `map/terrain.ts`, `map/DisasterMap3D.tsx` | Procedural terraced terrain, roads draped on terrain, animated routes, team markers interpolated from the backend `position` |
| Visualizers | `visualizers/*` | `useTracePlayer` (play/pause/step/reset/speed) plus one component per structure/algorithm |

The 3D map is lazy-loaded. If WebGL is missing or the scene throws, an error
boundary switches to the 2D SVG `GraphCanvas`, which uses the same data.

## Request walk-through: dispatch

1. The UI calls `POST /api/simulation/dispatch`.
2. `api.c` calls `sim_dispatch_next`, which:
   - peeks at the heap root;
   - runs `greedy_select_team`, which runs Dijkstra from every available team to the emergency;
   - if no team is reachable, returns `SIM_ERR_NO_TEAM`, and the API sends **409** with the greedy trace;
   - otherwise extracts the root (heap trace), builds the route from Dijkstra's `prev[]`, marks the team busy, creates the operation and sets the status to Assigned.
3. The response carries `heap_before`, `heap_trace`, `greedy` and `dijkstra`. The context stores them and the Lab's Heap, Greedy and Dijkstra tabs can replay them.
4. The next `/api/state` poll shows the team moving on the map.
