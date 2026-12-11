#include <ctype.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "api.h"
#include "cli.h"
#include "eventbus.h"
#include "logger.h"


static int g_prompt_enabled = 0;

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

static int ieq(const char *a, const char *b) {
    while (*a && *b) {
        if (tolower((unsigned char)*a) != tolower((unsigned char)*b)) return 0;
        a++;
        b++;
    }
    return *a == *b;
}

static int istarts(const char *s, const char *prefix) {
    while (*prefix) {
        if (tolower((unsigned char)*s) != tolower((unsigned char)*prefix)) return 0;
        s++;
        prefix++;
    }
    return 1;
}

static int icontains(const char *hay, const char *needle) {
    size_t n = strlen(needle);
    if (!n) return 0;
    for (; *hay; hay++)
        if (istarts(hay, needle)) return 1;
    (void)n;
    return 0;
}

static int is_number(const char *s) {
    if (!*s) return 0;
    for (; *s; s++) if (!isdigit((unsigned char)*s)) return 0;
    return 1;
}

static void cli_error(const char *fmt, const char *a) {
    char text[400];
    if (log_detail()) { log_msg(LOG_ERROR, "CLI", NULL, fmt, a ? a : ""); return; }
    snprintf(text, sizeof text, fmt, a ? a : "");
    log_raw("  Error: %s\n", text);
}

/* Variadic form: timestamped ERROR line in trace mode, a plain "Error:" line otherwise. */
static void cli_errorf(const char *entity, const char *fmt, ...) {
    char text[400];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(text, sizeof text, fmt, ap);
    va_end(ap);
    if (log_detail()) log_msg(LOG_ERROR, "CLI", entity, "%s", text);
    else log_raw("  Error: %s\n", text);
}

/* Clean mode: text commands print a one-line outcome (the menu prints its own result screens). */
static int g_text_summary = 1;
void cli_set_text_summary(int on) { g_text_summary = on; }

static const char *vname(const Simulation *s, int v) {
    return graph_valid_vertex(&s->graph, v) ? s->graph.v[v].name : "?";
}

int cli_tokenize(const char *line, char argv[][CLI_TOKEN_LEN], int max) {
    int argc = 0;
    const char *p = line;
    while (*p) {
        int len = 0;
        while (*p && isspace((unsigned char)*p)) p++;
        if (!*p) break;
        if (argc >= max) return -1;
        while (*p && !isspace((unsigned char)*p)) {
            if (*p == '"' || *p == '\'') {
                char q = *p++;
                while (*p && *p != q) {
                    if (q == '"' && *p == '\\' && (p[1] == '"' || p[1] == '\\')) p++;
                    if (len + 1 >= CLI_TOKEN_LEN) return -1;
                    argv[argc][len++] = *p++;
                }
                if (*p != q) return -1;          /* unterminated quote */
                p++;
            } else {
                if (len + 1 >= CLI_TOKEN_LEN) return -1;
                argv[argc][len++] = *p++;
            }
        }
        argv[argc][len] = '\0';
        argc++;
    }
    return argc;
}

/* Location by id, exact name, unique prefix or unique substring (case-insensitive). */
int cli_resolve_location(const Simulation *s, const char *arg) {
    int i, match = -1, count = 0;
    if (is_number(arg)) {
        i = atoi(arg);
        return graph_valid_vertex(&s->graph, i) ? i : -1;
    }
    for (i = 0; i < s->graph.count; i++) if (ieq(s->graph.v[i].name, arg)) return i;
    for (i = 0; i < s->graph.count; i++)
        if (istarts(s->graph.v[i].name, arg)) { match = i; count++; }
    if (count == 1) return match;
    count = 0;
    for (i = 0; i < s->graph.count; i++)
        if (icontains(s->graph.v[i].name, arg)) { match = i; count++; }
    return count == 1 ? match : -1;
}

#define resolve_location cli_resolve_location

