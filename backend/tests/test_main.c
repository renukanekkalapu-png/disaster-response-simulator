#include <ctype.h>
/*
 * test_main.c - Unit and integration tests for all data structures,
 * algorithms, the simulation lifecycle, persistence and the API router.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "api.h"
#include "cli.h"
#include "replay.h"
#include "eventbus.h"
#include "logger.h"
#include "platform.h"
#include "algorithms.h"
#include "graph.h"
#include "hashmap.h"
#include "json.h"
#include "linked_list.h"
#include "min_heap.h"
#include "queue.h"
#include "simulation.h"

static int g_checks = 0, g_failures = 0;
static const char *g_test = "";

#define CHECK(cond) do { \
    g_checks++; \
    if (!(cond)) { g_failures++; printf("  FAIL [%s] %s:%d: %s\n", g_test, __FILE__, __LINE__, #cond); } \
} while (0)

#define RUN(fn) do { int before = g_failures; g_test = #fn; fn(); \
    printf("%-44s %s\n", #fn, g_failures == before ? "PASS" : "FAIL"); } while (0)

#define TEST_STATE "test_state.tmp.txt"

/* A small graph:  0 -1- 1 -2- 2 -1- 3,  0 -5- 3,  4 isolated */
static void build_small_graph(Graph *g) {
    graph_init(g);
    graph_add_vertex(g, "A", 0, 0, LOC_TOWN);
    graph_add_vertex(g, "B", 1, 0, LOC_TOWN);
    graph_add_vertex(g, "C", 2, 0, LOC_TOWN);
    graph_add_vertex(g, "D", 3, 0, LOC_TOWN);
    graph_add_vertex(g, "E", 4, 0, LOC_TOWN);
    graph_add_edge(g, 0, 1, 1);
    graph_add_edge(g, 1, 2, 2);
    graph_add_edge(g, 2, 3, 1);
    graph_add_edge(g, 0, 3, 5);
}

/* ---------------- Graph ---------------- */

static void test_graph_insert_and_search(void) {
    Graph g;
    int nb[8];
    build_small_graph(&g);
    CHECK(g.count == 5);
    CHECK(g.edge_count == 4);
    CHECK(graph_search_vertex(&g, "C") == 2);
    CHECK(graph_search_vertex(&g, "Z") == -1);
    CHECK(graph_add_vertex(&g, "A", 0, 0, LOC_TOWN) == -1);     /* duplicate name */
    CHECK(graph_add_edge(&g, 0, 1, 3) == -1);                    /* duplicate road */
    CHECK(graph_add_edge(&g, 0, 0, 3) == -1);                    /* self loop */
    CHECK(graph_add_edge(&g, 0, 99, 3) == -1);                   /* invalid vertex */
    CHECK(graph_add_edge(&g, 1, 4, 0) == -1);                    /* non-positive weight */
    CHECK(graph_find_edge(&g, 1, 0) != NULL);                    /* undirected */
    CHECK(graph_get_neighbours(&g, 0, nb, 8, 1) == 2);
    CHECK(nb[0] == 1 && nb[1] == 3);
    CHECK(graph_remove_edge(&g, 0, 3) == 0);
    CHECK(graph_find_edge(&g, 3, 0) == NULL);
    CHECK(g.edge_count == 3);
    CHECK(graph_remove_edge(&g, 0, 3) == -1);
    graph_free(&g);
}

static void test_graph_block_reopen(void) {
    Graph g;
    int nb[8];
    build_small_graph(&g);
    CHECK(graph_set_blocked(&g, 0, 1, 1) == 0);
    CHECK(graph_find_edge(&g, 0, 1)->blocked == 1);
    CHECK(graph_find_edge(&g, 1, 0)->blocked == 1);
    CHECK(graph_get_neighbours(&g, 0, nb, 8, 0) == 1 && nb[0] == 3);
    CHECK(graph_set_blocked(&g, 0, 1, 0) == 0);
    CHECK(graph_get_neighbours(&g, 0, nb, 8, 0) == 2);
    CHECK(graph_set_blocked(&g, 0, 2, 1) == -1);                 /* no such road */
    graph_free(&g);
}

/* ---------------- Min heap ---------------- */

static void test_heap_priority_order(void) {
    MinHeap h;
    HeapNode n;
    Trace t;
    CHECK(heap_init(&h, 2) == 0);
    trace_init(&t);
    heap_insert(&h, 1, 25, 1, NULL);   /* Low */
    heap_insert(&h, 2, 100, 2, NULL);  /* Critical */
    heap_insert(&h, 3, 50, 3, NULL);   /* Medium */
    heap_insert(&h, 4, 100, 4, &t);    /* Critical, later */
    heap_insert(&h, 5, 75, 5, NULL);   /* High (forces growth beyond capacity 4) */
    CHECK(h.size == 5);
    CHECK(t.count > 0 && t.steps[0].kind == HEAP_STEP_APPEND);
    CHECK(heap_insert(&h, 3, 50, 9, NULL) == -1);                /* duplicate id */
    CHECK(heap_peek(&h, &n) == 0 && n.emergency_id == 2);
    heap_extract(&h, &n, NULL); CHECK(n.emergency_id == 2);      /* critical, earlier */
    heap_extract(&h, &n, NULL); CHECK(n.emergency_id == 4);      /* critical, later  */
    heap_extract(&h, &n, NULL); CHECK(n.emergency_id == 5);
    heap_extract(&h, &n, NULL); CHECK(n.emergency_id == 3);
    heap_extract(&h, &n, NULL); CHECK(n.emergency_id == 1);
    CHECK(heap_extract(&h, &n, NULL) == -1);                     /* empty */
    CHECK(heap_peek(&h, &n) == -1);
    trace_free(&t);
    heap_free(&h);
}

static void test_heap_update_priority(void) {
    MinHeap h;
    HeapNode n;
    int i;
    heap_init(&h, 8);
    heap_insert(&h, 1, 75, 1, NULL);
    heap_insert(&h, 2, 50, 2, NULL);
    heap_insert(&h, 3, 25, 3, NULL);
    CHECK(heap_update_priority(&h, 3, 100, NULL) == 0);          /* heapify up */
    CHECK(heap_peek(&h, &n) == 0 && n.emergency_id == 3);
    CHECK(heap_update_priority(&h, 3, 25, NULL) == 0);           /* heapify down */
    CHECK(heap_peek(&h, &n) == 0 && n.emergency_id == 1);
    CHECK(heap_update_priority(&h, 42, 100, NULL) == -1);
    for (i = 1; i < h.size; i++) CHECK(!heap_less(&h.items[i], &h.items[(i - 1) / 2]));
    heap_free(&h);
}

/* ---------------- Queue ---------------- */

static void test_queue_fifo(void) {
    Queue q;
    int v, arr[8];
    queue_init(&q);
    CHECK(queue_is_empty(&q));
    CHECK(queue_dequeue(&q, &v, NULL) == -1);
    CHECK(queue_peek(&q, &v) == -1);
    queue_enqueue(&q, 10, NULL);
    queue_enqueue(&q, 20, NULL);
    queue_enqueue(&q, 30, NULL);
    CHECK(q.size == 3);
    CHECK(q.front->value == 10 && q.rear->value == 30);
    CHECK(queue_to_array(&q, arr, 8) == 3 && arr[1] == 20);
    queue_dequeue(&q, &v, NULL); CHECK(v == 10);
    queue_dequeue(&q, &v, NULL); CHECK(v == 20);
    queue_enqueue(&q, 40, NULL);
    queue_dequeue(&q, &v, NULL); CHECK(v == 30);
    queue_dequeue(&q, &v, NULL); CHECK(v == 40);
    CHECK(queue_is_empty(&q) && q.rear == NULL);
    queue_enqueue(&q, 1, NULL);
    queue_clear(&q);
    CHECK(q.size == 0 && q.front == NULL);
}

/* ---------------- Hash table ---------------- */

static void test_hash_collisions(void) {
    HashMap m;
    Trace t;
    int i, longest = 0, step_collision = 0;
    hashmap_init(&m);
    trace_init(&t);
    /* 30 keys into 7 buckets guarantees chains (pigeonhole) */
    for (i = 0; i < 30; i++) {
        Emergency *e = emergency_create(2000 + i, 0, SEV_LOW, "test", 0, i);
        CHECK(e != NULL);
        CHECK(hashmap_insert(&m, e, i == 29 ? &t : NULL) == 0);
    }
    CHECK(m.size == 30);
    for (i = 0; i < HASH_BUCKETS; i++) {
        int len = hashmap_chain_length(&m, i);
        if (len > longest) longest = len;
    }
    CHECK(longest >= 3);
    for (i = 0; i < t.count; i++) if (t.steps[i].kind == HASH_STEP_COLLISION) step_collision = 1;
    CHECK(step_collision);
    for (i = 0; i < 30; i++) {
        char code[CODE_LEN];
        Emergency *e;
        emergency_format_code(2000 + i, code, CODE_LEN);
        e = hashmap_search(&m, code, NULL);
        CHECK(e != NULL && e->id == 2000 + i);
    }
    /* duplicate rejected */
    {
        Emergency *dup = emergency_create(2005, 0, SEV_LOW, "dup", 0, 99);
        CHECK(hashmap_insert(&m, dup, NULL) == -1);
        free(dup);
    }
    trace_free(&t);
    hashmap_free(&m);
}

static void test_hash_update_delete(void) {
    HashMap m;
    Emergency *e, copy;
    Trace t;
    hashmap_init(&m);
    e = emergency_create(1001, 2, SEV_LOW, "flood", 3, 1);
    hashmap_insert(&m, e, NULL);
    CHECK(hash_string("EM-1001", NULL) < HASH_BUCKETS);
    copy = *e;
    copy.severity = SEV_CRITICAL;
    strcpy(copy.code, "HACKED");
    CHECK(hashmap_update(&m, "EM-1001", &copy) == 0);
    CHECK(hashmap_search(&m, "EM-1001", NULL)->severity == SEV_CRITICAL);
    CHECK(strcmp(hashmap_search(&m, "EM-1001", NULL)->code, "EM-1001") == 0);
    CHECK(hashmap_update(&m, "EM-9999", &copy) == -1);
    trace_init(&t);
    CHECK(hashmap_search(&m, "EM-9999", &t) == NULL);
    CHECK(t.count > 0 && t.steps[t.count - 1].kind == HASH_STEP_NOT_FOUND);
    CHECK(hashmap_delete(&m, "EM-1001") == 0);
    CHECK(hashmap_search(&m, "EM-1001", NULL) == NULL);
    CHECK(hashmap_delete(&m, "EM-1001") == -1);
    CHECK(m.size == 0);
    trace_free(&t);
    hashmap_free(&m);
}

