#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>
#include "http_server.h"
#include "eventbus.h"

#ifdef _WIN32
#  include <winsock2.h>
#  include <windows.h>
typedef SOCKET sock_t;
#  define SOCK_INVALID INVALID_SOCKET
#  define sock_close closesocket
static unsigned long now_ms(void) { return (unsigned long)GetTickCount(); }
#else
#  include <arpa/inet.h>
#  include <netinet/in.h>
#  include <sys/select.h>
#  include <sys/socket.h>
#  include <sys/time.h>
#  include <time.h>
#  include <unistd.h>
#  include <signal.h>
typedef int sock_t;
#  define SOCK_INVALID (-1)
#  define sock_close close
static unsigned long now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (unsigned long)(ts.tv_sec * 1000UL + ts.tv_nsec / 1000000UL);
}
#endif

#define MAX_HEADER 16384
#define MAX_BODY 65536
#define MAX_SSE_CLIENTS 16
#define SSE_HEARTBEAT_MS 15000
#define EVENTS_PATH "/api/events"

typedef struct {
    sock_t sock;
    long last_seq;          /* last event seq delivered to this client */
    int active;
} SseClient;

static SseClient g_sse[MAX_SSE_CLIENTS];

static const char *reason_phrase(int status) {
    switch (status) {
    case 200: return "OK";
    case 201: return "Created";
    case 204: return "No Content";
    case 400: return "Bad Request";
    case 404: return "Not Found";
    case 405: return "Method Not Allowed";
    case 409: return "Conflict";
    case 413: return "Payload Too Large";
    case 503: return "Service Unavailable";
    default: return "Internal Server Error";
    }
}

static int send_all(sock_t s, const char *data, size_t len) {
    while (len > 0) {
        int n = send(s, data, (int)(len > 65536 ? 65536 : len), 0);
        if (n <= 0) return -1;
        data += n;
        len -= (size_t)n;
    }
    return 0;
}

static void respond(sock_t s, int status, const char *body, size_t len) {
    char header[512];
    int n = snprintf(header, sizeof header,
                     "HTTP/1.1 %d %s\r\n"
                     "Content-Type: application/json; charset=utf-8\r\n"
                     "Content-Length: %lu\r\n"
                     "Access-Control-Allow-Origin: *\r\n"
                     "Access-Control-Allow-Methods: GET, POST, PATCH, OPTIONS\r\n"
                     "Access-Control-Allow-Headers: Content-Type\r\n"
                     "Cache-Control: no-store\r\n"
                     "Connection: close\r\n\r\n",
                     status, reason_phrase(status), (unsigned long)len);
    if (n > 0 && send_all(s, header, (size_t)n) == 0 && len) send_all(s, body, len);
}

static void respond_error(sock_t s, int status, const char *msg) {
    char body[256];
    int n = snprintf(body, sizeof body, "{\"ok\":false,\"error\":\"%s\"}", msg);
    respond(s, status, body, (size_t)(n > 0 ? n : 0));
}

/* Copies the value of header `name` (lower-case, with colon) into out. Returns 1 if found. */
static int header_value(const char *headers, const char *name, char *out, size_t n) {
    const char *p = strstr(headers, "\r\n");
    size_t klen = strlen(name);
    while (p && p[2] && !(p[2] == '\r' && p[3] == '\n')) {
        const char *line = p + 2, *end = strstr(line, "\r\n");
        size_t i;
        int match = 1;
        if (!end) break;
        for (i = 0; i < klen; i++)
            if (tolower((unsigned char)line[i]) != name[i]) { match = 0; break; }
        if (match) {
            const char *v = line + klen;
            size_t len = 0;
            while (*v == ' ') v++;
            while (v + len < end && len + 1 < n) { out[len] = v[len]; len++; }
            out[len] = '\0';
            return 1;
        }
        p = end;
    }
    return 0;
}

static long parse_content_length(const char *headers) {
    const char *p = headers;
    while (p && *p) {
        const char *line_end = strstr(p, "\r\n");
        if (!line_end) break;
        if ((size_t)(line_end - p) > 15) {
            const char *k = "content-length:";
            size_t i;
            int match = 1;
            for (i = 0; i < 15; i++)
                if (tolower((unsigned char)p[i]) != k[i]) { match = 0; break; }
            if (match) {
                char *end;
                long v = strtol(p + 15, &end, 10);
                return v < 0 ? -1 : v;
            }
        }
        p = line_end + 2;
    }
    return 0;
}

static int sse_attach(sock_t c, const char *headers);

