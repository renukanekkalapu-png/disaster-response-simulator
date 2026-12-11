#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "simulation.h"

/* ------------------------------------------------------------------ */
/* Demonstration scenario: "Kestrel Valley flood"                      */
/* ------------------------------------------------------------------ */

static const struct { const char *name; double x, y; LocationKind kind; } SEED_LOCATIONS[] = {
    { "North Rescue Centre",     20, 12, LOC_RESCUE_CENTRE }, /* 0 */
    { "Harbour Rescue Centre",   82, 58, LOC_RESCUE_CENTRE }, /* 1 */
    { "Ridge Rescue Centre",     88, 14, LOC_RESCUE_CENTRE }, /* 2 */
    { "St. Elsa Hospital",       48, 30, LOC_HOSPITAL },      /* 3 */
    { "Riverside General",       30, 56, LOC_HOSPITAL },      /* 4 */
    { "Old Town",                36, 22, LOC_TOWN },          /* 5 */
    { "Millbrook",               62, 16, LOC_TOWN },          /* 6 */
    { "Kestrel Bridge",          55, 46, LOC_JUNCTION },      /* 7 */
    { "Ashford Farms",           10, 38, LOC_TOWN },          /* 8 */
    { "Lowmarsh",                68, 64, LOC_TOWN },          /* 9 */
    { "Cedar Heights",           74, 34, LOC_TOWN },          /* 10 */
    { "Fenwick Quarry",          14, 62, LOC_TOWN }           /* 11 */
};

static const int SEED_ROADS[][3] = {
    { 0, 5, 4 }, { 0, 8, 6 }, { 5, 3, 3 }, { 5, 6, 6 }, { 6, 2, 5 }, { 6, 3, 4 },
    { 2, 10, 5 }, { 3, 7, 4 }, { 3, 10, 6 }, { 7, 10, 5 }, { 7, 9, 5 }, { 7, 4, 6 },
    { 9, 1, 3 }, { 10, 1, 5 }, { 4, 11, 4 }, { 4, 8, 6 }, { 8, 11, 5 }, { 5, 8, 7 }
};

static const int SEED_BLOCKED[][2] = { { 7, 4 }, { 6, 2 } };

static const struct { const char *name; int loc; } SEED_TEAMS[] = {
    { "Alpha Unit", 4 }, { "Bravo Unit", 0 }, { "Coastal Unit", 1 },
    { "Delta Unit", 1 }, { "Ridge Unit", 2 }, { "Medic Unit", 3 }
};

static const struct { int loc; Severity sev; const char *desc; int people; EmergencyStatus st; } SEED_EMERGENCIES[] = {
    { 9,  SEV_CRITICAL, "Families stranded on rooftops after the levee breach", 14, ST_PRIORITISED },
    { 8,  SEV_HIGH,     "Barn collapse, two farm workers trapped", 2, ST_PRIORITISED },
    { 5,  SEV_MEDIUM,   "Flooded basement, elderly resident needs evacuation", 1, ST_PRIORITISED },
    { 11, SEV_CRITICAL, "Landslide cut off the quarry, workers isolated", 7, ST_PRIORITISED },
    { 10, SEV_LOW,      "Fallen power lines across a residential street", 0, ST_QUEUED },
    { 7,  SEV_HIGH,     "Vehicle swept against the bridge railing", 3, ST_QUEUED },
    { 6,  SEV_MEDIUM,   "Gas leak reported near the primary school", 25, ST_QUEUED },
    { 4,  SEV_LOW,      "Generator fuel resupply requested by hospital", 0, ST_COMPLETED }
};

#define COUNT(a) ((int)(sizeof(a) / sizeof((a)[0])))

/* ------------------------------------------------------------------ */

const char *sim_status_name(SimStatus st) {
    switch (st) {
    case SIM_RUNNING: return "running";
    case SIM_PAUSED: return "paused";
    default: return "idle";
    }
}

