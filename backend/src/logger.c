#include <stdarg.h>
#include <stdio.h>
#include <string.h>
#include "logger.h"
#include "platform.h"

#define C_RESET "\x1b[0m"
#define C_DIM "\x1b[2m"
#define C_BOLD "\x1b[1m"
#define C_RED "\x1b[31m"
#define C_GREEN "\x1b[32m"
#define C_YELLOW "\x1b[33m"
#define C_BLUE "\x1b[34m"
#define C_MAGENTA "\x1b[35m"
#define C_CYAN "\x1b[36m"

static FILE *g_out = NULL;
static int g_enabled = 0;
static int g_color = 0;
static int g_verbose = 0;
static int g_detail = 1;      /* 0 = clean user-facing terminal: no timestamped log lines or traces */
static void (*g_after_hook)(void) = NULL;
/* Set while a non-terminal request (frontend / HTTP) runs: its logs are never printed, so the
 * terminal shows only the menu and the results of actions typed into it. Every muted function
 * is only called with the simulation lock held, so a plain flag is enough. */
static int g_muted = 0;

void log_configure(FILE *out, int enabled, int color) {
    g_out = out;
    g_enabled = enabled && out != NULL;
    g_color = color;
}
int log_enabled(void) { return g_enabled; }
FILE *log_stream(void) { return g_out ? g_out : stdout; }
void log_set_verbose(int v) { g_verbose = v ? 1 : 0; }
int log_verbose(void) { return g_verbose; }
void log_set_detail(int d) { g_detail = d ? 1 : 0; }
int log_detail(void) { return g_detail; }
int log_color(void) { return g_color; }
void log_set_after_group_hook(void (*hook)(void)) { g_after_hook = hook; }
void log_set_muted(int muted) { g_muted = muted ? 1 : 0; }
int log_muted(void) { return g_muted; }
const char *log_paint(const char *ansi) { return g_color ? ansi : ""; }

static const char *level_name(LogLevel l) {
    switch (l) {
    case LOG_SUCCESS: return "SUCCESS";
    case LOG_WARNING: return "WARNING";
    case LOG_ERROR: return "ERROR";
    case LOG_DSA: return "DSA";
    default: return "INFO";
    }
}

static const char *level_color(LogLevel l) {
    switch (l) {
    case LOG_SUCCESS: return C_GREEN;
    case LOG_WARNING: return C_YELLOW;
    case LOG_ERROR: return C_RED;
    case LOG_DSA: return C_MAGENTA;
    default: return C_CYAN;
    }
}

void log_begin(const char *source, const char *title) {
    char clock[16];
    int is_terminal = source && strcmp(source, "TERMINAL") == 0;
    if (!g_enabled || !g_detail || g_muted) return;
    plat_clock_string(clock, sizeof clock);
    /* "\r" first so an async group starts at column 0 even if a prompt is showing */
    fprintf(g_out, "\r== %s[%s]%s %s%s%s == %s%s%s\n",
            log_paint(is_terminal ? C_YELLOW : C_CYAN), source ? source : "SYSTEM", log_paint(C_RESET),
            log_paint(C_BOLD), title, log_paint(C_RESET),
            log_paint(C_DIM), clock, log_paint(C_RESET));
    fflush(g_out);
}

void log_end(const char *source) {
    if (!g_enabled || !g_detail || g_muted) return;
    fflush(g_out);
    if (g_after_hook && !(source && strcmp(source, "TERMINAL") == 0)) g_after_hook();
}

void log_msg(LogLevel level, const char *category, const char *entity, const char *fmt, ...) {
    char clock[16];
    char cat[24];
    va_list ap;
    if (!g_enabled || !g_detail || g_muted) return;
    plat_clock_string(clock, sizeof clock);
    snprintf(cat, sizeof cat, "[%s]", category);
    fprintf(g_out, "%s%s%s %s%-7s%s %-13s ", log_paint(C_DIM), clock, log_paint(C_RESET),
            log_paint(level_color(level)), level_name(level), log_paint(C_RESET), cat);
    if (entity && *entity) fprintf(g_out, "%s%s%s ", log_paint(C_BOLD), entity, log_paint(C_RESET));
    va_start(ap, fmt);
    vfprintf(g_out, fmt, ap);
    va_end(ap);
    fputc('\n', g_out);
    fflush(g_out);
}

void log_raw(const char *fmt, ...) {
    va_list ap;
    if (!g_enabled) return;
    va_start(ap, fmt);
    vfprintf(g_out, fmt, ap);
    va_end(ap);
    fflush(g_out);
}

