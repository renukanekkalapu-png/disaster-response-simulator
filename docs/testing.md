# Testing

## 1. Unit and integration tests (C)

`backend/tests/test_main.c` is a dependency-free test runner. It has 20 test
functions and **305 checks**.

```powershell
cd backend; .\build.ps1 test
```

(`make test` or `./build.sh test` on Linux/macOS.)

| Test | What it checks |
|---|---|
| `test_graph_insert_and_search` | Vertex/edge insertion, undirected edges, name search, edge removal; duplicate names, duplicate roads, self-loops, invalid vertices and non-positive weights rejected |
| `test_graph_block_reopen` | Blocking/unblocking both directions of an edge; neighbours skip blocked edges |
| `test_heap_priority_order` | Extraction order Critical → High → Medium → Low, FIFO among equal severities, heap property after every op, trace steps recorded |
| `test_heap_update_priority` | Raising/lowering a key re-sifts correctly |
| `test_queue_fifo` | Enqueue/dequeue order, empty-queue dequeue, FRONT/REAR pointers, clear |
| `test_hash_collisions` | Known collision (EM-1001 and EM-1008 in bucket 6), chain search, COLLISION step |
| `test_hash_update_delete` | Update changes fields but keeps the key; missing-key search ends with NOT_FOUND; delete and double-delete |
| `test_linked_list` | Insert at end, search hit/miss, delete, traversal order |
| `test_dijkstra_shortest` | Known shortest path and distance on the seed graph |
| `test_dijkstra_blocked` | Blocked road forces a longer route; SKIP_BLOCKED step emitted |
| `test_dijkstra_unreachable` | Isolated target gives `reachable = false` |
| `test_bfs_traversal` / `test_bfs_after_roadblock` | Level order; blocking roads changes the reachable set |
| `test_greedy_nearest` | Nearest available team chosen; tie broken by name (`tie_count` reported) |
| `test_greedy_no_team` | No available/reachable team gives `selected = -1` |
| `test_seed_scenario` | 12 locations, 18 roads, 2 blocked, 6 teams, 8 emergencies in the right states |
| `test_full_lifecycle` | Report → assess (front only) → dispatch → tick → complete; reroute after block; save/load round trip; reset |
| `test_dispatch_no_reachable_team` | Emergency stays in the heap and a 409-style error is returned |
| `test_json_parsing` | Escaped strings, negative ints, booleans, nested objects ignored, overflow rejected, type mismatch, missing keys |
| `test_api_endpoints` | Router status codes and payloads for every endpoint family (400/404/409 paths included) |

**Latest run:** `305 checks, 0 failures`, compiled with
`-std=c11 -Wall -Wextra -O2` and zero warnings (MinGW GCC 6.3, Windows 11).

### Two-way interface tests (added with the terminal CLI)

| Test | What it checks |
|---|---|
| `test_cli_tokenizer` | Quoted arguments, escapes, unterminated quotes, argument limits |
| `test_road_codes` | Stable R01…R18 codes, lookup both ways |
| `test_event_bus` | Sequence numbers, frames, payload newline flattening, recent list, eviction → resync |
| `test_cli_commands` | Every CLI command against a real simulation; one event per operation with source TERMINAL; failures publish `OPERATION_FAILED` and change nothing; terminal output contains the real trace lines (hash, queue, heap swaps, greedy, Dijkstra, linked list, graph) |
| `test_shared_state_two_interfaces` | Frontend (HTTP path) and terminal operations interleaved on one simulation; polling GETs publish nothing; persistence round trip |
| `test_concurrent_interfaces` | Two real threads (CLI + HTTP path) with the shared mutex: 120 concurrent reports give unique IDs and exactly 120 events; concurrent dispatching never assigns a team twice; the heap property holds; the saved state matches memory |

| `test_numbered_menu` | Scripted keystrokes drive the 6-option main menu and every submenu option against a real simulation: invalid/empty/over-long input, cancel with 0, each operation's event and state change, view options publish nothing, exit codes, detailed log output |

| `test_clean_terminal` | Default clean terminal: result screens with real values; no timestamps or internal logs; events and persistence unchanged; trace on request, trace toggle; frontend requests (report, failed request, Dijkstra) print nothing at all in clean and trace mode, while still publishing their event and being saved |
| `test_replay_recorder` | One replay frame per successful change from each source, with real snapshot values (route, distance, blocked roads); `heap_order` equals repeated heap extraction while the live heap is untouched; reads, algorithms and failures record nothing; `/api/replay` is read-only; tick frames for movement and arrival; paging, persistence reload, 1000-frame eviction |