void sim_event(Simulation *s, EventLevel level, const char *fmt, ...) {
    SimEvent *ev;
    va_list ap;
    int slot;
    if (s->event_count < MAX_EVENTS) {
        slot = (s->event_start + s->event_count) % MAX_EVENTS;
        s->event_count++;
    } else {
        slot = s->event_start;
        s->event_start = (s->event_start + 1) % MAX_EVENTS;
    }
    ev = &s->events[slot];
    ev->id = ++s->next_event_id;
    ev->tick = s->tick;
    ev->level = level;
    va_start(ap, fmt);
    vsnprintf(ev->text, EVENT_LEN, fmt, ap);
    va_end(ap);
}

static int fail(Simulation *s, int code, const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(s->last_error, EVENT_LEN, fmt, ap);
    va_end(ap);
    return code;
}

static const char *loc_name(const Simulation *s, int id) {
    return graph_valid_vertex(&s->graph, id) ? s->graph.v[id].name : "Unknown";
}

void sim_route_string(const Simulation *s, const int *path, int len, char *out, int out_size) {
    int i, used = 0;
    if (out_size <= 0) return;
    out[0] = '\0';
    for (i = 0; i < len; i++) {
        int n = snprintf(out + used, (size_t)(out_size - used), "%s%s",
                         i ? " -> " : "", loc_name(s, path[i]));
        if (n < 0 || n >= out_size - used) { out[out_size - 1] = '\0'; return; }
        used += n;
    }
}

void sim_seed_graph(Graph *g) {
    int i;
    graph_free(g);
    graph_init(g);
    for (i = 0; i < COUNT(SEED_LOCATIONS); i++)
        graph_add_vertex(g, SEED_LOCATIONS[i].name, SEED_LOCATIONS[i].x,
                         SEED_LOCATIONS[i].y, SEED_LOCATIONS[i].kind);
    for (i = 0; i < COUNT(SEED_ROADS); i++)
        graph_add_edge(g, SEED_ROADS[i][0], SEED_ROADS[i][1], SEED_ROADS[i][2]);
    for (i = 0; i < COUNT(SEED_BLOCKED); i++)
        graph_set_blocked(g, SEED_BLOCKED[i][0], SEED_BLOCKED[i][1], 1);
}

static void clear_contents(Simulation *s) {
    graph_free(&s->graph);
    heap_free(&s->priority);
    queue_clear(&s->incoming);
    hashmap_free(&s->emergencies);
    history_free(&s->history);
}

static void base_init(Simulation *s) {
    graph_init(&s->graph);
    heap_init(&s->priority, 16);
    queue_init(&s->incoming);
    hashmap_init(&s->emergencies);
    history_init(&s->history);
    teams_init(&s->teams);
    s->op_count = 0;
    s->status = SIM_IDLE;
    s->tick = 0;
    s->next_emergency_id = 1001;
    s->next_seq = 1;
    s->event_count = 0;
    s->event_start = 0;
    s->last_error[0] = '\0';
}

void sim_seed(Simulation *s) {
    int i;
    sim_seed_graph(&s->graph);
    for (i = 0; i < COUNT(SEED_TEAMS); i++) teams_add(&s->teams, SEED_TEAMS[i].name, SEED_TEAMS[i].loc);

    for (i = 0; i < COUNT(SEED_EMERGENCIES); i++) {
        Emergency *e = emergency_create(s->next_emergency_id++, SEED_EMERGENCIES[i].loc,
                                        SEED_EMERGENCIES[i].sev, SEED_EMERGENCIES[i].desc,
                                        SEED_EMERGENCIES[i].people, s->next_seq++);
        if (!e) continue;
        if (hashmap_insert(&s->emergencies, e, NULL) != 0) { free(e); continue; }
        e->status = SEED_EMERGENCIES[i].st;
        if (e->status == ST_QUEUED) queue_enqueue(&s->incoming, e->id, NULL);
        else if (e->status == ST_PRIORITISED)
            heap_insert(&s->priority, e->id, severity_score(e->severity), e->seq, NULL);
        else if (e->status == ST_COMPLETED) {
            int path[] = { 0, 8, 4 };   /* North Rescue Centre -> Ashford Farms -> Riverside General */
            char route[ROUTE_LEN];
            sim_route_string(s, path, 3, route, ROUTE_LEN);
            history_insert_end(&s->history, e->code, "Alpha Unit", route, "Completed", NULL);
        }
    }
    sim_event(s, EV_INFO, "Scenario loaded: Kestrel Valley flood. Two roads blocked.");
}

