#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "api.h"
#include "eventbus.h"
#include "logger.h"
#include "replay.h"

#define MAX_SEGMENTS 8
#define SEG_LEN 48

/* ================================================================== */
/* Helpers                                                             */
/* ================================================================== */

static const char *loc_name(const Simulation *s, int id) {
    return graph_valid_vertex(&s->graph, id) ? s->graph.v[id].name : "Unknown";
}

static int error_status(int code) {
    switch (code) {
    case SIM_ERR_INVALID: return 400;
    case SIM_ERR_NOT_FOUND: return 404;
    case SIM_ERR_MEMORY: return 500;
    default: return 409;
    }
}

static int send_error(StrBuf *out, int status, const char *msg) {
    sb_reset(out);
    sb_append(out, "{\"ok\":false,\"error\":");
    sb_json_str(out, msg);
    sb_append(out, "}");
    return status;
}

static int sim_error(Simulation *s, StrBuf *out, int code) {
    return send_error(out, error_status(code), s->last_error[0] ? s->last_error : "Operation failed.");
}

static void write_int_array(StrBuf *sb, const int *a, int n) {
    int i;
    sb_append(sb, "[");
    for (i = 0; i < n; i++) sb_appendf(sb, "%s%d", i ? "," : "", a[i]);
    sb_append(sb, "]");
}

static void write_path_names(StrBuf *sb, const Simulation *s, const int *a, int n) {
    int i;
    sb_append(sb, "[");
    for (i = 0; i < n; i++) {
        if (i) sb_append(sb, ",");
        sb_json_str(sb, loc_name(s, a[i]));
    }
    sb_append(sb, "]");
}

static void write_dist(StrBuf *sb, int d) {
    if (d == DIST_INF || d < 0) sb_append(sb, "null");
    else sb_appendf(sb, "%d", d);
}

static void write_priority_order(StrBuf *sb, const Simulation *s, int as_codes);

static void write_code(StrBuf *sb, int id) {
    char code[CODE_LEN];
    emergency_format_code(id, code, CODE_LEN);
    sb_json_str(sb, code);
}

/* ================================================================== */
/* Entity serialisers                                                  */
/* ================================================================== */

static void write_location(StrBuf *sb, const Simulation *s, int i) {
    const Vertex *v = &s->graph.v[i];
    sb_appendf(sb, "{\"id\":%d,\"name\":", v->id);
    sb_json_str(sb, v->name);
    sb_appendf(sb, ",\"x\":%.2f,\"y\":%.2f,\"kind\":\"%s\",\"degree\":%d}", v->x, v->y,
               location_kind_name(v->kind), v->degree);
}

static void write_roads(StrBuf *sb, const Simulation *s) {
    int pairs[MAX_VERTICES * 4][2];
    int i, n = graph_roads_sorted(&s->graph, pairs, MAX_VERTICES * 4);
    sb_append(sb, "[");
    for (i = 0; i < n; i++) {
        const Edge *e = graph_find_edge(&s->graph, pairs[i][0], pairs[i][1]);
        sb_appendf(sb, "%s{\"id\":\"%d-%d\",\"code\":\"R%02d\",\"from\":%d,\"to\":%d,\"distance\":%d,\"status\":\"%s\"}",
                   i ? "," : "", pairs[i][0], pairs[i][1], i + 1, pairs[i][0], pairs[i][1], e ? e->weight : 0,
                   e && e->blocked ? "Blocked" : "Open");
    }
    sb_append(sb, "]");
}

static void write_locations(StrBuf *sb, const Simulation *s) {
    int i;
    sb_append(sb, "[");
    for (i = 0; i < s->graph.count; i++) {
        if (i) sb_append(sb, ",");
        write_location(sb, s, i);
    }
    sb_append(sb, "]");
}

static void write_adjacency(StrBuf *sb, const Simulation *s) {
    int i;
    sb_append(sb, "[");
    for (i = 0; i < s->graph.count; i++) {
        Edge *e;
        int first = 1;
        sb_appendf(sb, "%s{\"vertex\":%d,\"name\":", i ? "," : "", i);
        sb_json_str(sb, s->graph.v[i].name);
        sb_append(sb, ",\"edges\":[");
        for (e = s->graph.v[i].head; e; e = e->next) {
            sb_appendf(sb, "%s{\"to\":%d,\"weight\":%d,\"blocked\":%s}", first ? "" : ",", e->to,
                       e->weight, e->blocked ? "true" : "false");
            first = 0;
        }
        sb_append(sb, "]}");
    }
    sb_append(sb, "]");
}

static void write_graph(StrBuf *sb, const Simulation *s) {
    sb_appendf(sb, "{\"vertex_count\":%d,\"edge_count\":%d,\"locations\":", s->graph.count, s->graph.edge_count);
    write_locations(sb, s);
    sb_append(sb, ",\"roads\":");
    write_roads(sb, s);
    sb_append(sb, ",\"adjacency\":");
    write_adjacency(sb, s);
    sb_append(sb, "}");
}

static void write_emergency(StrBuf *sb, Simulation *s, const Emergency *e) {
    Operation *op;
    if (!e) { sb_append(sb, "null"); return; }
    op = sim_find_operation(s, e->id);
    sb_append(sb, "{\"id\":");
    sb_json_str(sb, e->code);
    sb_appendf(sb, ",\"number\":%d,\"location_id\":%d,\"location\":", e->id, e->location_id);
    sb_json_str(sb, loc_name(s, e->location_id));
    sb_appendf(sb, ",\"severity\":\"%s\",\"priority\":%d,\"description\":", severity_name(e->severity),
               severity_score(e->severity));
    sb_json_str(sb, e->description);
    sb_appendf(sb, ",\"status\":\"%s\",\"people\":%d,\"seq\":%ld,\"team\":", status_name(e->status), e->people, e->seq);
    if (op) {
        RescueTeam *t = teams_find(&s->teams, op->team_id);
        sb_json_str(sb, t ? t->name : NULL);
    } else {
        sb_append(sb, "null");
    }
    sb_append(sb, "}");
}

static void write_team(StrBuf *sb, Simulation *s, const RescueTeam *t) {
    Operation *op;
    if (!t) { sb_append(sb, "null"); return; }
    op = sim_find_team_operation(s, t->id);
    sb_appendf(sb, "{\"id\":%d,\"name\":", t->id);
    sb_json_str(sb, t->name);
    sb_appendf(sb, ",\"location_id\":%d,\"location\":", t->location_id);
    sb_json_str(sb, loc_name(s, t->location_id));
    sb_appendf(sb, ",\"availability\":\"%s\",\"assignment\":", t->available ? "Available" : "Assigned");
    if (op) write_code(sb, op->emergency_id);
    else sb_append(sb, "null");
    sb_append(sb, "}");
}

static void write_teams(StrBuf *sb, Simulation *s) {
    int i;
    sb_append(sb, "[");
    for (i = 0; i < s->teams.count; i++) {
        if (i) sb_append(sb, ",");
        write_team(sb, s, &s->teams.items[i]);
    }
    sb_append(sb, "]");
}

static void write_operation(StrBuf *sb, Simulation *s, const Operation *op) {
    double x = 0, y = 0;
    int last = -1;
    Emergency *e = sim_find_emergency(s, op->emergency_id);
    RescueTeam *t = teams_find(&s->teams, op->team_id);
    sim_operation_position(s, op, &x, &y, &last);
    sb_append(sb, "{\"emergency_id\":");
    write_code(sb, op->emergency_id);
    sb_appendf(sb, ",\"team_id\":%d,\"team\":", op->team_id);
    sb_json_str(sb, t ? t->name : NULL);
    sb_append(sb, ",\"route\":");
    write_int_array(sb, op->path, op->path_len);
    sb_append(sb, ",\"route_names\":");
    write_path_names(sb, s, op->path, op->path_len);
    sb_appendf(sb, ",\"distance\":%d,\"progress\":%.2f,\"arrived\":%s,\"route_blocked\":%s,"
                   "\"position\":{\"x\":%.2f,\"y\":%.2f},\"last_vertex\":%d,\"status\":\"%s\"}",
               op->distance, op->progress, op->arrived ? "true" : "false",
               op->route_blocked ? "true" : "false", x, y, last, e ? status_name(e->status) : "Unknown");
}

static void write_operations(StrBuf *sb, Simulation *s) {
    int i;
    sb_append(sb, "[");
    for (i = 0; i < s->op_count; i++) {
        if (i) sb_append(sb, ",");
        write_operation(sb, s, &s->ops[i]);
    }
    sb_append(sb, "]");
}

static void write_emergencies(StrBuf *sb, Simulation *s) {
    Emergency *all[MAX_EMERGENCIES];
    int n = hashmap_collect(&s->emergencies, all, MAX_EMERGENCIES), i;
    sb_append(sb, "[");
    for (i = 0; i < n; i++) {
        if (i) sb_append(sb, ",");
        write_emergency(sb, s, all[i]);
    }
    sb_append(sb, "]");
}

/* ---------------- data structure snapshots ---------------- */

