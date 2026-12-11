# Makefile (Linux/macOS, or MinGW with make installed)
CC ?= gcc
CFLAGS ?= -std=c11 -Wall -Wextra -O2 -Iinclude -D_POSIX_C_SOURCE=200809L -D__USE_MINGW_ANSI_STDIO=1
LIB = src/trace.c src/json.c src/graph.c src/min_heap.c src/queue.c src/hashmap.c src/linked_list.c \
      src/emergency.c src/resource.c src/dijkstra.c src/bfs.c src/greedy.c src/simulation.c \
      src/persistence.c src/api.c src/platform.c src/eventbus.c src/logger.c src/cli.c src/menu.c src/replay.c
ifeq ($(OS),Windows_NT)
  NET = -lws2_32
else
  THREADS = -lpthread
endif

all: build/drs_server build/drs_tests
build/drs_server: $(LIB) src/http_server.c src/main.c
	@mkdir -p build data
	$(CC) $(CFLAGS) $^ -o $@ $(NET) $(THREADS)
build/drs_tests: $(LIB) tests/test_main.c
	@mkdir -p build
	$(CC) $(CFLAGS) $^ -o $@ $(THREADS)
test: build/drs_tests
	./build/drs_tests
asan:
	$(MAKE) clean
	$(MAKE) test CFLAGS="$(CFLAGS) -g -O1 -fsanitize=address,undefined -fno-omit-frame-pointer"
valgrind: build/drs_tests
	valgrind --leak-check=full --error-exitcode=1 ./build/drs_tests
run: build/drs_server
	./build/drs_server --port 8080 --state data/state.txt
clean:
	rm -rf build
.PHONY: all test asan valgrind run clean
