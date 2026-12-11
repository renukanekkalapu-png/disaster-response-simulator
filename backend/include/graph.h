/*
 * graph.h - Undirected weighted graph stored as an adjacency list.
 *
 * Vertices = locations, edges = roads, weight = distance (km).
 * Every undirected road is stored twice (u->v and v->u); both copies
 * share the blocked flag, which BFS and Dijkstra respect.
 */
#ifndef GRAPH_H
#define GRAPH_H

#include <stdio.h>

#define MAX_VERTICES 64
#define NAME_LEN 48

typedef enum {
    LOC_TOWN = 0,
    LOC_RESCUE_CENTRE,
    LOC_HOSPITAL,
    LOC_JUNCTION
} LocationKind;

typedef struct Edge {
    int to;
    int weight;
    int blocked;            /* 1 = road blocked */
    struct Edge *next;
} Edge;

typedef struct {
    int id;
    char name[NAME_LEN];
    double x, y;            /* stable map coordinates */
    LocationKind kind;
    Edge *head;             /* adjacency list */
    int degree;
} Vertex;

typedef struct {
    Vertex v[MAX_VERTICES];
    int count;
    int edge_count;         /* undirected roads */
} Graph;

void graph_init(Graph *g);
void graph_free(Graph *g);
int  graph_valid_vertex(const Graph *g, int id);
int  graph_add_vertex(Graph *g, const char *name, double x, double y, LocationKind kind);
int  graph_add_edge(Graph *g, int u, int v, int weight);
int  graph_remove_edge(Graph *g, int u, int v);
int  graph_search_vertex(const Graph *g, const char *name);
Edge *graph_find_edge(const Graph *g, int u, int v);
int  graph_set_blocked(Graph *g, int u, int v, int blocked);
int  graph_get_neighbours(const Graph *g, int u, int *out, int max, int include_blocked);
void graph_display(const Graph *g, FILE *f);

/*
 * Road codes: every undirected road gets a stable code R01, R02, ... by
 * sorting roads on (lower endpoint, higher endpoint). Shared by the API,
 * the CLI and the frontend so all interfaces name roads identically.
 */
#define ROAD_CODE_LEN 8
int  graph_roads_sorted(const Graph *g, int pairs[][2], int max);
int  graph_road_code(const Graph *g, int u, int v, char *out, int out_size);   /* 0 ok, -1 no road */
int  graph_road_by_code(const Graph *g, const char *code, int *u, int *v);     /* 0 ok, -1 unknown */
const char *location_kind_name(LocationKind k);

#endif