/* ---------------- Linked list ---------------- */

static int g_visit_count;
static void count_visit(const HistoryNode *n, int i, void *ctx) { (void)n; (void)i; (void)ctx; g_visit_count++; }

static void test_linked_list(void) {
    HistoryList l;
    int idx = -1;
    Trace t;
    history_init(&l);
    CHECK(history_search(&l, "EM-1", NULL, NULL) == NULL);
    history_insert_end(&l, "EM-1", "Alpha", "A -> B", "Completed", NULL);
    history_insert_end(&l, "EM-2", "Bravo", "B -> C", "Completed", NULL);
    trace_init(&t);
    history_insert_end(&l, "EM-3", "Delta", "C -> D", "Completed", &t);
    CHECK(t.count == 3 && t.steps[2].kind == LIST_STEP_LINK && t.steps[2].a == 2);
    CHECK(l.size == 3);
    CHECK(strcmp(l.head->emergency_code, "EM-1") == 0);
    CHECK(strcmp(l.head->next->next->emergency_code, "EM-3") == 0);
    CHECK(l.head->next->next->next == NULL);
    CHECK(history_search(&l, "EM-2", &idx, NULL) != NULL && idx == 1);
    g_visit_count = 0;
    CHECK(history_traverse(&l, count_visit, NULL, NULL) == 3 && g_visit_count == 3);
    CHECK(history_delete(&l, "EM-2", NULL) == 0);
    CHECK(l.size == 2 && strcmp(l.head->next->emergency_code, "EM-3") == 0);
    CHECK(history_delete(&l, "EM-404", NULL) == -1);
    CHECK(history_delete(&l, "EM-1", NULL) == 0 && strcmp(l.head->emergency_code, "EM-3") == 0);
    trace_free(&t);
    history_free(&l);
    CHECK(l.head == NULL && l.size == 0);
}

/* ---------------- Dijkstra ---------------- */

static void test_dijkstra_shortest(void) {
    Graph g;
    DijkstraResult r;
    Trace t;
    build_small_graph(&g);
    trace_init(&t);
    CHECK(dijkstra(&g, 0, 3, &r, &t) == 0);
    CHECK(r.reachable && r.total == 4);              /* 0-1-2-3 = 4 beats 0-3 = 5 */
    CHECK(r.path_len == 4 && r.path[0] == 0 && r.path[3] == 3);
    CHECK(t.count > 0 && t.steps[0].kind == DJ_STEP_INIT);
    CHECK(dijkstra(&g, 2, 2, &r, NULL) == 0 && r.total == 0 && r.path_len == 1);
    CHECK(dijkstra(&g, -1, 2, &r, NULL) == -1);
    trace_free(&t);
    graph_free(&g);
}

static void test_dijkstra_blocked(void) {
    Graph g;
    DijkstraResult r;
    Trace t;
    int i, skipped = 0;
    build_small_graph(&g);
    graph_set_blocked(&g, 1, 2, 1);
    trace_init(&t);
    dijkstra(&g, 0, 3, &r, &t);
    CHECK(r.reachable && r.total == 5 && r.path_len == 2);       /* forced onto 0-3 */
    for (i = 0; i < t.count; i++) if (t.steps[i].kind == DJ_STEP_SKIP_BLOCKED) skipped = 1;
    CHECK(skipped);
    trace_free(&t);
    graph_free(&g);
}

static void test_dijkstra_unreachable(void) {
    Graph g;
    DijkstraResult r;
    build_small_graph(&g);
    CHECK(dijkstra(&g, 0, 4, &r, NULL) == 0);
    CHECK(!r.reachable && r.total == -1 && r.path_len == 0);
    graph_set_blocked(&g, 0, 1, 1);
    graph_set_blocked(&g, 0, 3, 1);
    dijkstra(&g, 0, 2, &r, NULL);
    CHECK(!r.reachable);
    graph_free(&g);
}

/* ---------------- BFS ---------------- */

static void test_bfs_traversal(void) {
    Graph g;
    BFSResult r;
    build_small_graph(&g);
    CHECK(bfs(&g, 0, &r, NULL) == 0);
    CHECK(r.order_len == 4);                         /* E is isolated */
    CHECK(r.order[0] == 0 && r.order[1] == 1 && r.order[2] == 3 && r.order[3] == 2);
    CHECK(r.level[2] == 2 && r.level[3] == 1 && r.visited[4] == 0);
    graph_free(&g);
}

static void test_bfs_after_roadblock(void) {
    Graph g;
    BFSResult r;
    build_small_graph(&g);
    graph_set_blocked(&g, 0, 1, 1);
    graph_set_blocked(&g, 0, 3, 1);
    bfs(&g, 0, &r, NULL);
    CHECK(r.order_len == 1 && r.order[0] == 0);
    graph_set_blocked(&g, 0, 3, 0);
    bfs(&g, 0, &r, NULL);
    CHECK(r.order_len == 4);
    graph_free(&g);
}

/* ---------------- Greedy ---------------- */

static void test_greedy_nearest(void) {
    Graph g;
    TeamRegistry teams;
    GreedyResult r;
    build_small_graph(&g);
    teams_init(&teams);
    teams_add(&teams, "Zulu", 0);       /* distance to 3: 4 */
    teams_add(&teams, "Mike", 2);       /* distance to 3: 1 */
    teams_add(&teams, "Kilo", 2);       /* distance to 3: 1, tie, alphabetically first */
    teams_add(&teams, "Echo", 3);       /* distance 0 but unavailable */
    teams.items[3].available = 0;
    CHECK(greedy_select_team(&g, &teams, 3, &r) == 0);
    CHECK(r.count == 4);
    CHECK(teams.items[r.selected].id == r.cand[r.selected].team_id);
    CHECK(strcmp(teams_find(&teams, r.cand[r.selected].team_id)->name, "Kilo") == 0);
    CHECK(r.cand[r.selected].distance == 1 && r.tie_count == 2);
    CHECK(!r.cand[3].available && r.cand[3].distance == -1);
    graph_free(&g);
}

static void test_greedy_no_team(void) {
    Graph g;
    TeamRegistry teams;
    GreedyResult r;
    build_small_graph(&g);
    teams_init(&teams);
    CHECK(greedy_select_team(&g, &teams, 3, &r) == 1);           /* no teams at all */
    teams_add(&teams, "Alpha", 0);
    CHECK(greedy_select_team(&g, &teams, 4, &r) == 1);           /* isolated target */
    CHECK(r.selected == -1 && r.cand[0].reachable == 0);
    teams.items[0].available = 0;
    CHECK(greedy_select_team(&g, &teams, 3, &r) == 1);           /* nobody available */
    CHECK(greedy_select_team(&g, &teams, 99, &r) == -1);         /* invalid target */
    graph_free(&g);
}

/* ---------------- Simulation ---------------- */

static void test_seed_scenario(void) {
    static Simulation s;
    int blocked = 0, i, rescue = 0, hospitals = 0;
    remove(TEST_STATE);
    sim_init(&s, TEST_STATE);
    CHECK(s.graph.count == 12);
    CHECK(s.graph.edge_count == 18);
    CHECK(s.teams.count == 6);
    CHECK(s.emergencies.size == 8);
    for (i = 0; i < s.graph.count; i++) {
        Edge *e;
        for (e = s.graph.v[i].head; e; e = e->next) if (i < e->to && e->blocked) blocked++;
        if (s.graph.v[i].kind == LOC_RESCUE_CENTRE) rescue++;
        if (s.graph.v[i].kind == LOC_HOSPITAL) hospitals++;
    }
    CHECK(blocked == 2 && rescue == 3 && hospitals == 2);
    CHECK(s.incoming.size == 3 && s.priority.size == 4 && s.history.size == 1);
    sim_free(&s);
    remove(TEST_STATE);
}