int sim_init(Simulation *s, const char *state_path) {
    memset(s, 0, sizeof *s);
    base_init(s);
    if (state_path) {
        strncpy(s->state_path, state_path, PATH_MAX_LEN - 1);
        s->state_path[PATH_MAX_LEN - 1] = '\0';
    }
    if (s->state_path[0] && sim_load(s) == 0) {
        sim_event(s, EV_INFO, "Simulation state restored from disk.");
        return 0;
    }
    clear_contents(s);
    base_init(s);
    sim_seed(s);
    sim_save(s);
    return 0;
}

void sim_free(Simulation *s) {
    clear_contents(s);
}

int sim_reset(Simulation *s) {
    clear_contents(s);
    base_init(s);
    sim_seed(s);
    sim_event(s, EV_INFO, "Simulation reset to the original scenario.");
    sim_save(s);
    return SIM_OK;
}

/* ---------------- controls ---------------- */

int sim_start(Simulation *s) {
    if (s->status == SIM_RUNNING) return fail(s, SIM_ERR_CONFLICT, "Simulation is already running.");
    s->status = SIM_RUNNING;
    sim_event(s, EV_INFO, "Simulation started.");
    sim_save(s);
    return SIM_OK;
}

int sim_pause(Simulation *s) {
    if (s->status != SIM_RUNNING) return fail(s, SIM_ERR_CONFLICT, "Simulation is not running.");
    s->status = SIM_PAUSED;
    sim_event(s, EV_INFO, "Simulation paused.");
    sim_save(s);
    return SIM_OK;
}

int sim_resume(Simulation *s) {
    if (s->status == SIM_RUNNING) return fail(s, SIM_ERR_CONFLICT, "Simulation is already running.");
    s->status = SIM_RUNNING;
    sim_event(s, EV_INFO, "Simulation resumed.");
    sim_save(s);
    return SIM_OK;
}

/* ---------------- lookups ---------------- */

Emergency *sim_find_emergency(Simulation *s, int id) {
    char code[CODE_LEN];
    emergency_format_code(id, code, CODE_LEN);
    return hashmap_search(&s->emergencies, code, NULL);
}

Operation *sim_find_operation(Simulation *s, int emergency_id) {
    int i;
    for (i = 0; i < s->op_count; i++)
        if (s->ops[i].emergency_id == emergency_id) return &s->ops[i];
    return NULL;
}

Operation *sim_find_team_operation(Simulation *s, int team_id) {
    int i;
    for (i = 0; i < s->op_count; i++)
        if (s->ops[i].team_id == team_id) return &s->ops[i];
    return NULL;
}

static int edge_weight(const Simulation *s, int u, int v) {
    Edge *e = graph_find_edge(&s->graph, u, v);
    return e ? e->weight : 0;
}

int sim_operation_position(const Simulation *s, const Operation *op, double *x, double *y, int *last_vertex) {
    double travelled = 0;
    int i;
    if (op->path_len <= 0) return -1;
    for (i = 0; i + 1 < op->path_len; i++) {
        int a = op->path[i], b = op->path[i + 1];
        int w = edge_weight(s, a, b);
        if (op->progress < travelled + w) {
            double f = w > 0 ? (op->progress - travelled) / w : 0;
            if (x) *x = s->graph.v[a].x + (s->graph.v[b].x - s->graph.v[a].x) * f;
            if (y) *y = s->graph.v[a].y + (s->graph.v[b].y - s->graph.v[a].y) * f;
            if (last_vertex) *last_vertex = a;
            return 0;
        }
        travelled += w;
    }
    i = op->path[op->path_len - 1];
    if (x) *x = s->graph.v[i].x;
    if (y) *y = s->graph.v[i].y;
    if (last_vertex) *last_vertex = i;
    return 0;
}

