/*
 * algorithms.h - Dijkstra, BFS and Greedy nearest-team selection.
 */
#ifndef ALGORITHMS_H
#define ALGORITHMS_H

#include <limits.h>
#include "graph.h"
#include "resource.h"
#include "trace.h"

#define DIST_INF INT_MAX

/* ---------------- Dijkstra ---------------- */
enum {
    DJ_STEP_INIT = 1,       /* a=source, b=target (-1 = all)                      */
    DJ_STEP_VISIT,          /* a=u, b=dist[u]  (u extracted and marked visited)   */
    DJ_STEP_RELAX,          /* a=u, b=v, c=weight, d=old dist (-1=inf), e=new dist */
    DJ_STEP_NO_IMPROVE,     /* a=u, b=v, c=weight, d=current dist, e=candidate    */
    DJ_STEP_SKIP_BLOCKED,   /* a=u, b=v, c=weight                                 */
    DJ_STEP_SKIP_VISITED,   /* a=u, b=v                                           */
    DJ_STEP_TARGET_REACHED, /* a=target, b=distance                               */
    DJ_STEP_UNREACHABLE     /* a=target                                           */
};

typedef struct {
    int source, target;
    int dist[MAX_VERTICES];     /* DIST_INF if unreachable */
    int prev[MAX_VERTICES];     /* predecessor, -1 if none */
    int visited[MAX_VERTICES];
    int order[MAX_VERTICES];    /* order vertices were finalised */
    int order_len;
    int path[MAX_VERTICES];     /* source ... target */
    int path_len;
    int total;                  /* -1 if unreachable */
    int reachable;
} DijkstraResult;

int dijkstra(const Graph *g, int source, int target, DijkstraResult *r, Trace *t);

/* ---------------- BFS ---------------- */
enum {
    BFS_STEP_ENQUEUE = 1,   /* a=v, b=from (-1 for source), c=level */
    BFS_STEP_DEQUEUE,       /* a=u, b=level                         */
    BFS_STEP_SKIP_BLOCKED,  /* a=u, b=v                             */
    BFS_STEP_SKIP_VISITED   /* a=u, b=v                             */
};

typedef struct {
    int source;
    int order[MAX_VERTICES];
    int order_len;
    int visited[MAX_VERTICES];
    int level[MAX_VERTICES];
    int parent[MAX_VERTICES];
} BFSResult;

int bfs(const Graph *g, int source, BFSResult *r, Trace *t);

/* ---------------- Greedy ---------------- */
typedef struct {
    int team_id;
    int available;
    int reachable;
    int distance;               /* -1 if not evaluated / unreachable */
    int path[MAX_VERTICES];
    int path_len;
} GreedyCandidate;

typedef struct {
    int target;
    GreedyCandidate cand[MAX_TEAMS];
    int count;
    int selected;               /* index into cand, -1 if none */
    int tie_count;              /* candidates sharing the best distance */
} GreedyResult;

/* Returns 0 if a team was selected, 1 if no team can reach, -1 on bad input. */
int greedy_select_team(const Graph *g, const TeamRegistry *teams, int target, GreedyResult *r);

#endif