static void test_full_lifecycle(void) {
    static Simulation s;
    Emergency *e = NULL;
    GreedyResult gr;
    Trace ht, qt, lt;
    int i, op = -1, rc, avail_before;
    char code[CODE_LEN];
    RescueTeam *team;

    remove(TEST_STATE);
    sim_init(&s, TEST_STATE);
    trace_init(&ht); trace_init(&qt); trace_init(&lt);

    /* 1. report -> hash table + queue */
    CHECK(sim_report(&s, 7, SEV_CRITICAL, "Bus trapped on flooded bridge", 20, &e, &ht, &qt) == SIM_OK);
    CHECK(e && e->status == ST_QUEUED && strcmp(e->code, "EM-1009") == 0);
    strcpy(code, e->code);
    CHECK(hashmap_search(&s.emergencies, code, NULL) == e);
    CHECK(s.incoming.rear->value == 1009);
    CHECK(qt.count == 1 && qt.steps[0].kind == QUEUE_STEP_ENQUEUE);

    /* invalid input */
    CHECK(sim_report(&s, 99, SEV_LOW, "x", 0, NULL, NULL, NULL) == SIM_ERR_INVALID);
    CHECK(sim_report(&s, 1, SEV_LOW, "   ", 0, NULL, NULL, NULL) == SIM_ERR_INVALID);

    /* 2. FIFO: cannot assess out of order */
    CHECK(sim_assess(&s, code, NULL, NULL, NULL) == SIM_ERR_CONFLICT);
    CHECK(sim_assess(&s, "EM-0000", NULL, NULL, NULL) == SIM_ERR_NOT_FOUND);
    for (i = 0; i < 3; i++) {
        int front;
        char fc[CODE_LEN];
        queue_peek(&s.incoming, &front);
        emergency_format_code(front, fc, CODE_LEN);
        CHECK(sim_assess(&s, fc, NULL, NULL, NULL) == SIM_OK);
    }
    CHECK(sim_assess(&s, code, NULL, NULL, &ht) == SIM_OK);
    CHECK(e->status == ST_PRIORITISED && queue_is_empty(&s.incoming));
    CHECK(heap_index_of(&s.priority, 1009) >= 0);

    /* 3. dispatch: EM-1001 (critical, earliest) first; Coastal/Delta tie -> Coastal */
    avail_before = teams_available_count(&s.teams);
    CHECK(sim_dispatch_next(&s, &gr, NULL, &op, &e) == SIM_OK);
    CHECK(e->id == 1001 && e->status == ST_ASSIGNED);
    team = teams_find(&s.teams, s.ops[op].team_id);
    CHECK(team && strcmp(team->name, "Coastal Unit") == 0 && !team->available);
    CHECK(gr.tie_count == 2 && s.ops[op].distance == 3);
    CHECK(teams_available_count(&s.teams) == avail_before - 1);

    /* next: EM-1004 (critical) then EM-1009 (critical, later) */
    CHECK(sim_dispatch_next(&s, &gr, NULL, &op, &e) == SIM_OK && e->id == 1004);
    CHECK(sim_dispatch_next(&s, &gr, NULL, &op, &e) == SIM_OK && e->id == 1009);

    /* 4. block a road on the active route and reroute */
    {
        Operation *o = sim_find_operation(&s, 1009);
        DijkstraResult dr;
        int u = o->path[0], v = o->path[1];
        CHECK(o != NULL && o->path_len >= 2);
        CHECK(sim_set_road(&s, u, v, 1) == SIM_OK);
        CHECK(o->route_blocked == 1);
        CHECK(sim_set_road(&s, u, v, 1) == SIM_ERR_CONFLICT);
        rc = sim_reroute(&s, "EM-1009", &dr);
        CHECK(rc == SIM_OK || rc == SIM_ERR_NO_TEAM);
        if (rc == SIM_OK) CHECK(o->route_blocked == 0 && dr.reachable);
        sim_set_road(&s, u, v, 0);
    }

    /* 5. tick moves teams */
    sim_start(&s);
    for (i = 0; i < 40; i++) sim_tick(&s);
    CHECK(sim_find_emergency(&s, 1001)->status == ST_IN_PROGRESS);
    CHECK(sim_find_operation(&s, 1001)->arrived == 1);

    /* 6. complete */
    trace_init(&lt);
    CHECK(sim_complete(&s, "EM-1001", &lt) == SIM_OK);
    CHECK(sim_find_emergency(&s, 1001)->status == ST_COMPLETED);
    team = teams_find_by_name(&s.teams, "Coastal Unit");
    CHECK(team->available == 1 && team->location_id == 9);
    CHECK(s.history.size == 2);
    CHECK(history_search(&s.history, "EM-1001", NULL, NULL) != NULL);
    CHECK(sim_complete(&s, "EM-1001", NULL) == SIM_ERR_CONFLICT);
    CHECK(sim_find_operation(&s, 1001) == NULL);

    /* 7. persistence round trip */
    {
        static Simulation s2;
        sim_save(&s);
        sim_init(&s2, TEST_STATE);
        CHECK(s2.emergencies.size == s.emergencies.size);
        CHECK(s2.priority.size == s.priority.size);
        CHECK(s2.op_count == s.op_count);
        CHECK(s2.history.size == s.history.size);
        CHECK(s2.next_emergency_id == s.next_emergency_id);
        CHECK(s2.status == SIM_PAUSED);                  /* running state restored as paused */
        for (i = 0; i < s.priority.size; i++)
            CHECK(s2.priority.items[i].emergency_id == s.priority.items[i].emergency_id);
        sim_free(&s2);
    }

    /* 8. reset */
    sim_reset(&s);
    CHECK(s.emergencies.size == 8 && s.op_count == 0 && s.history.size == 1 && s.status == SIM_IDLE);

    trace_free(&ht); trace_free(&qt); trace_free(&lt);
    sim_free(&s);
    remove(TEST_STATE);
}

static void test_dispatch_no_reachable_team(void) {
    static Simulation s;
    GreedyResult gr;
    Emergency *e = NULL;
    int i, heap_before;
    remove(TEST_STATE);
    sim_init(&s, TEST_STATE);
    for (i = 0; i < s.teams.count; i++) s.teams.items[i].available = 0;
    heap_before = s.priority.size;
    CHECK(sim_dispatch_next(&s, &gr, NULL, NULL, &e) == SIM_ERR_NO_TEAM);
    CHECK(s.priority.size == heap_before);               /* emergency stays in the heap */
    CHECK(strstr(s.last_error, "No available rescue team") != NULL);
    sim_free(&s);
    remove(TEST_STATE);
}

/* ---------------- JSON + API ---------------- */

static void test_json_parsing(void) {
    char buf[32];
    int v = 0, b = 0;
    const char *j = "{ \"name\" : \"Al\\\"pha\", \"n\": -42, \"nested\": {\"name\":\"x\"}, \"ok\": true }";
    CHECK(json_get_string(j, "name", buf, sizeof buf) && strcmp(buf, "Al\"pha") == 0);
    CHECK(json_get_int(j, "n", &v) && v == -42);
    CHECK(json_get_bool(j, "ok", &b) && b == 1);
    CHECK(!json_get_string(j, "missing", buf, sizeof buf));
    CHECK(!json_get_string("{\"name\":\"abcdefghij\"}", "name", buf, 5));      /* overflow rejected */
    CHECK(!json_get_int("{\"n\":\"5\"}", "n", &v));
    CHECK(json_find_key("not json", "x") == NULL);
}

static void test_api_endpoints(void) {
    static Simulation s;
    StrBuf out;
    remove(TEST_STATE);
    sim_init(&s, TEST_STATE);
    sb_init(&out);

#define CALL(m, p, q, b) (sb_reset(&out), api_handle(&s, m, p, q, b, &out))
    CHECK(CALL("GET", "/api/health", "", "") == 200);
    CHECK(CALL("GET", "/api/state", "", "") == 200 && strstr(out.data, "\"metrics\""));
    CHECK(CALL("GET", "/api/graph", "", "") == 200 && strstr(out.data, "\"adjacency\""));
    CHECK(CALL("POST", "/api/emergencies", "", "{\"location_id\":3,\"severity\":\"High\",\"description\":\"Test\"}") == 201);
    CHECK(strstr(out.data, "EM-1009") && strstr(out.data, "\"queue_trace\""));
    CHECK(CALL("POST", "/api/emergencies", "", "{\"location_id\":3,\"severity\":\"Huge\",\"description\":\"T\"}") == 400);
    CHECK(CALL("POST", "/api/emergencies", "", "garbage") == 400);
    CHECK(CALL("GET", "/api/emergencies/EM-1009", "", "") == 200 && strstr(out.data, "\"found\""));
    CHECK(CALL("GET", "/api/emergencies/EM-77", "", "") == 404);
    CHECK(CALL("POST", "/api/emergencies/EM-1009/assess", "", "") == 409);        /* not at front */
    CHECK(CALL("POST", "/api/emergencies/EM-1005/assess", "", "") == 200 && strstr(out.data, "\"heap_trace\""));
    CHECK(CALL("POST", "/api/structures/heap/preview-extract", "", "") == 200);
    CHECK(CALL("POST", "/api/simulation/dispatch", "", "") == 200 && strstr(out.data, "\"dijkstra\""));
    CHECK(CALL("POST", "/api/emergencies/EM-1001/complete", "", "") == 200 && strstr(out.data, "\"list_trace\""));
    CHECK(CALL("POST", "/api/emergencies/EM-1002/severity", "", "{\"severity\":\"Critical\"}") == 200);
    CHECK(CALL("POST", "/api/roads/block", "", "{\"from\":0,\"to\":5}") == 200);
    CHECK(CALL("POST", "/api/roads/block", "", "{\"from\":0,\"to\":5}") == 409);
    CHECK(CALL("POST", "/api/roads/reopen", "", "{\"from\":0,\"to\":5}") == 200);
    CHECK(CALL("POST", "/api/roads/block", "", "{\"from\":0,\"to\":11}") == 404);
    CHECK(CALL("POST", "/api/algorithms/dijkstra", "", "{\"source\":0,\"target\":9}") == 200 && strstr(out.data, "\"relax\""));
    CHECK(CALL("POST", "/api/algorithms/bfs", "", "{\"source\":2}") == 200 && strstr(out.data, "\"order\""));
    CHECK(CALL("POST", "/api/algorithms/greedy", "", "{\"emergency_id\":\"EM-1004\"}") == 200);
    CHECK(CALL("POST", "/api/algorithms/dijkstra", "", "{\"source\":0}") == 400);
    CHECK(CALL("POST", "/api/teams", "", "{\"name\":\"Echo Unit\",\"location_id\":5}") == 201);
    CHECK(CALL("POST", "/api/teams", "", "{\"name\":\"Echo Unit\",\"location_id\":5}") == 409);
    CHECK(CALL("PATCH", "/api/teams/7", "", "{\"location_id\":6,\"availability\":\"Assigned\"}") == 200);
    CHECK(CALL("PATCH", "/api/teams/999", "", "{\"location_id\":6}") == 404);
    CHECK(CALL("GET", "/api/structures/queue", "", "") == 200 && strstr(out.data, "\"front\""));
    CHECK(CALL("GET", "/api/structures/heap", "", "") == 200);
    CHECK(CALL("GET", "/api/structures/hash-table", "", "") == 200 && strstr(out.data, "\"buckets\""));
    CHECK(CALL("GET", "/api/structures/history", "search=EM-1001", "") == 200 && strstr(out.data, "\"found\":true"));
    CHECK(CALL("POST", "/api/simulation/start", "", "") == 200);
    CHECK(CALL("POST", "/api/simulation/start", "", "") == 409);
    CHECK(CALL("POST", "/api/simulation/pause", "", "") == 200);
    CHECK(CALL("POST", "/api/simulation/resume", "", "") == 200);
    CHECK(CALL("POST", "/api/simulation/demo-event", "", "") == 201);
    CHECK(CALL("POST", "/api/simulation/reset", "", "") == 200);
    CHECK(CALL("GET", "/api/nope", "", "") == 404);
    CHECK(CALL("DELETE", "/api/state", "", "") == 404);
#undef CALL
    CHECK(!out.failed);
    sb_free(&out);
    sim_free(&s);
    remove(TEST_STATE);
}