static void write_heap_items(StrBuf *sb, Simulation *s, const MinHeap *h) {
    int i;
    sb_append(sb, "[");
    for (i = 0; i < h->size; i++) {
        const HeapNode *n = &h->items[i];
        Emergency *e = sim_find_emergency(s, n->emergency_id);
        sb_appendf(sb, "%s{\"index\":%d,\"emergency_id\":", i ? "," : "", i);
        write_code(sb, n->emergency_id);
        sb_appendf(sb, ",\"number\":%d,\"priority\":%d,\"key\":%d,\"seq\":%ld,\"severity\":\"%s\",\"location\":",
                   n->emergency_id, -n->key, n->key, n->seq, e ? severity_name(e->severity) : "Unknown");
        sb_json_str(sb, e ? loc_name(s, e->location_id) : NULL);
        sb_appendf(sb, ",\"parent\":%d,\"left\":%d,\"right\":%d}",
                   i ? (i - 1) / 2 : -1, 2 * i + 1 < h->size ? 2 * i + 1 : -1,
                   2 * i + 2 < h->size ? 2 * i + 2 : -1);
    }
    sb_append(sb, "]");
}

static void write_heap(StrBuf *sb, Simulation *s) {
    sb_appendf(sb, "{\"size\":%d,\"capacity\":%d,\"items\":", s->priority.size, s->priority.capacity);
    write_heap_items(sb, s, &s->priority);
    sb_append(sb, "}");
}

static void write_queue(StrBuf *sb, Simulation *s) {
    int ids[MAX_EMERGENCIES], n = queue_to_array(&s->incoming, ids, MAX_EMERGENCIES), i;
    sb_appendf(sb, "{\"size\":%d,\"front\":", s->incoming.size);
    if (n) write_code(sb, ids[0]); else sb_append(sb, "null");
    sb_append(sb, ",\"rear\":");
    if (n) write_code(sb, ids[n - 1]); else sb_append(sb, "null");
    sb_append(sb, ",\"items\":[");
    for (i = 0; i < n; i++) {
        if (i) sb_append(sb, ",");
        write_emergency(sb, s, sim_find_emergency(s, ids[i]));
    }
    sb_append(sb, "]}");
}

static void write_hash_table(StrBuf *sb, Simulation *s) {
    int i, used = 0, collisions = 0;
    sb_appendf(sb, "{\"bucket_count\":%d,\"multiplier\":%d,\"size\":%d,\"buckets\":[", HASH_BUCKETS,
               HASH_MULTIPLIER, s->emergencies.size);
    for (i = 0; i < HASH_BUCKETS; i++) {
        HashEntry *e;
        int len = hashmap_chain_length(&s->emergencies, i), first = 1;
        if (len) used++;
        if (len > 1) collisions += len - 1;
        sb_appendf(sb, "%s{\"index\":%d,\"chain\":[", i ? "," : "", i);
        for (e = s->emergencies.buckets[i]; e; e = e->next) {
            sb_append(sb, first ? "{\"key\":" : ",{\"key\":");
            sb_json_str(sb, e->key);
            sb_appendf(sb, ",\"severity\":\"%s\",\"status\":\"%s\"}", severity_name(e->value->severity),
                       status_name(e->value->status));
            first = 0;
        }
        sb_append(sb, "]}");
    }
    sb_appendf(sb, "],\"used_buckets\":%d,\"collisions\":%d,\"load_factor\":%.3f}", used, collisions,
               (double)s->emergencies.size / HASH_BUCKETS);
}

static void write_history(StrBuf *sb, Simulation *s) {
    HistoryNode *n;
    int i = 0;
    sb_appendf(sb, "{\"size\":%d,\"head\":%s,\"nodes\":[", s->history.size, s->history.head ? "0" : "null");
    for (n = s->history.head; n; n = n->next, i++) {
        sb_appendf(sb, "%s{\"index\":%d,\"emergency_id\":", i ? "," : "", i);
        sb_json_str(sb, n->emergency_code);
        sb_append(sb, ",\"team\":");
        sb_json_str(sb, n->team_name);
        sb_append(sb, ",\"route\":");
        sb_json_str(sb, n->route);
        sb_append(sb, ",\"status\":");
        sb_json_str(sb, n->status);
        if (n->next) sb_appendf(sb, ",\"next\":%d}", i + 1);
        else sb_append(sb, ",\"next\":null}");
    }
    sb_append(sb, "]}");
}

static void write_events(StrBuf *sb, const Simulation *s) {
    int i;
    static const char *LEVELS[] = { "info", "success", "warning", "critical" };
    sb_append(sb, "[");
    for (i = s->event_count - 1; i >= 0; i--) {     /* newest first */
        const SimEvent *ev = &s->events[(s->event_start + i) % MAX_EVENTS];
        sb_appendf(sb, "%s{\"id\":%d,\"tick\":%ld,\"level\":\"%s\",\"text\":", i == s->event_count - 1 ? "" : ",",
                   ev->id, ev->tick, LEVELS[ev->level]);
        sb_json_str(sb, ev->text);
        sb_append(sb, "}");
    }
    sb_append(sb, "]");
}

static void write_metrics(StrBuf *sb, Simulation *s) {
    Emergency *all[MAX_EMERGENCIES];
    int n = hashmap_collect(&s->emergencies, all, MAX_EMERGENCIES), i, critical = 0, pending = 0, active = 0;
    for (i = 0; i < n; i++) {
        EmergencyStatus st = all[i]->status;
        if (all[i]->severity == SEV_CRITICAL && st != ST_COMPLETED) critical++;
        if (st == ST_REPORTED || st == ST_QUEUED || st == ST_PRIORITISED) pending++;
        if (st == ST_ASSIGNED || st == ST_IN_PROGRESS) active++;
    }
    sb_appendf(sb, "{\"total_emergencies\":%d,\"critical_emergencies\":%d,\"pending_emergencies\":%d,"
                   "\"active_operations\":%d,\"available_teams\":%d,\"total_teams\":%d,\"completed_rescues\":%d}",
               n, critical, pending, active, teams_available_count(&s->teams), s->teams.count, s->history.size);
}

/* ---------------- trace serialisers ---------------- */

static void write_heap_trace(StrBuf *sb, const Trace *t) {
    int i;
    sb_append(sb, "[");
    for (i = 0; t && i < t->count; i++) {
        const TraceStep *st = &t->steps[i];
        if (i) sb_append(sb, ",");
        switch (st->kind) {
        case HEAP_STEP_APPEND:
            sb_appendf(sb, "{\"type\":\"append\",\"index\":%d,\"emergency_id\":\"EM-%d\"}", st->a, st->b);
            break;
        case HEAP_STEP_COMPARE:
            sb_appendf(sb, "{\"type\":\"compare\",\"i\":%d,\"j\":%d,\"less\":%s}", st->a, st->b, st->c ? "true" : "false");
            break;
        case HEAP_STEP_SWAP: sb_appendf(sb, "{\"type\":\"swap\",\"i\":%d,\"j\":%d}", st->a, st->b); break;
        case HEAP_STEP_REMOVE_ROOT:
            sb_appendf(sb, "{\"type\":\"remove_root\",\"emergency_id\":\"EM-%d\"}", st->a);
            break;
        case HEAP_STEP_MOVE_LAST: sb_appendf(sb, "{\"type\":\"move_last\",\"from\":%d,\"to\":%d}", st->a, st->b); break;
        case HEAP_STEP_UPDATE:
            sb_appendf(sb, "{\"type\":\"update\",\"index\":%d,\"old_key\":%d,\"new_key\":%d}", st->a, st->b, st->c);
            break;
        default: sb_appendf(sb, "{\"type\":\"settled\",\"index\":%d}", st->a); break;
        }
    }
    sb_append(sb, "]");
}

static void write_queue_trace(StrBuf *sb, const Trace *t) {
    int i;
    sb_append(sb, "[");
    for (i = 0; t && i < t->count; i++) {
        sb_appendf(sb, "%s{\"type\":\"%s\",\"emergency_id\":\"EM-%d\",\"size\":%d}", i ? "," : "",
                   t->steps[i].kind == QUEUE_STEP_ENQUEUE ? "enqueue" : "dequeue", t->steps[i].a, t->steps[i].b);
    }
    sb_append(sb, "]");
}

static void write_hash_trace(StrBuf *sb, const Trace *t) {
    int i;
    sb_append(sb, "[");
    for (i = 0; t && i < t->count; i++) {
        const TraceStep *st = &t->steps[i];
        if (i) sb_append(sb, ",");
        switch (st->kind) {
        case HASH_STEP_CHAR: {
            char ch[2] = { (char)((st->b >= 32 && st->b < 127) ? st->b : '?'), 0 };
            sb_appendf(sb, "{\"type\":\"char\",\"index\":%d,\"char\":", st->a);
            sb_json_str(sb, ch);
            sb_appendf(sb, ",\"code\":%d,\"before\":%d,\"after\":%d}", st->b, st->c, st->d);
            break;
        }
        case HASH_STEP_BUCKET:
            sb_appendf(sb, "{\"type\":\"bucket\",\"bucket\":%d,\"chain_length\":%d}", st->a, st->b);
            break;
        case HASH_STEP_COMPARE:
            sb_appendf(sb, "{\"type\":\"compare\",\"bucket\":%d,\"position\":%d,\"match\":%s}", st->a, st->b,
                       st->c ? "true" : "false");
            break;
        case HASH_STEP_COLLISION:
            sb_appendf(sb, "{\"type\":\"collision\",\"bucket\":%d,\"chain_length\":%d}", st->a, st->b);
            break;
        case HASH_STEP_INSERTED:
            sb_appendf(sb, "{\"type\":\"inserted\",\"bucket\":%d,\"position\":%d}", st->a, st->b);
            break;
        case HASH_STEP_FOUND:
            sb_appendf(sb, "{\"type\":\"found\",\"bucket\":%d,\"position\":%d}", st->a, st->b);
            break;
        default: sb_appendf(sb, "{\"type\":\"not_found\",\"bucket\":%d}", st->a); break;
        }
    }
    sb_append(sb, "]");
}

