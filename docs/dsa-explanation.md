# Data structures and algorithms

V = locations (12), E = roads (18), n = number of items in a structure.

## 1. Graph — adjacency list (`graph.c`)

**Why:** the road network is sparse (18 roads for 12 places). Adjacency lists use
O(V+E) memory and visit only real neighbours, whereas a matrix uses O(V²).

```
Vertex[0] North Rescue Centre ─► (5,w4) ─► (8,w6) ─► NULL
Vertex[5] Old Town            ─► (0,w4) ─► (3,w3) ─► (6,w6) ─► (8,w7) ─► NULL
```

Each undirected road is stored as two `Edge` nodes. Each node has a `blocked`
flag. Blocking a road flips both nodes, so the topology never changes and a
road can be reopened.

| Operation | Time | Notes |
|---|---|---|
| add vertex | O(V) | name uniqueness check |
| add edge | O(deg) | duplicate check + tail append, both directions |
| remove edge / find edge / set blocked | O(deg) | |
| neighbours | O(deg) | optionally skips blocked edges |
| search vertex by name | O(V) | |
| Space | O(V + E) | |

## 2. Min-heap — array, inverted key (`min_heap.c`)

**Why:** the coordinator always needs the most severe assessed emergency.
A heap gives O(1) peek and O(log n) insert/extract, whereas a sorted list costs O(n) per insert.

- `key = −score`, where Critical = 100, High = 75, Medium = 50, Low = 25. The most severe emergency therefore has the smallest key and sits at the root.
- If two keys are equal, the smaller `seq` (earlier arrival) wins, so equal severities stay first-come-first-served.
- Children of index `i` are `2i+1` and `2i+2`; its parent is `(i−1)/2`. The array doubles when it is full.

| Operation | Time | Trace steps |
|---|---|---|
| insert | O(log n) | APPEND, then COMPARE/SWAP up to the root (heapify-up) |
| peek | O(1) | |
| extract | O(log n) | REMOVE_ROOT, MOVE_LAST, COMPARE/SWAP down (heapify-down), SETTLED |
| update priority | O(n) find + O(log n) sift | UPDATE, then sift up or down |
| Space | O(n) | |

## 3. Queue — linked list FIFO (`queue.c`)

**Why:** reports must be assessed in arrival order. Keeping FRONT and REAR
pointers makes both ends O(1), and there is no fixed capacity.

```
FRONT ─► [1005] ─► [1006] ─► [1007] ─► NULL
                               ▲ REAR
```

| Operation | Time |
|---|---|
| enqueue (at REAR) | O(1) |
| dequeue (from FRONT) | O(1) |
| peek / is_empty | O(1) |
| to_array / clear | O(n) |
| Space | O(n) |

The assess endpoint only allows the queue front. This enforces FIFO for the
user too: any other ID gets a 409.

## 4. Hash table — separate chaining (`hashmap.c`)

**Why:** emergencies are looked up by ID all the time, from the UI search, every
lifecycle step and reroutes. Average lookup cost is O(1).

- **Hash:** `h = 0; for each char c: h = (h·31 + c) mod 7`. The trace records every character step, so students can redo the arithmetic by hand.
- **Buckets:** 7 (a prime). With the 8 seed records there must be at least one collision: EM-1001 and EM-1008 both land in bucket 6. The chain is the visible proof.
- **Ownership:** the table owns the `Emergency` records. Update changes the fields but never the key.

| Operation | Average | Worst | Trace |
|---|---|---|---|
| insert | O(1 + α) | O(n) | CHAR…, BUCKET, COLLISION (if the chain is non-empty), INSERTED |
| search | O(1 + α) | O(n) | CHAR…, BUCKET, COMPARE…, FOUND or NOT_FOUND |
| update / delete | O(1 + α) | O(n) | |
| Space | O(n + buckets) | | |

α = n / 7 is the load factor. It is reported by `/api/structures/hash-table`.

## 5. Singly linked list — history (`linked_list.c`)

**Why:** completed operations form an append-only log that is read in order.
A linked list shows pointer traversal clearly, needs no resizing, and makes
the HEAD → … → NULL chain easy to draw.

| Operation | Time | Notes |
|---|---|---|
| insert at end | O(n) | walks from HEAD (no tail pointer, on purpose: traversal is part of the lesson) |
| search by code | O(n) | VISIT steps, then MATCH or NOT_FOUND |
| delete | O(n) | UNLINK |
| traverse / display | O(n) | |
| Space | O(n) | |

## 6. Dijkstra's shortest path (`dijkstra.c`)

**Why:** roads have positive weights (km), and Dijkstra is exact for
non-negative weights.

- **Implementation:** array based. Each round scans for the unvisited vertex with the smallest distance, marks it visited, and relaxes its edges.
- **Blocked edges** are skipped and recorded (SKIP_BLOCKED). This is how roadblocks change routes.
- **Early stop:** when the target is popped (TARGET_REACHED). If the target is never reached, the trace records UNREACHABLE.
- **Path:** rebuilt by following `prev[]` back from the target.

| | Complexity |
|---|---|
| Time | O(V² + E). With V = 12 this beats a heap-based version's overhead. A binary heap would give O((V+E) log V). |
| Space | O(V) for `dist`, `prev`, `visited` |

Trace steps: INIT, VISIT, RELAX (old → new distance), NO_IMPROVE,
SKIP_BLOCKED, SKIP_VISITED, TARGET_REACHED / UNREACHABLE.

## 7. Breadth-first search (`bfs.c`)

**Why:** "which places can a team still reach, and how many road hops away?"
This is unweighted reachability. BFS uses the **hand-written queue from §3**.

| | Complexity |
|---|---|
| Time | O(V + E) |
| Space | O(V) (queue, `visited`, `level`, `parent`) |

Trace steps: ENQUEUE, DEQUEUE, SKIP_BLOCKED, SKIP_VISITED. Blocking a road
can change BFS levels or disconnect locations entirely, and the Lab shows this.

## 8. Greedy nearest-team assignment (`greedy.c`)

**Why:** when dispatching the heap root, send the closest available team.
This is the locally optimal choice. It is fast and easy to explain, but it is
not globally optimal across all future emergencies, and the Lab says so.

1. For every team: skip it if it is unavailable. Otherwise run Dijkstra from the team's location to the emergency.
2. Keep the smallest reachable distance. On a tie, the team name that comes first alphabetically (`strcmp`) wins; `tie_count` reports how many teams tied.
3. If no team is reachable, `selected = −1`. The API returns 409 and the emergency stays in the heap.

| | Complexity |
|---|---|
| Time | O(T · (V² + E)) for T teams |
| Space | O(T + V) |

Each candidate carries a `reason`: unavailable, unreachable, farther, tied
or selected. The Lab lists these, and only the backend's `selected` is highlighted.

## Lifecycle: which structure does what

| Stage | Status | Structures touched |
|---|---|---|
| Report | Queued | Hash insert, queue enqueue |
| Assess | Prioritised | Queue dequeue (front only), heap insert |
| Severity change | – | Hash update, heap update-priority |
| Dispatch | Assigned → In Progress | Heap peek/extract, greedy (Dijkstra × teams), graph |
| Road blocked | (route flagged) | Graph set-blocked |
| Reroute | – | Dijkstra from the last vertex passed |
| Complete | Completed | Linked-list insert-at-end, hash update |