/* ================================================================== */
/* Two-way interface: CLI, event bus, shared execution, concurrency    */
/* ================================================================== */

/* Returns the most recent event frame (malloc'd) or NULL. */
static char *last_event_frame(void) {
    char *f[1];
    long last = 0;
    long seq = bus_latest_seq();
    if (seq == 0) return NULL;
    if (bus_frames_after(seq - 1, f, 1, &last) != 1) return NULL;
    return f[0];
}

static int last_event_has(const char *needle) {
    char *f = last_event_frame();
    int ok = f && strstr(f, needle) != NULL;
    free(f);
    return ok;
}

static void test_cli_tokenizer(void) {
    char a[CLI_MAX_ARGS][CLI_TOKEN_LEN];
    CHECK(cli_tokenize("report \"Old Town\" critical \"Building collapse\"", a, CLI_MAX_ARGS) == 4);
    CHECK(strcmp(a[1], "Old Town") == 0 && strcmp(a[3], "Building collapse") == 0);
    CHECK(cli_tokenize("  add-team 'Echo Unit'   5 ", a, CLI_MAX_ARGS) == 3 && strcmp(a[1], "Echo Unit") == 0);
    CHECK(cli_tokenize("report x high \"say \\\"help\\\"\"", a, CLI_MAX_ARGS) == 4 && strcmp(a[3], "say \"help\"") == 0);
    CHECK(cli_tokenize("x\"a b\"y", a, CLI_MAX_ARGS) == 1 && strcmp(a[0], "xa by") == 0);
    CHECK(cli_tokenize("report \"unterminated", a, CLI_MAX_ARGS) == -1);
    CHECK(cli_tokenize("", a, CLI_MAX_ARGS) == 0);
    CHECK(cli_tokenize("   ", a, CLI_MAX_ARGS) == 0);
    CHECK(cli_tokenize("a b c d e f g h i j k l m n o p q", a, CLI_MAX_ARGS) == -1);   /* 17 > 16 */
}

static void test_road_codes(void) {
    static Simulation s;
    char code[ROAD_CODE_LEN];
    int u = -1, v = -1, pairs[64][2];
    remove(TEST_STATE);
    sim_init(&s, TEST_STATE);
    CHECK(graph_roads_sorted(&s.graph, pairs, 64) == 18);
    CHECK(pairs[0][0] == 0 && pairs[0][1] == 5);                  /* sorted (lower, higher) */
    CHECK(graph_road_code(&s.graph, 5, 0, code, sizeof code) == 0 && strcmp(code, "R01") == 0);
    CHECK(graph_road_by_code(&s.graph, "R01", &u, &v) == 0 && u == 0 && v == 5);
    CHECK(graph_road_by_code(&s.graph, "r18", &u, &v) == 0);
    CHECK(graph_road_by_code(&s.graph, "R19", &u, &v) == -1);
    CHECK(graph_road_by_code(&s.graph, "R0x", &u, &v) == -1);
    CHECK(graph_road_code(&s.graph, 0, 11, code, sizeof code) == -1);
    sim_free(&s);
    remove(TEST_STATE);
}

static void test_event_bus(void) {
    char *frames[BUS_RING];
    long last = 0, start;
    int i, n;
    StrBuf sb;
    bus_init();
    start = bus_latest_seq();
    CHECK(bus_publish("TEST_A", "Op A", "TERMINAL", "EM-1", 1, 200, "first", "{\"x\":1}") == start + 1);
    CHECK(bus_publish("TEST_B", "Op B", "FRONTEND", "", 0, 409, "line1\nline2", "{\"y\":\n2}") == start + 2);
    n = bus_frames_after(start, frames, 8, &last);
    CHECK(n == 2 && last == start + 2);
    if (n == 2) {
        CHECK(strstr(frames[0], "\"source\":\"TERMINAL\"") && strstr(frames[0], "\"payload\":{\"x\":1}"));
        CHECK(strstr(frames[1], "\"ok\":false") && strstr(frames[1], "\"entity\":null"));
        CHECK(strstr(frames[1], "\n\n") == frames[1] + strlen(frames[1]) - 2);   /* one frame, newlines flattened */
        for (i = 0; i < n; i++) free(frames[i]);
    }
    CHECK(bus_frames_after(start + 2, frames, 8, &last) == 0);          /* nothing new */
    sb_init(&sb);
    bus_recent_json(&sb, 2);
    CHECK(sb.data && strstr(sb.data, "TEST_A") && strstr(sb.data, "TEST_B") && !strstr(sb.data, "payload"));
    sb_free(&sb);
    /* evict: a client far behind must be told to resync */
    for (i = 0; i < BUS_RING + 5; i++) bus_publish("FILL", "fill", "FRONTEND", "", 1, 200, "fill", NULL);
    CHECK(bus_frames_after(start, frames, 8, &last) == -1);
    CHECK(bus_oldest_seq() == bus_latest_seq() - BUS_RING + 1);
}

static void test_cli_commands(void) {
    static Simulation s;
    FILE *out = tmpfile();
    char text[65536];
    size_t len;
    long seq0;
    int before;
    remove(TEST_STATE);
    sim_init(&s, TEST_STATE);
    if (out) log_configure(out, 1, 0);
    seq0 = bus_latest_seq();

    CHECK(cli_execute(&s, "") == CLI_EMPTY);
    CHECK(cli_execute(&s, "help") == CLI_OK);
    CHECK(cli_execute(&s, "frobnicate") == CLI_ERROR);
    CHECK(bus_latest_seq() == seq0);                                    /* errors before execution publish nothing */

    before = s.emergencies.size;
    CHECK(cli_execute(&s, "report \"old town\" CRITICAL \"Building collapse\" people=12") == CLI_OK);
    CHECK(s.emergencies.size == before + 1 && s.incoming.size == 4);
    CHECK(bus_latest_seq() == seq0 + 1);
    CHECK(last_event_has("\"type\":\"EMERGENCY_CREATED\"") && last_event_has("\"source\":\"TERMINAL\""));
    CHECK(last_event_has("\"entity\":\"EM-1009\"") && last_event_has("\"queue_trace\""));
    {
        Emergency *e = hashmap_search(&s.emergencies, "EM-1009", NULL);
        CHECK(e && e->severity == SEV_CRITICAL && e->people == 12 && e->location_id == 5 && e->status == ST_QUEUED);
    }
    CHECK(cli_execute(&s, "report Atlantis low \"x\"") == CLI_ERROR);   /* unknown location */
    CHECK(cli_execute(&s, "report old huge \"x\"") == CLI_ERROR);       /* bad severity */
    CHECK(cli_execute(&s, "report old") == CLI_ERROR);

    CHECK(cli_execute(&s, "assess EM-1009") == CLI_ERROR);              /* not at FRONT: 409 */
    CHECK(last_event_has("\"type\":\"OPERATION_FAILED\"") && last_event_has("\"ok\":false"));
    CHECK(cli_execute(&s, "assess") == CLI_OK);                         /* front = EM-1005 */
    CHECK(last_event_has("\"type\":\"EMERGENCY_ASSESSED\"") && last_event_has("EM-1005"));
    CHECK(s.priority.size == 5);

    CHECK(cli_execute(&s, "search 1004") == CLI_OK && last_event_has("\"type\":\"HASH_SEARCH\""));
    CHECK(cli_execute(&s, "search EM-4242") == CLI_ERROR);

    CHECK(cli_execute(&s, "dispatch EM-1005") == CLI_ERROR);            /* not the heap root */
    before = teams_available_count(&s.teams);
    CHECK(cli_execute(&s, "process-next") == CLI_OK);
    CHECK(last_event_has("\"type\":\"TEAM_ASSIGNED\"") && last_event_has("\"greedy\"") && last_event_has("\"dijkstra\""));
    CHECK(teams_available_count(&s.teams) == before - 1 && s.op_count == 1);
    {
        char root[CODE_LEN], cmd[48];
        snprintf(root, sizeof root, "EM-%d", s.priority.items[0].emergency_id);
        snprintf(cmd, sizeof cmd, "dispatch %s", root);
        CHECK(cli_execute(&s, cmd) == CLI_OK && s.op_count == 2);
    }

    CHECK(cli_execute(&s, "block-road R01") == CLI_OK && last_event_has("\"type\":\"ROAD_BLOCKED\"") && last_event_has("\"entity\":\"R01\""));
    CHECK(graph_find_edge(&s.graph, 0, 5)->blocked == 1);
    CHECK(cli_execute(&s, "block-road R01") == CLI_ERROR);             /* already blocked */
    CHECK(cli_execute(&s, "open-road \"North Rescue Centre\" \"Old Town\"") == CLI_OK && graph_find_edge(&s.graph, 0, 5)->blocked == 0);
    CHECK(cli_execute(&s, "block-road R99") == CLI_ERROR);

    CHECK(cli_execute(&s, "dijkstra north lowmarsh") == CLI_OK && last_event_has("\"type\":\"ROUTE_CALCULATED\""));
    CHECK(cli_execute(&s, "bfs 2") == CLI_OK && last_event_has("\"type\":\"BFS_COMPLETED\""));
    CHECK(cli_execute(&s, "greedy EM-1009") == CLI_OK && last_event_has("\"type\":\"GREEDY_EVALUATED\""));

    CHECK(cli_execute(&s, "complete EM-1001") == CLI_OK && last_event_has("\"type\":\"RESCUE_COMPLETED\""));
    CHECK(s.history.size == 2);
    CHECK(cli_execute(&s, "complete EM-1001") == CLI_ERROR);

    CHECK(cli_execute(&s, "add-team \"Echo Unit\" Millbrook") == CLI_OK && teams_find_by_name(&s.teams, "Echo Unit"));
    CHECK(cli_execute(&s, "update-team echo \"Cedar Heights\"") == CLI_OK && teams_find_by_name(&s.teams, "Echo Unit")->location_id == 10);
    CHECK(cli_execute(&s, "update-team Nobody 3") == CLI_ERROR);
    CHECK(cli_execute(&s, "severity 1009 low") == CLI_OK && last_event_has("\"type\":\"PRIORITY_UPDATED\""));

    CHECK(cli_execute(&s, "show queue") == CLI_OK && cli_execute(&s, "show heap") == CLI_OK);
    CHECK(cli_execute(&s, "show hash") == CLI_OK && cli_execute(&s, "show history") == CLI_OK);
    CHECK(cli_execute(&s, "show graph") == CLI_OK && cli_execute(&s, "show roads") == CLI_OK);
    CHECK(cli_execute(&s, "list teams") == CLI_OK && cli_execute(&s, "list emergencies critical") == CLI_OK);
    CHECK(cli_execute(&s, "show ops") == CLI_OK && cli_execute(&s, "status") == CLI_OK);
    CHECK(cli_execute(&s, "show nonsense") == CLI_ERROR);
    CHECK(cli_execute(&s, "verbose on") == CLI_OK && log_verbose());
    CHECK(cli_execute(&s, "dijkstra 0 9") == CLI_OK);                   /* verbose relaxations */
    CHECK(cli_execute(&s, "verbose off") == CLI_OK && !log_verbose());
    CHECK(cli_execute(&s, "start") == CLI_OK && s.status == SIM_RUNNING && last_event_has("SIMULATION_STARTED"));
    CHECK(cli_execute(&s, "pause") == CLI_OK && s.status == SIM_PAUSED);
    CHECK(cli_execute(&s, "reset") == CLI_OK && s.emergencies.size == 8 && last_event_has("SIMULATION_RESET"));
    CHECK(cli_execute(&s, "exit") == CLI_EXIT);

    /* the terminal output is built from the real traces */
    if (out) {
        fflush(out);
        rewind(out);
        len = fread(text, 1, sizeof text - 1, out);
        text[len] = '\0';
        CHECK(strstr(text, "[TERMINAL] Report emergency") != NULL);
        CHECK(strstr(text, "[HASH TABLE]") && strstr(text, "[QUEUE]") && strstr(text, "[MIN HEAP]"));
        CHECK(strstr(text, "[GREEDY]") && strstr(text, "[DIJKSTRA]") && strstr(text, "[LINKED LIST]"));
        CHECK(strstr(text, "new status BLOCKED") && strstr(text, "previous status OPEN"));
        CHECK(strstr(text, "relax ") != NULL);                          /* verbose Dijkstra steps */
        CHECK(strstr(text, "ERROR") && strstr(text, "nothing was changed"));
        CHECK(strstr(text, "FRONT -> [EM-") && strstr(text, "bucket 6:"));
        fclose(out);
    }
    log_configure(NULL, 0, 0);
    sim_free(&s);
    remove(TEST_STATE);
}