static void write_list_trace(StrBuf *sb, const Trace *t) {
    int i;
    static const char *NAMES[] = { "visit", "visit", "match", "link", "not_found", "unlink" };
    sb_append(sb, "[");
    for (i = 0; t && i < t->count; i++) {
        int k = t->steps[i].kind;
        sb_appendf(sb, "%s{\"type\":\"%s\",\"index\":%d}", i ? "," : "", (k >= 1 && k <= 5) ? NAMES[k] : "visit",
                   t->steps[i].a);
    }
    sb_append(sb, "]");
}

static void write_dijkstra(StrBuf *sb, const Simulation *s, const DijkstraResult *r, const Trace *t) {
    int i;
    sb_appendf(sb, "{\"source\":%d,\"target\":%d,\"reachable\":%s,\"total_distance\":", r->source, r->target,
               r->reachable ? "true" : "false");
    write_dist(sb, r->total);
    sb_append(sb, ",\"path\":");
    write_int_array(sb, r->path, r->path_len);
    sb_append(sb, ",\"path_names\":");
    write_path_names(sb, s, r->path, r->path_len);
    sb_append(sb, ",\"visit_order\":");
    write_int_array(sb, r->order, r->order_len);
    sb_append(sb, ",\"distances\":[");
    for (i = 0; i < s->graph.count; i++) { if (i) sb_append(sb, ","); write_dist(sb, r->dist[i]); }
    sb_append(sb, "],\"predecessors\":");
    write_int_array(sb, r->prev, s->graph.count);
    sb_append(sb, ",\"steps\":[");
    for (i = 0; t && i < t->count; i++) {
        const TraceStep *st = &t->steps[i];
        if (i) sb_append(sb, ",");
        switch (st->kind) {
        case DJ_STEP_INIT: sb_appendf(sb, "{\"type\":\"init\",\"source\":%d,\"target\":%d}", st->a, st->b); break;
        case DJ_STEP_VISIT: sb_appendf(sb, "{\"type\":\"visit\",\"vertex\":%d,\"distance\":%d}", st->a, st->b); break;
        case DJ_STEP_RELAX:
            sb_appendf(sb, "{\"type\":\"relax\",\"from\":%d,\"to\":%d,\"weight\":%d,\"old\":", st->a, st->b, st->c);
            write_dist(sb, st->d);
            sb_appendf(sb, ",\"new\":%d}", st->e);
            break;
        case DJ_STEP_NO_IMPROVE:
            sb_appendf(sb, "{\"type\":\"no_improve\",\"from\":%d,\"to\":%d,\"weight\":%d,\"current\":%d,\"candidate\":%d}",
                       st->a, st->b, st->c, st->d, st->e);
            break;
        case DJ_STEP_SKIP_BLOCKED:
            sb_appendf(sb, "{\"type\":\"skip_blocked\",\"from\":%d,\"to\":%d,\"weight\":%d}", st->a, st->b, st->c);
            break;
        case DJ_STEP_SKIP_VISITED:
            sb_appendf(sb, "{\"type\":\"skip_visited\",\"from\":%d,\"to\":%d}", st->a, st->b);
            break;
        case DJ_STEP_TARGET_REACHED:
            sb_appendf(sb, "{\"type\":\"target_reached\",\"vertex\":%d,\"distance\":%d}", st->a, st->b);
            break;
        default: sb_appendf(sb, "{\"type\":\"unreachable\",\"vertex\":%d}", st->a); break;
        }
    }
    sb_appendf(sb, "],\"truncated\":%s}", t && t->overflow ? "true" : "false");
}

static void write_bfs(StrBuf *sb, const Simulation *s, const BFSResult *r, const Trace *t) {
    int i, reach = 0, first = 1;
    sb_appendf(sb, "{\"source\":%d,\"order\":", r->source);
    write_int_array(sb, r->order, r->order_len);
    sb_append(sb, ",\"order_names\":");
    write_path_names(sb, s, r->order, r->order_len);
    sb_append(sb, ",\"levels\":");
    write_int_array(sb, r->level, s->graph.count);
    sb_append(sb, ",\"parents\":");
    write_int_array(sb, r->parent, s->graph.count);
    sb_append(sb, ",\"unreachable\":[");
    for (i = 0; i < s->graph.count; i++) {
        if (r->visited[i]) { reach++; continue; }
        sb_appendf(sb, "%s%d", first ? "" : ",", i);
        first = 0;
    }
    sb_appendf(sb, "],\"reachable_count\":%d,\"steps\":[", reach);
    for (i = 0; t && i < t->count; i++) {
        const TraceStep *st = &t->steps[i];
        if (i) sb_append(sb, ",");
        switch (st->kind) {
        case BFS_STEP_ENQUEUE:
            sb_appendf(sb, "{\"type\":\"enqueue\",\"vertex\":%d,\"from\":%d,\"level\":%d}", st->a, st->b, st->c);
            break;
        case BFS_STEP_DEQUEUE: sb_appendf(sb, "{\"type\":\"dequeue\",\"vertex\":%d,\"level\":%d}", st->a, st->b); break;
        case BFS_STEP_SKIP_BLOCKED: sb_appendf(sb, "{\"type\":\"skip_blocked\",\"from\":%d,\"to\":%d}", st->a, st->b); break;
        default: sb_appendf(sb, "{\"type\":\"skip_visited\",\"from\":%d,\"to\":%d}", st->a, st->b); break;
        }
    }
    sb_append(sb, "]}");
}

static void write_greedy(StrBuf *sb, Simulation *s, const GreedyResult *r) {
    int i;
    sb_appendf(sb, "{\"target\":%d,\"target_name\":", r->target);
    sb_json_str(sb, loc_name(s, r->target));
    sb_append(sb, ",\"candidates\":[");
    for (i = 0; i < r->count; i++) {
        const GreedyCandidate *c = &r->cand[i];
        RescueTeam *t = teams_find(&s->teams, c->team_id);
        const char *reason;
        if (!c->available) reason = "Skipped: team is already assigned";
        else if (!c->reachable) reason = "Skipped: no open route to the emergency";
        else if (i == r->selected)
            reason = r->tie_count > 1 ? "Selected: shortest distance (tie broken by name)" : "Selected: shortest distance";
        else if (r->selected >= 0 && c->distance == r->cand[r->selected].distance)
            reason = "Equally close, but later alphabetically";
        else reason = "Reachable but farther away";
        sb_appendf(sb, "%s{\"team_id\":%d,\"team\":", i ? "," : "", c->team_id);
        sb_json_str(sb, t ? t->name : NULL);
        sb_appendf(sb, ",\"location_id\":%d,\"location\":", t ? t->location_id : -1);
        sb_json_str(sb, t ? loc_name(s, t->location_id) : NULL);
        sb_appendf(sb, ",\"available\":%s,\"reachable\":%s,\"distance\":", c->available ? "true" : "false",
                   c->reachable ? "true" : "false");
        write_dist(sb, c->distance);
        sb_append(sb, ",\"path\":");
        write_int_array(sb, c->path, c->path_len);
        sb_append(sb, ",\"path_names\":");
        write_path_names(sb, s, c->path, c->path_len);
        sb_appendf(sb, ",\"selected\":%s,\"reason\":", i == r->selected ? "true" : "false");
        sb_json_str(sb, reason);
        sb_append(sb, "}");
    }
    sb_appendf(sb, "],\"selected_index\":%d,\"tie_count\":%d,\"explanation\":", r->selected, r->tie_count);
    if (r->selected >= 0) {
        char msg[300];
        const GreedyCandidate *c = &r->cand[r->selected];
        RescueTeam *t = teams_find(&s->teams, c->team_id);
        snprintf(msg, sizeof msg, "%s is the nearest available team: %d km to %s.%s", t ? t->name : "Team",
                 c->distance, loc_name(s, r->target),
                 r->tie_count > 1 ? " Several teams were equally close, so the alphabetically first name was chosen." : "");
        sb_json_str(sb, msg);
    } else {
        sb_json_str(sb, "No available rescue team can reach this location through open roads.");
    }
    sb_append(sb, "}");
}

static void write_state(StrBuf *sb, Simulation *s) {
    int ids[MAX_EMERGENCIES], n, i;
    sb_appendf(sb, "{\"ok\":true,\"simulation\":{\"status\":\"%s\",\"tick\":%ld},\"event_seq\":%ld,\"metrics\":",
               sim_status_name(s->status), s->tick, bus_latest_seq());
    write_metrics(sb, s);
    sb_append(sb, ",\"locations\":");
    write_locations(sb, s);
    sb_append(sb, ",\"roads\":");
    write_roads(sb, s);
    sb_append(sb, ",\"teams\":");
    write_teams(sb, s);
    sb_append(sb, ",\"emergencies\":");
    write_emergencies(sb, s);
    sb_append(sb, ",\"operations\":");
    write_operations(sb, s);
    sb_append(sb, ",\"queue\":[");
    n = queue_to_array(&s->incoming, ids, MAX_EMERGENCIES);
    for (i = 0; i < n; i++) { if (i) sb_append(sb, ","); write_code(sb, ids[i]); }
    sb_append(sb, "],\"heap\":[");
    for (i = 0; i < s->priority.size; i++) { if (i) sb_append(sb, ","); write_code(sb, s->priority.items[i].emergency_id); }
    sb_append(sb, "],\"heap_order\":");
    write_priority_order(sb, s, 1);
    sb_appendf(sb, ",\"history_size\":%d,\"events\":", s->history.size);
    write_events(sb, s);
    sb_append(sb, "}");
}