/* One plain line for the clean terminal (no timestamp or level); redraws the prompt. */
void log_notice(const char *fmt, ...) {
    va_list ap;
    if (!g_enabled || g_muted) return;
    fputs("\r", g_out);
    va_start(ap, fmt);
    vfprintf(g_out, fmt, ap);
    va_end(ap);
    fputc('\n', g_out);
    fflush(g_out);
    if (g_after_hook) g_after_hook();
}

/* ------------------------------------------------------------------ */

static const char *vname(const Simulation *s, int v) {
    return graph_valid_vertex(&s->graph, v) ? s->graph.v[v].name : "?";
}

static void code_of(int id, char *buf, size_t n) { snprintf(buf, n, "EM-%d", id); }

void log_queue_trace(const Simulation *s, const Trace *t) {
    int i;
    char code[CODE_LEN];
    (void)s;
    if (!g_enabled || !g_detail || !t) return;
    for (i = 0; i < t->count; i++) {
        const TraceStep *st = &t->steps[i];
        code_of(st->a, code, sizeof code);
        if (st->kind == QUEUE_STEP_ENQUEUE)
            log_msg(LOG_DSA, "QUEUE", code, "enqueue at REAR -> queue size %d", st->b);
        else if (st->kind == QUEUE_STEP_DEQUEUE)
            log_msg(LOG_DSA, "QUEUE", code, "dequeue from FRONT -> queue size %d", st->b);
    }
}

void log_hash_trace(const Simulation *s, const Trace *t, const char *key, int inserted) {
    int i, bucket = -1, compares = 0;
    (void)s;
    if (!g_enabled || !g_detail || !t) return;
    for (i = 0; i < t->count; i++) {
        const TraceStep *st = &t->steps[i];
        switch (st->kind) {
        case HASH_STEP_CHAR:
            if (g_verbose)
                log_msg(LOG_DSA, "HASH TABLE", key, "char '%c' (%d): h = (%d*%d + %d) mod %d = %d",
                        (char)st->b, st->b, st->c, HASH_MULTIPLIER, st->b, HASH_BUCKETS, st->d);
            break;
        case HASH_STEP_BUCKET:
            bucket = st->a;
            log_msg(LOG_DSA, "HASH TABLE", key, "h(\"%s\") mod %d = bucket %d (chain length %d)",
                    key, HASH_BUCKETS, st->a, st->b);
            break;
        case HASH_STEP_COLLISION:
            log_msg(LOG_WARNING, "HASH TABLE", key, "collision in bucket %d: %d existing node(s) - chaining",
                    st->a, st->b);
            break;
        case HASH_STEP_INSERTED:
            log_msg(LOG_DSA, "HASH TABLE", key, "inserted at bucket %d, chain position %d", st->a, st->b);
            break;
        case HASH_STEP_COMPARE:
            compares++;
            if (g_verbose)
                log_msg(LOG_DSA, "HASH TABLE", key, "compare with chain node %d in bucket %d: %s",
                        st->b, st->a, st->c ? "match" : "no match");
            break;
        case HASH_STEP_FOUND:
            log_msg(LOG_DSA, "HASH TABLE", key, "found in bucket %d at chain position %d (%d comparison%s)",
                    st->a, st->b, compares, compares == 1 ? "" : "s");
            break;
        case HASH_STEP_NOT_FOUND:
            log_msg(LOG_WARNING, "HASH TABLE", key, "not found in bucket %d (%d comparison%s)",
                    st->a, compares, compares == 1 ? "" : "s");
            break;
        default: break;
        }
    }
    (void)bucket;
    (void)inserted;
}

