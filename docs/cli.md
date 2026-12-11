# Terminal CLI and live synchronisation

The backend window is a complete second interface to the simulator. Starting
the server shows a compact **numbered main menu** next to the running HTTP server:

```
========================================
   DISASTER RESPONSE - MAIN MENU  [idle, tick 0]
========================================

 1. Report Emergency
 2. Manage Emergencies & Rescue
 3. Manage Roads & Locations
 4. View Simulation Status
 5. DSA Demonstration
 6. Exit
```

Options 2–5 open a short submenu; `0` returns to the main menu.

| Main option | Submenu |
|---|---|
| 1. Report Emergency | location → severity → description (hash insert + queue enqueue) |
| 2. Manage Emergencies & Rescue | 1 View All Emergencies · 2 Search Emergency (hash) · 3 Assess Emergency (queue FRONT → heap; Enter = FRONT) · 4 Process Highest-Priority Emergency · 5 Dispatch Rescue Team · 6 Complete Rescue · 7 View Rescue Teams · 8 Add Rescue Team · 9 Update Team Location · 10 View Rescue History |
| 3. Manage Roads & Locations | 1 View Disaster Map (locations and roads) · 2 Block Road (offers to recalculate affected routes) · 3 Reopen Road |
| 4. View Simulation Status | 1 Start · 2 Pause · 3 Resume · 4 View Status · 5 Reset · 6 Detailed DSA Trace Output on/off |
| 5. DSA Demonstration | 1 Run Dijkstra · 2 Run BFS · 3 Run Greedy Allocation (dry run) · 4 View Data Structures → Graph / Queue / Heap / Hash / History |
| 6. Exit | close the menu only (backend keeps serving the frontend), or shut down the backend (`0` at the main menu also opens Exit) |

- **Choosing inputs:** every input is picked from a numbered list of the real current data. You can also type a name (`old town`) or an ID (`EM-1004`, `R03`). Severity is 1–4.
- **Leaving a prompt:** `0` goes back at any prompt. Invalid input is explained and asked again. Empty lines and over-long lines never skip a prompt.
- **Locking:** the simulation lock is held only while an operation runs. The HTTP server and the frontend keep working while the menu waits for you.
- **Shared code path:** each option runs through the same `cli_execute_args()` → `api_execute()` path as the text commands and the frontend (code in `src/menu.c`).
- **Text commands:** the text commands below still work at the menu prompt (e.g. `show heap`, `verbose on`).

### The terminal never shows frontend activity

The terminal is visually separate from the frontend. Requests from the browser
(or any HTTP client) are processed **silently**: they still run the same C code,
change the shared simulation, publish their live event over SSE, record a replay
frame and save the state, but nothing about them is printed — no `[FRONTEND]`
headers, no notices, no API or SSE activity, not even with detailed traces
switched on. Background simulation ticks are not printed either.

This is done in one place: `api_execute()` (src/api.c) sets the logger's mute
flag (`log_set_muted`, src/logger.c) for every request whose source is not
`TERMINAL`, and clears it afterwards. Terminal actions are unaffected and still
reach the frontend immediately.

The terminal shows only:
- the menu and its submenus;
- a short result screen after each operation typed into the terminal, with the real values (e.g. `EMERGENCY REPORTED SUCCESSFULLY`, `RESCUE TEAM ASSIGNED`, `ROAD BLOCKED SUCCESSFULLY`, `RESCUE COMPLETED`);
- errors for terminal operations;
- the startup banner and the shutdown message.

Timestamps, log levels and internal DSA steps are hidden by default.

Detailed traces of **terminal** operations are available on request:

| How | Effect |
|---|---|
| Search, Dijkstra, BFS, Greedy → "Show the detailed step-by-step execution trace? [y/N]" | Full trace for that one run (e.g. Dijkstra relax / `prev[]` / visit order) |
| 4 View Simulation Status → 6 "Detailed DSA Trace Output" | Toggles timestamped execution logs for every terminal operation (queue, heap, hash, graph, linked list, algorithms) |
| `trace on` / `trace off`, `verbose on` / `verbose off` | The same switches as text commands; `verbose` shows every recorded step |
| `--trace` / `--verbose` server flags | Start in trace mode (the e2e tests use `--trace`) |