/* ---------------- lifecycle ---------------- */

int sim_report(Simulation *s, int location_id, Severity sev, const char *desc, int people,
               Emergency **out, Trace *hash_trace, Trace *queue_trace) {
    Emergency *e;
    char clean[DESC_LEN];
    if (!graph_valid_vertex(&s->graph, location_id))
        return fail(s, SIM_ERR_INVALID, "Unknown location id %d.", location_id);
    if (!desc || strlen(desc) > DESC_LEN - 1)
        return fail(s, SIM_ERR_INVALID, "Description must be 1-%d characters.", DESC_LEN - 1);
    if (sanitize_text(clean, DESC_LEN, desc) == 0)
        return fail(s, SIM_ERR_INVALID, "Description is required.");
    if (people < 0 || people > 100000)
        return fail(s, SIM_ERR_INVALID, "People affected must be between 0 and 100000.");
    if (s->emergencies.size >= MAX_EMERGENCIES)
        return fail(s, SIM_ERR_FULL, "Emergency limit (%d) reached. Reset the simulation.", MAX_EMERGENCIES);

    e = emergency_create(s->next_emergency_id, location_id, sev, clean, people, s->next_seq);
    if (!e) return fail(s, SIM_ERR_MEMORY, "Out of memory.");
    if (hashmap_insert(&s->emergencies, e, hash_trace) != 0) {
        free(e);
        return fail(s, SIM_ERR_CONFLICT, "Could not register emergency.");
    }
    if (queue_enqueue(&s->incoming, e->id, queue_trace) != 0) {
        hashmap_delete(&s->emergencies, e->code);
        return fail(s, SIM_ERR_MEMORY, "Out of memory.");
    }
    s->next_emergency_id++;
    s->next_seq++;
    e->status = ST_QUEUED;
    sim_event(s, sev == SEV_CRITICAL ? EV_CRITICAL : EV_INFO, "%s reported at %s (%s).",
              e->code, loc_name(s, location_id), severity_name(sev));
    if (out) *out = e;
    sim_save(s);
    return SIM_OK;
}

int sim_assess(Simulation *s, const char *code, Emergency **out, Trace *queue_trace, Trace *heap_trace) {
    Emergency *e = hashmap_search(&s->emergencies, code, NULL);
    int front = -1;
    if (!e) return fail(s, SIM_ERR_NOT_FOUND, "Emergency %s not found.", code);
    if (e->status != ST_QUEUED)
        return fail(s, SIM_ERR_CONFLICT, "%s is not waiting in the incoming queue (status: %s).",
                    e->code, status_name(e->status));
    if (queue_peek(&s->incoming, &front) != 0 || front != e->id) {
        char fc[CODE_LEN];
        emergency_format_code(front, fc, CODE_LEN);
        return fail(s, SIM_ERR_CONFLICT, "FIFO order: %s is at the front and must be assessed first.", fc);
    }
    if (heap_insert(&s->priority, e->id, severity_score(e->severity), e->seq, heap_trace) != 0)
        return fail(s, SIM_ERR_MEMORY, "Could not insert into the priority heap.");
    queue_dequeue(&s->incoming, NULL, queue_trace);
    e->status = ST_PRIORITISED;
    sim_event(s, EV_INFO, "%s assessed and prioritised (score %d).", e->code, severity_score(e->severity));
    if (out) *out = e;
    sim_save(s);
    return SIM_OK;
}