static int need_location(const Simulation *s, const char *arg) {
    int v = resolve_location(s, arg);
    if (v < 0) {
        int i;
        cli_errorf(NULL, "unknown or ambiguous location \"%s\". Known locations:", arg);
        for (i = 0; i < s->graph.count; i++) log_raw("    %2d  %s\n", i, s->graph.v[i].name);
    }
    return v;
}

/* "1004", "em-1004" or "EM-1004" -> "EM-1004" */
void cli_normalize_code(const char *arg, char *out, size_t n) {
    size_t i;
    if (is_number(arg)) { snprintf(out, n, "EM-%s", arg); return; }
    for (i = 0; arg[i] && i + 1 < n; i++) out[i] = (char)toupper((unsigned char)arg[i]);
    out[i] = '\0';
}

#define normalize_code cli_normalize_code

RescueTeam *cli_resolve_team(Simulation *s, const char *arg) {
    int i, count = 0;
    RescueTeam *match = NULL;
    if (is_number(arg)) return teams_find(&s->teams, atoi(arg));
    for (i = 0; i < s->teams.count; i++) if (ieq(s->teams.items[i].name, arg)) return &s->teams.items[i];
    for (i = 0; i < s->teams.count; i++)
        if (istarts(s->teams.items[i].name, arg)) { match = &s->teams.items[i]; count++; }
    return count == 1 ? match : NULL;
}

#define resolve_team cli_resolve_team

/* Runs an operation through the shared API path with source TERMINAL. */
static int run_api(Simulation *s, const char *method, const char *path, const char *body) {
    StrBuf out;
    int status;
    sb_init(&out);
    status = api_execute(s, SRC_TERMINAL, method, path, "", body ? body : "", &out);
    sb_free(&out);
    if (!log_detail() && g_text_summary)
        log_raw("  %s %s\n", status < 400 ? "Done:" : "Failed:", api_last_message());
    return status < 400 ? CLI_OK : CLI_ERROR;
}

/* ------------------------------------------------------------------ */
/* Inspection: walk the real C structures                              */
/* ------------------------------------------------------------------ */

static void show_queue(Simulation *s) {
    QNode *n;
    log_raw("FIFO QUEUE (linked list, %d node%s)\n  FRONT", s->incoming.size, s->incoming.size == 1 ? "" : "s");
    for (n = s->incoming.front; n; n = n->next) {
        Emergency *e = sim_find_emergency(s, n->value);
        log_raw(" -> [EM-%d %s %s]", n->value, e ? severity_name(e->severity) : "?", e ? vname(s, e->location_id) : "?");
    }
    log_raw(" -> NULL   (REAR = %s)\n", s->incoming.rear ? "last node" : "NULL");
    if (!s->incoming.front) log_raw("  queue is empty\n");
}

static void show_heap(Simulation *s) {
    int i, level = 0;
    log_raw("MIN HEAP (array, size %d, capacity %d) - key = -score, ties by seq\n", s->priority.size, s->priority.capacity);
    log_raw("  idx  emergency  severity  score  key   seq  parent\n");
    for (i = 0; i < s->priority.size; i++) {
        const HeapNode *h = &s->priority.items[i];
        Emergency *e = sim_find_emergency(s, h->emergency_id);
        log_raw("  [%d]  EM-%-6d  %-8s  %5d  %4d  %4ld  %s\n", i, h->emergency_id, e ? severity_name(e->severity) : "?",
                -h->key, h->key, h->seq, i ? "" : "(root)");
    }
    if (!s->priority.size) { log_raw("  heap is empty\n"); return; }
    log_raw("  tree by level:");
    for (i = 0; i < s->priority.size; i++) {
        if (i == (1 << level) - 1) { log_raw("\n    L%d:", level); level++; }
        log_raw(" EM-%d", s->priority.items[i].emergency_id);
    }
    log_raw("\n");
}

