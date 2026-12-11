/*
 * http_server.h - Tiny single-threaded HTTP/1.1 server (Winsock or BSD sockets).
 * One request per connection (Connection: close), except the live event
 * stream. Bodies are limited to 64 KB.
 */
#ifndef HTTP_SERVER_H
#define HTTP_SERVER_H

#include "json.h"

typedef int (*HttpHandler)(void *ctx, const char *method, const char *path,
                           const char *query, const char *body, StrBuf *out);
typedef void (*HttpTick)(void *ctx);
typedef void (*HttpReady)(void *ctx);

/*
 * Serves until *stop becomes non-zero. tick is called every tick_ms
 * milliseconds; on_ready (optional) once the socket is listening.
 * GET /api/events is handled here as a Server-Sent-Events stream fed by the
 * event bus (see eventbus.h); every other request goes to handler. The
 * handler and tick run on this thread; event delivery to SSE clients happens
 * after them, outside any simulation lock.
 */
int http_serve(const char *host, int port, HttpHandler handler, HttpTick tick, int tick_ms,
               void *ctx, volatile int *stop, HttpReady on_ready);

#endif
