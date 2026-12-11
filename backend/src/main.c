/*
 * main.c - Entry point for the Disaster Response Simulator backend.
 *
 * Usage: drs_server [--port 8080] [--state data/state.txt] [--fresh]
 *                   [--no-cli] [--trace] [--verbose] [--no-color]
 *
 * Terminal output: by default the terminal is clean - the numbered menu, short
 * result screens and one line per frontend action. --trace shows the detailed
 * timestamped DSA execution logs; --verbose additionally shows every step.
 *
 * Threads:
 *   main thread  - HTTP server: REST requests, simulation ticks, SSE delivery
 *   input thread - numbered terminal menu (menu.c)
 * Both operate on the single Simulation below, serialised by g_lock. Every
 * operation, whichever interface it comes from, runs through api_execute(),
 * which logs it to this terminal and publishes one live event.
 */
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "api.h"
#include "cli.h"
#include "eventbus.h"
#include "http_server.h"
#include "logger.h"
#include "replay.h"
#include "platform.h"
#include "simulation.h"

static volatile int g_stop = 0;
static PlatMutex *g_lock = NULL;
static int g_port = 8080;
static int g_cli = 1;
static CliContext g_cli_ctx;

static void on_signal(int sig) {
    (void)sig;
    g_stop = 1;
}

/* HTTP requests come from the React frontend (or any API client). */
static int handler(void *ctx, const char *method, const char *path, const char *query,
                   const char *body, StrBuf *out) {
    int status;
    plat_mutex_lock(g_lock);
    status = api_execute((Simulation *)ctx, SRC_FRONTEND, method, path, query, body, out);
    plat_mutex_unlock(g_lock);
    return status;
}

static void tick(void *ctx) {
    Simulation *s = (Simulation *)ctx;
    int before;
    plat_mutex_lock(g_lock);
    before = s->next_event_id;
    sim_tick(s);
    api_after_tick(s, before);
    plat_mutex_unlock(g_lock);
}

static void on_ready(void *ctx) {
    Simulation *s = (Simulation *)ctx;
    plat_mutex_lock(g_lock);
    cli_print_banner(s, g_port, g_cli);
    plat_mutex_unlock(g_lock);
    if (g_cli) {
        g_cli_ctx.sim = s;
        g_cli_ctx.lock = g_lock;
        g_cli_ctx.stop = &g_stop;
        g_cli_ctx.port = g_port;
        if (cli_start(&g_cli_ctx) != 0) log_msg(LOG_ERROR, "CLI", NULL, "could not start the input thread");
    }
}

static char g_replay_path[300];

int main(int argc, char **argv) {
    static Simulation sim;          /* large struct: keep it off the stack */
    int i, fresh = 0, verbose = 0, trace = 0, color = 1;
    const char *state = "data/state.txt";

    for (i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--port") == 0 && i + 1 < argc) g_port = atoi(argv[++i]);
        else if (strcmp(argv[i], "--state") == 0 && i + 1 < argc) state = argv[++i];
        else if (strcmp(argv[i], "--fresh") == 0) fresh = 1;
        else if (strcmp(argv[i], "--no-cli") == 0) g_cli = 0;
        else if (strcmp(argv[i], "--verbose") == 0) verbose = trace = 1;
        else if (strcmp(argv[i], "--trace") == 0) trace = 1;
        else if (strcmp(argv[i], "--no-color") == 0) color = 0;
        else {
            fprintf(stderr, "Usage: %s [--port N] [--state FILE] [--fresh] [--no-cli] [--trace] [--verbose] [--no-color]\n", argv[0]);
            return 1;
        }
    }
    if (g_port <= 0 || g_port > 65535) {
        fprintf(stderr, "Invalid port\n");
        return 1;
    }
    if (getenv("NO_COLOR")) color = 0;
    snprintf(g_replay_path, sizeof g_replay_path, "%s.replay", state);
    if (fresh) { remove(state); remove(g_replay_path); }

    setvbuf(stdout, NULL, _IONBF, 0);          /* every line appears immediately */
    color = plat_console_init() && color;
    log_configure(stdout, 1, color);
    log_set_verbose(verbose);
    log_set_detail(trace);                     /* clean user-facing terminal unless --trace / --verbose */
    bus_init();
    g_lock = plat_mutex_create();
    if (!g_lock) { fprintf(stderr, "Could not create the simulation lock\n"); return 1; }

    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);

    sim_init(&sim, state);
    replay_init(g_replay_path);             /* Disaster Replay recording (survives restarts) */

    if (http_serve("127.0.0.1", g_port, handler, tick, 1000, &sim, &g_stop, on_ready) != 0) {
        sim_free(&sim);
        return 1;
    }
    plat_mutex_lock(g_lock);           /* wait for any CLI command in progress */
    sim_save(&sim);
    sim_free(&sim);
    log_set_after_group_hook(NULL);
    printf("\nServer stopped. State saved to %s.\n", state);
    fflush(stdout);
    plat_mutex_unlock(g_lock);
    replay_shutdown();
    bus_shutdown();
    return 0;
}