/* Returns 1 if the socket was kept open as a Server-Sent-Events client. */
static int handle_connection(sock_t c, HttpHandler handler, void *ctx) {
    char *buf = (char *)malloc(MAX_HEADER + MAX_BODY + 1);
    size_t len = 0;
    char *header_end = NULL, *body;
    char method[16], target[1024], *query;
    long content_length;
    size_t header_len;
    StrBuf out;
    int status;

    if (!buf) { respond_error(c, 500, "Out of memory"); return 0; }

    /* read headers */
    while (!header_end) {
        int n;
        if (len >= MAX_HEADER) { respond_error(c, 413, "Headers too large"); free(buf); return 0; }
        n = recv(c, buf + len, (int)(MAX_HEADER - len), 0);
        if (n <= 0) { free(buf); return 0; }
        len += (size_t)n;
        buf[len] = '\0';
        header_end = strstr(buf, "\r\n\r\n");
    }
    header_len = (size_t)(header_end - buf) + 4;

    if (sscanf(buf, "%15s %1023s", method, target) != 2) {
        respond_error(c, 400, "Malformed request line");
        free(buf);
        return 0;
    }
    content_length = parse_content_length(buf);
    if (content_length < 0 || content_length > MAX_BODY) {
        respond_error(c, 413, "Body too large");
        free(buf);
        return 0;
    }
    /* read body */
    while (len < header_len + (size_t)content_length) {
        int n = recv(c, buf + len, (int)(header_len + (size_t)content_length - len), 0);
        if (n <= 0) { free(buf); return 0; }
        len += (size_t)n;
    }
    body = buf + header_len;
    body[content_length] = '\0';

    if (strcmp(method, "OPTIONS") == 0) {
        respond(c, 204, "", 0);
        free(buf);
        return 0;
    }

    query = strchr(target, '?');
    if (query) *query++ = '\0';

    if (strcmp(method, "GET") == 0 && strcmp(target, EVENTS_PATH) == 0) {
        int kept = sse_attach(c, buf);
        free(buf);
        return kept;
    }

    sb_init(&out);
    status = handler(ctx, method, target, query ? query : "", body, &out);
    if (out.failed) {
        sb_free(&out);
        respond_error(c, 500, "Out of memory while building response");
    } else {
        respond(c, status, out.data ? out.data : "{}", out.len);
        sb_free(&out);
    }
    free(buf);
    return 0;
}

/* ---------------- Server-Sent Events ---------------- */

static void sse_drop(SseClient *cl) {
    if (!cl->active) return;
    sock_close(cl->sock);
    cl->active = 0;
}

static int sse_attach(sock_t c, const char *headers) {
    char last_id[32], hello[160];
    long last = bus_latest_seq(), requested;
    int i, slot = -1, n;
    const char *hdr = "HTTP/1.1 200 OK\r\n"
                      "Content-Type: text/event-stream\r\n"
                      "Cache-Control: no-cache\r\n"
                      "Access-Control-Allow-Origin: *\r\n"
                      "X-Accel-Buffering: no\r\n"
                      "Connection: keep-alive\r\n\r\n";
    for (i = 0; i < MAX_SSE_CLIENTS; i++) if (!g_sse[i].active) { slot = i; break; }
    if (slot < 0) { respond_error(c, 503, "Too many live event clients"); return 0; }
    /* A reconnecting EventSource sends Last-Event-ID: replay what it missed if still buffered. */
    if (header_value(headers, "last-event-id:", last_id, sizeof last_id)) {
        requested = strtol(last_id, NULL, 10);
        if (requested >= 0 && requested <= last) last = requested;
    }
    if (send_all(c, hdr, strlen(hdr)) != 0) return 0;
    n = snprintf(hello, sizeof hello, "retry: 2000\nevent: hello\ndata: {\"latest_seq\":%ld,\"resume_from\":%ld}\n\n",
                 bus_latest_seq(), last);
    if (send_all(c, hello, (size_t)n) != 0) return 0;
    g_sse[slot].sock = c;
    g_sse[slot].last_seq = last;
    g_sse[slot].active = 1;
    return 1;
}

/* Sends pending events to every SSE client. Runs without the simulation lock. */
static void sse_flush(void) {
    char *frames[32];
    int i, k, n;
    for (i = 0; i < MAX_SSE_CLIENTS; i++) {
        SseClient *cl = &g_sse[i];
        if (!cl->active) continue;
        for (;;) {
            long last = cl->last_seq;
            n = bus_frames_after(cl->last_seq, frames, 32, &last);
            if (n < 0) {
                /* the client fell too far behind: tell it to refetch the full state */
                char msg[96];
                int m = snprintf(msg, sizeof msg, "event: resync\ndata: {\"latest_seq\":%ld}\n\n", bus_latest_seq());
                cl->last_seq = bus_latest_seq();
                if (send_all(cl->sock, msg, (size_t)m) != 0) sse_drop(cl);
                break;
            }
            if (n == 0) break;
            for (k = 0; k < n; k++) {
                if (cl->active && send_all(cl->sock, frames[k], strlen(frames[k])) != 0) sse_drop(cl);
                free(frames[k]);
            }
            cl->last_seq = last;
            if (!cl->active || n < 32) break;
        }
    }
}