int sim_dispatch_next(Simulation *s, GreedyResult *gr, Trace *heap_trace, int *op_index, Emergency **out) {
    HeapNode top;
    Emergency *e;
    Operation *op;
    RescueTeam *team;
    GreedyCandidate *c;

    if (heap_peek(&s->priority, &top) != 0)
        return fail(s, SIM_ERR_EMPTY, "No prioritised emergencies in the heap.");
    e = sim_find_emergency(s, top.emergency_id);
    if (!e) {
        heap_extract(&s->priority, NULL, NULL);     /* stale entry, discard */
        return fail(s, SIM_ERR_NOT_FOUND, "Heap entry referenced a missing emergency.");
    }
    if (out) *out = e;
    if (s->op_count >= MAX_OPS)
        return fail(s, SIM_ERR_FULL, "Too many active operations.");
    if (greedy_select_team(&s->graph, &s->teams, e->location_id, gr) != 0) {
        sim_event(s, EV_WARNING, "No available team can reach %s at %s.", e->code, loc_name(s, e->location_id));
        return fail(s, SIM_ERR_NO_TEAM, "No available rescue team can reach %s at %s. Free a team or reopen a road.",
                    e->code, loc_name(s, e->location_id));
    }
    heap_extract(&s->priority, &top, heap_trace);

    c = &gr->cand[gr->selected];
    team = teams_find(&s->teams, c->team_id);
    if (!team) return fail(s, SIM_ERR_NOT_FOUND, "Selected team vanished.");
    team->available = 0;

    op = &s->ops[s->op_count];
    memset(op, 0, sizeof *op);
    op->emergency_id = e->id;
    op->team_id = team->id;
    op->path_len = c->path_len;
    memcpy(op->path, c->path, (size_t)c->path_len * sizeof(int));
    op->distance = c->distance;
    op->progress = 0;
    op->arrived = c->distance == 0;
    if (op_index) *op_index = s->op_count;
    s->op_count++;

    e->status = ST_ASSIGNED;
    sim_event(s, EV_SUCCESS, "%s assigned to %s (%d km).", e->code, team->name, c->distance);
    sim_save(s);
    return SIM_OK;
}

void sim_tick(Simulation *s) {
    int i, changed = 0;
    if (s->status != SIM_RUNNING) return;
    s->tick++;
    for (i = 0; i < s->op_count; i++) {
        Operation *op = &s->ops[i];
        Emergency *e = sim_find_emergency(s, op->emergency_id);
        RescueTeam *team = teams_find(&s->teams, op->team_id);
        if (!e) continue;
        if (e->status == ST_ASSIGNED) {
            e->status = ST_IN_PROGRESS;
            sim_event(s, EV_INFO, "%s en route to %s.", team ? team->name : "Team", e->code);
            changed = 1;
        }
        if (!op->arrived && !op->route_blocked) {
            op->progress += TEAM_SPEED;
            changed = 1;
            if (op->progress >= op->distance) {
                op->progress = op->distance;
                op->arrived = 1;
                sim_event(s, EV_SUCCESS, "%s arrived at %s.", team ? team->name : "Team",
                          loc_name(s, e->location_id));
            }
        }
    }
    if (changed) sim_save(s);
}

int sim_complete(Simulation *s, const char *code, Trace *list_trace) {
    Emergency *e = hashmap_search(&s->emergencies, code, NULL);
    Operation *op;
    RescueTeam *team;
    char route[ROUTE_LEN];
    int idx;
    if (!e) return fail(s, SIM_ERR_NOT_FOUND, "Emergency %s not found.", code);
    if (e->status != ST_ASSIGNED && e->status != ST_IN_PROGRESS)
        return fail(s, SIM_ERR_CONFLICT, "%s has no active rescue (status: %s).", e->code, status_name(e->status));
    op = sim_find_operation(s, e->id);
    if (!op) return fail(s, SIM_ERR_CONFLICT, "%s has no active operation.", e->code);
    team = teams_find(&s->teams, op->team_id);
    sim_route_string(s, op->path, op->path_len, route, ROUTE_LEN);
    if (history_insert_end(&s->history, e->code, team ? team->name : "Unknown", route, "Completed", list_trace) != 0)
        return fail(s, SIM_ERR_MEMORY, "Could not record history.");
    e->status = ST_COMPLETED;
    if (team) {
        team->available = 1;
        team->location_id = e->location_id;
    }
    idx = (int)(op - s->ops);
    memmove(&s->ops[idx], &s->ops[idx + 1], (size_t)(s->op_count - idx - 1) * sizeof(Operation));
    s->op_count--;
    sim_event(s, EV_SUCCESS, "%s completed by %s. Team available again.", e->code, team ? team->name : "team");
    sim_save(s);
    return SIM_OK;
}