static void test_shared_state_two_interfaces(void) {
    static Simulation s;
    StrBuf out;
    remove(TEST_STATE);
    sim_init(&s, TEST_STATE);
    sb_init(&out);
    /* frontend reports, terminal assesses (after draining the queue front), frontend dispatches, terminal completes */
    CHECK(api_execute(&s, SRC_FRONTEND, "POST", "/api/emergencies", "", "{\"location_id\":11,\"severity\":\"Critical\",\"description\":\"Mixed\"}", &out) == 201);
    CHECK(last_event_has("\"source\":\"FRONTEND\"") && last_event_has("EM-1009"));
    CHECK(cli_execute(&s, "assess") == CLI_OK && cli_execute(&s, "assess") == CLI_OK && cli_execute(&s, "assess") == CLI_OK);
    CHECK(cli_execute(&s, "assess EM-1009") == CLI_OK);
    CHECK(hashmap_search(&s.emergencies, "EM-1009", NULL)->status == ST_PRIORITISED);
    sb_reset(&out);
    CHECK(api_execute(&s, SRC_FRONTEND, "POST", "/api/simulation/dispatch", "", "", &out) == 200);
    CHECK(last_event_has("\"source\":\"FRONTEND\"") && last_event_has("TEAM_ASSIGNED"));
    {
        char code[CODE_LEN] = "", cmd[48];
        const char *p = strstr(out.data, "\"emergency\":{\"id\":\"");
        if (p) sscanf(p + 19, "%15[^\"]", code);
        snprintf(cmd, sizeof cmd, "complete %s", code);
        CHECK(code[0] && cli_execute(&s, cmd) == CLI_OK);
        CHECK(last_event_has("\"source\":\"TERMINAL\"") && last_event_has("RESCUE_COMPLETED"));
        CHECK(history_search(&s.history, code, NULL, NULL) != NULL);
    }
    /* reads the frontend does on its own (polling) never publish events */
    {
        long seq = bus_latest_seq();
        sb_reset(&out);
        api_execute(&s, SRC_FRONTEND, "GET", "/api/state", "", "", &out);
        sb_reset(&out);
        api_execute(&s, SRC_FRONTEND, "GET", "/api/structures/heap", "", "", &out);
        CHECK(bus_latest_seq() == seq);
        CHECK(strstr(out.data, "\"heap\""));
        sb_reset(&out);
        CHECK(api_execute(&s, SRC_FRONTEND, "GET", "/api/activity", "", "", &out) == 200 && strstr(out.data, "RESCUE_COMPLETED"));
        sb_reset(&out);
        api_execute(&s, SRC_FRONTEND, "GET", "/api/state", "", "", &out);
        CHECK(strstr(out.data, "\"event_seq\":") && strstr(out.data, "\"code\":\"R01\""));
    }
    /* persistence: the terminal's changes are on disk */
    {
        static Simulation r;
        sim_init(&r, TEST_STATE);
        CHECK(r.emergencies.size == s.emergencies.size && r.history.size == s.history.size);
        sim_free(&r);
    }
    sb_free(&out);
    sim_free(&s);
    remove(TEST_STATE);
}

/* ---- concurrency: CLI thread and HTTP thread on one simulation ---- */

typedef struct {
    Simulation *sim;
    PlatMutex *lock;
    int iterations;
    int use_cli;
    volatile int done;
    int ok_count;
} Worker;

static void worker_report(void *arg) {
    Worker *w = (Worker *)arg;
    int i;
    for (i = 0; i < w->iterations; i++) {
        plat_mutex_lock(w->lock);
        if (w->use_cli) {
            if (cli_execute(w->sim, "report quarry high \"concurrent cli\"") == CLI_OK) w->ok_count++;
        } else {
            StrBuf o;
            sb_init(&o);
            if (api_execute(w->sim, SRC_FRONTEND, "POST", "/api/emergencies", "",
                            "{\"location_id\":9,\"severity\":\"Medium\",\"description\":\"concurrent http\"}", &o) == 201)
                w->ok_count++;
            sb_free(&o);
        }
        plat_mutex_unlock(w->lock);
    }
    w->done = 1;
}

static void worker_dispatch(void *arg) {
    Worker *w = (Worker *)arg;
    int i;
    for (i = 0; i < w->iterations; i++) {
        plat_mutex_lock(w->lock);
        if (w->use_cli) {
            cli_execute(w->sim, "assess");
            if (cli_execute(w->sim, "process-next") == CLI_OK) w->ok_count++;
        } else {
            StrBuf o;
            sb_init(&o);
            if (w->sim->incoming.size) {
                char path[64];
                int front;
                queue_peek(&w->sim->incoming, &front);
                snprintf(path, sizeof path, "/api/emergencies/EM-%d/assess", front);
                api_execute(w->sim, SRC_FRONTEND, "POST", path, "", "", &o);
            }
            sb_reset(&o);
            if (api_execute(w->sim, SRC_FRONTEND, "POST", "/api/simulation/dispatch", "", "", &o) == 200) w->ok_count++;
            sb_free(&o);
        }
        plat_mutex_unlock(w->lock);
    }
    w->done = 1;
}

static void wait_done(Worker *a, Worker *b) {
    int spins = 0;
    while ((!a->done || !b->done) && spins++ < 3000) plat_sleep_ms(5);
}

static void test_concurrent_interfaces(void) {
    static Simulation s;
    PlatMutex *lock = plat_mutex_create();
    Worker a, b;
    long seq0;
    int i, j, ids_unique = 1, teams_unique = 1, busy = 0;
    Emergency *all[MAX_EMERGENCIES];
    int n;
    remove(TEST_STATE);
    sim_init(&s, TEST_STATE);
    seq0 = bus_latest_seq();

    memset(&a, 0, sizeof a);
    memset(&b, 0, sizeof b);
    a.sim = b.sim = &s;
    a.lock = b.lock = lock;
    a.iterations = b.iterations = 60;
    a.use_cli = 1;
    CHECK(plat_thread_start(worker_report, &a) == 0);
    CHECK(plat_thread_start(worker_report, &b) == 0);
    wait_done(&a, &b);
    CHECK(a.done && b.done && a.ok_count == 60 && b.ok_count == 60);
    CHECK(s.emergencies.size == 8 + 120 && s.incoming.size == 3 + 120);
    CHECK(bus_latest_seq() == seq0 + 120);                              /* exactly one event per operation */
    n = hashmap_collect(&s.emergencies, all, MAX_EMERGENCIES);
    for (i = 0; i < n; i++)
        for (j = i + 1; j < n; j++)
            if (all[i]->id == all[j]->id || all[i]->seq == all[j]->seq) ids_unique = 0;
    CHECK(n == 128 && ids_unique);

    /* both interfaces dispatch at the same time: every team at most once */
    memset(&a, 0, sizeof a);
    memset(&b, 0, sizeof b);
    a.sim = b.sim = &s;
    a.lock = b.lock = lock;
    a.iterations = b.iterations = 10;
    a.use_cli = 1;
    CHECK(plat_thread_start(worker_dispatch, &a) == 0);
    CHECK(plat_thread_start(worker_dispatch, &b) == 0);
    wait_done(&a, &b);
    CHECK(a.done && b.done);
    CHECK(a.ok_count + b.ok_count == 6);                               /* 6 teams, then dispatch fails */
    for (i = 0; i < s.op_count; i++)
        for (j = i + 1; j < s.op_count; j++)
            if (s.ops[i].team_id == s.ops[j].team_id || s.ops[i].emergency_id == s.ops[j].emergency_id) teams_unique = 0;
    for (i = 0; i < s.teams.count; i++) if (!s.teams.items[i].available) busy++;
    CHECK(teams_unique && s.op_count == 6 && busy == 6 && teams_available_count(&s.teams) == 0);
    for (i = 0; i < s.priority.size; i++) {                               /* heap property intact */
        int l = 2 * i + 1, r = 2 * i + 2;
        if (l < s.priority.size) CHECK(!heap_less(&s.priority.items[l], &s.priority.items[i]));
        if (r < s.priority.size) CHECK(!heap_less(&s.priority.items[r], &s.priority.items[i]));
    }
    /* persisted state matches memory */
    {
        static Simulation r;
        sim_init(&r, TEST_STATE);
        CHECK(r.emergencies.size == s.emergencies.size && r.op_count == s.op_count && r.priority.size == s.priority.size);
        sim_free(&r);
    }
    sim_free(&s);
    plat_mutex_destroy(lock);
    remove(TEST_STATE);
}