static void show_hash(Simulation *s) {
    int i, used = 0, collisions = 0;
    log_raw("HASH TABLE (separate chaining, %d buckets, h = h*%d + c mod %d, %d records)\n", HASH_BUCKETS,
            HASH_MULTIPLIER, HASH_BUCKETS, s->emergencies.size);
    for (i = 0; i < HASH_BUCKETS; i++) {
        HashEntry *e;
        int len = 0;
        log_raw("  bucket %d:", i);
        for (e = s->emergencies.buckets[i]; e; e = e->next) {
            log_raw(" [%s %s] ->", e->key, status_name(e->value->status));
            len++;
        }
        log_raw(" NULL%s\n", len > 1 ? "   <- collision chain" : "");
        if (len) used++;
        if (len > 1) collisions += len - 1;
    }
    log_raw("  load factor %.2f, %d of %d buckets used, %d colliding record(s)\n",
            (double)s->emergencies.size / HASH_BUCKETS, used, HASH_BUCKETS, collisions);
}

static void show_history(Simulation *s) {
    HistoryNode *n;
    int i = 0;
    log_raw("RESCUE HISTORY (singly linked list, %d node%s)\n  HEAD\n", s->history.size, s->history.size == 1 ? "" : "s");
    for (n = s->history.head; n; n = n->next, i++)
        log_raw("   -> [%d] %s | %s | %s | %s\n", i, n->emergency_code, n->team_name, n->status, n->route);
    log_raw("   -> NULL\n");
}

static void show_roads(Simulation *s) {
    int pairs[MAX_VERTICES * 4][2];
    int i, n = graph_roads_sorted(&s->graph, pairs, MAX_VERTICES * 4);
    log_raw("ROADS (%d undirected edges)\n  code  from                      to                         km  status\n", n);
    for (i = 0; i < n; i++) {
        Edge *e = graph_find_edge(&s->graph, pairs[i][0], pairs[i][1]);
        log_raw("  R%02d   %-24s  %-24s  %3d  %s\n", i + 1, vname(s, pairs[i][0]), vname(s, pairs[i][1]),
                e ? e->weight : 0, e && e->blocked ? "BLOCKED" : "open");
    }
}

static void show_graph(Simulation *s) {
    int i;
    log_raw("GRAPH (adjacency lists, %d vertices, %d roads)\n", s->graph.count, s->graph.edge_count);
    for (i = 0; i < s->graph.count; i++) {
        Edge *e;
        log_raw("  [%2d] %-22s ->", i, s->graph.v[i].name);
        for (e = s->graph.v[i].head; e; e = e->next) {
            char code[ROAD_CODE_LEN];
            graph_road_code(&s->graph, i, e->to, code, sizeof code);
            log_raw(" %s:%d(%dkm%s)", code, e->to, e->weight, e->blocked ? ",X" : "");
        }
        log_raw(" -> NULL\n");
    }
    log_raw("  X = blocked. Use \"show roads\" for the road table.\n");
}

static void show_teams(Simulation *s) {
    int i;
    log_raw("RESCUE TEAMS (%d, %d available)\n  id  name              location                  availability  assignment\n",
            s->teams.count, teams_available_count(&s->teams));
    for (i = 0; i < s->teams.count; i++) {
        RescueTeam *t = &s->teams.items[i];
        Operation *op = sim_find_team_operation(s, t->id);
        char assign[64] = "-";
        if (op) snprintf(assign, sizeof assign, "EM-%d (%.1f/%d km%s)", op->emergency_id, op->progress, op->distance,
                         op->arrived ? ", arrived" : "");
        log_raw("  %-2d  %-16s  %-24s  %-12s  %s\n", t->id, t->name, vname(s, t->location_id),
                t->available ? "Available" : "Assigned", assign);
    }
}

static void show_ops(Simulation *s) {
    int i;
    log_raw("ACTIVE OPERATIONS (%d)\n", s->op_count);
    for (i = 0; i < s->op_count; i++) {
        Operation *op = &s->ops[i];
        char route[400];
        RescueTeam *t = teams_find(&s->teams, op->team_id);
        sim_route_string(s, op->path, op->path_len, route, sizeof route);
        log_raw("  EM-%d  %-14s %5.1f/%-3d km  %s%s\n      route: %s\n", op->emergency_id, t ? t->name : "?",
                op->progress, op->distance, op->arrived ? "arrived" : "en route",
                op->route_blocked ? "  ROUTE BLOCKED" : "", route);
        if (op->route_blocked) log_raw("      -> run: reroute EM-%d\n", op->emergency_id);
    }
    if (!s->op_count) log_raw("  none\n");
}

