/*
 * replay.c - Disaster Replay recorder (see replay.h).
 *
 * File format: one frame per line, tab separated:
 *   seq  tick  time_ms  kind  type  source  entity  text  snapshot-json
 * Text fields never contain tabs or newlines (they are replaced by spaces) and
 * the snapshot is single-line JSON (strings are escaped by sb_json_str).
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "replay.h"

typedef struct {
    long seq;
    long tick;
    double time_ms;             /* wall-clock time of recording (ms since epoch) */
    int kind;
    char type[32];
    char source[16];
    char entity[48];
    char text[200];
    char *snapshot;
} Frame;

static Frame g_frames[REPLAY_MAX];
static int g_start = 0, g_count = 0;
static long g_next_seq = 1;
static char g_path[300] = "";
static int g_enabled = 0;
static int g_file_lines = 0;

static void copy_clean(char *dst, size_t n, const char *src) {
    size_t i;
    if (!n) return;
    snprintf(dst, n, "%s", src ? src : "");
    for (i = 0; dst[i]; i++) if (dst[i] == '\t' || dst[i] == '\n' || dst[i] == '\r') dst[i] = ' ';
}

static Frame *slot(int i) { return &g_frames[(g_start + i) % REPLAY_MAX]; }

static void push(const Frame *f) {
    Frame *dst;
    if (g_count == REPLAY_MAX) {             /* evict the oldest */
        free(g_frames[g_start].snapshot);
        g_frames[g_start].snapshot = NULL;
        g_start = (g_start + 1) % REPLAY_MAX;
        g_count--;
    }
    dst = slot(g_count);
    *dst = *f;
    g_count++;
    if (f->seq >= g_next_seq) g_next_seq = f->seq + 1;
}

static void write_line(FILE *fp, const Frame *f) {
    fprintf(fp, "%ld\t%ld\t%.0f\t%d\t%s\t%s\t%s\t%s\t%s\n", f->seq, f->tick, f->time_ms, f->kind, f->type, f->source,
            f->entity, f->text, f->snapshot ? f->snapshot : "{}");
}

/* Rewrites the file with exactly the frames in memory (keeps it bounded). */
static void compact_file(void) {
    char tmp[320];
    FILE *fp;
    int i;
    if (!g_path[0]) return;
    snprintf(tmp, sizeof tmp, "%s.tmp", g_path);
    fp = fopen(tmp, "wb");
    if (!fp) return;
    for (i = 0; i < g_count; i++) write_line(fp, slot(i));
    if (fclose(fp) != 0) { remove(tmp); return; }
    remove(g_path);
    if (rename(tmp, g_path) != 0) { remove(tmp); return; }
    g_file_lines = g_count;
}

/* Reads one line of any length; returns NULL at EOF. Caller frees. */
static char *read_line(FILE *fp) {
    size_t cap = 4096, len = 0;
    int c;
    char *buf = (char *)malloc(cap);
    if (!buf) return NULL;
    while ((c = fgetc(fp)) != EOF && c != '\n') {
        if (len + 2 > cap) {
            char *p = (char *)realloc(buf, cap * 2);
            if (!p) { free(buf); return NULL; }
            buf = p;
            cap *= 2;
        }
        buf[len++] = (char)c;
    }
    if (c == EOF && len == 0) { free(buf); return NULL; }
    if (len && buf[len - 1] == '\r') len--;
    buf[len] = '\0';
    return buf;
}

static int parse_line(char *line, Frame *f) {
    char *field[9];
    int n = 0;
    char *p = line;
    memset(f, 0, sizeof *f);
    field[n++] = p;
    while (*p && n < 9) {
        if (*p == '\t') { *p = '\0'; field[n++] = p + 1; }
        p++;
    }
    if (n != 9 || field[8][0] != '{') return -1;
    f->seq = atol(field[0]);
    f->tick = atol(field[1]);
    f->time_ms = atof(field[2]);
    f->kind = atoi(field[3]);
    if (f->seq <= 0) return -1;
    copy_clean(f->type, sizeof f->type, field[4]);
    copy_clean(f->source, sizeof f->source, field[5]);
    copy_clean(f->entity, sizeof f->entity, field[6]);
    copy_clean(f->text, sizeof f->text, field[7]);
    f->snapshot = (char *)malloc(strlen(field[8]) + 1);
    if (!f->snapshot) return -1;
    strcpy(f->snapshot, field[8]);
    return 0;
}