static int road_code_blocked(Simulation *s, const char *code) {
    int u, v;
    Edge *e;
    if (graph_road_by_code(&s->graph, code, &u, &v) != 0) return -1;
    e = graph_find_edge(&s->graph, u, v);
    return e ? e->blocked : -1;
}

/* Feeds `script` to the numbered menu and returns its result code. */
static int run_menu_script(Simulation *s, PlatMutex *mu, const char *script) {
    FILE *in = tmpfile();
    volatile int stop = 0;
    CliContext ctx;
    int rc;
    if (!in) return -1;
    fputs(script, in);
    rewind(in);
    ctx.sim = s;
    ctx.lock = mu;
    ctx.stop = &stop;
    ctx.port = 0;
    rc = menu_run(&ctx, in, 0);
    fclose(in);
    return rc;
}

static void test_numbered_menu(void) {
    static Simulation s;
    PlatMutex *mu = plat_mutex_create();
    FILE *out = tmpfile();
    char text[200000];
    size_t len = 0;
    long seq0;
    int before;
    remove(TEST_STATE);
    sim_init(&s, TEST_STATE);
    if (out) log_configure(out, 1, 0);
    seq0 = bus_latest_seq();

    /* invalid choices, empty lines, a cancelled report and EOF: nothing changes, nothing is published */
    before = s.emergencies.size;
    CHECK(run_menu_script(&s, mu, "\n99\n-1\n1\n0\n1\n6\n0\n") == MENU_EOF);
    CHECK(s.emergencies.size == before && bus_latest_seq() == seq0);

    /* 1. report: location by number, severity by number, description with spaces */
    CHECK(run_menu_script(&s, mu, "1\n6\n1\nBuilding collapse near the market\n") == MENU_EOF);
    CHECK(s.emergencies.size == before + 1 && s.incoming.size == 4 && bus_latest_seq() == seq0 + 1);
    CHECK(last_event_has("\"type\":\"EMERGENCY_CREATED\"") && last_event_has("\"source\":\"TERMINAL\""));
    {
        Emergency *e = hashmap_search(&s.emergencies, "EM-1009", NULL);
        CHECK(e && e->severity == SEV_CRITICAL && e->location_id == 5 && strcmp(e->description, "Building collapse near the market") == 0);
    }
    /* invalid inputs are re-asked, location/severity by name; empty description refused */
    CHECK(run_menu_script(&s, mu, "1\nAtlantis\n13\nfenwick\n7\nhigh\n\nRock slide\n") == MENU_EOF);
    CHECK(s.emergencies.size == before + 2 && bus_latest_seq() == seq0 + 2);
    {
        Emergency *e = hashmap_search(&s.emergencies, "EM-1010", NULL);
        CHECK(e && e->severity == SEV_HIGH && e->location_id == 11);
    }
    /* over-long line is consumed completely and does not skip the next prompt */
    {
        static char script[2000];
        int i, n = 0;
        n += sprintf(script + n, "1\n2\n4\n");
        for (i = 0; i < 700; i++) script[n++] = 'x';
        n += sprintf(script + n, "\nshort description\n");
        script[n] = '\0';
        CHECK(run_menu_script(&s, mu, script) == MENU_EOF);
        CHECK(s.emergencies.size == before + 3);
        CHECK(hashmap_search(&s.emergencies, "EM-1011", NULL) &&
              strcmp(hashmap_search(&s.emergencies, "EM-1011", NULL)->description, "short description") == 0);
    }

    /* 4. assess: Enter = FRONT; a typed non-front ID fails with OPERATION_FAILED */
    CHECK(run_menu_script(&s, mu, "2\n3\n\n") == MENU_EOF);
    CHECK(last_event_has("\"type\":\"EMERGENCY_ASSESSED\"") && last_event_has("EM-1005") && s.priority.size == 5);
    CHECK(run_menu_script(&s, mu, "2\n3\nEM-1009\n") == MENU_EOF);
    CHECK(last_event_has("\"type\":\"OPERATION_FAILED\"") && s.priority.size == 5);

    /* 5. process highest priority: heap root EM-1001 gets the nearest team */
    CHECK(run_menu_script(&s, mu, "2\n4\n") == MENU_EOF);
    CHECK(last_event_has("\"type\":\"TEAM_ASSIGNED\"") && last_event_has("EM-1001"));
    CHECK(sim_find_operation(&s, 1001) != NULL && s.priority.size == 4);
    /* 6. dispatch: list item 2 is not the root -> failure, item 1 succeeds */
    seq0 = bus_latest_seq();
    CHECK(run_menu_script(&s, mu, "2\n5\n2\n") == MENU_EOF);   /* refused before execution: names the heap root */
    CHECK(bus_latest_seq() == seq0 && s.priority.size == 4);
    CHECK(run_menu_script(&s, mu, "2\n5\n1\n") == MENU_EOF);
    CHECK(last_event_has("\"type\":\"TEAM_ASSIGNED\"") && last_event_has("EM-1004") && s.priority.size == 3);

    /* 11. block R03 (used by EM-1001's route) and accept the reroute */
    CHECK(run_menu_script(&s, mu, "3\n2\nR03\ny\n") == MENU_EOF);
    CHECK(road_code_blocked(&s, "R03") == 1);
    CHECK(last_event_has("\"type\":\"ROUTE_RECALCULATED\"") && !sim_find_operation(&s, 1001)->route_blocked);
    /* 12. reopen: bad ID re-asked, then 3 */
    CHECK(run_menu_script(&s, mu, "3\n3\nR99\n3\n") == MENU_EOF);
    CHECK(road_code_blocked(&s, "R03") == 0 && last_event_has("\"type\":\"ROAD_REOPENED\""));

    /* 8 / 9. add team, then move it */
    CHECK(run_menu_script(&s, mu, "2\n8\nEcho Unit\n7\n") == MENU_EOF);
    CHECK(last_event_has("\"type\":\"TEAM_ADDED\"") && s.teams.count == 7 && s.teams.items[6].location_id == 6);
    CHECK(run_menu_script(&s, mu, "2\n9\n7\n12\n") == MENU_EOF);
    CHECK(last_event_has("\"type\":\"TEAM_UPDATED\"") && s.teams.items[6].location_id == 11);

    /* 13-15 algorithms, 3 search */
    CHECK(run_menu_script(&s, mu, "5\n1\nfenwick\ncedar heights\n") == MENU_EOF);
    CHECK(last_event_has("\"type\":\"ROUTE_CALCULATED\"") && last_event_has("\"path_names\""));
    CHECK(run_menu_script(&s, mu, "5\n2\n2\n") == MENU_EOF && last_event_has("\"type\":\"BFS_COMPLETED\""));
    CHECK(run_menu_script(&s, mu, "5\n3\n1\n") == MENU_EOF && last_event_has("\"type\":\"GREEDY_EVALUATED\""));
    CHECK(run_menu_script(&s, mu, "2\n2\n1004\n") == MENU_EOF && last_event_has("\"type\":\"HASH_SEARCH\""));

    /* 17. complete EM-1001 (first active operation), 18 history, 16/19 submenus (views publish nothing) */
    before = s.history.size;
    CHECK(run_menu_script(&s, mu, "2\n6\n1\n") == MENU_EOF);
    CHECK(last_event_has("\"type\":\"RESCUE_COMPLETED\"") && s.history.size == before + 1);
    seq0 = bus_latest_seq();
    CHECK(run_menu_script(&s, mu, "2\n1\n7\n10\n0\n3\n1\n0\n5\n4\n1\n2\n3\n4\n5\n9\n0\n0\n4\n4\n0\n") == MENU_EOF);
    CHECK(bus_latest_seq() == seq0);
    /* simulation controls: start, pause, reset (confirmed) */
    CHECK(run_menu_script(&s, mu, "4\n1\n2\n0\n") == MENU_EOF && s.status == SIM_PAUSED);
    CHECK(run_menu_script(&s, mu, "4\n5\nn\n0\n") == MENU_EOF && s.history.size == before + 1);
    CHECK(run_menu_script(&s, mu, "4\n5\ny\n0\n") == MENU_EOF);
    CHECK(last_event_has("\"type\":\"SIMULATION_RESET\"") && s.emergencies.size == 8);

    /* text commands still work at the menu prompt; exit submenu */
    CHECK(run_menu_script(&s, mu, "show heap\n") == MENU_EOF);
    CHECK(run_menu_script(&s, mu, "6\n0\n0\n1\n") == MENU_CLOSED);
    CHECK(run_menu_script(&s, mu, "6\n2\n") == MENU_SHUTDOWN);

    if (out) {
        fflush(out);
        rewind(out);
        len = fread(text, 1, sizeof text - 1, out);
        text[len] = '\0';
        CHECK(strstr(text, "MAIN MENU") && strstr(text, "2. Manage Emergencies & Rescue") && strstr(text, "5. DSA Demonstration") && strstr(text, "6. Exit") && !strstr(text, "19."));
        CHECK(strstr(text, "Invalid choice \"99\""));
        CHECK(strstr(text, "is not a location on the list"));
        CHECK(strstr(text, "[QUEUE]") && strstr(text, "[HASH TABLE]") && strstr(text, "[MIN HEAP]"));
        CHECK(strstr(text, "[GREEDY]") && strstr(text, "[LINKED LIST]") && strstr(text, "[GRAPH]"));
        CHECK(strstr(text, "prev[") && strstr(text, "visit order"));          /* menu algorithm runs are detailed */
        CHECK(strstr(text, "Result: SUCCESS") && strstr(text, "Result: FAILED - nothing was changed"));
        CHECK(strstr(text, "DATA STRUCTURES") && strstr(text, "SIMULATION STATUS") && strstr(text, "EMERGENCIES & RESCUE") && strstr(text, "ROADS & LOCATIONS") && strstr(text, "DSA DEMONSTRATION"));
        fclose(out);
    }
    log_configure(NULL, 0, 0);
    sim_free(&s);
    plat_mutex_destroy(mu);
    remove(TEST_STATE);
}