void log_heap_trace(const Simulation *s, const Trace *t, const char *entity) {
    int i, compares = 0, swaps = 0;
    char code[CODE_LEN];
    (void)s;
    if (!g_enabled || !g_detail || !t) return;
    for (i = 0; i < t->count; i++) {
        const TraceStep *st = &t->steps[i];
        switch (st->kind) {
        case HEAP_STEP_APPEND:
            code_of(st->b, code, sizeof code);
            log_msg(LOG_DSA, "MIN HEAP", code, "append at index [%d], heapify-up begins", st->a);
            break;
        case HEAP_STEP_COMPARE:
            compares++;
            if (g_verbose)
                log_msg(LOG_DSA, "MIN HEAP", entity, "compare [%d] with [%d]: %s", st->a, st->b,
                        st->c ? "child has higher priority" : "order already correct");
            break;
        case HEAP_STEP_SWAP:
            swaps++;
            log_msg(LOG_DSA, "MIN HEAP", entity, "swap [%d] <-> [%d]", st->a, st->b);
            break;
        case HEAP_STEP_REMOVE_ROOT:
            code_of(st->a, code, sizeof code);
            log_msg(LOG_DSA, "MIN HEAP", code, "remove root [0] (highest priority)");
            break;
        case HEAP_STEP_MOVE_LAST:
            log_msg(LOG_DSA, "MIN HEAP", entity, "move last element [%d] to root, heapify-down begins", st->a);
            break;
        case HEAP_STEP_UPDATE:
            log_msg(LOG_DSA, "MIN HEAP", entity, "update key at [%d]: %d -> %d", st->a, st->b, st->c);
            break;
        case HEAP_STEP_SETTLED:
            log_msg(LOG_DSA, "MIN HEAP", entity, "settled at index [%d] after %d comparison%s, %d swap%s",
                    st->a, compares, compares == 1 ? "" : "s", swaps, swaps == 1 ? "" : "s");
            break;
        default: break;
        }
    }
}

void log_list_trace(const Simulation *s, const Trace *t, const char *entity) {
    int i, visits = 0;
    (void)s;
    if (!g_enabled || !g_detail || !t) return;
    for (i = 0; i < t->count; i++) {
        const TraceStep *st = &t->steps[i];
        switch (st->kind) {
        case LIST_STEP_VISIT:
            visits++;
            if (g_verbose) log_msg(LOG_DSA, "LINKED LIST", entity, "visit node %d", st->a);
            break;
        case LIST_STEP_LINK:
            if (st->a == 0) log_msg(LOG_DSA, "LINKED LIST", entity, "list was empty: HEAD -> new node 0");
            else log_msg(LOG_DSA, "LINKED LIST", entity, "walked %d node(s) from HEAD; node %d.next -> new node %d",
                         visits, st->a - 1, st->a);
            break;
        case LIST_STEP_MATCH:
            log_msg(LOG_DSA, "LINKED LIST", entity, "match at node %d after %d visit(s)", st->a, visits);
            break;
        case LIST_STEP_NOT_FOUND:
            log_msg(LOG_WARNING, "LINKED LIST", entity, "not found after %d visit(s)", visits);
            break;
        case LIST_STEP_UNLINK:
            log_msg(LOG_DSA, "LINKED LIST", entity, "unlinked node %d", st->a);
            break;
        default: break;
        }
    }
}

void log_dijkstra(const Simulation *s, const DijkstraResult *r, const Trace *t) {
    int i, relax = 0, blocked = 0;
    char line[512];
    if (!g_enabled || !g_detail || !r) return;
    log_msg(LOG_DSA, "DIJKSTRA", NULL, "source %s -> target %s", vname(s, r->source),
            r->target >= 0 ? vname(s, r->target) : "(all)");
    for (i = 0; t && i < t->count; i++) {
        const TraceStep *st = &t->steps[i];
        switch (st->kind) {
        case DJ_STEP_VISIT:
            if (g_verbose) log_msg(LOG_DSA, "DIJKSTRA", NULL, "visit %s (dist %d)", vname(s, st->a), st->b);
            break;
        case DJ_STEP_RELAX:
            relax++;
            if (g_verbose) {
                if (st->d < 0)
                    log_msg(LOG_DSA, "DIJKSTRA", NULL, "relax %s -> %s (w %d): inf -> %d, prev[%s] = %s",
                            vname(s, st->a), vname(s, st->b), st->c, st->e, vname(s, st->b), vname(s, st->a));
                else
                    log_msg(LOG_DSA, "DIJKSTRA", NULL, "relax %s -> %s (w %d): %d -> %d, prev[%s] = %s",
                            vname(s, st->a), vname(s, st->b), st->c, st->d, st->e, vname(s, st->b), vname(s, st->a));
            }
            break;
        case DJ_STEP_NO_IMPROVE:
            if (g_verbose)
                log_msg(LOG_DSA, "DIJKSTRA", NULL, "no improvement %s -> %s: %d <= %d",
                        vname(s, st->a), vname(s, st->b), st->d, st->e);
            break;
        case DJ_STEP_SKIP_BLOCKED:
            blocked++;
            log_msg(LOG_WARNING, "DIJKSTRA", NULL, "skip blocked road %s - %s", vname(s, st->a), vname(s, st->b));
            break;
        default: break;
        }
    }
    line[0] = '\0';
    for (i = 0; i < r->order_len; i++) {
        size_t len = strlen(line);
        snprintf(line + len, sizeof line - len, "%s%s", i ? ", " : "", vname(s, r->order[i]));
    }
    log_msg(LOG_DSA, "DIJKSTRA", NULL, "%d vertices finalised, %d relaxations, %d blocked road(s) skipped",
            r->order_len, relax, blocked);
    if (g_verbose) log_msg(LOG_DSA, "DIJKSTRA", NULL, "visit order: %s", line);
    if (r->target >= 0) {
        if (r->reachable) {
            line[0] = '\0';
            for (i = 0; i < r->path_len; i++) {
                size_t len = strlen(line);
                snprintf(line + len, sizeof line - len, "%s%s", i ? " -> " : "", vname(s, r->path[i]));
            }
            log_msg(LOG_SUCCESS, "ROUTE", NULL, "%s (%d km)", line, r->total);
        } else {
            log_msg(LOG_WARNING, "ROUTE", NULL, "%s is unreachable from %s", vname(s, r->target), vname(s, r->source));
        }
    }
}

