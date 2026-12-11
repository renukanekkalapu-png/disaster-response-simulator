/*
 * Greedy nearest-available-team selection.
 * For every available team run Dijkstra to the emergency and keep the
 * smallest distance; ties are broken by team name (alphabetical).
 * O(T * (V^2 + E)) time. A local heuristic, not a global optimum.
 */
#include <string.h>
#include "algorithms.h"

int greedy_select_team(const Graph *g, const TeamRegistry *teams, int target, GreedyResult *r) {
    int i;
    if (!g || !teams || !r || !graph_valid_vertex(g, target)) return -1;
    r->target = target;
    r->count = 0;
    r->selected = -1;
    r->tie_count = 0;

    for (i = 0; i < teams->count; i++) {
        const RescueTeam *team = &teams->items[i];
        GreedyCandidate *c = &r->cand[r->count++];
        DijkstraResult d;
        c->team_id = team->id;
        c->available = team->available;
        c->reachable = 0;
        c->distance = -1;
        c->path_len = 0;
        if (!team->available || !graph_valid_vertex(g, team->location_id)) continue;
        if (dijkstra(g, team->location_id, target, &d, NULL) != 0 || !d.reachable) continue;
        c->reachable = 1;
        c->distance = d.total;
        c->path_len = d.path_len;
        memcpy(c->path, d.path, (size_t)d.path_len * sizeof(int));

        if (r->selected == -1) {
            r->selected = r->count - 1;
        } else {
            const GreedyCandidate *best = &r->cand[r->selected];
            const RescueTeam *bt = teams_find_const(teams, best->team_id);
            if (c->distance < best->distance ||
                (c->distance == best->distance && bt && strcmp(team->name, bt->name) < 0))
                r->selected = r->count - 1;
        }
    }

    if (r->selected < 0) return 1;
    for (i = 0; i < r->count; i++)
        if (r->cand[i].reachable && r->cand[i].distance == r->cand[r->selected].distance)
            r->tie_count++;
    return 0;
}
