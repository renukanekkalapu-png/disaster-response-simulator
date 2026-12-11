/*
 * persistence.c - Line-based text persistence of the simulation state.
 *
 *   DRS-STATE|1
 *   META|status|tick|next_emergency_id|next_seq
 *   ROAD|u|v|blocked
 *   TEAM|id|name|location|available
 *   EM|id|location|severity|status|people|seq|description
 *   QUEUE|emergency_id                 (front to rear)
 *   HEAP|emergency_id                  (array order; re-inserting keeps the layout)
 *   OP|em|team|distance|progress|arrived|route_blocked|v0,v1,...
 *   HIST|code|team|route|status       (head to tail)
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include "simulation.h"

#define LINE_MAX_LEN 1024
#define MAX_FIELDS 10

static int save_impl(const Simulation *s) {
    char tmp[PATH_MAX_LEN + 8];
    FILE *f;
    int i, n, ids[MAX_EMERGENCIES];
    Emergency *all[MAX_EMERGENCIES];
    HistoryNode *h;

    if (!s->state_path[0]) return 0;
    snprintf(tmp, sizeof tmp, "%s.tmp", s->state_path);
    f = fopen(tmp, "w");
    if (!f) return -1;

    fprintf(f, "DRS-STATE|1\n");
    fprintf(f, "META|%d|%ld|%d|%ld\n", (int)s->status, s->tick, s->next_emergency_id, s->next_seq);
    for (i = 0; i < s->graph.count; i++) {
        Edge *e;
        for (e = s->graph.v[i].head; e; e = e->next)
            if (i < e->to) fprintf(f, "ROAD|%d|%d|%d\n", i, e->to, e->blocked);
    }
    for (i = 0; i < s->teams.count; i++) {
        const RescueTeam *t = &s->teams.items[i];
        fprintf(f, "TEAM|%d|%s|%d|%d\n", t->id, t->name, t->location_id, t->available);
    }
    n = hashmap_collect(&s->emergencies, all, MAX_EMERGENCIES);
    for (i = 0; i < n; i++) {
        const Emergency *e = all[i];
        fprintf(f, "EM|%d|%d|%d|%d|%d|%ld|%s\n", e->id, e->location_id, (int)e->severity,
                (int)e->status, e->people, e->seq, e->description);
    }
    n = queue_to_array(&s->incoming, ids, MAX_EMERGENCIES);
    for (i = 0; i < n; i++) fprintf(f, "QUEUE|%d\n", ids[i]);
    for (i = 0; i < s->priority.size; i++) fprintf(f, "HEAP|%d\n", s->priority.items[i].emergency_id);
    for (i = 0; i < s->op_count; i++) {
        const Operation *op = &s->ops[i];
        int k;
        fprintf(f, "OP|%d|%d|%d|%.3f|%d|%d|", op->emergency_id, op->team_id, op->distance,
                op->progress, op->arrived, op->route_blocked);
        for (k = 0; k < op->path_len; k++) fprintf(f, "%s%d", k ? "," : "", op->path[k]);
        fprintf(f, "\n");
    }
    for (h = s->history.head; h; h = h->next)
        fprintf(f, "HIST|%s|%s|%s|%s\n", h->emergency_code, h->team_name, h->route, h->status);

    if (fclose(f) != 0) { remove(tmp); return -1; }
    remove(s->state_path);              /* rename() does not overwrite on Windows */
    if (rename(tmp, s->state_path) != 0) { remove(tmp); return -1; }
    return 0;
}

static int g_last_save = 1;    /* 1 = not attempted, 0 = ok, -1 = failed */

int sim_save(const Simulation *s) {
    g_last_save = save_impl(s);
    return g_last_save;
}

int sim_last_save_status(void) { return g_last_save; }

static int split(char *line, char **fields, int max) {
    int n = 0;
    char *p = line;
    fields[n++] = p;
    while (*p && n < max) {
        if (*p == '|') { *p = '\0'; fields[n++] = p + 1; }
        p++;
    }
    return n;
}

static int to_int(const char *s, int *out) {
    char *end;
    long v;
    errno = 0;
    v = strtol(s, &end, 10);
    if (errno || end == s || *end) return 0;
    *out = (int)v;
    return 1;
}

static int to_long(const char *s, long *out) {
    char *end;
    long v;
    errno = 0;
    v = strtol(s, &end, 10);
    if (errno || end == s || *end) return 0;
    *out = v;
    return 1;
}

