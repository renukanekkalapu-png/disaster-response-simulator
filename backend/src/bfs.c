/*
 * Breadth-first search over open roads using the linked-list Queue.
 * O(V + E) time, O(V) space.
 */
#include "algorithms.h"
#include "queue.h"

int bfs(const Graph *g, int source, BFSResult *r, Trace *t) {
    Queue q;
    int i;
    if (!g || !r || !graph_valid_vertex(g, source)) return -1;
    r->source = source;
    r->order_len = 0;
    for (i = 0; i < MAX_VERTICES; i++) {
        r->visited[i] = 0;
        r->level[i] = -1;
        r->parent[i] = -1;
    }
    queue_init(&q);
    r->visited[source] = 1;
    r->level[source] = 0;
    if (queue_enqueue(&q, source, NULL) != 0) return -1;
    trace_add(t, BFS_STEP_ENQUEUE, source, -1, 0, 0, 0);

    while (!queue_is_empty(&q)) {
        int u;
        Edge *e;
        queue_dequeue(&q, &u, NULL);
        r->order[r->order_len++] = u;
        trace_add(t, BFS_STEP_DEQUEUE, u, r->level[u], 0, 0, 0);
        for (e = g->v[u].head; e; e = e->next) {
            int v = e->to;
            if (e->blocked) {
                trace_add(t, BFS_STEP_SKIP_BLOCKED, u, v, 0, 0, 0);
                continue;
            }
            if (r->visited[v]) {
                trace_add(t, BFS_STEP_SKIP_VISITED, u, v, 0, 0, 0);
                continue;
            }
            r->visited[v] = 1;
            r->level[v] = r->level[u] + 1;
            r->parent[v] = u;
            if (queue_enqueue(&q, v, NULL) != 0) { queue_clear(&q); return -1; }
            trace_add(t, BFS_STEP_ENQUEUE, v, u, r->level[v], 0, 0);
        }
    }
    queue_clear(&q);
    return 0;
}