static void list_emergencies(Simulation *s, const char *filter) {
    Emergency *all[MAX_EMERGENCIES];
    int n = hashmap_collect(&s->emergencies, all, MAX_EMERGENCIES), i, shown = 0;
    log_raw("EMERGENCIES (%d records in the hash table)\n  id       location               severity  status       team            description\n", n);
    for (i = 0; i < n; i++) {
        Emergency *e = all[i];
        Operation *op = sim_find_operation(s, e->id);
        RescueTeam *t = op ? teams_find(&s->teams, op->team_id) : NULL;
        if (filter && !ieq(filter, status_name(e->status)) && !ieq(filter, severity_name(e->severity))) continue;
        log_raw("  %-8s %-21s  %-8s  %-11s  %-14s  %.44s%s\n", e->code, vname(s, e->location_id), severity_name(e->severity),
                status_name(e->status), t ? t->name : "-", e->description, strlen(e->description) > 44 ? "..." : "");
        shown++;
    }
    if (filter) log_raw("  %d shown (filter: %s)\n", shown, filter);
}

static void show_status(Simulation *s) {
    Emergency *all[MAX_EMERGENCIES];
    int n = hashmap_collect(&s->emergencies, all, MAX_EMERGENCIES), i, critical = 0, pending = 0;
    for (i = 0; i < n; i++) {
        if (all[i]->severity == SEV_CRITICAL && all[i]->status != ST_COMPLETED) critical++;
        if (all[i]->status <= ST_PRIORITISED) pending++;
    }
    log_raw("SIMULATION %s, tick %ld\n", sim_status_name(s->status), s->tick);
    log_raw("  emergencies %d (critical open %d, pending %d) | queue %d | heap %d | active ops %d\n", n, critical,
            pending, s->incoming.size, s->priority.size, s->op_count);
    log_raw("  teams available %d/%d | completed rescues %d | roads %d\n", teams_available_count(&s->teams),
            s->teams.count, s->history.size, s->graph.edge_count);
    log_raw("  live events published %ld | detailed logs %s | verbose %s | state file %s\n", bus_latest_seq(),
            log_detail() ? "on" : "off", log_verbose() ? "on" : "off", s->state_path);
}

static void print_help(void) {
    log_raw(
        "EMERGENCIES\n"
        "  report <location> <severity> <description> [people=N]   hash insert + enqueue\n"
        "  list emergencies [status|severity]                       all records (hash table)\n"
        "  search <id>                                              hash table lookup\n"
        "  assess [<id>]                                            dequeue FRONT -> heap insert\n"
        "  process-next                                             heap root -> greedy dispatch\n"
        "  dispatch <id>                                            same, if <id> is the heap root\n"
        "  severity <id> <level>                                    update priority in place\n"
        "  complete <id>                                            history insert, team released\n"
        "  reroute <id>                                             Dijkstra from last junction\n"
        "TEAMS\n"
        "  list teams | show teams\n"
        "  add-team <name> <location>\n"
        "  update-team <name> <location>   |   update-team <name> available|unavailable\n"
        "GRAPH\n"
        "  show graph | show roads\n"
        "  block-road <R04 | from to>        open-road <R04 | from to>\n"
        "ALGORITHMS\n"
        "  dijkstra <source> <destination>   bfs <source>   greedy <id|location>\n"
        "STRUCTURES\n"
        "  show queue | heap | hash | history | teams | graph | roads | ops\n"
        "SIMULATION\n"
        "  start | pause | resume | reset | status | demo | help | exit\n"
        "OUTPUT\n"
        "  trace [on|off]     detailed DSA execution logs (timestamps, queue/heap/hash/graph steps)\n"
        "  verbose [on|off]   every recorded algorithm step (implies trace on)\n"
        "Locations: id, full name or unique prefix (\"old\" = Old Town). Quote names with spaces.\n"
        "IDs: EM-1004, em-1004 or 1004.\n");
}