void log_bfs(const Simulation *s, const BFSResult *r, const Trace *t) {
    int i, lvl, blocked = 0, maxlvl = 0;
    char line[512];
    if (!g_enabled || !g_detail || !r) return;
    for (i = 0; t && i < t->count; i++) {
        const TraceStep *st = &t->steps[i];
        if (st->kind == BFS_STEP_SKIP_BLOCKED) {
            blocked++;
            log_msg(LOG_WARNING, "BFS", NULL, "skip blocked road %s - %s", vname(s, st->a), vname(s, st->b));
        } else if (g_verbose && st->kind == BFS_STEP_ENQUEUE) {
            log_msg(LOG_DSA, "BFS", NULL, "enqueue %s (level %d)", vname(s, st->a), st->c);
        } else if (g_verbose && st->kind == BFS_STEP_DEQUEUE) {
            log_msg(LOG_DSA, "BFS", NULL, "dequeue %s", vname(s, st->a));
        }
    }
    for (i = 0; i < r->order_len; i++)
        if (r->level[r->order[i]] > maxlvl) maxlvl = r->level[r->order[i]];
    for (lvl = 0; lvl <= maxlvl; lvl++) {
        line[0] = '\0';
        for (i = 0; i < r->order_len; i++) {
            size_t len = strlen(line);
            if (r->level[r->order[i]] != lvl) continue;
            snprintf(line + len, sizeof line - len, "%s%s", len ? ", " : "", vname(s, r->order[i]));
        }
        log_msg(LOG_DSA, "BFS", NULL, "level %d: %s", lvl, line);
    }
    log_msg(LOG_SUCCESS, "BFS", NULL, "reached %d of %d locations from %s (%d blocked road(s) skipped)",
            r->order_len, s->graph.count, vname(s, r->source), blocked);
}

void log_greedy(const Simulation *s, const GreedyResult *r, const char *entity) {
    int i, reachable = 0;
    if (!g_enabled || !g_detail || !r) return;
    log_msg(LOG_INFO, "GREEDY", entity, "evaluating %d rescue team(s) for %s", r->count, vname(s, r->target));
    log_msg(LOG_DSA, "DIJKSTRA", entity, "calculating candidate route distances (one run per available team)");
    for (i = 0; i < r->count; i++) {
        const GreedyCandidate *c = &r->cand[i];
        const RescueTeam *t = teams_find_const(&s->teams, c->team_id);
        const char *name = t ? t->name : "?";
        if (!c->available)
            log_msg(LOG_DSA, "GREEDY", entity, "%-16s skipped (already assigned)", name);
        else if (!c->reachable)
            log_msg(LOG_DSA, "GREEDY", entity, "%-16s at %-22s unreachable", name, t ? vname(s, t->location_id) : "?");
        else {
            reachable++;
            log_msg(LOG_DSA, "GREEDY", entity, "%-16s at %-22s %3d km%s", name, t ? vname(s, t->location_id) : "?",
                    c->distance, i == r->selected ? "  <- minimum" : "");
        }
    }
    if (r->selected >= 0) {
        const RescueTeam *t = teams_find_const(&s->teams, r->cand[r->selected].team_id);
        log_msg(LOG_SUCCESS, "GREEDY", entity, "selected %s - minimum reachable distance %d km (%d reachable%s)",
                t ? t->name : "?", r->cand[r->selected].distance, reachable,
                r->tie_count > 1 ? ", tie broken by name" : "");
    } else {
        log_msg(LOG_WARNING, "GREEDY", entity, "no available team can reach %s", vname(s, r->target));
    }
}
