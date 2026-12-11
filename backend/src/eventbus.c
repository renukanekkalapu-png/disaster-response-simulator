#include <stdlib.h>
#include <string.h>
#include "eventbus.h"
#include "platform.h"

typedef struct {
    long seq;
    long long ts;
    char type[32];
    char operation[64];
    char source[12];
    char entity[48];
    char message[200];
    int ok;
    int status;
    char *frame;            /* complete SSE frame */
} BusEvent;

static BusEvent g_ring[BUS_RING];
static int g_count = 0;     /* events currently stored */
static int g_start = 0;     /* index of oldest */
static long g_seq = 0;
static PlatMutex *g_mu = NULL;

static void copy_field(char *dst, size_t n, const char *src) {
    size_t i = 0;
    if (src)
        for (; src[i] && i + 1 < n; i++) dst[i] = (src[i] == '\n' || src[i] == '\r') ? ' ' : src[i];
    dst[i] = '\0';
}

void bus_init(void) {
    if (!g_mu) g_mu = plat_mutex_create();
}

void bus_shutdown(void) {
    int i;
    plat_mutex_lock(g_mu);
    for (i = 0; i < BUS_RING; i++) { free(g_ring[i].frame); g_ring[i].frame = NULL; }
    g_count = g_start = 0;
    plat_mutex_unlock(g_mu);
    plat_mutex_destroy(g_mu);
    g_mu = NULL;
}

static void write_meta(StrBuf *sb, const BusEvent *e) {
    sb_appendf(sb, "{\"seq\":%ld,\"type\":", e->seq);
    sb_json_str(sb, e->type);
    sb_append(sb, ",\"operation\":");
    sb_json_str(sb, e->operation);
    sb_append(sb, ",\"source\":");
    sb_json_str(sb, e->source);
    sb_append(sb, ",\"entity\":");
    if (e->entity[0]) sb_json_str(sb, e->entity); else sb_append(sb, "null");
    sb_appendf(sb, ",\"ok\":%s,\"status\":%d,\"message\":", e->ok ? "true" : "false", e->status);
    sb_json_str(sb, e->message);
    sb_appendf(sb, ",\"timestamp\":%lld", e->ts);
}

long bus_publish(const char *type, const char *operation, const char *source, const char *entity,
                 int ok, int status, const char *message, const char *payload_json) {
    BusEvent ev;
    StrBuf sb;
    const char *p;
    long seq;
    if (!g_mu) bus_init();
    memset(&ev, 0, sizeof ev);
    copy_field(ev.type, sizeof ev.type, type);
    copy_field(ev.operation, sizeof ev.operation, operation);
    copy_field(ev.source, sizeof ev.source, source);
    copy_field(ev.entity, sizeof ev.entity, entity);
    copy_field(ev.message, sizeof ev.message, message);
    ev.ok = ok;
    ev.status = status;
    ev.ts = plat_time_ms();

    plat_mutex_lock(g_mu);
    seq = ++g_seq;
    ev.seq = seq;
    /* Build the SSE frame. JSON from the API is single-line; newlines are flattened defensively. */
    sb_init(&sb);
    sb_appendf(&sb, "id: %ld\nevent: drs\ndata: ", seq);
    write_meta(&sb, &ev);
    sb_append(&sb, ",\"payload\":");
    if (payload_json && *payload_json) {
        const char *run = payload_json;
        for (p = payload_json;; p++) {
            if (*p == '\n' || *p == '\r' || *p == '\0') {
                sb_append_n(&sb, run, (size_t)(p - run));
                if (!*p) break;
                sb_append(&sb, " ");
                run = p + 1;
            }
        }
    } else {
        sb_append(&sb, "null");
    }
    sb_append(&sb, "}\n\n");
    if (sb.failed) {
        sb_free(&sb);
        /* still record the event, without payload */
        sb_init(&sb);
        sb_appendf(&sb, "id: %ld\nevent: drs\ndata: ", seq);
        write_meta(&sb, &ev);
        sb_append(&sb, ",\"payload\":null}\n\n");
    }
    ev.frame = sb.data;     /* ownership moves to the ring */

    if (g_count == BUS_RING) {
        free(g_ring[g_start].frame);
        g_ring[g_start] = ev;
        g_start = (g_start + 1) % BUS_RING;
    } else {
        g_ring[(g_start + g_count) % BUS_RING] = ev;
        g_count++;
    }
    plat_mutex_unlock(g_mu);
    return seq;
}

long bus_latest_seq(void) {
    long v;
    if (!g_mu) return 0;
    plat_mutex_lock(g_mu);
    v = g_seq;
    plat_mutex_unlock(g_mu);
    return v;
}

long bus_oldest_seq(void) {
    long v;
    if (!g_mu) return 0;
    plat_mutex_lock(g_mu);
    v = g_count ? g_ring[g_start].seq : g_seq + 1;
    plat_mutex_unlock(g_mu);
    return v;
}

int bus_frames_after(long after, char **frames, int max, long *last) {
    int i, n = 0;
    if (!g_mu) return 0;
    plat_mutex_lock(g_mu);
    if (g_count > 0 && after < g_ring[g_start].seq - 1) {
        plat_mutex_unlock(g_mu);
        return -1;          /* missed events were evicted */
    }
    for (i = 0; i < g_count && n < max; i++) {
        BusEvent *e = &g_ring[(g_start + i) % BUS_RING];
        size_t len;
        if (e->seq <= after || !e->frame) continue;
        len = strlen(e->frame);
        frames[n] = (char *)malloc(len + 1);
        if (!frames[n]) break;
        memcpy(frames[n], e->frame, len + 1);
        *last = e->seq;
        n++;
    }
    plat_mutex_unlock(g_mu);
    return n;
}

void bus_recent_json(StrBuf *out, int max) {
    int i, first = 1, from;
    if (!g_mu) bus_init();
    plat_mutex_lock(g_mu);
    from = g_count > max ? g_count - max : 0;
    sb_append(out, "[");
    for (i = from; i < g_count; i++) {
        if (!first) sb_append(out, ",");
        write_meta(out, &g_ring[(g_start + i) % BUS_RING]);
        sb_append(out, "}");
        first = 0;
    }
    sb_append(out, "]");
    plat_mutex_unlock(g_mu);
}
