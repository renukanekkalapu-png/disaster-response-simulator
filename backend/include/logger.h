/*
 * logger.h - Structured terminal logging.
 *
 * Every line has: timestamp, level, [CATEGORY], optional entity id, message.
 * The trace renderers below print the steps recorded by the data structures
 * and algorithms themselves (the same Trace objects the DSA Laboratory
 * replays) - nothing is recomputed for logging.
 *
 * Three levels of terminal detail:
 *   detail off      clean user-facing terminal (server default): log groups,
 *                   log_msg lines and trace renderers print nothing; the menu
 *                   prints short result screens with log_raw instead.
 *   detail on       timestamped logs with a summary of each trace (--trace).
 *   detail+verbose  every recorded step (--verbose, "verbose on").
 * The operations themselves, events and persistence never depend on this.
 * Output is disabled until log_configure() enables it, so unit tests stay quiet.
 */
#ifndef LOGGER_H
#define LOGGER_H

#include <stdio.h>
#include "simulation.h"

typedef enum { LOG_INFO = 0, LOG_SUCCESS, LOG_WARNING, LOG_ERROR, LOG_DSA } LogLevel;

void  log_configure(FILE *out, int enabled, int color);
int   log_enabled(void);
FILE *log_stream(void);
void  log_set_verbose(int verbose);
int   log_verbose(void);
void  log_set_detail(int detail);
int   log_detail(void);
int   log_color(void);
/* Called after a group from a non-terminal source finishes (CLI uses it to redraw the prompt). */
void  log_set_after_group_hook(void (*hook)(void));
/* Mute: while set, log_begin/log_end/log_msg/log_notice and the trace renderers print nothing.
 * api_execute() sets it for every request that did not come from the terminal. */
void  log_set_muted(int muted);
int   log_muted(void);

const char *log_paint(const char *ansi);     /* returns ansi when colours are on, else "" */

void log_begin(const char *source, const char *title);
void log_end(const char *source);
void log_msg(LogLevel level, const char *category, const char *entity, const char *fmt, ...);
void log_raw(const char *fmt, ...);          /* plain text, no prefix (tables) - always shown */
void log_notice(const char *fmt, ...);       /* one plain line + prompt redraw (clean mode notices) */

/* Renderers for recorded traces */
void log_queue_trace(const Simulation *s, const Trace *t);
void log_hash_trace(const Simulation *s, const Trace *t, const char *key, int inserted);
void log_heap_trace(const Simulation *s, const Trace *t, const char *entity);
void log_list_trace(const Simulation *s, const Trace *t, const char *entity);
void log_dijkstra(const Simulation *s, const DijkstraResult *r, const Trace *t);
void log_bfs(const Simulation *s, const BFSResult *r, const Trace *t);
void log_greedy(const Simulation *s, const GreedyResult *r, const char *entity);

#endif