The Data Structures views (5 → 4) always show the real current structures.

Text-command form of the original prompt:

```
==============================================================
  DISASTER RESPONSE SIMULATOR   (C11 backend)
==============================================================
  C Backend      : started - 12 locations, 18 roads, 6 teams, 8 emergencies
  HTTP Server    : http://127.0.0.1:8080
  Terminal CLI   : active
  Frontend Sync  : enabled - live events at /api/events (SSE)
  State file     : data/state.txt
  Type help to see available commands.

DRS >
```

## How the two interfaces share one simulator

```
 terminal (stdin) ─► cli.c ──┐                          ┌─► terminal log (logger.c)
                             ├─► api_execute(source) ──►├─► one live event (eventbus.c) ─► SSE ─► React
 React ─► HTTP ─► api.c ─────┘     │                    └─► state.txt (persistence.c)
                                   ▼
                     sim_* functions → 5 data structures + 3 algorithms (one copy, in C)
```

- **One code path:** every state-changing CLI command is turned into the same API call the frontend makes and run through `api_execute()` with source `TERMINAL`. HTTP requests go through the same function with source `FRONTEND`. There is one implementation of each operation.
- **Real traces:** the terminal log (for terminal operations) is printed from the `Trace` records the data structures and algorithms fill while they run. These are the same traces the DSA Laboratory replays. Nothing is recomputed for display.
- **Live events:** each operation publishes exactly one event (`seq`, `type`, `operation`, `source`, `entity`, `ok`, `status`, `message`, `timestamp`, `payload`). The `payload` is the operation's real JSON response, traces included. The frontend subscribes to `GET /api/events` (Server-Sent Events). On every event it refetches `/api/state` and stores the payload's traces for the Lab.
- **Threads and locking:** the HTTP server runs on the main thread and the CLI on an input thread. One mutex (`g_lock` in `main.c`, a Win32 critical section or pthread mutex from `platform.c`) serialises every request, tick and CLI command. Event frames are copied out of the bus under its own small lock and written to sockets after the simulation lock is released.

## Commands

| Area | Command | What runs in C |
|---|---|---|
| Emergencies | `report <location> <severity> <description> [people=N]` | hash insert + queue enqueue |
| | `list emergencies [status\|severity]` | walks the hash table |
| | `search <id>` | hash lookup (logs hash value, bucket, comparisons) |
| | `assess [<id>]` | queue dequeue (FRONT only) + heap insert |
| | `process-next` | heap peek → greedy (Dijkstra per team) → heap extract |
| | `dispatch <id>` | same, only if `<id>` is the heap root |
| | `severity <id> <level>` | hash update + heap update-priority |
| | `complete <id>` | linked-list insert, team released |
| | `reroute <id>` | Dijkstra from the last junction passed |
| Teams | `list teams` / `show teams`, `add-team <name> <location>`, `update-team <name> <location\|available\|unavailable>` | team registry |
| Graph | `show graph`, `show roads`, `block-road <R04 \| from to>`, `open-road <R04 \| from to>` | adjacency lists |
| Algorithms | `dijkstra <source> <destination>`, `bfs <source>`, `greedy <id\|location>` | algorithms with traces |
| Structures | `show queue \| heap \| hash \| history \| teams \| graph \| roads \| ops` | walks the live C structures |
| Simulation | `start`, `pause`, `resume`, `reset`, `status`, `demo`, `verbose [on\|off]`, `help`, `exit` | |

- **Locations:** an id, the full name, or a unique prefix, case-insensitive. `old` means Old Town and `"cedar heights"` means Cedar Heights. Quote names that contain spaces.
- **Emergency IDs:** `EM-1004`, `em-1004` and `1004` all work.
- **Road codes:** `R01`…`R18` are assigned by sorting roads on their endpoints. The frontend shows the same codes in the map tooltip and inspector.
- **Verbose mode:** default output is a summary suitable for a demonstration. `verbose on` (or `--verbose`) also prints every comparison, relaxation, character hash step and BFS enqueue/dequeue.
- **Server options:** `--no-cli` disables the prompt, and `--no-color` (or `NO_COLOR`) disables ANSI colours. Colours are switched off automatically when output is redirected.