int sim_set_severity(Simulation *s, const char *code, Severity sev, Trace *heap_trace) {
    Emergency *e = hashmap_search(&s->emergencies, code, NULL);
    Emergency copy;
    if (!e) return fail(s, SIM_ERR_NOT_FOUND, "Emergency %s not found.", code);
    if (e->status == ST_COMPLETED) return fail(s, SIM_ERR_CONFLICT, "%s is already completed.", e->code);
    copy = *e;
    copy.severity = sev;
    hashmap_update(&s->emergencies, code, &copy);            /* hash table update */
    if (e->status == ST_PRIORITISED)
        heap_update_priority(&s->priority, e->id, severity_score(sev), heap_trace);
    sim_event(s, sev == SEV_CRITICAL ? EV_CRITICAL : EV_INFO, "%s severity changed to %s.", e->code, severity_name(sev));
    sim_save(s);
    return SIM_OK;
}

static int path_uses_edge_after(const Simulation *s, const Operation *op, int u, int v) {
    int last = op->path_len ? op->path[0] : -1, i, start = 0;
    sim_operation_position(s, op, NULL, NULL, &last);
    for (i = 0; i < op->path_len; i++) if (op->path[i] == last) { start = i; break; }
    for (i = start; i + 1 < op->path_len; i++) {
        int a = op->path[i], b = op->path[i + 1];
        if ((a == u && b == v) || (a == v && b == u)) return 1;
    }
    return 0;
}

int sim_set_road(Simulation *s, int u, int v, int blocked) {
    Edge *e = graph_find_edge(&s->graph, u, v);
    int i;
    if (!e) return fail(s, SIM_ERR_NOT_FOUND, "No road between locations %d and %d.", u, v);
    if (e->blocked == (blocked ? 1 : 0))
        return fail(s, SIM_ERR_CONFLICT, "Road %s - %s is already %s.", loc_name(s, u), loc_name(s, v),
                    blocked ? "blocked" : "open");
    graph_set_blocked(&s->graph, u, v, blocked);
    sim_event(s, blocked ? EV_WARNING : EV_SUCCESS, "Road %s - %s %s.", loc_name(s, u), loc_name(s, v),
              blocked ? "blocked" : "reopened");
    for (i = 0; i < s->op_count; i++) {
        Operation *op = &s->ops[i];
        if (blocked && !op->arrived && path_uses_edge_after(s, op, u, v)) {
            char code[CODE_LEN];
            emergency_format_code(op->emergency_id, code, CODE_LEN);
            op->route_blocked = 1;
            sim_event(s, EV_WARNING, "Route for %s is blocked. Recalculate the route.", code);
        }
    }
    sim_save(s);
    return SIM_OK;
}

