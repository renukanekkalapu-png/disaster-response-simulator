/*
 * Dijkstra's shortest path, O(V^2 + E) array implementation.
 * Blocked roads are ignored. Stops early once the target is finalised.
 */
#include <string.h>
#include "algorithms.h"

int dijkstra(const Graph *g, int source, int target, DijkstraResult *r, Trace *t) {
    int i, iter, n;
    if (!g || !r || !graph_valid_vertex(g, source)) return -1;
    if (target != -1 && !graph_valid_vertex(g, target)) return -1;

    n = g->count;
    r->source = source;
    r->target = target;
    r->order_len = 0;
    r->path_len = 0;
    r->total = -1;
    r->reachable = 0;
    for (i = 0; i < MAX_VERTICES; i++) {
        r->dist[i] = DIST_INF;
        r->prev[i] = -1;
        r->visited[i] = 0;
    }
    r->dist[source] = 0;
    trace_add(t, DJ_STEP_INIT, source, target, 0, 0, 0);

    for (iter = 0; iter < n; iter++) {
        int u = -1;
        Edge *e;
        /* pick the unvisited vertex with the smallest tentative distance */
        for (i = 0; i < n; i++)
            if (!r->visited[i] && r->dist[i] != DIST_INF &&
                (u == -1 || r->dist[i] < r->dist[u])) u = i;
        if (u == -1) break;                     /* remaining vertices unreachable */

        r->visited[u] = 1;
        r->order[r->order_len++] = u;
        trace_add(t, DJ_STEP_VISIT, u, r->dist[u], 0, 0, 0);
        if (u == target) {
            trace_add(t, DJ_STEP_TARGET_REACHED, u, r->dist[u], 0, 0, 0);
            break;
        }

        for (e = g->v[u].head; e; e = e->next) {
            int v = e->to, cand;
            if (e->blocked) {
                trace_add(t, DJ_STEP_SKIP_BLOCKED, u, v, e->weight, 0, 0);
                continue;
            }
            if (r->visited[v]) {
                trace_add(t, DJ_STEP_SKIP_VISITED, u, v, 0, 0, 0);
                continue;
            }
            cand = r->dist[u] + e->weight;
            if (cand < r->dist[v]) {
                int old = r->dist[v] == DIST_INF ? -1 : r->dist[v];
                r->dist[v] = cand;
                r->prev[v] = u;
                trace_add(t, DJ_STEP_RELAX, u, v, e->weight, old, cand);
            } else {
                trace_add(t, DJ_STEP_NO_IMPROVE, u, v, e->weight, r->dist[v], cand);
            }
        }
    }

    if (target != -1) {
        if (r->dist[target] == DIST_INF) {
            trace_add(t, DJ_STEP_UNREACHABLE, target, 0, 0, 0, 0);
        } else {
            int rev[MAX_VERTICES], len = 0, cur;
            for (cur = target; cur != -1 && len < MAX_VERTICES; cur = r->prev[cur]) rev[len++] = cur;
            for (i = 0; i < len; i++) r->path[i] = rev[len - 1 - i];
            r->path_len = len;
            r->total = r->dist[target];
            r->reachable = 1;
        }
    }
    return 0;
}
