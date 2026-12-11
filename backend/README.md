# Backend (C11)

Hand-written data structures, algorithms, simulation engine and a small HTTP/JSON
server. It uses only the C standard library plus sockets (Winsock on Windows).

## Build

| Platform | Build | Tests | Run server |
|---|---|---|---|
| Windows (MinGW) | `.\build.ps1` | `.\build.ps1 test` | `.\build.ps1 run` |
| Linux / macOS | `make` | `make test` | `make run` |
| Without make | `./build.sh` | `./build.sh test` | `./build.sh run` |
| CMake | `cmake -B out && cmake --build out` | `out/drs_tests` | `out/drs_server` |

Memory checks are Linux/macOS only: `make asan`, `make valgrind`, or
`cmake -DDRS_SANITIZE=ON`. MinGW does not ship sanitizers or valgrind.

Compiler flags: `-std=c11 -Wall -Wextra -O2`. The build has zero warnings.

## Server options

```
drs_server [--port 8080] [--state data/state.txt] [--fresh] [--no-cli] [--trace] [--verbose] [--no-color]
```

The server window is also a numbered terminal menu (`src/menu.c`). It is clean by
default (result screens only); `--trace` shows the detailed DSA execution logs. See
`../docs/cli.md` for the commands and for how terminal and frontend stay in sync.

- The server binds to `127.0.0.1` only.
- State is saved after every change and on Ctrl+C.
- A simulation that was running when saved is restored as paused.

## Modules

| File | Purpose |
|---|---|
| `graph.c` | Adjacency-list graph: vertices plus linked edge lists; block/unblock edges |
| `min_heap.c` | Array min-heap with an inverted key (−score), seq tie-break, update-priority |
| `queue.c` | Linked-list FIFO queue (FRONT/REAR pointers) |
| `hashmap.c` | Separate-chaining hash table for emergency records, 7 buckets |
| `linked_list.c` | Singly linked history list |
| `dijkstra.c` `bfs.c` `greedy.c` | Algorithms; each fills a result struct and a trace |
| `trace.c` | Fixed-shape step recorder (`kind, a..e`), serialised by `api.c` |
| `simulation.c` | Lifecycle, ticking, events, seed scenario |
| `persistence.c` | Pipe-delimited save/load with atomic replace |
| `json.c` | String builder plus a minimal JSON reader for flat request bodies |
| `api.c` | Router and serialisers |
| `http_server.c` | `select()` loop, one request per connection, CORS, size limits, SSE stream `/api/events` |
| `menu.c` | Numbered terminal menu (primary terminal interface) |
| `cli.c` | Text commands, resolvers and the input thread; runs operations through `api_execute` (source TERMINAL) |
| `logger.c` | Structured terminal logs rendered from the recorded traces |
| `eventbus.c` | Thread-safe ring of live events with sequence numbers |
| `platform.c` | Threads, mutexes, clocks, console colours (Win32 / pthreads) |

See `../docs/` for the full API and design notes.