/* ------------------------------------------------------------------ */
/* Command dispatch                                                    */
/* ------------------------------------------------------------------ */

static int cmd_report(Simulation *s, int argc, char argv[][CLI_TOKEN_LEN]) {
    int loc, i, people = 0;
    Severity sev;
    char desc[DESC_LEN + 64] = "";
    StrBuf body;
    int rc;
    if (argc < 4) { cli_error("usage: report <location> <severity> <description> [people=N]%s", NULL); return CLI_ERROR; }
    if ((loc = need_location(s, argv[1])) < 0) return CLI_ERROR;
    if (severity_parse(argv[2], &sev) != 0) { cli_error("severity must be critical, high, medium or low (got \"%s\")", argv[2]); return CLI_ERROR; }
    for (i = 3; i < argc; i++) {
        if (istarts(argv[i], "people=") && is_number(argv[i] + 7)) { people = atoi(argv[i] + 7); continue; }
        if (desc[0]) strncat(desc, " ", sizeof desc - strlen(desc) - 1);
        strncat(desc, argv[i], sizeof desc - strlen(desc) - 1);
    }
    sb_init(&body);
    sb_appendf(&body, "{\"location_id\":%d,\"severity\":", loc);
    sb_json_str(&body, severity_name(sev));
    sb_append(&body, ",\"description\":");
    sb_json_str(&body, desc);
    sb_appendf(&body, ",\"people\":%d}", people);
    rc = run_api(s, "POST", "/api/emergencies", body.data);
    sb_free(&body);
    return rc;
}

static int emergency_action(Simulation *s, const char *arg, const char *action, const char *body) {
    char code[CODE_LEN + 8], path[96];
    normalize_code(arg, code, sizeof code);
    snprintf(path, sizeof path, "/api/emergencies/%s/%s", code, action);
    return run_api(s, "POST", path, body);
}

static int road_command(Simulation *s, int argc, char argv[][CLI_TOKEN_LEN], int block) {
    int u, v;
    char body[64];
    if (argc == 2) {
        if (graph_road_by_code(&s->graph, argv[1], &u, &v) != 0) {
            cli_error("unknown road \"%s\" - use a code from \"show roads\" (R01..)", argv[1]);
            return CLI_ERROR;
        }
    } else if (argc == 3) {
        if ((u = need_location(s, argv[1])) < 0 || (v = need_location(s, argv[2])) < 0) return CLI_ERROR;
    } else {
        cli_error(block ? "usage: block-road <road code | from to>%s" : "usage: open-road <road code | from to>%s", NULL);
        return CLI_ERROR;
    }
    snprintf(body, sizeof body, "{\"from\":%d,\"to\":%d}", u, v);
    return run_api(s, "POST", block ? "/api/roads/block" : "/api/roads/reopen", body);
}

int cli_execute(Simulation *s, const char *line) {
    char argv[CLI_MAX_ARGS][CLI_TOKEN_LEN];
    int argc = cli_tokenize(line, argv, CLI_MAX_ARGS);
    if (argc < 0) { cli_error("could not parse the command (unbalanced quotes or too many arguments)%s", NULL); return CLI_ERROR; }
    return cli_execute_args(s, argc, argv);
}

