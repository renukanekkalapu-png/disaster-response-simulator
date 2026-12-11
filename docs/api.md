# API reference

- **Base URL:** `http://127.0.0.1:8080`. In development the Vite proxy forwards `/api`.
- **Format:** every body is JSON. Successful responses contain `"ok": true`. Errors look like `{"ok": false, "error": "message"}`.
- **Location fields** (`location_id`, `source`, `target`, `from`, `to`) accept either a numeric id or an exact location name.

| Code | Meaning |
|---|---|
| 200 / 201 | Success |
| 400 | Malformed JSON, missing or invalid field |
| 404 | Unknown endpoint, emergency, team or road |
| 409 | Valid request but not allowed in the current state. Examples: assessing something that is not the queue front; dispatching with no reachable team; editing a team that is on an operation; reopening a road that is not blocked. |
| 413 | Body over 64 KB or headers over 16 KB |
| 500 | Internal error (for example, allocation failure) |

## Live synchronisation

| Method | Path | Description |
|---|---|---|
| GET | `/api/events` | **Server-Sent Events** stream. It starts with `event: hello` (`latest_seq`), then sends one `event: drs` frame per operation from either interface: `{seq, type, operation, source: TERMINAL\|FRONTEND\|SIMULATION, entity, ok, status, message, timestamp, payload}`. The `payload` is the operation's real JSON response. A client that sends `Last-Event-ID` gets the events it missed replayed, or `event: resync` if they were evicted (128-event ring). Heartbeat comment every 15 s. |
| GET | `/api/activity` | The last 40 events without payloads, plus `latest_seq` |
| GET | `/api/replay?after=&limit=` | **Disaster Replay recording (read-only).** Frames recorded by the C backend after each successful state-changing operation (terminal or frontend), and once per simulation tick in which teams moved or arrived. `{ok, oldest, latest, count, frames:[{seq, tick, time, kind: "event"\|"tick", type, source, entity, text, snapshot}]}`. `snapshot` holds compact tuples: `teams [[id,name,loc,available]]`, `emergencies [[num,loc,severity,status,desc]]`, `ops [[em,team,[path],distance,progress,arrived,route_blocked]]`, `blocked [road codes]`, `queue`, `heap` (array order), `order` (heap extraction order, highest priority first), `completed`. `limit` is capped at 250; at most 1000 frames are kept, persisted to `<state>.replay`. Reading it never changes the simulation. |

`GET /api/state` also returns `event_seq`. Every road carries a stable `code`
(`R01`…), which the terminal CLI uses too.

## System

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Liveness check |
| GET | `/api/state` | Full snapshot. Includes simulation status/tick, metrics, locations, roads, teams, emergencies, operations (with interpolated position and `route_blocked`), the queue, heap, `heap_order` (the min-heap extraction order, computed in C on a copy), hash table summary, history and recent events. The frontend polls this every second. |
| GET | `/api/graph` | Graph only: vertices with adjacency lists, and edges |

## Simulation

All of these are `POST` with an empty body.

| Path | Effect |
|---|---|
| `/api/simulation/start` | Starts ticking (1 tick = 1 s; each moving team advances 1 km) |
| `/api/simulation/pause`, `/resume` | Pause / resume |
| `/api/simulation/reset` | Frees everything and reloads the seed scenario |
| `/api/simulation/dispatch` | Takes the heap root, runs greedy team selection, extracts it, and creates an operation. Returns `emergency`, `team`, `operation`, `greedy`, `dijkstra`, `heap_before` and `heap_trace`. With no reachable team it returns **409** with the greedy trace, and the emergency stays in the heap. |
| `/api/simulation/demo-event` | Reports the next of 6 scripted events (same response as reporting) |

## Emergencies

