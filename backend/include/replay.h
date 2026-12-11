/*
 * replay.h - Disaster Replay recorder.
 *
 * Records a compact snapshot of the live simulation after every successful
 * state-changing operation (from either interface) and after every simulation
 * tick in which a rescue team moved. Each frame stores the real state taken
 * from the C structures, so the frontend can replay history in order and seek
 * to any recorded moment without ever touching the live simulation.
 *
 * Frames are kept in memory (last REPLAY_MAX) and appended to
 * "<state file>.replay" so the recording survives a restart.
 * All functions are called with the simulation lock held.
 */
#ifndef REPLAY_H
#define REPLAY_H

#include "json.h"

#define REPLAY_MAX 1000
#define REPLAY_PAGE_MAX 250

typedef enum { REPLAY_EVENT = 0, REPLAY_TICK = 1 } ReplayKind;

/* Loads an existing recording from `path` (may be NULL = memory only). */
int  replay_init(const char *path);
void replay_shutdown(void);
int  replay_enabled(void);

/* Adds a frame; `snapshot` is a JSON object. Returns the frame sequence number. */
long replay_add(long tick, ReplayKind kind, const char *type, const char *source, const char *entity,
                const char *text, const char *snapshot);

long replay_latest_seq(void);
long replay_oldest_seq(void);
int  replay_count(void);

/* {"ok":true,"oldest":..,"latest":..,"count":..,"frames":[...]} for frames with seq > after. */
void replay_write_frames(StrBuf *out, long after, int limit);

/* Removes the recording (memory and file). */
void replay_clear(void);

#endif
