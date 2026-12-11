/*
 * eventbus.h - Thread-safe live event bus.
 *
 * Every state-changing operation (from the terminal CLI or from the HTTP API)
 * publishes exactly one event here. Events get a strictly increasing sequence
 * number and are kept in a ring buffer, from which the HTTP server streams them
 * to Server-Sent-Events clients (GET /api/events). Reconnecting clients send
 * Last-Event-ID and receive what they missed, or a "resync" if it was evicted.
 */
#ifndef EVENTBUS_H
#define EVENTBUS_H

#include "json.h"

#define BUS_RING 128

void bus_init(void);
void bus_shutdown(void);

/* payload_json may be NULL. Returns the new sequence number (or -1). */
long bus_publish(const char *type, const char *operation, const char *source, const char *entity,
                 int ok, int status, const char *message, const char *payload_json);

long bus_latest_seq(void);
long bus_oldest_seq(void);

/*
 * Copies up to max ready-to-send SSE frames for events with seq > after.
 * Each frames[i] is malloc'd (caller frees). *last receives the seq of the
 * last frame copied (unchanged if none). Returns the number copied, or -1 if
 * events after `after` were already evicted (client must resync).
 */
int bus_frames_after(long after, char **frames, int max, long *last);

/* Appends a JSON array of the most recent events (without payloads), newest last. */
void bus_recent_json(StrBuf *out, int max);

#endif