/* "HH:MM:SS.mmm" anywhere in the text = a timestamped log line. */
static int has_timestamp(const char *t) {
    for (; t[0] && t[1]; t++) {
        if (isdigit((unsigned char)t[0]) && isdigit((unsigned char)t[1]) && t[2] == ':' && isdigit((unsigned char)t[3]) &&
            isdigit((unsigned char)t[4]) && t[5] == ':' && isdigit((unsigned char)t[6]) && isdigit((unsigned char)t[7]) &&
            t[8] == '.' && isdigit((unsigned char)t[9]))
            return 1;
    }
    return 0;
}

static size_t read_capture(FILE *out, char *text, size_t cap, long from) {
    size_t len;
    fflush(out);
    fseek(out, from, SEEK_SET);
    len = fread(text, 1, cap - 1, out);
    text[len] = '\0';
    fseek(out, 0, SEEK_END);
    return len;
}

/* The default server terminal: clean result screens, no internal logs - same operations, events and saves. */
static void test_clean_terminal(void) {
    static Simulation s;
    static char text[200000];
    PlatMutex *mu = plat_mutex_create();
    FILE *out = tmpfile();
    long seq0, mark;
    remove(TEST_STATE);
    sim_init(&s, TEST_STATE);
    if (!out) { CHECK(out != NULL); return; }
    log_configure(out, 1, 0);
    log_set_detail(0);
    log_set_verbose(0);
    seq0 = bus_latest_seq();

    /* report from the menu */
    CHECK(run_menu_script(&s, mu, "1\n6\n1\nBuilding collapse\n") == MENU_EOF);
    CHECK(bus_latest_seq() == seq0 + 1 && last_event_has("\"type\":\"EMERGENCY_CREATED\"") && last_event_has("\"queue_trace\""));
    CHECK(s.incoming.size == 4);
    {
        Simulation s2;                                                   /* persisted exactly as before */
        CHECK(sim_init(&s2, TEST_STATE) == 0 && hashmap_search(&s2.emergencies, "EM-1009", NULL) != NULL);
        sim_free(&s2);
    }
    /* assess, process, block + reroute, reopen, complete */
    CHECK(run_menu_script(&s, mu, "2\n3\n\n4\n0\n3\n2\nR03\ny\n3\nR03\n0\n2\n6\n1\n10\n") == MENU_EOF);
    CHECK(s.history.size == 2 && last_event_has("\"type\":\"RESCUE_COMPLETED\""));
    /* failure screens */
    CHECK(run_menu_script(&s, mu, "2\n5\n2\n2\nEM-4242\n") == MENU_EOF);
    /* algorithms: concise by default, full trace when requested */
    mark = ftell(out);
    CHECK(run_menu_script(&s, mu, "5\n1\nfenwick\ncedar heights\n\n2\n2\n\n3\n1\n\n") == MENU_EOF);
    read_capture(out, text, sizeof text, mark);
    CHECK(strstr(text, "SHORTEST PATH (DIJKSTRA)") && strstr(text, "Total distance") && strstr(text, "Shortest path"));
    CHECK(strstr(text, "BREADTH-FIRST SEARCH RESULT") && strstr(text, "Reachable         : 12 of 12"));
    CHECK(strstr(text, "GREEDY ALLOCATION RESULT") && strstr(text, "Selected team"));
    CHECK(!strstr(text, "relax ") && !strstr(text, "[DIJKSTRA]") && !strstr(text, "enqueue ") && !has_timestamp(text));
    mark = ftell(out);
    CHECK(run_menu_script(&s, mu, "5\n1\nfenwick\ncedar heights\ny\n") == MENU_EOF);
    read_capture(out, text, sizeof text, mark);
    CHECK(strstr(text, "relax ") && strstr(text, "prev[") && strstr(text, "visit order") && strstr(text, "SHORTEST PATH"));
    CHECK(!log_detail() && !log_verbose());                              /* trace was for that run only */
    /* frontend operations: really executed, published and saved - but the terminal prints nothing at all,
     * in clean mode and even with detailed traces switched on */
    {
        static const char *const bodies[] = {
            "{\"location_id\":7,\"severity\":\"High\",\"description\":\"Frontend report\"}",
            "{\"location_id\":10,\"severity\":\"Low\",\"description\":\"Frontend report 2\"}" };
        int pass;
        for (pass = 0; pass < 2; pass++) {
            StrBuf r;
            int before = s.emergencies.size, failed;
            long seq_before = bus_latest_seq();
            log_set_detail(pass);
            mark = ftell(out);
            sb_init(&r);
            CHECK(api_execute(&s, SRC_FRONTEND, "POST", "/api/emergencies", "", bodies[pass], &r) == 201);
            sb_free(&r);
            CHECK(s.emergencies.size == before + 1 && last_event_has("\"source\":\"FRONTEND\""));
            CHECK(bus_latest_seq() == seq_before + 1);                    /* SSE event still published */
            sb_init(&r);                                                   /* failing frontend request: silent too */
            failed = api_execute(&s, SRC_FRONTEND, "POST", "/api/emergencies", "", "{\"severity\":\"High\"}", &r);
            CHECK(failed >= 400);
            sb_free(&r);
            sb_init(&r);                                                   /* frontend algorithm run: silent */
            CHECK(api_execute(&s, SRC_FRONTEND, "POST", "/api/algorithms/dijkstra", "", "{\"source\":0,\"target\":9}", &r) == 200);
            sb_free(&r);
            read_capture(out, text, sizeof text, mark);
            CHECK(text[0] == '\0');                                       /* terminal visually unchanged */
            CHECK(!log_muted());
            {
                Simulation s2;                                             /* persisted */
                CHECK(sim_init(&s2, TEST_STATE) == 0 && s2.emergencies.size == s.emergencies.size);
                sim_free(&s2);
            }
        }
        log_set_detail(0);
    }
    /* simulation controls: trace toggle on -> detailed logs appear; off again */
    mark = ftell(out);
    CHECK(run_menu_script(&s, mu, "4\n6\n0\n1\n2\n1\nTraced report\n4\n6\n0\n") == MENU_EOF);
    read_capture(out, text, sizeof text, mark);
    CHECK(strstr(text, "Detailed DSA trace output is now ON") && strstr(text, "[HASH TABLE]") && has_timestamp(text));
    CHECK(!log_detail());
    /* text commands in clean mode: one-line outcome */
    mark = ftell(out);
    CHECK(cli_execute(&s, "report old low \"text command\"") == CLI_OK);
    CHECK(cli_execute(&s, "dispatch EM-4242") == CLI_ERROR);
    read_capture(out, text, sizeof text, mark);
    CHECK(strstr(text, "Done: ") && strstr(text, "Error: "));

    /* the whole clean session: results shown, no developer logs */
    read_capture(out, text, sizeof text, 0);
    CHECK(strstr(text, "EMERGENCY REPORTED SUCCESSFULLY") && strstr(text, "Emergency ID      : EM-1009"));
    CHECK(strstr(text, "Location          : Old Town") && strstr(text, "Severity          : Critical"));
    CHECK(strstr(text, "Description       : Building collapse") && strstr(text, "Status            : Queued"));
    CHECK(strstr(text, "EMERGENCY ASSESSED") && strstr(text, "RESCUE TEAM ASSIGNED") && strstr(text, "Starting location"));
    CHECK(strstr(text, "ROAD BLOCKED SUCCESSFULLY") && strstr(text, "Road              : R03") && strstr(text, "Status            : Blocked"));
    CHECK(strstr(text, "ROUTE RECALCULATED") && strstr(text, "ROAD REOPENED SUCCESSFULLY"));
    CHECK(strstr(text, "RESCUE COMPLETED") && strstr(text, "Team availability : Available"));
    CHECK(strstr(text, "RESCUE HISTORY"));
    CHECK(strstr(text, "OPERATION FAILED") && strstr(text, "only the heap root can be dispatched"));
    {
        /* everything before the trace requests must be free of internal logs */
        char *cut = strstr(text, "Show the detailed step-by-step execution trace? [y/N]: y");
        if (cut) *cut = '\0';
        CHECK(!has_timestamp(text));
        CHECK(!strstr(text, "[HASH TABLE]") && !strstr(text, "[QUEUE]") && !strstr(text, "[MIN HEAP]") && !strstr(text, "[EVENT]"));
        CHECK(!strstr(text, "INFO ") && !strstr(text, "SUCCESS ") && !strstr(text, "state persisted") && !strstr(text, "swap ["));
        CHECK(!strstr(text, "Result: SUCCESS"));
    }

    fclose(out);
    log_configure(NULL, 0, 0);
    log_set_detail(1);
    sim_free(&s);
    plat_mutex_destroy(mu);
    remove(TEST_STATE);
}


