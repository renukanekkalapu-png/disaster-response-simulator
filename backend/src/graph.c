#include <stdlib.h>
#include <string.h>
#include "graph.h"

void graph_init(Graph *g) {
    memset(g, 0, sizeof *g);
}

void graph_free(Graph *g) {
    int i;
    for (i = 0; i < g->count; i++) {
        Edge *e = g->v[i].head;
        while (e) {
            Edge *n = e->next;
            free(e);
            e = n;
        }
        g->v[i].head = NULL;
        g->v[i].degree = 0;
    }
    g->count = 0;
    g->edge_count = 0;
}

int graph_valid_vertex(const Graph *g, int id) {
    return g && id >= 0 && id < g->count;
}

int graph_search_vertex(const Graph *g, const char *name) {
    int i;
    if (!g || !name) return -1;
    for (i = 0; i < g->count; i++)
        if (strcmp(g->v[i].name, name) == 0) return i;
    return -1;
}

int graph_add_vertex(Graph *g, const char *name, double x, double y, LocationKind kind) {
    Vertex *v;
    if (!g || !name || !*name || g->count >= MAX_VERTICES) return -1;
    if (strlen(name) >= NAME_LEN) return -1;
    if (graph_search_vertex(g, name) >= 0) return -1;
    v = &g->v[g->count];
    v->id = g->count;
    strcpy(v->name, name);
    v->x = x;
    v->y = y;
    v->kind = kind;
    v->head = NULL;
    v->degree = 0;
    return g->count++;
}

Edge *graph_find_edge(const Graph *g, int u, int v) {
    Edge *e;
    if (!graph_valid_vertex(g, u) || !graph_valid_vertex(g, v)) return NULL;
    for (e = g->v[u].head; e; e = e->next)
        if (e->to == v) return e;
    return NULL;
}

static Edge *edge_new(int to, int weight) {
    Edge *e = (Edge *)malloc(sizeof *e);
    if (!e) return NULL;
    e->to = to;
    e->weight = weight;
    e->blocked = 0;
    e->next = NULL;
    return e;
}

/* Append at the tail so the adjacency list keeps insertion order. */
static void append_edge(Vertex *vx, Edge *e) {
    Edge **pp = &vx->head;
    while (*pp) pp = &(*pp)->next;
    *pp = e;
    vx->degree++;
}

int graph_add_edge(Graph *g, int u, int v, int weight) {
    Edge *a, *b;
    if (!graph_valid_vertex(g, u) || !graph_valid_vertex(g, v)) return -1;
    if (u == v || weight <= 0) return -1;
    if (graph_find_edge(g, u, v)) return -1;          /* no parallel roads */
    a = edge_new(v, weight);
    b = edge_new(u, weight);
    if (!a || !b) { free(a); free(b); return -1; }
    append_edge(&g->v[u], a);
    append_edge(&g->v[v], b);
    g->edge_count++;
    return 0;
}

static void remove_directed(Vertex *vx, int to) {
    Edge **pp = &vx->head;
    while (*pp) {
        if ((*pp)->to == to) {
            Edge *dead = *pp;
            *pp = dead->next;
            free(dead);
            vx->degree--;
            return;
        }
        pp = &(*pp)->next;
    }
}

int graph_remove_edge(Graph *g, int u, int v) {
    if (!graph_find_edge(g, u, v)) return -1;
    remove_directed(&g->v[u], v);
    remove_directed(&g->v[v], u);
    g->edge_count--;
    return 0;
}

int graph_set_blocked(Graph *g, int u, int v, int blocked) {
    Edge *a = graph_find_edge(g, u, v);
    Edge *b = graph_find_edge(g, v, u);
    if (!a || !b) return -1;
    a->blocked = b->blocked = blocked ? 1 : 0;
    return 0;
}

int graph_get_neighbours(const Graph *g, int u, int *out, int max, int include_blocked) {
    Edge *e;
    int n = 0;
    if (!graph_valid_vertex(g, u) || !out) return 0;
    for (e = g->v[u].head; e && n < max; e = e->next)
        if (include_blocked || !e->blocked) out[n++] = e->to;
    return n;
}

void graph_display(const Graph *g, FILE *f) {
    int i;
    Edge *e;
    for (i = 0; i < g->count; i++) {
        fprintf(f, "[%2d] %-28s ->", i, g->v[i].name);
        for (e = g->v[i].head; e; e = e->next)
            fprintf(f, " %d(%d%s)", e->to, e->weight, e->blocked ? ",X" : "");
        fprintf(f, "\n");
    }
}

const char *location_kind_name(LocationKind k) {
    switch (k) {
    case LOC_RESCUE_CENTRE: return "rescue_centre";
    case LOC_HOSPITAL: return "hospital";
    case LOC_JUNCTION: return "junction";
    default: return "town";
    }
}

/* ---------------- Road codes ---------------- */

int graph_roads_sorted(const Graph *g, int pairs[][2], int max) {
    int i, n = 0, a;
    Edge *e;
    for (i = 0; i < g->count; i++)
        for (e = g->v[i].head; e; e = e->next) {
            if (i >= e->to || n >= max) continue;
            /* insertion sort on (i, to): at most a few dozen roads */
            for (a = n; a > 0; a--) {
                if (pairs[a - 1][0] < i || (pairs[a - 1][0] == i && pairs[a - 1][1] < e->to)) break;
                pairs[a][0] = pairs[a - 1][0];
                pairs[a][1] = pairs[a - 1][1];
            }
            pairs[a][0] = i;
            pairs[a][1] = e->to;
            n++;
        }
    return n;
}

int graph_road_code(const Graph *g, int u, int v, char *out, int out_size) {
    int pairs[MAX_VERTICES * 4][2];
    int n, i, lo = u < v ? u : v, hi = u < v ? v : u;
    n = graph_roads_sorted(g, pairs, MAX_VERTICES * 4);
    for (i = 0; i < n; i++)
        if (pairs[i][0] == lo && pairs[i][1] == hi) {
            snprintf(out, (size_t)out_size, "R%02d", i + 1);
            return 0;
        }
    if (out_size > 0) out[0] = '\0';
    return -1;
}

int graph_road_by_code(const Graph *g, const char *code, int *u, int *v) {
    int pairs[MAX_VERTICES * 4][2];
    int n, idx;
    char *end;
    if (!code || (code[0] != 'R' && code[0] != 'r')) return -1;
    idx = (int)strtol(code + 1, &end, 10);
    if (end == code + 1 || *end) return -1;
    n = graph_roads_sorted(g, pairs, MAX_VERTICES * 4);
    if (idx < 1 || idx > n) return -1;
    *u = pairs[idx - 1][0];
    *v = pairs[idx - 1][1];
    return 0;
}