int sim_reroute(Simulation *s, const char *code, DijkstraResult *dr) {
    Emergency *e = hashmap_search(&s->emergencies, code, NULL);
    Operation *op;
    int from;
    if (!e) return fail(s, SIM_ERR_NOT_FOUND, "Emergency %s not found.", code);
    op = sim_find_operation(s, e->id);
    if (!op) return fail(s, SIM_ERR_CONFLICT, "%s has no active operation to reroute.", e->code);
    sim_operation_position(s, op, NULL, NULL, &from);
    if (dijkstra(&s->graph, from, e->location_id, dr, NULL) != 0)
        return fail(s, SIM_ERR_INVALID, "Route calculation failed.");
    if (!dr->reachable)
        return fail(s, SIM_ERR_NO_TEAM, "%s is unreachable from %s with the current road closures.",
                    e->code, loc_name(s, from));
    op->path_len = dr->path_len;
    memcpy(op->path, dr->path, (size_t)dr->path_len * sizeof(int));
    op->distance = dr->total;
    op->progress = 0;
    op->arrived = dr->total == 0;
    op->route_blocked = 0;
    sim_event(s, EV_INFO, "Route for %s recalculated from %s (%d km).", e->code, loc_name(s, from), dr->total);
    sim_save(s);
    return SIM_OK;
}

int sim_add_team(Simulation *s, const char *name, int location_id, int *id_out) {
    int id;
    char clean[NAME_LEN];
    if (!graph_valid_vertex(&s->graph, location_id))
        return fail(s, SIM_ERR_INVALID, "Unknown location id %d.", location_id);
    if (!name || strlen(name) > TEAM_NAME_MAX || sanitize_text(clean, NAME_LEN, name) == 0)
        return fail(s, SIM_ERR_INVALID, "Team name must be 1-%d characters.", TEAM_NAME_MAX);
    if (teams_find_by_name(&s->teams, clean))
        return fail(s, SIM_ERR_CONFLICT, "A team named \"%s\" already exists.", clean);
    id = teams_add(&s->teams, clean, location_id);
    if (id < 0) return fail(s, SIM_ERR_FULL, "Team limit (%d) reached.", MAX_TEAMS);
    if (id_out) *id_out = id;
    sim_event(s, EV_INFO, "%s added at %s.", clean, loc_name(s, location_id));
    sim_save(s);
    return SIM_OK;
}

int sim_update_team(Simulation *s, int id, int has_loc, int loc, int has_avail, int avail) {
    RescueTeam *t = teams_find(&s->teams, id);
    if (!t) return fail(s, SIM_ERR_NOT_FOUND, "Team %d not found.", id);
    if (!has_loc && !has_avail) return fail(s, SIM_ERR_INVALID, "Nothing to update.");
    if (sim_find_team_operation(s, id))
        return fail(s, SIM_ERR_CONFLICT, "%s is on an active operation. Complete it first.", t->name);
    if (has_loc && !graph_valid_vertex(&s->graph, loc))
        return fail(s, SIM_ERR_INVALID, "Unknown location id %d.", loc);
    if (has_loc) t->location_id = loc;
    if (has_avail) t->available = avail ? 1 : 0;
    sim_event(s, EV_INFO, "%s updated: %s, %s.", t->name, loc_name(s, t->location_id),
              t->available ? "Available" : "Unavailable");
    sim_save(s);
    return SIM_OK;
}

/* Simple deterministic demonstration events. */
int sim_demo_event(Simulation *s, Emergency **out, Trace *hash_trace, Trace *queue_trace) {
    static const struct { int loc; Severity sev; const char *desc; int people; } DEMO[] = {
        { 9, SEV_HIGH, "Rising water entering ground-floor homes", 9 },
        { 3, SEV_MEDIUM, "Hospital access road partially flooded", 0 },
        { 11, SEV_CRITICAL, "Second slope failure, vehicle trapped", 2 },
        { 5, SEV_LOW, "Debris blocking a side street", 0 },
        { 10, SEV_HIGH, "Roof collapse at community hall", 6 },
        { 8, SEV_MEDIUM, "Livestock and handlers stranded in fields", 3 }
    };
    int k = (int)(s->next_seq % COUNT(DEMO));
    return sim_report(s, DEMO[k].loc, DEMO[k].sev, DEMO[k].desc, DEMO[k].people, out, hash_trace, queue_trace);
}