#define REPLAY_TEST_PATH "data/test_replay.txt"

static int frames_count_after(long after) {
    StrBuf b;
    int n = 0;
    const char *p;
    sb_init(&b);
    replay_write_frames(&b, after, REPLAY_PAGE_MAX);
    for (p = b.data; p && (p = strstr(p, "{\"seq\":")) != NULL; p++) n++;
    sb_free(&b);
    return n;
}

static int latest_frame_has(const char *needle) {
    StrBuf b;
    int ok;
    sb_init(&b);
    replay_write_frames(&b, replay_latest_seq() - 1, 1);
    ok = b.data && strstr(b.data, needle) != NULL;
    sb_free(&b);
    return ok;
}

static int exec_front(Simulation *s, const char *method, const char *path, const char *query, const char *body, StrBuf *keep) {
    StrBuf r;
    int st;
    sb_init(&r);
    st = api_execute(s, SRC_FRONTEND, method, path, query, body, &r);
    if (keep) { sb_reset(keep); sb_append(keep, r.data ? r.data : ""); }
    sb_free(&r);
    return st;
}

static void test_replay_recorder(void) {
    static Simulation s;
    StrBuf st1, st2;
    long seq0;
    int i, frames_before, ticks;
    remove(TEST_STATE);
    remove(REPLAY_TEST_PATH);
    sim_init(&s, TEST_STATE);
    CHECK(replay_init(REPLAY_TEST_PATH) == 0 && replay_enabled() && replay_count() == 0);
    sb_init(&st1);
    sb_init(&st2);

    /* every successful state change from either interface records exactly one frame */
    CHECK(exec_front(&s, "POST", "/api/emergencies", "", "{\"location_id\":5,\"severity\":\"Critical\",\"description\":\"Replay report\"}", NULL) == 201);
    CHECK(replay_count() == 1 && latest_frame_has("\"type\":\"EMERGENCY_CREATED\"") && latest_frame_has("\"source\":\"FRONTEND\""));
    CHECK(latest_frame_has("[1009,5,\"Critical\",\"Queued\",\"Replay report\"]") && latest_frame_has("\"queue\":[1005,1006,1007,1009]"));
    CHECK(cli_execute(&s, "assess") == CLI_OK);
    CHECK(replay_count() == 2 && latest_frame_has("\"type\":\"EMERGENCY_ASSESSED\"") && latest_frame_has("\"source\":\"TERMINAL\""));
    {
        /* priority order comes from the real heap: EM-1001, EM-1004 critical; then High, Medium, Low */
        StrBuf b;
        sb_init(&b);
        CHECK(exec_front(&s, "GET", "/api/state", "", "", &b) == 200);
        CHECK(strstr(b.data, "\"heap_order\":[\"EM-1001\",\"EM-1004\",\"EM-1002\",\"EM-1003\",\"EM-1005\"]") != NULL);
        CHECK(latest_frame_has("\"order\":[1001,1004,1002,1003,1005]") && s.priority.size == 5);   /* live heap untouched */
        sb_free(&b);
    }
    CHECK(cli_execute(&s, "process-next") == CLI_OK);
    CHECK(replay_count() == 3 && latest_frame_has("\"type\":\"TEAM_ASSIGNED\"") && latest_frame_has("\"entity\":\"EM-1001\""));
    CHECK(latest_frame_has("\"ops\":[[1001,3,[1,9],3,0.00,0,0]]"));                 /* the real Dijkstra route */
    CHECK(cli_execute(&s, "block-road R03") == CLI_OK && latest_frame_has("\"blocked\":[\"R03\"") &&
          latest_frame_has("\"type\":\"ROAD_BLOCKED\"") && latest_frame_has(",0,1]]"));   /* route_blocked flag */
    CHECK(cli_execute(&s, "reroute EM-1001") == CLI_OK && latest_frame_has("\"type\":\"ROUTE_RECALCULATED\""));
    CHECK(cli_execute(&s, "open-road R03") == CLI_OK && latest_frame_has("\"type\":\"ROAD_REOPENED\""));
    frames_before = replay_count();

    /* reads, algorithms and failures record nothing; reading the recording changes nothing */
    exec_front(&s, "GET", "/api/state", "", "", &st1);
    CHECK(exec_front(&s, "GET", "/api/replay", "after=0&limit=3", "", &st2) == 200);
    CHECK(strstr(st2.data, "\"count\":6") && frames_count_after(0) == 6);
    {
        int n = 0;
        const char *p;
        for (p = st2.data; (p = strstr(p, "{\"seq\":")) != NULL; p++) n++;
        CHECK(n == 3);                                                              /* limit honoured */
    }
    CHECK(exec_front(&s, "GET", "/api/replay", "after=4", "", &st2) == 200 && strstr(st2.data, "{\"seq\":5,") &&
          !strstr(st2.data, "{\"seq\":4,"));
    CHECK(cli_execute(&s, "dijkstra 0 9") == CLI_OK && cli_execute(&s, "bfs 0") == CLI_OK && cli_execute(&s, "search 1004") == CLI_OK);
    CHECK(cli_execute(&s, "assess EM-1009") == CLI_ERROR);                          /* failure */
    exec_front(&s, "GET", "/api/state", "", "", &st2);
    CHECK(replay_count() == frames_before);
    {
        /* the replay endpoint itself never alters the simulation */
        long before_seq = bus_latest_seq();
        exec_front(&s, "GET", "/api/state", "", "", &st1);
        exec_front(&s, "GET", "/api/replay", "", "", &st2);
        exec_front(&s, "GET", "/api/replay", "after=2&limit=1", "", &st2);
        exec_front(&s, "GET", "/api/state", "", "", &st2);
        CHECK(strcmp(st1.data, st2.data) == 0 && bus_latest_seq() == before_seq && replay_count() == frames_before);
    }

    /* movement: one frame per tick in which a team moved, recorded positions increase; arrival is a timeline event */
    CHECK(sim_start(&s) == SIM_OK);
    seq0 = replay_latest_seq();
    ticks = 0;
    for (i = 0; i < 40 && !sim_find_operation(&s, 1001)->arrived; i++) {
        int prev = s.next_event_id;
        sim_tick(&s);
        api_after_tick(&s, prev);
        ticks++;
    }
    CHECK(sim_find_operation(&s, 1001)->arrived);
    CHECK(frames_count_after(seq0) == ticks);                                       /* each tick moved the team */
    CHECK(latest_frame_has("\"type\":\"TEAM_ARRIVED\"") && latest_frame_has("\"entity\":\"EM-1001\""));
    {
        StrBuf b;
        sb_init(&b);
        replay_write_frames(&b, seq0, REPLAY_PAGE_MAX);
        CHECK(strstr(b.data, "\"type\":\"TEAM_EN_ROUTE\"") && strstr(b.data, "\"kind\":\"tick\""));
        sb_free(&b);
    }
    seq0 = replay_latest_seq();
    { int prev = s.next_event_id; sim_tick(&s); api_after_tick(&s, prev); }
    CHECK(replay_latest_seq() == seq0);                                             /* nothing moved: no frame */
    CHECK(cli_execute(&s, "complete EM-1001") == CLI_OK && latest_frame_has("\"type\":\"RESCUE_COMPLETED\"") &&
          latest_frame_has("\"completed\":2") && latest_frame_has("\"ops\":[]"));

    /* persistence: the recording survives a restart and sequence numbers continue */
    {
        long latest = replay_latest_seq();
        int count = replay_count();
        CHECK(replay_init(REPLAY_TEST_PATH) == 0 && replay_count() == count && replay_latest_seq() == latest);
        CHECK(cli_execute(&s, "pause") == CLI_OK && replay_latest_seq() == latest + 1);
    }
    /* bounded: oldest frames are evicted, the file is compacted */
    for (i = 0; i < REPLAY_MAX + 20; i++) replay_add(s.tick, REPLAY_TICK, "TEAM_MOVED", "SIMULATION", "", "", "{}");
    CHECK(replay_count() == REPLAY_MAX && replay_oldest_seq() == replay_latest_seq() - REPLAY_MAX + 1);
    {
        long latest = replay_latest_seq();
        CHECK(replay_init(REPLAY_TEST_PATH) == 0 && replay_count() == REPLAY_MAX && replay_latest_seq() == latest);
    }
    replay_clear();
    CHECK(replay_count() == 0);

    replay_shutdown();
    CHECK(!replay_enabled());
    sb_free(&st1);
    sb_free(&st2);
    sim_free(&s);
    remove(TEST_STATE);
    remove(REPLAY_TEST_PATH);
}

int main(void) {
    printf("Disaster Response Simulator - test suite\n\n");
    RUN(test_graph_insert_and_search);
    RUN(test_graph_block_reopen);
    RUN(test_heap_priority_order);
    RUN(test_heap_update_priority);
    RUN(test_queue_fifo);
    RUN(test_hash_collisions);
    RUN(test_hash_update_delete);
    RUN(test_linked_list);
    RUN(test_dijkstra_shortest);
    RUN(test_dijkstra_blocked);
    RUN(test_dijkstra_unreachable);
    RUN(test_bfs_traversal);
    RUN(test_bfs_after_roadblock);
    RUN(test_greedy_nearest);
    RUN(test_greedy_no_team);
    RUN(test_seed_scenario);
    RUN(test_full_lifecycle);
    RUN(test_dispatch_no_reachable_team);
    RUN(test_json_parsing);
    RUN(test_api_endpoints);
    RUN(test_cli_tokenizer);
    RUN(test_road_codes);
    RUN(test_event_bus);
    RUN(test_cli_commands);
    RUN(test_shared_state_two_interfaces);
    RUN(test_concurrent_interfaces);
    RUN(test_numbered_menu);
    RUN(test_clean_terminal);
    RUN(test_replay_recorder);
    printf("\n%d checks, %d failures\n", g_checks, g_failures);
    return g_failures ? 1 : 0;
}