**Latest run:** `578 checks, 0 failures`.

## 2. Two-way synchronisation end-to-end (`tests/e2e_sync.mjs`)

This script starts the real server and types commands into its terminal (stdin).
It also drives the HTTP API like the frontend and listens to `/api/events`
like the frontend does.

```powershell
cd backend; node tests/e2e_sync.mjs
```

- **A, frontend runs silently:** report, assess, dispatch, block road, complete and a failed request each change the C state and publish their event, while the terminal prints nothing (checked with the server in `--trace` mode).
- **B, terminal → frontend:** each command's event and `/api/state` show the change, with traces in the payload.
- **C, mixed:** reroute from the frontend after a terminal block, then complete from the terminal.
- **D, concurrency:** 25 HTTP and 25 CLI reports at once give unique IDs and exactly 50 events; interleaved dispatches never assign a team twice.
- **E, reconnection:** missed events are replayed via `Last-Event-ID`, and the full-state refetch shows the changes.
- **F, persistence:** `exit` saves, and a restart restores the state.
- **M, numbered menu:** menu keystrokes (1; 2→3, 2→4, 2→6; 3→2, 3→3; 5→1; 6) update the frontend state; HTTP answers while the menu waits at a prompt and a frontend report leaves the prompt untouched; frontend dispatch/Dijkstra print nothing; invalid input publishes nothing; closing the menu keeps the HTTP server serving.

- **R, Disaster Replay:** terminal and frontend operations become replay frames; the recorded assignment carries the real route; frames are ordered with the heap order; reading `/api/replay` leaves `/api/state` unchanged; paging works.
- **Q, clean terminal (default):** result screens, no timestamped/internal logs, same events and frontend state, trace on request; a frontend report leaves the terminal unchanged, even with `verbose on`.

Sections A–M start the server with `--trace`, to prove that even detailed logging never prints frontend activity. Set `DRS_BIN` to test another binary. **Latest run:** `64 passed, 0 failed`.

## 3. End-to-end demo script

`backend/tests/e2e_demo.sh` drives a **running** server over HTTP with curl
through the 18-step demo sequence:

1. Reset and dashboard state.
2. Report a new emergency, then hash lookup and collision.
3. Assess non-front (expect 409), then assess the front.
4. Dispatch with greedy and Dijkstra.
5. Start and tick.
6. Block a road on the live route, check the `route_blocked` flag, reroute.
7. Run Dijkstra and confirm `skip_blocked`.
8. Severity update in the heap.
9. Complete and check history.
10. Teams, BFS, then reset.

The road it blocks is taken from the actual dispatch response, not hard-coded.

```powershell
cd backend; .\build.ps1 run          # terminal 1
```

```powershell
cd backend; sh tests/e2e_demo.sh     # terminal 2 (Git Bash, WSL or Linux)
```

**Latest run:** `26 passed, 0 failed`.

## 4. Memory safety

- Every allocation has a matching free path: `sim_free` releases the graph edges, heap, queue, hash chains, history list and team registry.
- `sim_reset` runs `sim_free` then the seed, and the lifecycle test calls it repeatedly.
- `make asan` (or `./build.sh asan`, `cmake -DDRS_SANITIZE=ON`) builds with AddressSanitizer and UBSan.
- `make valgrind` runs the tests under valgrind.

**Not run in this environment:** the development machine uses MinGW GCC 6.3,
which ships neither sanitizers nor valgrind. Run these targets on Linux/macOS
(or WSL) before submission.

## 5. Frontend

- `npm run typecheck` uses strict TypeScript and is clean.
- `npm run build` produces the production bundle. The 3D map chunk (~970 KB, includes Three.js) is lazy-loaded only on the Map page.
- **Manual browser checks at 1440×900:**
  - Overview metrics.
  - 3D map: terrain, routes, moving teams, blocked roads; the 2D toggle works.
  - Report form: a new emergency appears as Queued with a toast.
  - Hash lookup shows the bucket and collision chain.
  - Heap insert replay shows append, compare and swap.
  - All 8 Lab tabs load real backend traces and play, pause, step and reset.
- There are no automated frontend tests.