## Example session

```
DRS > report "Old Town" critical "Building collapse" people=12
== [TERMINAL] Report emergency == 23:36:40.836
23:36:40.852 INFO    [EMERGENCY]   report received: Critical at Old Town, 12 people
23:36:40.861 INFO    [EMERGENCY]   EM-1009 generated ID (seq 9): "Building collapse"
23:36:40.861 DSA     [HASH TABLE]  EM-1009 h("EM-1009") mod 7 = bucket 0 (chain length 1)
23:36:40.864 WARNING [HASH TABLE]  EM-1009 collision in bucket 0: 1 existing node(s) - chaining
23:36:40.866 DSA     [HASH TABLE]  EM-1009 inserted at bucket 0, chain position 1
23:36:40.867 DSA     [QUEUE]       EM-1009 enqueue at REAR -> queue size 4
23:36:40.867 SUCCESS [STATE]       EM-1009 state persisted to data/state.txt
23:36:40.881 SUCCESS [EVENT]       EM-1009 TERMINAL operation completed (EMERGENCY_CREATED)
DRS > process-next
== [TERMINAL] Process next emergency (greedy dispatch) == 23:36:47.890
23:36:47.890 INFO    [MIN HEAP]    EM-1001 peek root [0]: highest-priority emergency (heap size 5)
23:36:47.898 INFO    [GREEDY]      EM-1001 evaluating 6 rescue team(s) for Lowmarsh
23:36:47.900 DSA     [GREEDY]      EM-1001 Coastal Unit     at Harbour Rescue Centre    3 km  <- minimum
23:36:47.904 DSA     [GREEDY]      EM-1001 Delta Unit       at Harbour Rescue Centre    3 km
23:36:47.906 SUCCESS [GREEDY]      EM-1001 selected Coastal Unit - minimum reachable distance 3 km (6 reachable, tie broken by name)
23:36:47.906 DSA     [MIN HEAP]    EM-1001 swap [0] <-> [1]
23:36:47.906 DSA     [MIN HEAP]    EM-1001 settled at index [3] after 3 comparisons, 2 swaps
23:36:47.906 SUCCESS [ROUTE]       Harbour Rescue Centre -> Lowmarsh (3 km)
23:36:47.915 SUCCESS [TEAM]        EM-1001 Coastal Unit assigned (3 km) - status Assigned, team unavailable
```

(Some lines of the dispatch are left out above. If the rescue is then completed
from the browser, the terminal prints nothing; the browser and `/api/state`
show the change.)

## Event types

`EMERGENCY_CREATED`, `EMERGENCY_ASSESSED`, `TEAM_ASSIGNED` (priority processed and team assigned),
`DISPATCH_FAILED`, `RESCUE_COMPLETED` (team released), `PRIORITY_UPDATED`, `ROAD_BLOCKED`,
`ROAD_REOPENED`, `ROUTE_RECALCULATED`, `ROUTE_CALCULATED`, `BFS_COMPLETED`, `GREEDY_EVALUATED`,
`HASH_SEARCH`, `TEAM_ADDED`, `TEAM_UPDATED`, `SIMULATION_STARTED`, `SIMULATION_PAUSED`,
`SIMULATION_RESUMED`, `SIMULATION_RESET`, `SIMULATION_PROGRESS` (tick arrivals),
`OPERATION_FAILED`.

Failed operations publish `ok: false` with the error and log an `ERROR` line.
They never print a success message.

## Reconnection

- The server keeps the last 128 events.
- A reconnecting `EventSource` sends `Last-Event-ID`, and the server replays every event the client missed. If the gap has already been evicted, the server sends a `resync` event instead.
- On every (re)connect the frontend also fetches the full `/api/state` and `/api/activity`.
- Events are de-duplicated by `seq`. A server restart is detected because the sequence numbers go backwards.