int replay_init(const char *path) {
    FILE *fp;
    replay_shutdown();
    g_enabled = 1;
    g_path[0] = '\0';
    if (!path) return 0;
    snprintf(g_path, sizeof g_path, "%s", path);
    fp = fopen(g_path, "rb");
    if (!fp) return 0;                         /* no recording yet */
    for (;;) {
        Frame f;
        char *line = read_line(fp);
        if (!line) break;
        g_file_lines++;
        if (parse_line(line, &f) == 0) {
            if (g_count && f.seq <= slot(g_count - 1)->seq) free(f.snapshot);   /* out of order: ignore */
            else push(&f);
        }
        free(line);
    }
    fclose(fp);
    if (g_file_lines > g_count) compact_file();
    return 0;
}

void replay_shutdown(void) {
    int i;
    for (i = 0; i < g_count; i++) { free(slot(i)->snapshot); slot(i)->snapshot = NULL; }
    g_start = g_count = 0;
    g_next_seq = 1;
    g_file_lines = 0;
    g_enabled = 0;
}

int replay_enabled(void) { return g_enabled; }

long replay_add(long tick, ReplayKind kind, const char *type, const char *source, const char *entity,
                const char *text, const char *snapshot) {
    Frame f;
    if (!g_enabled) return 0;
    memset(&f, 0, sizeof f);
    f.seq = g_next_seq;
    f.tick = tick;
    f.time_ms = (double)time(NULL) * 1000.0;
    f.kind = (int)kind;
    copy_clean(f.type, sizeof f.type, type);
    copy_clean(f.source, sizeof f.source, source);
    copy_clean(f.entity, sizeof f.entity, entity);
    copy_clean(f.text, sizeof f.text, text);
    f.snapshot = (char *)malloc(strlen(snapshot ? snapshot : "{}") + 1);
    if (!f.snapshot) return 0;
    strcpy(f.snapshot, snapshot ? snapshot : "{}");
    push(&f);
    if (g_path[0]) {
        FILE *fp = fopen(g_path, "ab");
        if (fp) {
            write_line(fp, &f);
            fclose(fp);
            g_file_lines++;
        }
        if (g_file_lines > 2 * REPLAY_MAX) compact_file();
    }
    return f.seq;
}

long replay_latest_seq(void) { return g_count ? slot(g_count - 1)->seq : 0; }
long replay_oldest_seq(void) { return g_count ? slot(0)->seq : 0; }
int replay_count(void) { return g_count; }

void replay_write_frames(StrBuf *out, long after, int limit) {
    int i, n = 0;
    if (limit <= 0 || limit > REPLAY_PAGE_MAX) limit = REPLAY_PAGE_MAX;
    sb_appendf(out, "{\"ok\":true,\"oldest\":%ld,\"latest\":%ld,\"count\":%d,\"frames\":[", replay_oldest_seq(),
               replay_latest_seq(), g_count);
    for (i = 0; i < g_count && n < limit; i++) {
        const Frame *f = slot(i);
        if (f->seq <= after) continue;
        if (n++) sb_append(out, ",");
        sb_appendf(out, "{\"seq\":%ld,\"tick\":%ld,\"time\":%.0f,\"kind\":\"%s\",\"type\":", f->seq, f->tick, f->time_ms,
                   f->kind == REPLAY_TICK ? "tick" : "event");
        sb_json_str(out, f->type);
        sb_append(out, ",\"source\":");
        sb_json_str(out, f->source);
        sb_append(out, ",\"entity\":");
        sb_json_str(out, f->entity);
        sb_append(out, ",\"text\":");
        sb_json_str(out, f->text);
        sb_append(out, ",\"snapshot\":");
        sb_append(out, f->snapshot ? f->snapshot : "{}");
        sb_append(out, "}");
    }
    sb_append(out, "]}");
}

void replay_clear(void) {
    int keep = g_enabled;
    long next = g_next_seq;
    replay_shutdown();
    g_enabled = keep;
    g_next_seq = next;                         /* sequence numbers never go backwards */
    if (g_path[0]) remove(g_path);
}
