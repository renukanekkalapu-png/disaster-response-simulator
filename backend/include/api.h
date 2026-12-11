/*
 * api.h - REST API: maps HTTP requests onto simulation operations and
 * serialises state and execution traces as JSON.
 */
#ifndef API_H
#define API_H

#include "json.h"
#include "simulation.h"

/* Handles one request. Writes a JSON body into out; returns the HTTP status. */
int api_handle(Simulation *s, const char *method, const char *path, const char *query,
               const char *body, StrBuf *out);

/* Interface names used as event sources and in terminal logs. */
#define SRC_TERMINAL "TERMINAL"
#define SRC_FRONTEND "FRONTEND"

/*
 * The single entry point used by BOTH interfaces (HTTP server and CLI).
 * Runs api_handle(), prints the terminal log group for the operation and
 * publishes exactly one live event (success or failure) to the event bus.
 * The caller must hold the simulation lock.
 */
int api_execute(Simulation *s, const char *source, const char *method, const char *path,
                const char *query, const char *body, StrBuf *out);

/* Publishes events produced by sim_tick (call with the lock held). */
/* The last api_execute() result (response JSON, ok flag, one-line message), for terminal result screens. */
const char *api_last_response(void);
const char *api_last_message(void);
int api_last_ok(void);
void api_clear_last(void);

/* Disaster Replay: compact JSON snapshot of the visual state (teams, emergencies, ops, blocked roads, queue, heap). */
void api_write_replay_snapshot(StrBuf *sb, Simulation *s);

void api_after_tick(Simulation *s, int prev_event_id);

#endif