static int load_line(Simulation *s, char **fl, int nf) {
    const char *tag = fl[0];
    if (strcmp(tag, "META") == 0 && nf == 5) {
        int st;
        if (!to_int(fl[1], &st) || !to_long(fl[2], &s->tick) ||
            !to_int(fl[3], &s->next_emergency_id) || !to_long(fl[4], &s->next_seq)) return -1;
        s->status = (st == SIM_RUNNING) ? SIM_PAUSED : (SimStatus)st;  /* never auto-run after restart */
        if (st < 0 || st > SIM_PAUSED) s->status = SIM_IDLE;
        return 0;
    }
    if (strcmp(tag, "ROAD") == 0 && nf == 4) {
        int u, v, b;
        if (!to_int(fl[1], &u) || !to_int(fl[2], &v) || !to_int(fl[3], &b)) return -1;
        return graph_set_blocked(&s->graph, u, v, b);
    }
    if (strcmp(tag, "TEAM") == 0 && nf == 5) {
        RescueTeam *t;
        int id, loc, av;
        if (!to_int(fl[1], &id) || !to_int(fl[3], &loc) || !to_int(fl[4], &av)) return -1;
        if (!graph_valid_vertex(&s->graph, loc) || s->teams.count >= MAX_TEAMS) return -1;
        if (strlen(fl[2]) == 0 || strlen(fl[2]) >= NAME_LEN || teams_find(&s->teams, id)) return -1;
        t = &s->teams.items[s->teams.count++];
        t->id = id;
        strcpy(t->name, fl[2]);
        t->location_id = loc;
        t->available = av ? 1 : 0;
        if (id >= s->teams.next_id) s->teams.next_id = id + 1;
        return 0;
    }
    if (strcmp(tag, "EM") == 0 && nf == 8) {
        int id, loc, sev, st, people;
        long seq;
        Emergency *e;
        if (!to_int(fl[1], &id) || !to_int(fl[2], &loc) || !to_int(fl[3], &sev) || !to_int(fl[4], &st) ||
            !to_int(fl[5], &people) || !to_long(fl[6], &seq)) return -1;
        if (!graph_valid_vertex(&s->graph, loc) || sev < SEV_LOW || sev > SEV_CRITICAL ||
            st < ST_REPORTED || st > ST_COMPLETED) return -1;
        e = emergency_create(id, loc, (Severity)sev, fl[7], people, seq);
        if (!e) return -1;
        e->status = (EmergencyStatus)st;
        if (hashmap_insert(&s->emergencies, e, NULL) != 0) { free(e); return -1; }
        return 0;
    }
    if (strcmp(tag, "QUEUE") == 0 && nf == 2) {
        int id;
        if (!to_int(fl[1], &id) || !sim_find_emergency(s, id)) return -1;
        return queue_enqueue(&s->incoming, id, NULL);
    }
    if (strcmp(tag, "HEAP") == 0 && nf == 2) {
        int id;
        Emergency *e;
        if (!to_int(fl[1], &id) || !(e = sim_find_emergency(s, id))) return -1;
        return heap_insert(&s->priority, id, severity_score(e->severity), e->seq, NULL);
    }
    if (strcmp(tag, "OP") == 0 && nf == 8) {
        Operation *op;
        char *p, *tok;
        if (s->op_count >= MAX_OPS) return -1;
        op = &s->ops[s->op_count];
        memset(op, 0, sizeof *op);
        if (!to_int(fl[1], &op->emergency_id) || !to_int(fl[2], &op->team_id) ||
            !to_int(fl[3], &op->distance) || !to_int(fl[5], &op->arrived) || !to_int(fl[6], &op->route_blocked))
            return -1;
        op->progress = strtod(fl[4], NULL);
        if (!sim_find_emergency(s, op->emergency_id) || !teams_find(&s->teams, op->team_id)) return -1;
        for (p = fl[7]; (tok = strtok(p, ",")) != NULL; p = NULL) {
            int v;
            if (!to_int(tok, &v) || !graph_valid_vertex(&s->graph, v) || op->path_len >= MAX_VERTICES) return -1;
            op->path[op->path_len++] = v;
        }
        if (op->path_len == 0) return -1;
        s->op_count++;
        return 0;
    }
    if (strcmp(tag, "HIST") == 0 && nf == 5)
        return history_insert_end(&s->history, fl[1], fl[2], fl[3], fl[4], NULL);
    return -1;
}

int sim_load(Simulation *s) {
    FILE *f;
    char line[LINE_MAX_LEN];
    int ok = 1, first = 1;
    if (!s->state_path[0]) return -1;
    f = fopen(s->state_path, "r");
    if (!f) return -1;
    sim_seed_graph(&s->graph);          /* locations and roads are fixed by the scenario */
    while (fgets(line, sizeof line, f)) {
        char *fields[MAX_FIELDS];
        size_t len = strlen(line);
        int nf;
        while (len && (line[len - 1] == '\n' || line[len - 1] == '\r')) line[--len] = '\0';
        if (!len) continue;
        if (first) {
            first = 0;
            if (strcmp(line, "DRS-STATE|1") != 0) { ok = 0; break; }
            continue;
        }
        nf = split(line, fields, MAX_FIELDS);
        if (load_line(s, fields, nf) != 0) { ok = 0; break; }
    }
    fclose(f);
    if (first || !ok) return -1;
    return 0;
}