int cli_execute_args(Simulation *s, int argc, char argv[][CLI_TOKEN_LEN]) {
    const char *c;
    char body[256];

    if (argc <= 0) return CLI_EMPTY;
    c = argv[0];

    if (ieq(c, "help") || ieq(c, "?")) { print_help(); return CLI_OK; }
    if (ieq(c, "exit") || ieq(c, "quit")) return CLI_EXIT;
    if (ieq(c, "status")) { show_status(s); return CLI_OK; }
    if (ieq(c, "verbose")) {
        if (argc >= 2) log_set_verbose(ieq(argv[1], "on") || ieq(argv[1], "1") || ieq(argv[1], "true"));
        else log_set_verbose(!log_verbose());
        if (log_verbose()) log_set_detail(1);               /* step-by-step traces imply detailed logs */
        log_raw("  Verbose step-by-step traces: %s\n", log_verbose() ? "ON" : "OFF");
        return CLI_OK;
    }
    if (ieq(c, "trace")) {
        if (argc >= 2) log_set_detail(ieq(argv[1], "on") || ieq(argv[1], "1") || ieq(argv[1], "true"));
        else log_set_detail(!log_detail());
        if (!log_detail()) log_set_verbose(0);
        log_raw("  Detailed DSA execution logs: %s\n", log_detail() ? "ON" : "OFF (clean terminal)");
        return CLI_OK;
    }

    /* simulation control */
    if (ieq(c, "start")) return run_api(s, "POST", "/api/simulation/start", "");
    if (ieq(c, "pause")) return run_api(s, "POST", "/api/simulation/pause", "");
    if (ieq(c, "resume")) return run_api(s, "POST", "/api/simulation/resume", "");
    if (ieq(c, "reset")) return run_api(s, "POST", "/api/simulation/reset", "");
    if (ieq(c, "demo") || ieq(c, "demo-event")) return run_api(s, "POST", "/api/simulation/demo-event", "");

    /* inspection */
    if (ieq(c, "show") || ieq(c, "list")) {
        const char *what = argc >= 2 ? argv[1] : "";
        if (ieq(what, "queue")) show_queue(s);
        else if (ieq(what, "heap")) show_heap(s);
        else if (ieq(what, "hash") || ieq(what, "hash-table")) show_hash(s);
        else if (ieq(what, "history")) show_history(s);
        else if (ieq(what, "teams")) show_teams(s);
        else if (ieq(what, "graph")) show_graph(s);
        else if (ieq(what, "roads")) show_roads(s);
        else if (ieq(what, "ops") || ieq(what, "operations")) show_ops(s);
        else if (ieq(what, "emergencies")) list_emergencies(s, argc >= 3 ? argv[2] : NULL);
        else {
            cli_error("unknown structure \"%s\" - try queue, heap, hash, history, teams, graph, roads, ops, emergencies", what);
            return CLI_ERROR;
        }
        return CLI_OK;
    }

    /* emergencies */
    if (ieq(c, "report")) return cmd_report(s, argc, argv);
    if (ieq(c, "search")) {
        char code[CODE_LEN + 8], path[80];
        if (argc != 2) { cli_error("usage: search <emergency id>%s", NULL); return CLI_ERROR; }
        normalize_code(argv[1], code, sizeof code);
        snprintf(path, sizeof path, "/api/emergencies/%s", code);
        return run_api(s, "GET", path, "");
    }
    if (ieq(c, "assess")) {
        int front;
        char code[CODE_LEN];
        if (argc == 1) {
            if (queue_peek(&s->incoming, &front) != 0) { cli_error("the incoming queue is empty%s", NULL); return CLI_ERROR; }
            snprintf(code, sizeof code, "EM-%d", front);
            return emergency_action(s, code, "assess", "");
        }
        return emergency_action(s, argv[1], "assess", "");
    }
    if (ieq(c, "process-next") || ieq(c, "process")) return run_api(s, "POST", "/api/simulation/dispatch", "");
    if (ieq(c, "dispatch")) {
        char code[CODE_LEN + 8], root[CODE_LEN];
        if (argc == 1) return run_api(s, "POST", "/api/simulation/dispatch", "");
        normalize_code(argv[1], code, sizeof code);
        if (s->priority.size == 0) { cli_error("the priority heap is empty - assess an emergency first%s", NULL); return CLI_ERROR; }
        snprintf(root, sizeof root, "EM-%d", s->priority.items[0].emergency_id);
        if (strcmp(root, code) != 0) {
            cli_errorf(code, "only the heap root can be dispatched; the root is %s (highest priority). "
                       "Choose %s, or use Manage Emergencies & Rescue -> 4 / \"process-next\".", root, root);
            return CLI_ERROR;
        }
        return run_api(s, "POST", "/api/simulation/dispatch", "");
    }
    if (ieq(c, "complete")) {
        if (argc != 2) { cli_error("usage: complete <emergency id>%s", NULL); return CLI_ERROR; }
        return emergency_action(s, argv[1], "complete", "");
    }
    if (ieq(c, "reroute")) {
        if (argc != 2) { cli_error("usage: reroute <emergency id>%s", NULL); return CLI_ERROR; }
        return emergency_action(s, argv[1], "reroute", "");
    }
    if (ieq(c, "severity")) {
        Severity sev;
        if (argc != 3 || severity_parse(argv[2], &sev) != 0) { cli_error("usage: severity <id> critical|high|medium|low%s", NULL); return CLI_ERROR; }
        snprintf(body, sizeof body, "{\"severity\":\"%s\"}", severity_name(sev));
        return emergency_action(s, argv[1], "severity", body);
    }

    /* teams */
    if (ieq(c, "add-team")) {
        int loc;
        StrBuf b;
        int rc;
        if (argc != 3) { cli_error("usage: add-team <name> <location>%s", NULL); return CLI_ERROR; }
        if ((loc = need_location(s, argv[2])) < 0) return CLI_ERROR;
        sb_init(&b);
        sb_append(&b, "{\"name\":");
        sb_json_str(&b, argv[1]);
        sb_appendf(&b, ",\"location_id\":%d}", loc);
        rc = run_api(s, "POST", "/api/teams", b.data);
        sb_free(&b);
        return rc;
    }
    if (ieq(c, "update-team")) {
        RescueTeam *t;
        char path[48];
        if (argc != 3) { cli_error("usage: update-team <team name> <location | available | unavailable>%s", NULL); return CLI_ERROR; }
        if (!(t = resolve_team(s, argv[1]))) { cli_error("unknown team \"%s\" - see \"list teams\"", argv[1]); return CLI_ERROR; }
        snprintf(path, sizeof path, "/api/teams/%d", t->id);
        if (ieq(argv[2], "available") || ieq(argv[2], "unavailable")) {
            snprintf(body, sizeof body, "{\"availability\":\"%s\"}", ieq(argv[2], "available") ? "Available" : "Unavailable");
        } else {
            int loc = need_location(s, argv[2]);
            if (loc < 0) return CLI_ERROR;
            snprintf(body, sizeof body, "{\"location_id\":%d}", loc);
        }
        return run_api(s, "PATCH", path, body);
    }

    /* graph */
    if (ieq(c, "block-road")) return road_command(s, argc, argv, 1);
    if (ieq(c, "open-road") || ieq(c, "reopen-road")) return road_command(s, argc, argv, 0);

    /* algorithms */
    if (ieq(c, "dijkstra")) {
        int a, b;
        if (argc != 3) { cli_error("usage: dijkstra <source> <destination>%s", NULL); return CLI_ERROR; }
        if ((a = need_location(s, argv[1])) < 0 || (b = need_location(s, argv[2])) < 0) return CLI_ERROR;
        snprintf(body, sizeof body, "{\"source\":%d,\"target\":%d}", a, b);
        return run_api(s, "POST", "/api/algorithms/dijkstra", body);
    }
    if (ieq(c, "bfs")) {
        int a;
        if (argc != 2) { cli_error("usage: bfs <source>%s", NULL); return CLI_ERROR; }
        if ((a = need_location(s, argv[1])) < 0) return CLI_ERROR;
        snprintf(body, sizeof body, "{\"source\":%d}", a);
        return run_api(s, "POST", "/api/algorithms/bfs", body);
    }
    if (ieq(c, "greedy")) {
        char code[CODE_LEN + 8];
        if (argc != 2) { cli_error("usage: greedy <emergency id | location>%s", NULL); return CLI_ERROR; }
        normalize_code(argv[1], code, sizeof code);
        if (hashmap_search(&s->emergencies, code, NULL)) {
            snprintf(body, sizeof body, "{\"emergency_id\":\"%s\"}", code);
        } else {
            int loc = resolve_location(s, argv[1]);
            if (loc < 0) { cli_error("\"%s\" is neither an emergency id nor a location", argv[1]); return CLI_ERROR; }
            snprintf(body, sizeof body, "{\"location_id\":%d}", loc);
        }
        return run_api(s, "POST", "/api/algorithms/greedy", body);
    }

    cli_error("unknown command \"%s\" - enter a menu number (0-19) or type help", c);
    return CLI_ERROR;
}

