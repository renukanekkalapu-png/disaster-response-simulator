/*
 * simulation.h - Integrates all data structures and algorithms into the
 * emergency lifecycle:
 *
 *   report  -> Hash Table insert + FIFO Queue enqueue        (Queued)
 *   assess  -> Queue dequeue (front only) + Min Heap insert  (Prioritised)
 *   dispatch-> Heap peek + Greedy team + Dijkstra + extract  (Assigned)
 *   tick    -> team travels along the route                  (In Progress)
 *   complete-> Linked List insert, team available again      (Completed)
 */
#ifndef SIMULATION_H
#define SIMULATION_H

#include "graph.h"
#include "min_heap.h"
#include "queue.h"
#include "hashmap.h"
#include "linked_list.h"
#include "emergency.h"
#include "resource.h"
#include "algorithms.h"
#include "trace.h"

#define MAX_OPS 32
#define MAX_EMERGENCIES 500
#define MAX_EVENTS 40
#define EVENT_LEN 160
#define TEAM_SPEED 1.0          /* km per simulation tick */
#define PATH_MAX_LEN 260

typedef enum { SIM_IDLE = 0, SIM_RUNNING, SIM_PAUSED } SimStatus;

typedef enum {
    SIM_OK = 0,
    SIM_ERR_INVALID,
    SIM_ERR_NOT_FOUND,
    SIM_ERR_CONFLICT,
    SIM_ERR_EMPTY,
    SIM_ERR_NO_TEAM,
    SIM_ERR_FULL,
    SIM_ERR_MEMORY
} SimError;

typedef enum { EV_INFO = 0, EV_SUCCESS, EV_WARNING, EV_CRITICAL } EventLevel;

typedef struct {
    int emergency_id;
    int team_id;
    int path[MAX_VERTICES];
    int path_len;
    int distance;
    double progress;            /* km travelled along path */
    int arrived;
    int route_blocked;          /* a road on the remaining route was blocked */
} Operation;

typedef struct {
    int id;
    long tick;
    EventLevel level;
    char text[EVENT_LEN];
} SimEvent;

typedef struct {
    Graph graph;                /* DS 1 */
    MinHeap priority;           /* DS 2 */
    Queue incoming;             /* DS 3 */
    HashMap emergencies;        /* DS 4 */
    HistoryList history;        /* DS 5 */
    TeamRegistry teams;

    Operation ops[MAX_OPS];
    int op_count;

    SimStatus status;
    long tick;
    int next_emergency_id;
    long next_seq;

    SimEvent events[MAX_EVENTS];   /* ring buffer */
    int event_count;
    int event_start;
    int next_event_id;

    char state_path[PATH_MAX_LEN];
    char last_error[EVENT_LEN];
} Simulation;

int  sim_init(Simulation *s, const char *state_path);
void sim_free(Simulation *s);
int  sim_reset(Simulation *s);
void sim_seed(Simulation *s);
void sim_seed_graph(Graph *g);

int  sim_start(Simulation *s);
int  sim_pause(Simulation *s);
int  sim_resume(Simulation *s);
void sim_tick(Simulation *s);

int  sim_report(Simulation *s, int location_id, Severity sev, const char *desc, int people,
                Emergency **out, Trace *hash_trace, Trace *queue_trace);
int  sim_assess(Simulation *s, const char *code, Emergency **out, Trace *queue_trace, Trace *heap_trace);
int  sim_dispatch_next(Simulation *s, GreedyResult *gr, Trace *heap_trace, int *op_index, Emergency **out);
int  sim_complete(Simulation *s, const char *code, Trace *list_trace);
int  sim_set_severity(Simulation *s, const char *code, Severity sev, Trace *heap_trace);
int  sim_reroute(Simulation *s, const char *code, DijkstraResult *dr);
int  sim_set_road(Simulation *s, int u, int v, int blocked);
int  sim_add_team(Simulation *s, const char *name, int location_id, int *id_out);
int  sim_update_team(Simulation *s, int id, int has_loc, int loc, int has_avail, int avail);
int  sim_demo_event(Simulation *s, Emergency **out, Trace *hash_trace, Trace *queue_trace);

Emergency *sim_find_emergency(Simulation *s, int id);
Operation *sim_find_operation(Simulation *s, int emergency_id);
Operation *sim_find_team_operation(Simulation *s, int team_id);
int  sim_operation_position(const Simulation *s, const Operation *op, double *x, double *y, int *last_vertex);
void sim_route_string(const Simulation *s, const int *path, int len, char *out, int out_size);
void sim_event(Simulation *s, EventLevel level, const char *fmt, ...);
const char *sim_status_name(SimStatus st);

/* persistence.c */
int  sim_save(const Simulation *s);
int  sim_load(Simulation *s);
/* Result of the most recent sim_save: 0 ok, -1 failed, 1 never attempted. */
int  sim_last_save_status(void);

#endif