static void sse_heartbeat(void) {
    int i;
    for (i = 0; i < MAX_SSE_CLIENTS; i++)
        if (g_sse[i].active && send_all(g_sse[i].sock, ": ping\n\n", 8) != 0) sse_drop(&g_sse[i]);
}

/* A readable SSE socket means the client closed it (or sent junk): drop it. */
static void sse_check_closed(fd_set *fds) {
    int i;
    char tmp[256];
    for (i = 0; i < MAX_SSE_CLIENTS; i++) {
        if (!g_sse[i].active || !FD_ISSET(g_sse[i].sock, fds)) continue;
        if (recv(g_sse[i].sock, tmp, sizeof tmp, 0) <= 0) sse_drop(&g_sse[i]);
    }
}

int http_serve(const char *host, int port, HttpHandler handler, HttpTick tick, int tick_ms,
               void *ctx, volatile int *stop, HttpReady on_ready) {
    sock_t ls;
    struct sockaddr_in addr;
    int yes = 1;
    unsigned long last_tick, last_beat;
    int i;

#ifdef _WIN32
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
        fprintf(stderr, "WSAStartup failed\n");
        return -1;
    }
#else
    signal(SIGPIPE, SIG_IGN);
#endif

    ls = socket(AF_INET, SOCK_STREAM, 0);
    if (ls == SOCK_INVALID) { fprintf(stderr, "socket() failed\n"); return -1; }
    setsockopt(ls, SOL_SOCKET, SO_REUSEADDR, (const char *)&yes, sizeof yes);
    memset(&addr, 0, sizeof addr);
    addr.sin_family = AF_INET;
    addr.sin_port = htons((unsigned short)port);
    addr.sin_addr.s_addr = inet_addr(host);
    if (bind(ls, (struct sockaddr *)&addr, sizeof addr) != 0) {
        fprintf(stderr, "bind() failed on %s:%d (port in use?)\n", host, port);
        sock_close(ls);
        return -1;
    }
    if (listen(ls, SOMAXCONN) != 0) { fprintf(stderr, "listen() failed\n"); sock_close(ls); return -1; }
    if (on_ready) on_ready(ctx);

    last_tick = now_ms();
    last_beat = now_ms();
    while (!*stop) {
        fd_set fds;
        struct timeval tv;
        int ready;
        sock_t maxfd = ls;
        FD_ZERO(&fds);
        FD_SET(ls, &fds);
        for (i = 0; i < MAX_SSE_CLIENTS; i++)
            if (g_sse[i].active) {
                FD_SET(g_sse[i].sock, &fds);
                if (g_sse[i].sock > maxfd) maxfd = g_sse[i].sock;
            }
        tv.tv_sec = 0;
        tv.tv_usec = 100000;     /* 100 ms: also the worst-case latency for CLI-originated events */
        ready = select((int)maxfd + 1, &fds, NULL, NULL, &tv);
        if (ready > 0) sse_check_closed(&fds);
        if (ready > 0 && FD_ISSET(ls, &fds)) {
            sock_t c = accept(ls, NULL, NULL);
            if (c != SOCK_INVALID) {
#ifdef _WIN32
                DWORD timeout = 3000;
                setsockopt(c, SOL_SOCKET, SO_RCVTIMEO, (const char *)&timeout, sizeof timeout);
#else
                struct timeval rt = { 3, 0 };
                setsockopt(c, SOL_SOCKET, SO_RCVTIMEO, &rt, sizeof rt);
#endif
                if (!handle_connection(c, handler, ctx)) sock_close(c);
#ifdef _WIN32
                else {
                    DWORD st = 2000;   /* never let a stalled SSE client block the loop for long */
                    setsockopt(c, SOL_SOCKET, SO_SNDTIMEO, (const char *)&st, sizeof st);
                }
#else
                else {
                    struct timeval st = { 2, 0 };
                    setsockopt(c, SOL_SOCKET, SO_SNDTIMEO, &st, sizeof st);
                }
#endif
            }
        }
        if (tick && now_ms() - last_tick >= (unsigned long)tick_ms) {
            last_tick = now_ms();
            tick(ctx);
        }
        sse_flush();
        if (now_ms() - last_beat >= SSE_HEARTBEAT_MS) {
            last_beat = now_ms();
            sse_heartbeat();
        }
    }
    for (i = 0; i < MAX_SSE_CLIENTS; i++) sse_drop(&g_sse[i]);
    sock_close(ls);
#ifdef _WIN32
    WSACleanup();
#endif
    return 0;
}