/* ------------------------------------------------------------------ */
/* Banner, prompt, input thread                                        */
/* ------------------------------------------------------------------ */

void cli_print_banner(const Simulation *s, int port, int cli_active) {
    const char *Y = log_paint("\x1b[33m"), *B = log_paint("\x1b[1m"), *G = log_paint("\x1b[32m"), *R = log_paint("\x1b[0m");
    log_raw("\n%s================================================%s\n", Y, R);
    log_raw("%s             DISASTER RESPONSE SIMULATOR%s\n", B, R);
    log_raw("%s================================================%s\n\n", Y, R);
    log_raw(" Backend       : %sRUNNING%s  (%d locations, %d roads, %d teams, %d emergencies)\n", G, R,
            s->graph.count, s->graph.edge_count, s->teams.count, s->emergencies.size);
    log_raw(" HTTP Server   : %sACTIVE%s   http://127.0.0.1:%d\n", G, R, port);
    log_raw(" CLI           : %s%s%s\n", cli_active ? G : "", cli_active ? "ACTIVE" : "DISABLED", R);
    log_raw(" Live Sync     : %sENABLED%s  (GET /api/events)\n", G, R);
    log_raw(" State file    : %s\n", s->state_path);
}

/* ---------------- prompt shared with the asynchronous logger ---------------- */