| Method | Path | Body | Notes |
|---|---|---|---|
| GET | `/api/emergencies` | – | All records, collected from the hash table and sorted by arrival |
| POST | `/api/emergencies` | `{location_id, severity, description, people?}` | `severity` ∈ Critical/High/Medium/Low; description at most 200 characters. Returns `emergency`, `hash` `{key, bucket, steps}`, `queue_trace`, plus the updated `queue` and `hash_table`. **201** |
| GET | `/api/emergencies/:code` | – | Hash-table search, e.g. `EM-1004`. Returns `emergency` and `hash` `{key, bucket, steps}`. **404** if not found (the search steps are still included) |
| POST | `/api/emergencies/:code/assess` | – | Only the queue front is allowed (409 otherwise). Dequeues it and inserts it into the heap. Returns `queue_trace`, `heap_before` and `heap_trace`. |
| POST | `/api/emergencies/:code/severity` | `{severity}` | Updates the record through the hash table. If the record is in the heap, also calls `heap_update_priority`. Returns `heap_before` and `heap_trace`. |
| POST | `/api/emergencies/:code/complete` | – | Ends the operation, appends to the history list (`list_trace`) and frees the team |
| POST | `/api/emergencies/:code/reroute` | – | Runs Dijkstra from the team's last passed vertex. Returns `operation` and `dijkstra` |

## Roads

| Method | Path | Body |
|---|---|---|
| POST | `/api/roads/block` | `{from, to}` |
| POST | `/api/roads/reopen` | `{from, to}` |

Blocking a road that lies on an operation's remaining route sets `route_blocked: true` on that operation.

## Teams

| Method | Path | Body |
|---|---|---|
| GET | `/api/teams` | – |
| POST | `/api/teams` | `{name, location_id}` — name must be unique, max 40 characters |
| PATCH | `/api/teams/:id` | `{location_id?, availability?: "Available" \| "Unavailable"}`, or `available: bool`. Returns 409 while the team is on an operation. |

## Structures (read-only views)

| Method | Path | Returns |
|---|---|---|
| GET | `/api/structures/queue` | FRONT→REAR array of codes |
| GET | `/api/structures/heap` | Array order with keys, scores and seq |
| GET | `/api/structures/hash-table` | Every bucket with its chain, plus load factor and collision count |
| GET | `/api/structures/graph` | Same as `/api/graph` |
| GET | `/api/structures/history?search=EM-1008` | List nodes; with `search`, also `search` and a step-by-step `traversal` |
| POST | `/api/structures/heap/preview-extract` | Extracts from a **copy** of the heap and returns the trace. The live heap is unchanged. |

## Algorithms

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/api/algorithms/dijkstra` | `{source, target}` | `path`, `path_names`, `total_distance`, `reachable`, `visit_order`, `distances`, `predecessors`, `steps` |
| POST | `/api/algorithms/bfs` | `{source}` | `order`, `order_names`, `levels`, `parents`, `steps` |
| POST | `/api/algorithms/greedy` | `{emergency_id}` or `{location_id}` | `result.candidates` (distance, path, reachable, available, reason), `selected`, `tie_count`, `explanation` |

### Trace step format

Every `steps` array (and `traversal`, `queue_trace`, `heap_trace`, `list_trace`) contains objects with a `type` field. The other
fields depend on the type. Examples:

```json
{"type":"relax","from":0,"to":5,"weight":4,"old":null,"new":4}
{"type":"swap","i":0,"j":1}
{"type":"compare","bucket":6,"position":1,"match":true}
```

These come directly from the trace recorder in the C code. The UI only replays them.

## Example

```powershell
curl.exe -s -X POST http://127.0.0.1:8080/api/algorithms/dijkstra -d '{\"source\":0,\"target\":9}'
```

Response (truncated):

```json
{"ok":true,"result":{"source":0,"target":9,"reachable":true,"total_distance":16,
 "path":[0,5,3,7,9],"path_names":["North Rescue Centre","Old Town","St. Elsa Hospital","Kestrel Bridge","Lowmarsh"], ...}}
```
