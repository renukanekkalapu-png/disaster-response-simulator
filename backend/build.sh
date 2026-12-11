#!/bin/sh
# Build script for Linux / macOS / Git Bash. Usage: ./build.sh [test|run|asan]
set -e
cd "$(dirname "$0")"
CC=${CC:-gcc}
FLAGS="-std=c11 -Wall -Wextra -O2 -Iinclude -D_POSIX_C_SOURCE=200809L -D__USE_MINGW_ANSI_STDIO=1"
LIB="src/trace.c src/json.c src/graph.c src/min_heap.c src/queue.c src/hashmap.c src/linked_list.c \
src/emergency.c src/resource.c src/dijkstra.c src/bfs.c src/greedy.c src/simulation.c src/persistence.c src/api.c \
src/platform.c src/eventbus.c src/logger.c src/cli.c src/menu.c src/replay.c"
NET=""
THREADS="-lpthread"
EXE=""
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) NET="-lws2_32"; THREADS=""; EXE=".exe";; esac
if [ "$1" = "asan" ]; then FLAGS="$FLAGS -g -O1 -fsanitize=address,undefined -fno-omit-frame-pointer"; fi
mkdir -p build data
$CC $FLAGS $LIB src/http_server.c src/main.c -o build/drs_server$EXE $NET $THREADS
$CC $FLAGS $LIB tests/test_main.c -o build/drs_tests$EXE $THREADS
echo "Build OK"
case "$1" in
  test|asan) ./build/drs_tests$EXE ;;
  run) ./build/drs_server$EXE --port 8080 --state data/state.txt ;;
esac