static PlatMutex *g_prompt_mu = NULL;
static char g_prompt[160] = "";

void cli_set_prompt(const char *prompt) {
    if (!g_prompt_mu) g_prompt_mu = plat_mutex_create();
    plat_mutex_lock(g_prompt_mu);
    snprintf(g_prompt, sizeof g_prompt, "%s", prompt ? prompt : "");
    plat_mutex_unlock(g_prompt_mu);
}

/* Logger hook: after output from another interface, show the pending prompt again. */
void cli_redraw_prompt(void) {
    char p[160];
    if (!g_prompt_enabled || !g_prompt_mu) return;
    plat_mutex_lock(g_prompt_mu);
    snprintf(p, sizeof p, "%s", g_prompt);
    plat_mutex_unlock(g_prompt_mu);
    if (p[0]) log_raw("%s%s%s", log_paint("\x1b[1m"), p, log_paint("\x1b[0m"));
}

static void cli_thread(void *arg) {
    CliContext *ctx = (CliContext *)arg;
    int rc = menu_run(ctx, stdin, plat_stdin_is_tty());
    g_prompt_enabled = 0;
    cli_set_prompt("");
    if (rc == MENU_SHUTDOWN) {
        log_raw("\n  Shutting down: saving state and stopping the server...\n");
        *ctx->stop = 1;
    } else if (rc == MENU_CLOSED) {
        log_raw("\n  The terminal menu is closed. The backend keeps serving the frontend (press Ctrl+C to stop it).\n");
    } else {
        log_raw("\n  Terminal input closed. The backend keeps serving the frontend.\n");
    }
}

int cli_start(CliContext *ctx) {
    g_prompt_enabled = 1;
    cli_set_prompt("");
    log_set_after_group_hook(cli_redraw_prompt);
    if (plat_thread_start(cli_thread, ctx) != 0) {
        g_prompt_enabled = 0;
        return -1;
    }
    return 0;
}