/* ================================================================== */
/* Request parsing                                                     */
/* ================================================================== */

static int split_path(const char *path, char seg[MAX_SEGMENTS][SEG_LEN]) {
    int n = 0;
    const char *p = path;
    while (*p) {
        int len = 0;
        while (*p == '/') p++;
        if (!*p) break;
        if (n >= MAX_SEGMENTS) return -1;
        while (*p && *p != '/') {
            if (len >= SEG_LEN - 1) return -1;
            seg[n][len++] = *p++;
        }
        seg[n][len] = '\0';
        n++;
    }
    return n;
}

static int hex_digit(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

static int query_param(const char *query, const char *key, char *out, size_t size) {
    size_t klen = strlen(key);
    const char *p = query;
    while (p && *p) {
        if (strncmp(p, key, klen) == 0 && p[klen] == '=') {
            size_t n = 0;
            p += klen + 1;
            while (*p && *p != '&' && n + 1 < size) {
                if (*p == '+') out[n++] = ' ';
                else if (*p == '%' && hex_digit(p[1]) >= 0 && hex_digit(p[2]) >= 0) {
                    out[n++] = (char)(hex_digit(p[1]) * 16 + hex_digit(p[2]));
                    p += 2;
                } else out[n++] = *p;
                p++;
            }
            out[n] = '\0';
            return 1;
        }
        p = strchr(p, '&');
        if (p) p++;
    }
    return 0;
}

static int body_is_object(const char *body) {
    const char *p = body;
    if (!p) return 0;
    while (*p == ' ' || *p == '\n' || *p == '\r' || *p == '\t') p++;
    return *p == '{';
}

/* Accepts either a numeric id or an exact location name. */
static int read_location_field(Simulation *s, const char *body, const char *key, int *out) {
    char name[NAME_LEN];
    if (json_get_int(body, key, out)) return graph_valid_vertex(&s->graph, *out);
    if (json_get_string(body, key, name, sizeof name)) {
        *out = graph_search_vertex(&s->graph, name);
        return *out >= 0;
    }
    return 0;
}

/* ================================================================== */
/* Handlers                                                            */
/* ================================================================== */

static void log_state_saved(const Simulation *s, const char *entity) {
    int st = sim_last_save_status();
    if (st == 0) log_msg(LOG_SUCCESS, "STATE", entity, "state persisted to %s", s->state_path);
    else if (st < 0) log_msg(LOG_ERROR, "STATE", entity, "could not write %s", s->state_path);
}

static const char *team_name_of(Simulation *s, int team_id) {
    RescueTeam *t = teams_find(&s->teams, team_id);
    return t ? t->name : "?";
}

static int handle_report(Simulation *s, const char *body, StrBuf *out, int demo) {
    int loc = -1, people = 0, rc;
    char sev_s[16], desc[DESC_LEN + 8];
    Severity sev = SEV_LOW;
    Emergency *e = NULL;
    Trace ht, qt;
    if (!demo) {
        if (!body_is_object(body)) return send_error(out, 400, "Request body must be a JSON object.");
        if (!read_location_field(s, body, "location_id", &loc))
            return send_error(out, 400, "A valid location_id is required.");
        if (!json_get_string(body, "severity", sev_s, sizeof sev_s) || severity_parse(sev_s, &sev) != 0)
            return send_error(out, 400, "severity must be Critical, High, Medium or Low.");
        if (!json_get_string(body, "description", desc, sizeof desc))
            return send_error(out, 400, "description is required (max 200 characters).");
        if (json_find_key(body, "people") && !json_get_int(body, "people", &people))
            return send_error(out, 400, "people must be an integer.");
    }
    trace_init(&ht);
    trace_init(&qt);
    rc = demo ? sim_demo_event(s, &e, &ht, &qt) : sim_report(s, loc, sev, desc, people, &e, &ht, &qt);
    if (rc != SIM_OK) { trace_free(&ht); trace_free(&qt); return sim_error(s, out, rc); }
    if (log_enabled()) {
        log_msg(LOG_INFO, "EMERGENCY", NULL, "report received: %s at %s, %d people", severity_name(e->severity),
                loc_name(s, e->location_id), e->people);
        log_msg(LOG_INFO, "EMERGENCY", e->code, "generated ID (seq %ld): \"%s\"", e->seq, e->description);
        log_hash_trace(s, &ht, e->code, 1);
        log_msg(LOG_SUCCESS, "HASH TABLE", e->code, "insert completed (%d records)", s->emergencies.size);
        log_queue_trace(s, &qt);
        log_msg(LOG_SUCCESS, "QUEUE", e->code, "enqueue completed - status Queued");
        log_state_saved(s, e->code);
    }
    sb_append(out, "{\"ok\":true,\"emergency\":");
    write_emergency(out, s, e);
    sb_append(out, ",\"hash\":{\"key\":");
    sb_json_str(out, e->code);
    sb_appendf(out, ",\"bucket\":%u,\"steps\":", hash_string(e->code, NULL));
    write_hash_trace(out, &ht);
    sb_append(out, "},\"queue_trace\":");
    write_queue_trace(out, &qt);
    sb_append(out, ",\"queue\":");
    write_queue(out, s);
    sb_append(out, ",\"hash_table\":");
    write_hash_table(out, s);
    sb_append(out, "}");
    trace_free(&ht);
    trace_free(&qt);
    return 201;
}

static int handle_assess(Simulation *s, const char *code, StrBuf *out) {
    Trace qt, ht;
    StrBuf before;
    Emergency *e = NULL;
    int rc;
    sb_init(&before);
    write_heap_items(&before, s, &s->priority);
    trace_init(&qt);
    trace_init(&ht);
    rc = sim_assess(s, code, &e, &qt, &ht);
    if (rc != SIM_OK) { sb_free(&before); trace_free(&qt); trace_free(&ht); return sim_error(s, out, rc); }
    if (log_enabled()) {
        log_msg(LOG_INFO, "ASSESSMENT", e->code, "selected from the FRONT of the incoming queue");
        log_queue_trace(s, &qt);
        log_msg(LOG_SUCCESS, "QUEUE", e->code, "dequeue completed (%d waiting)", s->incoming.size);
        log_msg(LOG_INFO, "PRIORITY", e->code, "severity %s -> score %d -> heap key %d", severity_name(e->severity),
                severity_score(e->severity), HEAP_KEY(severity_score(e->severity)));
        log_heap_trace(s, &ht, e->code);
        log_msg(LOG_SUCCESS, "MIN HEAP", e->code, "insert completed (heap size %d) - status Prioritised", s->priority.size);
        log_state_saved(s, e->code);
    }
    sb_append(out, "{\"ok\":true,\"emergency\":");
    write_emergency(out, s, e);
    sb_append(out, ",\"queue_trace\":");
    write_queue_trace(out, &qt);
    sb_append(out, ",\"heap_before\":");
    sb_append(out, before.data ? before.data : "[]");
    sb_append(out, ",\"heap_trace\":");
    write_heap_trace(out, &ht);
    sb_append(out, ",\"heap\":");
    write_heap(out, s);
    sb_append(out, ",\"queue\":");
    write_queue(out, s);
    sb_append(out, "}");
    sb_free(&before);
    trace_free(&qt);
    trace_free(&ht);
    return 200;
}

static int handle_dispatch(Simulation *s, StrBuf *out) {
    GreedyResult gr;
    Trace ht;
    StrBuf before;
    Emergency *e = NULL;
    int op_index = -1, rc;
    memset(&gr, 0, sizeof gr);
    gr.selected = -1;
    gr.target = -1;
    sb_init(&before);
    write_heap_items(&before, s, &s->priority);
    trace_init(&ht);
    if (log_enabled() && s->priority.size > 0) {
        char root[CODE_LEN];
        snprintf(root, sizeof root, "EM-%d", s->priority.items[0].emergency_id);
        log_msg(LOG_INFO, "MIN HEAP", root, "peek root [0]: highest-priority emergency (heap size %d)", s->priority.size);
    }
    rc = sim_dispatch_next(s, &gr, &ht, &op_index, &e);
    if (rc != SIM_OK) {
        int status = error_status(rc);
        if (rc == SIM_ERR_NO_TEAM && e && log_enabled()) {
            log_greedy(s, &gr, e->code);
            log_msg(LOG_WARNING, "MIN HEAP", e->code, "not extracted - stays at the root until a team can reach it");
        }
        if (rc == SIM_ERR_NO_TEAM && e) {
            sb_reset(out);
            sb_append(out, "{\"ok\":false,\"error\":");
            sb_json_str(out, s->last_error);
            sb_append(out, ",\"emergency\":");
            write_emergency(out, s, e);
            sb_append(out, ",\"greedy\":");
            write_greedy(out, s, &gr);
            sb_append(out, "}");
        } else {
            sim_error(s, out, rc);
        }
        sb_free(&before);
        trace_free(&ht);
        return status;
    }
    {
        DijkstraResult dr;
        Trace dt;
        Operation *op = &s->ops[op_index];
        trace_init(&dt);
        /* Re-run Dijkstra with tracing for the selected team so the route can be visualised. */
        dijkstra(&s->graph, op->path[0], e->location_id, &dr, &dt);
        if (log_enabled()) {
            log_greedy(s, &gr, e->code);
            log_msg(LOG_INFO, "MIN HEAP", e->code, "extracting highest-priority emergency");
            log_heap_trace(s, &ht, e->code);
            log_msg(LOG_SUCCESS, "MIN HEAP", e->code, "extract + heapify completed (heap size %d)", s->priority.size);
            log_msg(LOG_INFO, "EMERGENCY", e->code, "selected emergency %s at %s", e->code, loc_name(s, e->location_id));
            log_dijkstra(s, &dr, &dt);
            log_msg(LOG_SUCCESS, "TEAM", e->code, "%s assigned (%d km) - status Assigned, team unavailable",
                    team_name_of(s, op->team_id), op->distance);
            log_state_saved(s, e->code);
        }
        sb_append(out, "{\"ok\":true,\"emergency\":");
        write_emergency(out, s, e);
        sb_append(out, ",\"team\":");
        write_team(out, s, teams_find(&s->teams, op->team_id));
        sb_append(out, ",\"operation\":");
        write_operation(out, s, op);
        sb_append(out, ",\"greedy\":");
        write_greedy(out, s, &gr);
        sb_append(out, ",\"dijkstra\":");
        write_dijkstra(out, s, &dr, &dt);
        sb_append(out, ",\"heap_before\":");
        sb_append(out, before.data ? before.data : "[]");
        sb_append(out, ",\"heap_trace\":");
        write_heap_trace(out, &ht);
        sb_append(out, ",\"heap\":");
        write_heap(out, s);
        sb_append(out, "}");
        trace_free(&dt);
    }
    sb_free(&before);
    trace_free(&ht);
    return 200;
}

static int handle_complete(Simulation *s, const char *code, StrBuf *out) {
    Trace lt;
    int rc, team_id = -1;
    Emergency *pre = hashmap_search(&s->emergencies, code, NULL);
    if (pre) {
        Operation *op = sim_find_operation(s, pre->id);
        if (op) team_id = op->team_id;
    }
    trace_init(&lt);
    rc = sim_complete(s, code, &lt);
    if (rc != SIM_OK) { trace_free(&lt); return sim_error(s, out, rc); }
    if (log_enabled()) {
        RescueTeam *t = teams_find(&s->teams, team_id);
        log_msg(LOG_SUCCESS, "RESCUE", pre->code, "emergency completed");
        if (t) log_msg(LOG_INFO, "TEAM", pre->code, "%s released at %s - available again", t->name,
                       loc_name(s, t->location_id));
        log_list_trace(s, &lt, pre->code);
        log_msg(LOG_SUCCESS, "LINKED LIST", pre->code, "history record inserted (%d records)", s->history.size);
        log_msg(LOG_INFO, "STATE", pre->code, "statistics updated: %d completed rescue(s), %d team(s) available",
                s->history.size, teams_available_count(&s->teams));
        log_state_saved(s, pre->code);
    }
    sb_append(out, "{\"ok\":true,\"emergency\":");
    write_emergency(out, s, hashmap_search(&s->emergencies, code, NULL));
    sb_append(out, ",\"list_trace\":");
    write_list_trace(out, &lt);
    sb_append(out, ",\"history\":");
    write_history(out, s);
    sb_append(out, ",\"teams\":");
    write_teams(out, s);
    sb_append(out, "}");
    trace_free(&lt);
    return 200;
}

static int handle_severity(Simulation *s, const char *code, const char *body, StrBuf *out) {
    char sev_s[16];
    Severity sev;
    Trace ht;
    StrBuf before;
    int rc;
    if (!json_get_string(body, "severity", sev_s, sizeof sev_s) || severity_parse(sev_s, &sev) != 0)
        return send_error(out, 400, "severity must be Critical, High, Medium or Low.");
    sb_init(&before);
    write_heap_items(&before, s, &s->priority);
    trace_init(&ht);
    {
        Emergency *pre = hashmap_search(&s->emergencies, code, NULL);
        if (pre && log_enabled())
            log_msg(LOG_INFO, "PRIORITY", pre->code, "severity %s -> %s (score %d -> %d)", severity_name(pre->severity),
                    severity_name(sev), severity_score(pre->severity), severity_score(sev));
    }
    rc = sim_set_severity(s, code, sev, &ht);
    if (rc != SIM_OK) { sb_free(&before); trace_free(&ht); return sim_error(s, out, rc); }
    if (log_enabled()) {
        log_msg(LOG_DSA, "HASH TABLE", code, "record updated in place (key unchanged)");
        if (ht.count) log_heap_trace(s, &ht, code);
        else log_msg(LOG_INFO, "MIN HEAP", code, "not in the heap - no re-heapify needed");
        log_state_saved(s, code);
    }
    sb_append(out, "{\"ok\":true,\"emergency\":");
    write_emergency(out, s, hashmap_search(&s->emergencies, code, NULL));
    sb_append(out, ",\"heap_before\":");
    sb_append(out, before.data ? before.data : "[]");
    sb_append(out, ",\"heap_trace\":");
    write_heap_trace(out, &ht);
    sb_append(out, ",\"heap\":");
    write_heap(out, s);
    sb_append(out, "}");
    sb_free(&before);
    trace_free(&ht);
    return 200;
}

static int handle_get_emergency(Simulation *s, const char *code, StrBuf *out) {
    Trace ht;
    Emergency *e;
    trace_init(&ht);
    e = hashmap_search(&s->emergencies, code, &ht);
    if (log_enabled()) {
        log_hash_trace(s, &ht, code, 0);
        if (e) log_msg(LOG_SUCCESS, "HASH TABLE", e->code, "%s | %s | %s | %s", loc_name(s, e->location_id),
                       severity_name(e->severity), status_name(e->status), e->description);
    }
    sb_append(out, e ? "{\"ok\":true,\"emergency\":" : "{\"ok\":false,\"error\":\"Emergency not found.\",\"emergency\":");
    write_emergency(out, s, e);
    sb_append(out, ",\"hash\":{\"key\":");
    sb_json_str(out, code);
    sb_appendf(out, ",\"bucket\":%u,\"steps\":", hash_string(code, NULL));
    write_hash_trace(out, &ht);
    sb_append(out, "},\"hash_table\":");
    write_hash_table(out, s);
    sb_append(out, "}");
    trace_free(&ht);
    return e ? 200 : 404;
}

static int handle_road(Simulation *s, const char *body, StrBuf *out, int blocked) {
    int u, v, rc;
    if (!body_is_object(body)) return send_error(out, 400, "Request body must be a JSON object.");
    if (!read_location_field(s, body, "from", &u) || !read_location_field(s, body, "to", &v))
        return send_error(out, 400, "Valid 'from' and 'to' location ids are required.");
    {
        char rcode[ROAD_CODE_LEN];
        Edge *ed = graph_find_edge(&s->graph, u, v);
        graph_road_code(&s->graph, u, v, rcode, sizeof rcode);
        if (log_enabled())
            log_msg(LOG_INFO, "GRAPH", rcode[0] ? rcode : NULL, "road %s - %s selected (%d km), previous status %s",
                    loc_name(s, u), loc_name(s, v), ed ? ed->weight : 0, ed ? (ed->blocked ? "BLOCKED" : "OPEN") : "none");
        rc = sim_set_road(s, u, v, blocked);
        if (rc != SIM_OK) return sim_error(s, out, rc);
        if (log_enabled()) {
            int i, affected = 0;
            log_msg(LOG_DSA, "GRAPH", rcode, "new status %s - edge nodes %d->%d and %d->%d updated in both adjacency lists",
                    blocked ? "BLOCKED" : "OPEN", u, v, v, u);
            for (i = 0; i < s->op_count; i++) {
                const Operation *op = &s->ops[i];
                if (op->arrived || !op->route_blocked) continue;
                affected++;
                log_msg(LOG_WARNING, "ROUTE", NULL, "active route of EM-%d (%s) uses this road - reroute required",
                        op->emergency_id, team_name_of(s, op->team_id));
            }
            if (!affected) log_msg(LOG_INFO, "ROUTE", rcode, "active routes checked: %d operation(s), none blocked",
                                   s->op_count);
            log_state_saved(s, rcode);
        }
    }
    sb_append(out, "{\"ok\":true,\"graph\":");
    write_graph(out, s);
    sb_append(out, ",\"operations\":");
    write_operations(out, s);
    sb_append(out, "}");
    return 200;
}

static int handle_reroute(Simulation *s, const char *code, StrBuf *out) {
    DijkstraResult dr;
    Trace dt;
    Emergency *e;
    Operation *op;
    int rc = sim_reroute(s, code, &dr);
    if (rc != SIM_OK) return sim_error(s, out, rc);
    e = hashmap_search(&s->emergencies, code, NULL);
    op = sim_find_operation(s, e->id);
    trace_init(&dt);
    dijkstra(&s->graph, op->path[0], e->location_id, &dr, &dt);
    if (log_enabled()) {
        log_msg(LOG_INFO, "ROUTE", e->code, "recalculating from %s (last junction passed)", loc_name(s, op->path[0]));
        log_dijkstra(s, &dr, &dt);
        log_state_saved(s, e->code);
    }
    sb_append(out, "{\"ok\":true,\"operation\":");
    write_operation(out, s, op);
    sb_append(out, ",\"dijkstra\":");
    write_dijkstra(out, s, &dr, &dt);
    sb_append(out, "}");
    trace_free(&dt);
    return 200;
}

static int handle_add_team(Simulation *s, const char *body, StrBuf *out) {
    char name[NAME_LEN + 8];
    int loc, id, rc;
    if (!body_is_object(body)) return send_error(out, 400, "Request body must be a JSON object.");
    if (!json_get_string(body, "name", name, sizeof name))
        return send_error(out, 400, "name is required (max 40 characters).");
    if (!read_location_field(s, body, "location_id", &loc))
        return send_error(out, 400, "A valid location_id is required.");
    rc = sim_add_team(s, name, loc, &id);
    if (rc != SIM_OK) return sim_error(s, out, rc);
    if (log_enabled()) {
        RescueTeam *t = teams_find(&s->teams, id);
        log_msg(LOG_SUCCESS, "TEAM", t ? t->name : NULL, "added at %s (id %d, %d teams)", loc_name(s, loc), id, s->teams.count);
        log_state_saved(s, NULL);
    }
    sb_append(out, "{\"ok\":true,\"team\":");
    write_team(out, s, teams_find(&s->teams, id));
    sb_append(out, "}");
    return 201;
}

static int handle_update_team(Simulation *s, const char *idstr, const char *body, StrBuf *out) {
    char *end;
    long id = strtol(idstr, &end, 10);
    int has_loc = 0, loc = -1, has_av = 0, av = 0, rc;
    char avs[16];
    if (*end || end == idstr) return send_error(out, 400, "Team id must be numeric.");
    if (!body_is_object(body)) return send_error(out, 400, "Request body must be a JSON object.");
    if (json_find_key(body, "location_id")) {
        if (!read_location_field(s, body, "location_id", &loc)) return send_error(out, 400, "Unknown location_id.");
        has_loc = 1;
    }
    if (json_get_string(body, "availability", avs, sizeof avs)) {
        if (strcmp(avs, "Available") == 0) av = 1;
        else if (strcmp(avs, "Assigned") == 0 || strcmp(avs, "Unavailable") == 0) av = 0;
        else return send_error(out, 400, "availability must be Available or Assigned.");
        has_av = 1;
    } else if (json_get_bool(body, "available", &av)) {
        has_av = 1;
    }
    rc = sim_update_team(s, (int)id, has_loc, loc, has_av, av);
    if (rc != SIM_OK) return sim_error(s, out, rc);
    if (log_enabled()) {
        RescueTeam *t = teams_find(&s->teams, (int)id);
        if (t) log_msg(LOG_SUCCESS, "TEAM", t->name, "now at %s, %s", loc_name(s, t->location_id),
                       t->available ? "Available" : "Unavailable");
        log_state_saved(s, NULL);
    }
    sb_append(out, "{\"ok\":true,\"team\":");
    write_team(out, s, teams_find(&s->teams, (int)id));
    sb_append(out, "}");
    return 200;
}

static int handle_dijkstra(Simulation *s, const char *body, StrBuf *out) {
    int src, dst;
    DijkstraResult r;
    Trace t;
    if (!read_location_field(s, body, "source", &src) || !read_location_field(s, body, "target", &dst))
        return send_error(out, 400, "Valid 'source' and 'target' location ids are required.");
    trace_init(&t);
    dijkstra(&s->graph, src, dst, &r, &t);
    log_dijkstra(s, &r, &t);
    sb_append(out, "{\"ok\":true,\"result\":");
    write_dijkstra(out, s, &r, &t);
    sb_append(out, "}");
    trace_free(&t);
    return 200;
}

static int handle_bfs(Simulation *s, const char *body, StrBuf *out) {
    int src;
    BFSResult r;
    Trace t;
    if (!read_location_field(s, body, "source", &src))
        return send_error(out, 400, "A valid 'source' location id is required.");
    trace_init(&t);
    if (bfs(&s->graph, src, &r, &t) != 0) { trace_free(&t); return send_error(out, 500, "BFS failed (out of memory)."); }
    log_bfs(s, &r, &t);
    sb_append(out, "{\"ok\":true,\"result\":");
    write_bfs(out, s, &r, &t);
    sb_append(out, "}");
    trace_free(&t);
    return 200;
}

static int handle_greedy(Simulation *s, const char *body, StrBuf *out) {
    int target = -1;
    char code[CODE_LEN + 4];
    GreedyResult r;
    Emergency *e = NULL;
    if (json_get_string(body, "emergency_id", code, sizeof code)) {
        e = hashmap_search(&s->emergencies, code, NULL);
        if (!e) return send_error(out, 404, "Emergency not found.");
        target = e->location_id;
    } else if (!read_location_field(s, body, "location_id", &target)) {
        return send_error(out, 400, "Provide emergency_id or location_id.");
    }
    greedy_select_team(&s->graph, &s->teams, target, &r);
    log_greedy(s, &r, e ? e->code : NULL);
    sb_append(out, "{\"ok\":true,\"emergency\":");
    write_emergency(out, s, e);
    sb_append(out, ",\"result\":");
    write_greedy(out, s, &r);
    sb_append(out, "}");
    return 200;
}

static int handle_heap_preview_extract(Simulation *s, StrBuf *out) {
    MinHeap copy;
    HeapNode top;
    Trace t;
    if (s->priority.size == 0) return send_error(out, 409, "The heap is empty.");
    if (heap_copy(&copy, &s->priority) != 0) return send_error(out, 500, "Out of memory.");
    trace_init(&t);
    heap_extract(&copy, &top, &t);
    if (log_enabled()) {
        log_msg(LOG_INFO, "MIN HEAP", NULL, "preview on a COPY of the heap - live heap unchanged");
        log_heap_trace(s, &t, NULL);
    }
    sb_append(out, "{\"ok\":true,\"preview\":true,\"extracted\":");
    write_code(out, top.emergency_id);
    sb_append(out, ",\"heap_before\":");
    write_heap_items(out, s, &s->priority);
    sb_append(out, ",\"heap_trace\":");
    write_heap_trace(out, &t);
    sb_append(out, ",\"heap_after\":");
    write_heap_items(out, s, &copy);
    sb_append(out, "}");
    trace_free(&t);
    heap_free(&copy);
    return 200;
}

static int handle_history(Simulation *s, const char *query, StrBuf *out) {
    char search[CODE_LEN + 8];
    Trace t;
    trace_init(&t);
    sb_append(out, "{\"ok\":true,\"history\":");
    write_history(out, s);
    if (query && query_param(query, "search", search, sizeof search)) {
        int idx = -1;
        HistoryNode *n = history_search(&s->history, search, &idx, &t);
        sb_append(out, ",\"search\":{\"key\":");
        sb_json_str(out, search);
        sb_appendf(out, ",\"found\":%s,\"index\":%d,\"steps\":", n ? "true" : "false", n ? idx : -1);
        write_list_trace(out, &t);
        sb_append(out, "}");
    } else {
        history_traverse(&s->history, NULL, NULL, &t);
        sb_append(out, ",\"traversal\":");
        write_list_trace(out, &t);
    }
    sb_append(out, "}");
    trace_free(&t);
    return 200;
}

/* ================================================================== */
/* Router                                                              */
/* ================================================================== */

#define IS(m) (strcmp(method, m) == 0)
#define SEG(i, v) (strcmp(seg[i], v) == 0)

int api_handle(Simulation *s, const char *method, const char *path, const char *query,
               const char *body, StrBuf *out) {
    char seg[MAX_SEGMENTS][SEG_LEN];
    int n = split_path(path, seg);
    if (!body) body = "";
    s->last_error[0] = '\0';

    if (n < 2 || !SEG(0, "api")) return send_error(out, 404, "Not found.");

    if (n == 2 && SEG(1, "health") && IS("GET")) {
        sb_append(out, "{\"ok\":true,\"service\":\"disaster-response-simulator\",\"language\":\"C11\"}");
        return 200;
    }
    if (n == 2 && SEG(1, "state") && IS("GET")) { write_state(out, s); return 200; }
    /* Disaster Replay: recorded frames (read-only) */
    if (n == 2 && SEG(1, "replay") && IS("GET")) {
        char buf[24];
        long after = 0;
        int limit = REPLAY_PAGE_MAX;
        if (query && query_param(query, "after", buf, sizeof buf)) after = atol(buf);
        if (query && query_param(query, "limit", buf, sizeof buf)) limit = atoi(buf);
        replay_write_frames(out, after, limit);
        return 200;
    }
    if (n == 2 && SEG(1, "activity") && IS("GET")) {
        sb_appendf(out, "{\"ok\":true,\"latest_seq\":%ld,\"events\":", bus_latest_seq());
        bus_recent_json(out, 40);
        sb_append(out, "}");
        return 200;
    }
    if (n == 2 && SEG(1, "graph") && IS("GET")) {
        sb_append(out, "{\"ok\":true,\"graph\":");
        write_graph(out, s);
        sb_append(out, "}");
        return 200;
    }

    if (SEG(1, "simulation") && n == 3 && IS("POST")) {
        int rc;
        if (SEG(2, "start")) rc = sim_start(s);
        else if (SEG(2, "pause")) rc = sim_pause(s);
        else if (SEG(2, "resume")) rc = sim_resume(s);
        else if (SEG(2, "reset")) rc = sim_reset(s);
        else if (SEG(2, "dispatch")) return handle_dispatch(s, out);
        else if (SEG(2, "demo-event")) return handle_report(s, body, out, 1);
        else return send_error(out, 404, "Unknown simulation action.");
        if (rc != SIM_OK) return sim_error(s, out, rc);
        write_state(out, s);
        return 200;
    }

    if (SEG(1, "emergencies")) {
        if (n == 2 && IS("GET")) {
            sb_append(out, "{\"ok\":true,\"emergencies\":");
            write_emergencies(out, s);
            sb_append(out, "}");
            return 200;
        }
        if (n == 2 && IS("POST")) return handle_report(s, body, out, 0);
        if (n == 3 && IS("GET")) return handle_get_emergency(s, seg[2], out);
        if (n == 4 && IS("POST")) {
            if (SEG(3, "assess")) return handle_assess(s, seg[2], out);
            if (SEG(3, "complete")) return handle_complete(s, seg[2], out);
            if (SEG(3, "severity")) return handle_severity(s, seg[2], body, out);
            if (SEG(3, "reroute")) return handle_reroute(s, seg[2], out);
        }
    }

    if (SEG(1, "roads") && n == 3 && IS("POST")) {
        if (SEG(2, "block")) return handle_road(s, body, out, 1);
        if (SEG(2, "reopen")) return handle_road(s, body, out, 0);
    }

    if (SEG(1, "teams")) {
        if (n == 2 && IS("GET")) {
            sb_append(out, "{\"ok\":true,\"teams\":");
            write_teams(out, s);
            sb_append(out, "}");
            return 200;
        }
        if (n == 2 && IS("POST")) return handle_add_team(s, body, out);
        if (n == 3 && IS("PATCH")) return handle_update_team(s, seg[2], body, out);
    }

    if (SEG(1, "structures")) {
        if (n == 3 && IS("GET")) {
            if (SEG(2, "history")) return handle_history(s, query, out);
            sb_append(out, "{\"ok\":true,");
            if (SEG(2, "queue")) { sb_append(out, "\"queue\":"); write_queue(out, s); }
            else if (SEG(2, "heap")) { sb_append(out, "\"heap\":"); write_heap(out, s); }
            else if (SEG(2, "hash-table")) { sb_append(out, "\"hash_table\":"); write_hash_table(out, s); }
            else if (SEG(2, "graph")) { sb_append(out, "\"graph\":"); write_graph(out, s); }
            else return send_error(out, 404, "Unknown structure.");
            sb_append(out, "}");
            return 200;
        }
        if (n == 4 && IS("POST") && SEG(2, "heap") && SEG(3, "preview-extract"))
            return handle_heap_preview_extract(s, out);
    }

    if (SEG(1, "algorithms") && n == 3 && IS("POST")) {
        if (!body_is_object(body)) return send_error(out, 400, "Request body must be a JSON object.");
        if (SEG(2, "dijkstra")) return handle_dijkstra(s, body, out);
        if (SEG(2, "bfs")) return handle_bfs(s, body, out);
        if (SEG(2, "greedy")) return handle_greedy(s, body, out);
    }

    return send_error(out, 404, "Endpoint not found.");
}


/* ================================================================== */
/* Shared execution entry point (HTTP API and terminal CLI)            */
/* ================================================================== */

typedef struct {
    const char *title;      /* human readable operation name */
    const char *type;       /* event type on success */
    int publish;            /* publish an event */
    int log;                /* print a terminal log group */
    int mutating;           /* changes simulation state */
    char entity[48];
} OpInfo;

static int classify(const char *method, const char *path, OpInfo *op) {
    char seg[MAX_SEGMENTS][SEG_LEN];
    int n = split_path(path, seg);
    memset(op, 0, sizeof *op);
    if (n < 2 || !SEG(0, "api")) return 0;
#define SET(t, ty, pub, mut) do { op->title = t; op->type = ty; op->publish = pub; op->log = 1; op->mutating = mut; } while (0)
    if (IS("POST") && n == 3 && SEG(1, "simulation")) {
        if (SEG(2, "start")) SET("Start simulation", "SIMULATION_STARTED", 1, 1);
        else if (SEG(2, "pause")) SET("Pause simulation", "SIMULATION_PAUSED", 1, 1);
        else if (SEG(2, "resume")) SET("Resume simulation", "SIMULATION_RESUMED", 1, 1);
        else if (SEG(2, "reset")) SET("Reset simulation", "SIMULATION_RESET", 1, 1);
        else if (SEG(2, "dispatch")) SET("Process next emergency (greedy dispatch)", "TEAM_ASSIGNED", 1, 1);
        else if (SEG(2, "demo-event")) SET("Demo emergency", "EMERGENCY_CREATED", 1, 1);
    } else if (SEG(1, "emergencies")) {
        if (n == 2 && IS("POST")) SET("Report emergency", "EMERGENCY_CREATED", 1, 1);
        else if (n == 3 && IS("GET")) { SET("Hash table search", "HASH_SEARCH", 1, 0); snprintf(op->entity, sizeof op->entity, "%s", seg[2]); }
        else if (n == 4 && IS("POST")) {
            snprintf(op->entity, sizeof op->entity, "%s", seg[2]);
            if (SEG(3, "assess")) SET("Assess emergency", "EMERGENCY_ASSESSED", 1, 1);
            else if (SEG(3, "complete")) SET("Complete rescue", "RESCUE_COMPLETED", 1, 1);
            else if (SEG(3, "severity")) SET("Change severity", "PRIORITY_UPDATED", 1, 1);
            else if (SEG(3, "reroute")) SET("Recalculate route", "ROUTE_RECALCULATED", 1, 1);
        }
    } else if (SEG(1, "roads") && n == 3 && IS("POST")) {
        if (SEG(2, "block")) SET("Block road", "ROAD_BLOCKED", 1, 1);
        else if (SEG(2, "reopen")) SET("Reopen road", "ROAD_REOPENED", 1, 1);
    } else if (SEG(1, "teams")) {
        if (n == 2 && IS("POST")) SET("Add rescue team", "TEAM_ADDED", 1, 1);
        else if (n == 3 && IS("PATCH")) SET("Update rescue team", "TEAM_UPDATED", 1, 1);
    } else if (SEG(1, "algorithms") && n == 3 && IS("POST")) {
        if (SEG(2, "dijkstra")) SET("Dijkstra shortest path", "ROUTE_CALCULATED", 1, 0);
        else if (SEG(2, "bfs")) SET("Breadth-first search", "BFS_COMPLETED", 1, 0);
        else if (SEG(2, "greedy")) SET("Greedy team evaluation", "GREEDY_EVALUATED", 1, 0);
    } else if (SEG(1, "structures") && n == 4 && IS("POST") && SEG(2, "heap")) {
        SET("Heap extract preview", "HEAP_PREVIEW", 0, 0);
    }
#undef SET
    return op->title != NULL;
}

/* Copies the "id" of the top-level "emergency" object of a response, if present. */
static void response_emergency_id(const char *json, char *out, size_t n) {
    const char *key = "\"emergency\":{\"id\":\"";
    const char *p = json ? strstr(json, key) : NULL;
    size_t i = 0;
    if (!p) return;
    p += strlen(key);
    while (p[i] && p[i] != '"' && i + 1 < n) { out[i] = p[i]; i++; }
    out[i] = '\0';
}

static const char *latest_sim_event(const Simulation *s) {
    if (s->event_count == 0) return "";
    return s->events[(s->event_start + s->event_count - 1) % MAX_EVENTS].text;
}

/* ------------------------------------------------------------------ */
/* Disaster Replay snapshots                                           */
/* ------------------------------------------------------------------ */

/*
 * Compact copy of the visual state, read from the real structures:
 *   teams [[id,name,location,available]], emergencies [[number,location,severity,status,description]],
 *   ops [[emergency,team,[path],distance,progress,arrived,route_blocked]], blocked [road codes],
 *   queue/heap [numbers in FIFO / heap-array order], completed (history length).
 */
/* Extraction order of the priority heap (highest priority first), produced by the real
 * heap_extract on a copy - the live heap is untouched. */
static void write_priority_order(StrBuf *sb, const Simulation *s, int as_codes) {
    MinHeap copy;
    HeapNode node;
    int first = 1;
    sb_append(sb, "[");
    if (heap_copy(&copy, &s->priority) == 0) {
        while (heap_extract(&copy, &node, NULL) == 0) {
            if (as_codes) { if (!first) sb_append(sb, ","); write_code(sb, node.emergency_id); }
            else sb_appendf(sb, "%s%d", first ? "" : ",", node.emergency_id);
            first = 0;
        }
        heap_free(&copy);
    }
    sb_append(sb, "]");
}

void api_write_replay_snapshot(StrBuf *sb, Simulation *s) {
    Emergency *all[MAX_EMERGENCIES];
    int pairs[MAX_VERTICES * 4][2], ids[MAX_EMERGENCIES];
    int n, i, first;
    sb_appendf(sb, "{\"tick\":%ld,\"status\":\"%s\",\"teams\":[", s->tick, sim_status_name(s->status));
    for (i = 0; i < s->teams.count; i++) {
        const RescueTeam *t = &s->teams.items[i];
        sb_appendf(sb, "%s[%d,", i ? "," : "", t->id);
        sb_json_str(sb, t->name);
        sb_appendf(sb, ",%d,%d]", t->location_id, t->available ? 1 : 0);
    }
    sb_append(sb, "],\"emergencies\":[");
    n = hashmap_collect(&s->emergencies, all, MAX_EMERGENCIES);
    for (i = 0; i < n; i++) {
        sb_appendf(sb, "%s[%d,%d,\"%s\",\"%s\",", i ? "," : "", all[i]->id, all[i]->location_id,
                   severity_name(all[i]->severity), status_name(all[i]->status));
        sb_json_str(sb, all[i]->description);
        sb_append(sb, "]");
    }
    sb_append(sb, "],\"ops\":[");
    for (i = 0; i < s->op_count; i++) {
        const Operation *op = &s->ops[i];
        sb_appendf(sb, "%s[%d,%d,", i ? "," : "", op->emergency_id, op->team_id);
        write_int_array(sb, op->path, op->path_len);
        sb_appendf(sb, ",%d,%.2f,%d,%d]", op->distance, op->progress, op->arrived ? 1 : 0, op->route_blocked ? 1 : 0);
    }
    sb_append(sb, "],\"blocked\":[");
    n = graph_roads_sorted(&s->graph, pairs, MAX_VERTICES * 4);
    for (i = 0, first = 1; i < n; i++) {
        Edge *e = graph_find_edge(&s->graph, pairs[i][0], pairs[i][1]);
        if (e && e->blocked) { sb_appendf(sb, "%s\"R%02d\"", first ? "" : ",", i + 1); first = 0; }
    }
    sb_append(sb, "],\"queue\":[");
    n = queue_to_array(&s->incoming, ids, MAX_EMERGENCIES);
    for (i = 0; i < n; i++) sb_appendf(sb, "%s%d", i ? "," : "", ids[i]);
    sb_append(sb, "],\"heap\":[");
    for (i = 0; i < s->priority.size; i++) sb_appendf(sb, "%s%d", i ? "," : "", s->priority.items[i].emergency_id);
    sb_append(sb, "],\"order\":");
    write_priority_order(sb, s, 0);
    sb_appendf(sb, ",\"completed\":%d}", s->history.size);
}

static void record_frame(Simulation *s, ReplayKind kind, const char *type, const char *source, const char *entity,
                         const char *text) {
    StrBuf snap;
    if (!replay_enabled()) return;
    sb_init(&snap);
    api_write_replay_snapshot(&snap, s);
    if (!snap.failed && snap.data) replay_add(s->tick, kind, type, source, entity, text, snap.data);
    sb_free(&snap);
}

/* Last operation result, kept for the terminal's short result screens (guarded by the sim lock). */
static char *g_last_resp = NULL;
static size_t g_last_cap = 0;
static char g_last_msg[200] = "";
static int g_last_ok = 0;

const char *api_last_response(void) { return g_last_resp ? g_last_resp : ""; }
const char *api_last_message(void) { return g_last_msg; }
int api_last_ok(void) { return g_last_ok; }
void api_clear_last(void) { g_last_ok = 0; g_last_msg[0] = '\0'; if (g_last_resp) g_last_resp[0] = '\0'; }

static void remember_result(const StrBuf *out, int ok, const char *message) {
    size_t n = out->data ? strlen(out->data) : 0;
    if (n + 1 > g_last_cap) {
        char *p = (char *)realloc(g_last_resp, n + 1);
        if (!p) { g_last_ok = ok; snprintf(g_last_msg, sizeof g_last_msg, "%s", message); return; }
        g_last_resp = p;
        g_last_cap = n + 1;
    }
    if (n) memcpy(g_last_resp, out->data, n);
    g_last_resp[n] = '\0';
    g_last_ok = ok;
    snprintf(g_last_msg, sizeof g_last_msg, "%s", message);
}

int api_execute(Simulation *s, const char *source, const char *method, const char *path,
                const char *query, const char *body, StrBuf *out) {
    OpInfo op;
    int status, ok, interesting, prev_event_id = s->next_event_id;
    char entity[48], message[200];
    const char *type;

    /* Frontend / HTTP requests run silently: the terminal shows only its own actions.
     * The request itself, its event, replay frame and persistence are unaffected. */
    int quiet = strcmp(source, SRC_TERMINAL) != 0, was_muted = log_muted();
    if (quiet) log_set_muted(1);

    interesting = classify(method, path, &op);
    if (interesting && op.log) log_begin(source, op.title);

    status = api_handle(s, method, path, query, body, out);
    ok = status < 400 && !out->failed;
    if (!interesting) { log_set_muted(was_muted); return status; }

    entity[0] = '\0';
    response_emergency_id(out->data, entity, sizeof entity);
    if (!entity[0]) snprintf(entity, sizeof entity, "%s", op.entity);
    if (ok && (strcmp(op.type, "ROAD_BLOCKED") == 0 || strcmp(op.type, "ROAD_REOPENED") == 0)) {
        int u, v;
        if (read_location_field(s, body, "from", &u) && read_location_field(s, body, "to", &v))
            graph_road_code(&s->graph, u, v, entity, sizeof entity);
    }
    if (!entity[0] && ok && (strcmp(op.type, "TEAM_ADDED") == 0 || strcmp(op.type, "TEAM_UPDATED") == 0))
        json_get_string(body, "name", entity, sizeof entity);

    message[0] = '\0';
    if (!ok) {
        if (!out->data || !json_get_string(out->data, "error", message, sizeof message))
            snprintf(message, sizeof message, "%s failed (HTTP %d)", op.title, status);
    } else if (op.mutating && s->next_event_id != prev_event_id) {
        snprintf(message, sizeof message, "%s", latest_sim_event(s));
    } else {
        snprintf(message, sizeof message, "%s%s%s", op.title, entity[0] ? ": " : "", entity);
    }

    if (op.log) {
        if (ok) {
            if (op.mutating && (strncmp(op.type, "SIMULATION_", 11) == 0)) {
                log_msg(LOG_SUCCESS, "SIMULATION", NULL, "%s", message);
                if (strcmp(op.type, "SIMULATION_RESET") == 0)
                    log_msg(LOG_INFO, "SIMULATION", NULL, "all structures freed and the seed scenario rebuilt: %d locations, "
                            "%d roads, %d teams, %d emergencies", s->graph.count, s->graph.edge_count, s->teams.count,
                            s->emergencies.size);
                log_state_saved(s, NULL);
            }
            log_msg(LOG_SUCCESS, "EVENT", entity[0] ? entity : NULL, "%s operation completed (%s)",
                    source, op.type);
        } else {
            log_msg(LOG_ERROR, "EVENT", entity[0] ? entity : NULL, "%s (HTTP %d) - nothing was changed", message, status);
        }
        log_end(source);
    }

    log_set_muted(was_muted);
    remember_result(out, ok, message);
    /* Disaster Replay: one recorded frame per successful state change, from either interface */
    if (ok && op.mutating && op.publish) record_frame(s, REPLAY_EVENT, op.type, source, entity, message);

    if (op.publish) {
        type = ok ? op.type : (strcmp(op.type, "TEAM_ASSIGNED") == 0 && status == 409 ? "DISPATCH_FAILED" : "OPERATION_FAILED");
        bus_publish(type, op.title, source, entity, ok, status, message, out->data);
    }
    return status;
}

/* Signature of all operations' progress, to record a movement frame only when a team moved. */
static double ops_signature(const Simulation *s) {
    double sig = s->op_count * 1000003.0;
    int i;
    for (i = 0; i < s->op_count; i++) sig += (i + 1) * (s->ops[i].progress * 7.0 + s->ops[i].arrived * 3.0 + s->ops[i].emergency_id);
    return sig;
}

void api_after_tick(Simulation *s, int prev_event_id) {
    static long last_tick = -1;
    static double last_sig = -1;
    int i, recorded = 0;
    if (replay_enabled() && s->tick != last_tick) {
        double sig = ops_signature(s);
        last_tick = s->tick;
        /* tick events (team en route / arrived) become timeline frames */
        for (i = 0; i < s->event_count; i++) {
            const SimEvent *ev = &s->events[(s->event_start + i) % MAX_EVENTS];
            const char *type;
            if (ev->id <= prev_event_id) continue;
            type = strstr(ev->text, "arrived") ? "TEAM_ARRIVED" : strstr(ev->text, "en route") ? "TEAM_EN_ROUTE"
                                                                                                 : "SIMULATION_PROGRESS";
            {
                char ent[16] = "";
                const char *em = strstr(ev->text, "EM-");
                int k = 0;
                if (em) { while (k < 15 && em[k] && (em[k] == 'E' || em[k] == 'M' || em[k] == '-' || isdigit((unsigned char)em[k]))) { ent[k] = em[k]; k++; } ent[k] = '\0'; }
                if (!em) {      /* "<team> arrived at <place>." -> the emergency of that team's operation */
                    int j;
                    for (j = 0; j < s->op_count; j++) {
                        RescueTeam *t = teams_find(&s->teams, s->ops[j].team_id);
                        if (t && s->ops[j].arrived && strncmp(ev->text, t->name, strlen(t->name)) == 0) {
                            snprintf(ent, sizeof ent, "EM-%d", s->ops[j].emergency_id);
                            break;
                        }
                    }
                }
                record_frame(s, REPLAY_EVENT, type, "SIMULATION", ent, ev->text);
            }
            recorded = 1;
        }
        /* otherwise one movement frame per tick in which a team moved */
        if (!recorded && sig != last_sig && s->op_count > 0) record_frame(s, REPLAY_TICK, "TEAM_MOVED", "SIMULATION", "", "");
        last_sig = sig;
    }
    if (s->next_event_id == prev_event_id) return;
    /* publish every simulation event produced by this tick (arrivals, en route) */
    for (i = 0; i < s->event_count; i++) {
        const SimEvent *ev = &s->events[(s->event_start + i) % MAX_EVENTS];
        if (ev->id <= prev_event_id) continue;
        /* background ticks are not printed: the terminal shows only its own actions */
        bus_publish("SIMULATION_PROGRESS", "Simulation tick", "SIMULATION", "", 1, 200, ev->text, NULL);
    }
}
