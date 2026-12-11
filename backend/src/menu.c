/*
 * menu.c - Number-based terminal control panel.
 *
 * Every option collects its inputs with numbered pick-lists (or typed names /
 * IDs), then runs the corresponding operation through cli_execute_args(),
 * which goes through api_execute() exactly like a request from the React
 * frontend: same C functions, same data structures, same terminal logs, same
 * live event. Nothing here re-implements an operation.
 *
 * Locking: the simulation lock is held only while a list is printed or an
 * operation executes - never while waiting for keyboard input - so the HTTP
 * server, SSE delivery and frontend operations keep running at a prompt.
 */
#include <ctype.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "api.h"
#include "cli.h"
#include "logger.h"

#define LINE 512
#define CANCEL (-1)
#define END_OF_INPUT (-2)

typedef struct {
    CliContext *ctx;
    FILE *in;
    int tty;
    int eof;
} Menu;

/* ------------------------------------------------------------------ */
/* Output / input helpers                                              */
/* ------------------------------------------------------------------ */

static void lock(Menu *m) { plat_mutex_lock(m->ctx->lock); }
static void unlock(Menu *m) { plat_mutex_unlock(m->ctx->lock); }
static Simulation *sim(Menu *m) { return m->ctx->sim; }

static const char *B(void) { return log_paint("\x1b[1m"); }
static const char *Y(void) { return log_paint("\x1b[33m"); }
static const char *G(void) { return log_paint("\x1b[32m"); }
static const char *Rd(void) { return log_paint("\x1b[31m"); }
static const char *D(void) { return log_paint("\x1b[2m"); }
static const char *R(void) { return log_paint("\x1b[0m"); }

static void trim(char *s) {
    size_t n = strlen(s), i = 0;
    while (n && isspace((unsigned char)s[n - 1])) s[--n] = '\0';
    while (s[i] && isspace((unsigned char)s[i])) i++;
    if (i) memmove(s, s + i, n - i + 1);
}

/*
 * Prints a prompt and reads one line. Over-long lines are consumed completely
 * so no leftover characters can skip the next prompt. Returns 0, or -1 at EOF.
 */
static int read_line(Menu *m, const char *prompt, char *buf, size_t n) {
    size_t len;
    if (m->eof) return -1;
    lock(m);                                   /* keeps the prompt from interleaving with a log group */
    log_raw("%s%s%s", B(), prompt, R());
    unlock(m);
    cli_set_prompt(prompt);
    if (!fgets(buf, (int)n, m->in)) {
        cli_set_prompt("");
        log_raw("\n");
        m->eof = 1;
        return -1;
    }
    cli_set_prompt("");
    len = strlen(buf);
    if (len && buf[len - 1] != '\n' && !feof(m->in)) {
        int c;
        while ((c = fgetc(m->in)) != EOF && c != '\n') { }
    }
    buf[strcspn(buf, "\r\n")] = '\0';
    trim(buf);
    if (!m->tty) log_raw("%s\n", buf);        /* piped input: echo so the transcript reads naturally */
    return 0;
}

/* Strict non-negative integer parse. Returns -1 if not a plain number. */
static int parse_num(const char *s) {
    long v;
    char *end;
    if (!*s) return -1;
    for (end = (char *)s; *end; end++) if (!isdigit((unsigned char)*end)) return -1;
    v = strtol(s, &end, 10);
    return v > 100000 ? -1 : (int)v;
}

static int is_cancel(const char *s) {
    return strcmp(s, "0") == 0 || strcmp(s, "b") == 0 || strcmp(s, "back") == 0 || strcmp(s, "B") == 0;
}

static void error_line(Menu *m, const char *fmt, const char *arg) {
    lock(m);
    log_raw("  %s! ", Rd());
    log_raw(fmt, arg ? arg : "");
    log_raw("%s\n", R());
    unlock(m);
}

static void title(Menu *m, const char *t) {
    lock(m);
    log_raw("\n%s---------- %s ----------%s\n", Y(), t, R());
    unlock(m);
}

static void pause_menu(Menu *m) {
    char buf[LINE];
    if (!m->tty || m->eof) return;
    read_line(m, "\nPress Enter to return to menu.", buf, sizeof buf);
}

/* ------------------------------------------------------------------ */
/* Result screens (clean terminal)                                     */
/* ------------------------------------------------------------------ */

static void heading(const char *text, int ok) {
    log_raw("\n  %s%s%s%s\n", B(), ok ? G() : Rd(), text, R());
    log_raw("  %s------------------------------------------------%s\n", D(), R());
}

static void field(const char *label, const char *fmt, ...) {
    va_list ap;
    log_raw("  %-18s: ", label);
    va_start(ap, fmt);
    {
        char buf[600];
        vsnprintf(buf, sizeof buf, fmt, ap);
        log_raw("%s\n", buf);
    }
    va_end(ap);
}

/* Minimal readers for the operation's own JSON response (first occurrence of a key). */
static const char *jfind(const char *j, const char *key) {
    char pat[64];
    const char *p;
    if (!j) return NULL;
    snprintf(pat, sizeof pat, "\"%s\":", key);
    p = strstr(j, pat);
    return p ? p + strlen(pat) : NULL;
}
static int jint(const char *j, const char *key, int *v) {
    const char *p = jfind(j, key);
    if (!p || !(isdigit((unsigned char)*p) || *p == '-')) return 0;
    *v = atoi(p);
    return 1;
}
static int jbool(const char *j, const char *key) {
    const char *p = jfind(j, key);
    return p && strncmp(p, "true", 4) == 0;
}
static const char *jstr_at(const char *p, char *out, size_t n) {
    size_t k = 0;
    if (!p || *p != '"') { if (n) out[0] = '\0'; return p; }
    p++;
    while (*p && *p != '"') {
        if (*p == '\\' && p[1]) p++;
        if (k + 1 < n) out[k++] = *p;
        p++;
    }
    if (n) out[k] = '\0';
    return *p ? p + 1 : p;
}
static int jstr(const char *j, const char *key, char *out, size_t n) {
    const char *p = jfind(j, key);
    if (!p || *p != '"') { if (n) out[0] = '\0'; return 0; }
    jstr_at(p, out, n);
    return 1;
}
/* Joins a JSON array of strings with `sep`. Returns the element count. */
static int jstrs(const char *j, const char *key, const char *sep, char *out, size_t n) {
    const char *p = jfind(j, key);
    int count = 0;
    out[0] = '\0';
    if (!p || *p != '[') return 0;
    p++;
    while (*p == '"') {
        char item[96];
        p = jstr_at(p, item, sizeof item);
        if (count) strncat(out, sep, n - strlen(out) - 1);
        strncat(out, item, n - strlen(out) - 1);
        count++;
        if (*p == ',') p++;
    }
    return count;
}

/*
 * Runs one operation through the shared command path, holding the lock only
 * for its duration. `trace` = show the detailed step-by-step execution trace
 * for this run. Prints the failure screen; success screens are printed by the
 * caller from the real response/state.
 */
static int run(Menu *m, int trace, int argc, ...) {
    char argv[CLI_MAX_ARGS][CLI_TOKEN_LEN];
    va_list ap;
    int i, rc, old_verbose, old_detail;
    va_start(ap, argc);
    for (i = 0; i < argc && i < CLI_MAX_ARGS; i++) snprintf(argv[i], CLI_TOKEN_LEN, "%s", va_arg(ap, const char *));
    va_end(ap);
    lock(m);
    old_verbose = log_verbose();
    old_detail = log_detail();
    if (trace) {                               /* explicitly requested: every recorded step */
        log_set_detail(1);
        log_set_verbose(1);
        log_raw("\n");
    }
    api_clear_last();
    cli_set_text_summary(0);
    rc = cli_execute_args(sim(m), argc, argv);
    cli_set_text_summary(1);
    log_set_verbose(old_verbose);
    log_set_detail(old_detail);
    if (log_detail()) {
        if (rc == CLI_OK) log_raw("\n  %sResult: SUCCESS%s\n", G(), R());
        else if (rc == CLI_ERROR) log_raw("\n  %sResult: FAILED - nothing was changed%s\n", Rd(), R());
    }
    if (rc == CLI_ERROR) {
        heading("OPERATION FAILED", 0);
        if (api_last_message()[0]) field("Reason", "%s", api_last_message());
        log_raw("  Nothing was changed.\n");
    }
    unlock(m);
    return rc;
}

/* In the clean terminal, algorithm demonstrations offer the full trace on request. */
static int want_trace(Menu *m) {
    char buf[LINE];
    if (log_detail()) return 1;                 /* trace mode: always detailed, as before */
    for (;;) {
        if (read_line(m, "Show the detailed step-by-step execution trace? [y/N]: ", buf, sizeof buf) != 0) return 0;
        if (!buf[0] || buf[0] == 'n' || buf[0] == 'N') return 0;
        if (buf[0] == 'y' || buf[0] == 'Y') return 1;
        error_line(m, "Answer y or n.%s", NULL);
    }
}

static void screen_emergency(Menu *m, const char *head, const char *code) {
    Emergency *e;
    lock(m);
    e = hashmap_search(&sim(m)->emergencies, code, NULL);
    if (e) {
        Operation *op = sim_find_operation(sim(m), e->id);
        RescueTeam *t = op ? teams_find(&sim(m)->teams, op->team_id) : NULL;
        heading(head, 1);
        field("Emergency ID", "%s", e->code);
        field("Location", "%s", sim(m)->graph.v[e->location_id].name);
        field("Severity", "%s", severity_name(e->severity));
        field("Description", "%s", e->description);
        field("Status", "%s", status_name(e->status));
        if (e->status == ST_PRIORITISED) field("Priority score", "%d", severity_score(e->severity));
        if (t) field("Assigned team", "%s", t->name);
    }
    unlock(m);
}

/* ------------------------------------------------------------------ */
/* Pick-lists                                                          */
/* ------------------------------------------------------------------ */

static int choose_location(Menu *m, const char *what) {
    char buf[LINE], prompt[96];
    int i, n, v;
    lock(m);
    n = sim(m)->graph.count;
    log_raw("  %sLocations%s\n", D(), R());
    for (i = 0; i < n; i++) {
        const Vertex *vx = &sim(m)->graph.v[i];
        log_raw("  %2d. %-24s%s", i + 1, vx->name, (i % 3 == 2 || i == n - 1) ? "\n" : "");
    }
    unlock(m);
    snprintf(prompt, sizeof prompt, "%s [1-%d, or name; 0 = back]: ", what, n);
    for (;;) {
        if (read_line(m, prompt, buf, sizeof buf) != 0) return END_OF_INPUT;
        if (!buf[0]) { error_line(m, "Please choose a location.%s", NULL); continue; }
        if (is_cancel(buf)) return CANCEL;
        v = parse_num(buf);
        if (v >= 1 && v <= n) return v - 1;
        if (v < 0) {
            lock(m);
            v = cli_resolve_location(sim(m), buf);
            unlock(m);
            if (v >= 0) return v;
        }
        error_line(m, "\"%s\" is not a location on the list.", buf);
    }
}

static int choose_severity(Menu *m) {
    char buf[LINE];
    int v;
    lock(m);
    log_raw("  1. Critical   2. High   3. Medium   4. Low\n");
    unlock(m);
    for (;;) {
        if (read_line(m, "Severity [1-4; 0 = back]: ", buf, sizeof buf) != 0) return END_OF_INPUT;
        if (is_cancel(buf)) return CANCEL;
        v = parse_num(buf);
        if (v >= 1 && v <= 4) return v;
        {
            Severity sev;
            if (severity_parse(buf, &sev) == 0) return 4 - (int)sev;   /* SEV_CRITICAL=3 -> 1 */
        }
        error_line(m, "Enter 1, 2, 3 or 4 (got \"%s\").", buf);
    }
}

static const char *SEV_BY_CHOICE[] = { "", "Critical", "High", "Medium", "Low" };

enum { PICK_ANY = 0, PICK_QUEUED, PICK_PRIORITISED, PICK_ACTIVE, PICK_OPEN };

static int status_matches(int filter, EmergencyStatus st) {
    switch (filter) {
    case PICK_QUEUED: return st == ST_QUEUED;
    case PICK_PRIORITISED: return st == ST_PRIORITISED;
    case PICK_ACTIVE: return st == ST_ASSIGNED || st == ST_IN_PROGRESS;
    case PICK_OPEN: return st == ST_QUEUED || st == ST_PRIORITISED;
    default: return 1;
    }
}

/*
 * Lists matching emergencies (queue / heap order where that matters) and lets
 * the user pick by list number or type an ID. `def` (may be empty) is used on Enter.
 * Returns 0 with the code in out, CANCEL or END_OF_INPUT.
 */
static int choose_emergency(Menu *m, int filter, const char *hint, char *out, size_t outn) {
    char buf[LINE], codes[MAX_EMERGENCIES][CODE_LEN], def[CODE_LEN] = "";
    int n = 0, i, v;
    lock(m);
    {
        Simulation *s = sim(m);
        if (filter == PICK_QUEUED) {
            int ids[MAX_EMERGENCIES], k = queue_to_array(&s->incoming, ids, MAX_EMERGENCIES);
            for (i = 0; i < k; i++) snprintf(codes[n++], CODE_LEN, "EM-%d", ids[i]);
        } else if (filter == PICK_PRIORITISED) {
            for (i = 0; i < s->priority.size; i++) snprintf(codes[n++], CODE_LEN, "EM-%d", s->priority.items[i].emergency_id);
        } else {
            Emergency *all[MAX_EMERGENCIES];
            int k = hashmap_collect(&s->emergencies, all, MAX_EMERGENCIES);
            for (i = 0; i < k; i++)
                if (status_matches(filter, all[i]->status)) snprintf(codes[n++], CODE_LEN, "%s", all[i]->code);
        }
        if (filter == PICK_QUEUED || filter == PICK_PRIORITISED) { if (n) snprintf(def, sizeof def, "%s", codes[0]); }
        if (n == 0) {
            log_raw("  %s(no matching emergencies)%s\n", D(), R());
        }
        for (i = 0; i < n; i++) {
            Emergency *e = hashmap_search(&s->emergencies, codes[i], NULL);
            Operation *op = e ? sim_find_operation(s, e->id) : NULL;
            RescueTeam *t = op ? teams_find(&s->teams, op->team_id) : NULL;
            const char *tag = "";
            if (i == 0 && filter == PICK_QUEUED) tag = "  <- FRONT (next to assess)";
            if (i == 0 && filter == PICK_PRIORITISED) tag = "  <- heap root (highest priority)";
            if (!e) continue;
            log_raw("  %2d. %-8s %-22s %-8s %-11s %s%s%s\n", i + 1, e->code, s->graph.v[e->location_id].name,
                    severity_name(e->severity), status_name(e->status), t ? t->name : "", Y(), tag);
            log_raw("%s", R());
        }
    }
    unlock(m);
    if (hint && *hint) { lock(m); log_raw("  %s%s%s\n", D(), hint, R()); unlock(m); }
    if (n == 0 && filter != PICK_ANY) return CANCEL;
    for (;;) {
        char prompt[120];
        if (def[0] && n == 1) snprintf(prompt, sizeof prompt, "Emergency [1 or ID; Enter = %s; 0 = back]: ", def);
        else if (def[0]) snprintf(prompt, sizeof prompt, "Emergency [1-%d or ID; Enter = %s; 0 = back]: ", n, def);
        else if (n == 1) snprintf(prompt, sizeof prompt, "Emergency [1 or ID; 0 = back]: ");
        else if (n) snprintf(prompt, sizeof prompt, "Emergency [1-%d or ID; 0 = back]: ", n);
        else snprintf(prompt, sizeof prompt, "Emergency ID (e.g. EM-1004; 0 = back): ");
        if (read_line(m, prompt, buf, sizeof buf) != 0) return END_OF_INPUT;
        if (!buf[0]) {
            if (def[0]) { snprintf(out, outn, "%s", def); return 0; }
            error_line(m, "Please choose an emergency.%s", NULL);
            continue;
        }
        if (is_cancel(buf)) return CANCEL;
        v = parse_num(buf);
        if (v >= 1 && v <= n) { snprintf(out, outn, "%s", codes[v - 1]); return 0; }
        /* typed ID ("EM-1004", "em-1004" or "1004") */
        {
            char code[CODE_LEN + 8];
            int ok;
            cli_normalize_code(buf, code, sizeof code);
            if (strncmp(code, "EM-", 3) != 0 || parse_num(code + 3) < 0) {
                error_line(m, "\"%s\" is not a list number or an emergency ID like EM-1004.", buf);
                continue;
            }
            lock(m);
            ok = hashmap_search(&sim(m)->emergencies, code, NULL) != NULL;
            unlock(m);
            if (!ok && filter != PICK_ANY) { error_line(m, "%s does not exist.", code); continue; }
            snprintf(out, outn, "%s", code);
            return 0;
        }
    }
}

static int choose_team(Menu *m, char *out, size_t outn) {
    char buf[LINE];
    int i, n, v;
    lock(m);
    n = sim(m)->teams.count;
    for (i = 0; i < n; i++) {
        RescueTeam *t = &sim(m)->teams.items[i];
        log_raw("  %2d. %-16s at %-24s %s\n", i + 1, t->name, sim(m)->graph.v[t->location_id].name,
                t->available ? "Available" : "Assigned");
    }
    unlock(m);
    for (;;) {
        if (read_line(m, "Team [number or name; 0 = back]: ", buf, sizeof buf) != 0) return END_OF_INPUT;
        if (!buf[0]) { error_line(m, "Please choose a team.%s", NULL); continue; }
        if (is_cancel(buf)) return CANCEL;
        v = parse_num(buf);
        lock(m);
        if (v >= 1 && v <= sim(m)->teams.count) {
            snprintf(out, outn, "%d", sim(m)->teams.items[v - 1].id);
            unlock(m);
            return 0;
        }
        {
            RescueTeam *t = v < 0 ? cli_resolve_team(sim(m), buf) : NULL;
            if (t) { snprintf(out, outn, "%d", t->id); unlock(m); return 0; }
        }
        unlock(m);
        error_line(m, "\"%s\" is not a team on the list.", buf);
    }
}

/* want_blocked: 1 = list blocked roads first-class (reopen), 0 = open roads (block). */
static int choose_road(Menu *m, int want_blocked, char *out, size_t outn) {
    char buf[LINE];
    int pairs[MAX_VERTICES * 4][2], i, n, shown = 0, v;
    lock(m);
    n = graph_roads_sorted(&sim(m)->graph, pairs, MAX_VERTICES * 4);
    log_raw("  code  road                                          km  status\n");
    for (i = 0; i < n; i++) {
        Edge *e = graph_find_edge(&sim(m)->graph, pairs[i][0], pairs[i][1]);
        char road[64];
        if (!e || (e->blocked ? 1 : 0) != want_blocked) continue;
        snprintf(road, sizeof road, "%s - %s", sim(m)->graph.v[pairs[i][0]].name, sim(m)->graph.v[pairs[i][1]].name);
        log_raw("  R%02d   %-44s %3d  %s\n", i + 1, road, e->weight, e->blocked ? "BLOCKED" : "open");
        shown++;
    }
    if (!shown) log_raw("  %s(no %s roads)%s\n", D(), want_blocked ? "blocked" : "open", R());
    unlock(m);
    if (!shown) return CANCEL;
    for (;;) {
        if (read_line(m, "Road ID [e.g. R04 or 4; 0 = back]: ", buf, sizeof buf) != 0) return END_OF_INPUT;
        if (!buf[0]) { error_line(m, "Please enter a road ID.%s", NULL); continue; }
        if (is_cancel(buf)) return CANCEL;
        v = parse_num(buf);
        if (v >= 1 && v <= n) { snprintf(out, outn, "R%02d", v); return 0; }
        if ((buf[0] == 'R' || buf[0] == 'r') && (v = parse_num(buf + 1)) >= 1 && v <= n) {
            snprintf(out, outn, "R%02d", v);
            return 0;
        }
        error_line(m, "\"%s\" is not a road ID (R01-R18).", buf);
    }
}

static int confirm(Menu *m, const char *question, int def_yes) {
    char buf[LINE];
    for (;;) {
        if (read_line(m, question, buf, sizeof buf) != 0) return 0;
        if (!buf[0]) return def_yes;
        if (buf[0] == 'y' || buf[0] == 'Y' || strcmp(buf, "1") == 0) return 1;
        if (buf[0] == 'n' || buf[0] == 'N' || strcmp(buf, "0") == 0 || strcmp(buf, "2") == 0) return 0;
        error_line(m, "Answer y or n.%s", NULL);
    }
}

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

/* Evaluates the pick once; returns from the option on cancel or end of input. */
#define CHECK_PICK(expr) do { int pick_rc_ = (expr); if (pick_rc_ == END_OF_INPUT || pick_rc_ == CANCEL) return; } while (0)

static void opt_report(Menu *m) {
    char desc[LINE], locs[8], code[CODE_LEN];
    const char *sev;
    int loc, sv;
    title(m, "REPORT EMERGENCY");
    loc = choose_location(m, "Location");
    CHECK_PICK(loc);
    sv = choose_severity(m);
    CHECK_PICK(sv);
    sev = SEV_BY_CHOICE[sv];
    for (;;) {
        if (read_line(m, "Description (max 200 chars; 0 = back): ", desc, sizeof desc) != 0) return;
        if (is_cancel(desc)) return;
        if (!desc[0]) { error_line(m, "The description cannot be empty.%s", NULL); continue; }
        if (strlen(desc) > 200) { error_line(m, "The description is longer than 200 characters.%s", NULL); continue; }
        break;
    }
    snprintf(locs, sizeof locs, "%d", loc);
    if (run(m, 0, 4, "report", locs, sev, desc) != CLI_OK) return;
    lock(m);
    jstr(api_last_response(), "id", code, sizeof code);     /* the generated ID, from the real response */
    unlock(m);
    screen_emergency(m, "EMERGENCY REPORTED SUCCESSFULLY", code);
}

static void opt_search(Menu *m) {
    char code[CODE_LEN + 8];
    int trace;
    title(m, "SEARCH EMERGENCY");
    CHECK_PICK(choose_emergency(m, PICK_ANY, "Pick from the list or type any emergency ID.", code, sizeof code));
    trace = want_trace(m);
    if (run(m, trace, 2, "search", code) == CLI_OK) screen_emergency(m, "EMERGENCY FOUND", code);
}

static void opt_assess(Menu *m) {
    char code[CODE_LEN + 8];
    title(m, "ASSESS EMERGENCY");
    CHECK_PICK(choose_emergency(m, PICK_QUEUED, "Emergencies are assessed in arrival order: only the FRONT of the queue can be assessed.", code, sizeof code));
    if (run(m, 0, 2, "assess", code) != CLI_OK) return;
    screen_emergency(m, "EMERGENCY ASSESSED", code);
    lock(m);
    if (sim(m)->priority.size) field("Highest priority", "EM-%d", sim(m)->priority.items[0].emergency_id);
    unlock(m);
}

/* Team, start, destination, route and distance of an emergency's active operation. */
static void screen_assignment(Menu *m, const char *head, const char *code) {
    Emergency *e;
    Operation *op;
    lock(m);
    e = hashmap_search(&sim(m)->emergencies, code, NULL);
    op = e ? sim_find_operation(sim(m), e->id) : NULL;
    if (op) {
        char route[400];
        RescueTeam *t = teams_find(&sim(m)->teams, op->team_id);
        sim_route_string(sim(m), op->path, op->path_len, route, sizeof route);
        heading(head, 1);
        field("Emergency", "%s (%s)", e->code, severity_name(e->severity));
        field("Team", "%s", t ? t->name : "?");
        if (op->path_len > 0) field("Starting location", "%s", sim(m)->graph.v[op->path[0]].name);
        field("Destination", "%s", sim(m)->graph.v[e->location_id].name);
        field("Route", "%s", route);
        field("Distance", "%d km", op->distance);
        field("Status", "%s", status_name(e->status));
    }
    unlock(m);
}

static int heap_root(Menu *m, char *out, size_t n) {
    int ok;
    lock(m);
    ok = sim(m)->priority.size > 0;
    if (ok) snprintf(out, n, "EM-%d", sim(m)->priority.items[0].emergency_id);
    unlock(m);
    return ok;
}

static void opt_process_next(Menu *m) {
    char root[CODE_LEN];
    title(m, "PROCESS HIGHEST-PRIORITY EMERGENCY");
    if (!heap_root(m, root, sizeof root)) { error_line(m, "No assessed emergencies are waiting - assess one first (Manage Emergencies & Rescue -> 3).%s", NULL); return; }
    lock(m);
    {
        Emergency *e = hashmap_search(&sim(m)->emergencies, root, NULL);
        if (e) log_raw("  Highest priority: %s%s%s at %s - %s (priority score %d)\n", B(), e->code, R(),
                       sim(m)->graph.v[e->location_id].name, severity_name(e->severity), severity_score(e->severity));
    }
    unlock(m);
    if (run(m, 0, 1, "process-next") == CLI_OK) screen_assignment(m, "RESCUE TEAM ASSIGNED", root);
}

static void opt_dispatch(Menu *m) {
    char code[CODE_LEN + 8];
    title(m, "DISPATCH RESCUE TEAM");
    CHECK_PICK(choose_emergency(m, PICK_PRIORITISED, "Assessed emergencies, highest priority first (it is dispatched first):",
                                code, sizeof code));
    if (run(m, 0, 2, "dispatch", code) == CLI_OK) screen_assignment(m, "RESCUE TEAM ASSIGNED", code);
}

static void screen_team(Menu *m, const char *head, RescueTeam *t) {
    Operation *op;
    if (!t) return;
    op = sim_find_team_operation(sim(m), t->id);
    heading(head, 1);
    field("Team", "%s", t->name);
    field("Location", "%s", sim(m)->graph.v[t->location_id].name);
    field("Availability", "%s", t->available ? "Available" : "Assigned");
    if (op) field("Assigned emergency", "EM-%d", op->emergency_id);
}

static void opt_add_team(Menu *m) {
    char name[LINE], locs[8];
    int loc;
    title(m, "ADD RESCUE TEAM");
    for (;;) {
        if (read_line(m, "Team name (max 40 chars; 0 = back): ", name, sizeof name) != 0) return;
        if (is_cancel(name)) return;
        if (!name[0]) { error_line(m, "The name cannot be empty.%s", NULL); continue; }
        if (strlen(name) > TEAM_NAME_MAX) { error_line(m, "The name is longer than 40 characters.%s", NULL); continue; }
        break;
    }
    loc = choose_location(m, "Current location");
    CHECK_PICK(loc);
    snprintf(locs, sizeof locs, "%d", loc);
    if (run(m, 0, 3, "add-team", name, locs) != CLI_OK) return;
    lock(m);
    screen_team(m, "RESCUE TEAM ADDED", sim(m)->teams.count ? &sim(m)->teams.items[sim(m)->teams.count - 1] : NULL);
    unlock(m);
}

static void opt_update_team(Menu *m) {
    char team[16], locs[8];
    int loc;
    title(m, "UPDATE TEAM LOCATION");
    CHECK_PICK(choose_team(m, team, sizeof team));
    loc = choose_location(m, "New location");
    CHECK_PICK(loc);
    snprintf(locs, sizeof locs, "%d", loc);
    if (run(m, 0, 3, "update-team", team, locs) != CLI_OK) return;
    lock(m);
    screen_team(m, "TEAM LOCATION UPDATED", teams_find(&sim(m)->teams, atoi(team)));
    unlock(m);
}

static void screen_road(Menu *m, const char *head, const char *code) {
    int u, v;
    Edge *e;
    if (graph_road_by_code(&sim(m)->graph, code, &u, &v) != 0) return;
    e = graph_find_edge(&sim(m)->graph, u, v);
    heading(head, 1);
    field("Road", "%s", code);
    field("Between", "%s - %s", sim(m)->graph.v[u].name, sim(m)->graph.v[v].name);
    if (e) field("Length", "%d km", e->weight);
    field("Status", "%s", e && e->blocked ? "Blocked" : "Open");
}

static void opt_block(Menu *m) {
    char road[8];
    int i, n = 0, codes[MAX_OPS];
    title(m, "BLOCK ROAD");
    CHECK_PICK(choose_road(m, 0, road, sizeof road));
    if (run(m, 0, 2, "block-road", road) != CLI_OK) return;
    lock(m);
    screen_road(m, "ROAD BLOCKED SUCCESSFULLY", road);
    for (i = 0; i < sim(m)->op_count; i++)
        if (sim(m)->ops[i].route_blocked && !sim(m)->ops[i].arrived) codes[n++] = sim(m)->ops[i].emergency_id;
    if (!n) field("Affected rescues", "none");
    else {
        char list[200] = "";
        for (i = 0; i < n; i++) {
            char one[16];
            snprintf(one, sizeof one, "%sEM-%d", i ? ", " : "", codes[i]);
            strncat(list, one, sizeof list - strlen(list) - 1);
        }
        field("Affected rescues", "%s (route uses this road)", list);
    }
    unlock(m);
    /* existing rerouting behaviour: affected operations are flagged; offer to recalculate now */
    for (i = 0; i < n; i++) {
        char q[96], code[CODE_LEN];
        snprintf(code, sizeof code, "EM-%d", codes[i]);
        snprintf(q, sizeof q, "\nRecalculate the route of %s now? [Y/n]: ", code);
        if (confirm(m, q, 1)) {
            if (run(m, 0, 2, "reroute", code) == CLI_OK) screen_assignment(m, "ROUTE RECALCULATED", code);
        }
    }
}

static void opt_reopen(Menu *m) {
    char road[8];
    title(m, "REOPEN ROAD");
    CHECK_PICK(choose_road(m, 1, road, sizeof road));
    if (run(m, 0, 2, "open-road", road) != CLI_OK) return;
    lock(m);
    screen_road(m, "ROAD REOPENED SUCCESSFULLY", road);
    unlock(m);
}

static void opt_dijkstra(Menu *m) {
    char a[8], b[8], path[600];
    int u, v, trace, total, visited = 0;
    title(m, "DIJKSTRA SHORTEST PATH");
    u = choose_location(m, "Source");
    CHECK_PICK(u);
    v = choose_location(m, "Destination");
    CHECK_PICK(v);
    trace = want_trace(m);
    snprintf(a, sizeof a, "%d", u);
    snprintf(b, sizeof b, "%d", v);
    if (run(m, trace, 3, "dijkstra", a, b) != CLI_OK) return;
    lock(m);
    {
        const char *r = api_last_response(), *p = jfind(r, "visit_order");
        if (p && *p == '[' && p[1] != ']') for (visited = 1; *p && *p != ']'; p++) if (*p == ',') visited++;
        heading("SHORTEST PATH (DIJKSTRA)", 1);
        field("From", "%s", sim(m)->graph.v[u].name);
        field("To", "%s", sim(m)->graph.v[v].name);
        if (jbool(r, "reachable") && jint(r, "total_distance", &total)) {
            jstrs(r, "path_names", " -> ", path, sizeof path);
            field("Shortest path", "%s", path);
            field("Total distance", "%d km", total);
        } else {
            field("Result", "No route - %s cannot be reached (blocked roads)", sim(m)->graph.v[v].name);
        }
        field("Locations visited", "%d", visited);
    }
    unlock(m);
}

static void opt_bfs(Menu *m) {
    char a[8], order[800];
    int u, trace, reach = 0, n, i;
    title(m, "BREADTH-FIRST SEARCH");
    u = choose_location(m, "Source");
    CHECK_PICK(u);
    trace = want_trace(m);
    snprintf(a, sizeof a, "%d", u);
    if (run(m, trace, 2, "bfs", a) != CLI_OK) return;
    lock(m);
    {
        const char *r = api_last_response(), *p = jfind(r, "unreachable");
        char un[400] = "";
        n = sim(m)->graph.count;
        jstrs(r, "order_names", ", ", order, sizeof order);
        jint(r, "reachable_count", &reach);
        if (p && *p == '[') {
            for (p++; *p && *p != ']';) {
                int id = atoi(p);
                if (id >= 0 && id < n) {
                    if (un[0]) strncat(un, ", ", sizeof un - strlen(un) - 1);
                    strncat(un, sim(m)->graph.v[id].name, sizeof un - strlen(un) - 1);
                }
                while (*p && *p != ',' && *p != ']') p++;
                if (*p == ',') p++;
            }
        }
        heading("BREADTH-FIRST SEARCH RESULT", 1);
        field("Start", "%s", sim(m)->graph.v[u].name);
        field("Traversal order", "%s", order);
        field("Reachable", "%d of %d locations", reach, n);
        field("Unreachable", "%s", un[0] ? un : "none");
        (void)i;
    }
    unlock(m);
}

static void opt_greedy(Menu *m) {
    char code[CODE_LEN + 8];
    int trace;
    title(m, "GREEDY ALLOCATION");
    CHECK_PICK(choose_emergency(m, PICK_OPEN, "Open emergencies (waiting or assessed):", code, sizeof code));
    trace = want_trace(m);
    if (run(m, trace, 2, "greedy", code) != CLI_OK) return;
    lock(m);
    {
        const char *r = api_last_response(), *p = jfind(r, "candidates");
        char target[64], selected[64] = "", unreachable[300] = "", busy[300] = "";
        int considered = 0, sel_dist = -1;
        jstr(r, "target_name", target, sizeof target);
        heading("GREEDY ALLOCATION RESULT", 1);
        field("Emergency", "%s at %s", code, target);
        log_raw("  Candidate teams:\n");
        while (p && (p = strstr(p, "{\"team_id\":")) != NULL) {
            char seg[1500], name[64], loc[64];
            const char *next = strstr(p + 1, "{\"team_id\":");
            size_t len = next ? (size_t)(next - p) : strlen(p);
            int dist;
            if (len >= sizeof seg) len = sizeof seg - 1;
            memcpy(seg, p, len);
            seg[len] = '\0';
            jstr(seg, "team", name, sizeof name);
            jstr(seg, "location", loc, sizeof loc);
            if (!jbool(seg, "available")) {
                if (busy[0]) strncat(busy, ", ", sizeof busy - strlen(busy) - 1);
                strncat(busy, name, sizeof busy - strlen(busy) - 1);
            } else if (!jbool(seg, "reachable")) {
                considered++;
                if (unreachable[0]) strncat(unreachable, ", ", sizeof unreachable - strlen(unreachable) - 1);
                strncat(unreachable, name, sizeof unreachable - strlen(unreachable) - 1);
                log_raw("    %-16s at %-24s no open route\n", name, loc);
            } else {
                considered++;
                jint(seg, "distance", &dist);
                log_raw("    %-16s at %-24s %3d km%s\n", name, loc, dist, jbool(seg, "selected") ? "   <- nearest" : "");
                if (jbool(seg, "selected")) { snprintf(selected, sizeof selected, "%s", name); sel_dist = dist; }
            }
            p = next;
        }
        field("Teams considered", "%d available", considered);
        field("Busy (skipped)", "%s", busy[0] ? busy : "none");
        field("Unreachable", "%s", unreachable[0] ? unreachable : "none");
        if (selected[0]) field("Selected team", "%s (%d km)", selected, sel_dist);
        else field("Selected team", "none - no available team can reach this location");
        field("Assignment", "evaluation only - use Manage Emergencies & Rescue -> 4 or 5 to dispatch");
    }
    unlock(m);
}

static void opt_complete(Menu *m) {
    char code[CODE_LEN + 8], team[TEAM_NAME_MAX + 1] = "";
    int team_id = -1;
    title(m, "COMPLETE RESCUE");
    CHECK_PICK(choose_emergency(m, PICK_ACTIVE, "Active rescue operations:", code, sizeof code));
    lock(m);
    {
        Emergency *e = hashmap_search(&sim(m)->emergencies, code, NULL);
        Operation *op = e ? sim_find_operation(sim(m), e->id) : NULL;
        RescueTeam *t = op ? teams_find(&sim(m)->teams, op->team_id) : NULL;
        if (t) { snprintf(team, sizeof team, "%s", t->name); team_id = t->id; }
    }
    unlock(m);
    if (run(m, 0, 2, "complete", code) != CLI_OK) return;
    lock(m);
    {
        Emergency *e = hashmap_search(&sim(m)->emergencies, code, NULL);
        RescueTeam *t = team_id >= 0 ? teams_find(&sim(m)->teams, team_id) : NULL;
        heading("RESCUE COMPLETED", 1);
        field("Emergency", "%s", code);
        field("Team", "%s", team[0] ? team : "-");
        field("Status", "%s", e ? status_name(e->status) : "Completed");
        field("Team availability", "%s", t && t->available ? "Available" : "Assigned");
        if (t) field("Team location", "%s", sim(m)->graph.v[t->location_id].name);
        field("Completed rescues", "%d (rescue history)", sim(m)->history.size);
    }
    unlock(m);
}

static int read_choice(Menu *m, const char *prompt, int max, char *raw, size_t rawn) {
    if (read_line(m, prompt, raw, rawn) != 0) return END_OF_INPUT;
    if (!raw[0]) return -3;                    /* empty: just show the menu again */
    {
        int v = parse_num(raw);
        if (v >= 0 && v <= max) return v;
    }
    return -4;                                  /* not a valid number */
}

static void submenu_structures(Menu *m) {
    char raw[LINE];
    static const char *what[] = { "", "graph", "queue", "heap", "hash", "history" };
    for (;;) {
        int c;
        lock(m);
        log_raw("\n%s========== DATA STRUCTURES ==========%s\n\n", Y(), R());
        log_raw(" 1. Graph\n 2. FIFO Queue\n 3. Min Heap\n 4. Hash Table\n 5. Linked List History\n\n 0. Back\n\n");
        unlock(m);
        c = read_choice(m, "Enter your choice: ", 5, raw, sizeof raw);
        if (c == END_OF_INPUT || c == 0) return;
        if (c < 0) { if (c == -4) error_line(m, "Invalid choice \"%s\" - enter a number from 0 to 5.", raw); continue; }
        lock(m);
        log_raw("\n");
        {
            char argv[2][CLI_TOKEN_LEN];
            snprintf(argv[0], CLI_TOKEN_LEN, "show");
            snprintf(argv[1], CLI_TOKEN_LEN, "%s", what[c]);
            cli_execute_args(sim(m), 2, argv);
            if (c == 1) { snprintf(argv[1], CLI_TOKEN_LEN, "roads"); cli_execute_args(sim(m), 2, argv); }
        }
        unlock(m);
        pause_menu(m);
    }
}

static void screen_simulation(Menu *m, const char *head) {
    lock(m);
    heading(head, 1);
    field("Status", "%s", sim_status_name(sim(m)->status));
    field("Tick", "%ld", sim(m)->tick);
    field("Emergencies", "%d", sim(m)->emergencies.size);
    field("Available teams", "%d of %d", teams_available_count(&sim(m)->teams), sim(m)->teams.count);
    unlock(m);
}

static void submenu_simulation(Menu *m) {
    char raw[LINE];
    for (;;) {
        int c;
        lock(m);
        log_raw("\n%s========== SIMULATION STATUS ==========%s\n\n", Y(), R());
        log_raw(" Current: %s, tick %ld\n\n", sim_status_name(sim(m)->status), sim(m)->tick);
        log_raw(" 1. Start Simulation\n 2. Pause Simulation\n 3. Resume Simulation\n 4. View Simulation Status\n"
                " 5. Reset Simulation\n 6. Detailed DSA Trace Output: %s\n\n 0. Back to main menu\n\n",
                log_detail() ? (log_verbose() ? "ON (every step)" : "ON") : "OFF");
        unlock(m);
        c = read_choice(m, "Enter your choice: ", 6, raw, sizeof raw);
        if (c == END_OF_INPUT || c == 0) return;
        if (c < 0) { if (c == -4) error_line(m, "Invalid choice \"%s\" - enter a number from 0 to 6.", raw); continue; }
        switch (c) {
        case 1: if (run(m, 0, 1, "start") == CLI_OK) screen_simulation(m, "SIMULATION STARTED"); break;
        case 2: if (run(m, 0, 1, "pause") == CLI_OK) screen_simulation(m, "SIMULATION PAUSED"); break;
        case 3: if (run(m, 0, 1, "resume") == CLI_OK) screen_simulation(m, "SIMULATION RESUMED"); break;
        case 4: lock(m); log_raw("\n"); cli_execute(sim(m), "status"); unlock(m); break;
        case 5:
            if (confirm(m, "Reset ALL data to the original scenario? [y/N]: ", 0)) {
                if (run(m, 0, 1, "reset") == CLI_OK) screen_simulation(m, "SIMULATION RESET");
            } else { lock(m); log_raw("  Reset cancelled.\n"); unlock(m); }
            break;
        case 6:
            lock(m);
            log_set_detail(!log_detail());
            if (!log_detail()) log_set_verbose(0);
            log_raw("\n  Detailed DSA trace output is now %s.\n", log_detail()
                    ? "ON - every operation prints its timestamped queue/heap/hash/graph/algorithm steps"
                    : "OFF - clean result screens only");
            unlock(m);
            break;
        }
        pause_menu(m);
    }
}

static void show(Menu *m, const char *a, const char *b) {
    char argv[3][CLI_TOKEN_LEN];
    snprintf(argv[0], CLI_TOKEN_LEN, "%s", a);
    snprintf(argv[1], CLI_TOKEN_LEN, "%s", b);
    lock(m);
    log_raw("\n");
    cli_execute_args(sim(m), 2, argv);
    unlock(m);
}

static void print_main_menu(Menu *m) {
    lock(m);
    log_raw("\n%s========================================%s\n", Y(), R());
    log_raw("%s   DISASTER RESPONSE - MAIN MENU%s  %s[%s, tick %ld]%s\n", B(), R(), D(),
            sim_status_name(sim(m)->status), sim(m)->tick, R());
    log_raw("%s========================================%s\n\n", Y(), R());
    log_raw(" 1. Report Emergency\n"
            " 2. Manage Emergencies & Rescue\n"
            " 3. Manage Roads & Locations\n"
            " 4. View Simulation Status\n"
            " 5. DSA Demonstration\n"
            " 6. Exit\n\n");
    log_raw("%s========================================%s\n", Y(), R());
    unlock(m);
}

/* Prints a submenu frame: title, numbered items, "0. Back to main menu". */
static void submenu_frame(Menu *m, const char *name, const char *const *items, int n) {
    int i;
    lock(m);
    log_raw("\n%s========== %s ==========%s\n\n", Y(), name, R());
    for (i = 0; i < n; i++) log_raw(" %d. %s\n", i + 1, items[i]);
    log_raw("\n 0. Back to main menu\n\n");
    unlock(m);
}

/* Reads a submenu choice: 1..n, 0 = back (returns 0), END_OF_INPUT, or -1 to redisplay. */
static int submenu_choice(Menu *m, int n) {
    char raw[LINE];
    int c = read_choice(m, "Enter your choice: ", n, raw, sizeof raw);
    if (c == END_OF_INPUT || c == 0) return c;
    if (c == -4) {
        char msg[64];
        snprintf(msg, sizeof msg, "Invalid choice \"%%s\" - enter a number from 0 to %d.", n);
        error_line(m, msg, raw);
    }
    return c < 0 ? -1 : c;
}

/* 2. Manage Emergencies & Rescue */
static void submenu_emergencies(Menu *m) {
    static const char *const items[] = {
        "View All Emergencies", "Search Emergency (hash table)", "Assess Emergency (queue FRONT -> heap)",
        "Process Highest-Priority Emergency", "Dispatch Rescue Team", "Complete Rescue",
        "View Rescue Teams", "Add Rescue Team", "Update Team Location", "View Rescue History" };
    for (;;) {
        int c;
        submenu_frame(m, "EMERGENCIES & RESCUE", items, 10);
        c = submenu_choice(m, 10);
        if (c == END_OF_INPUT || c == 0) return;
        if (c < 0) continue;
        switch (c) {
        case 1: show(m, "list", "emergencies"); break;
        case 2: opt_search(m); break;
        case 3: opt_assess(m); break;
        case 4: opt_process_next(m); break;
        case 5: opt_dispatch(m); break;
        case 6: opt_complete(m); break;
        case 7: show(m, "show", "teams"); break;
        case 8: opt_add_team(m); break;
        case 9: opt_update_team(m); break;
        case 10: show(m, "show", "history"); break;
        }
        if (m->eof) return;
        pause_menu(m);
    }
}

/* 3. Manage Roads & Locations */
static void submenu_roads(Menu *m) {
    static const char *const items[] = { "View Disaster Map (locations and roads)", "Block Road", "Reopen Road" };
    for (;;) {
        int c;
        submenu_frame(m, "ROADS & LOCATIONS", items, 3);
        c = submenu_choice(m, 3);
        if (c == END_OF_INPUT || c == 0) return;
        if (c < 0) continue;
        switch (c) {
        case 1: show(m, "show", "graph"); show(m, "show", "roads"); break;
        case 2: opt_block(m); break;
        case 3: opt_reopen(m); break;
        }
        if (m->eof) return;
        pause_menu(m);
    }
}

/* 5. DSA Demonstration */
static void submenu_dsa(Menu *m) {
    static const char *const items[] = { "Run Dijkstra (shortest route)", "Run BFS (reachability)",
                                         "Run Greedy Allocation (dry run)", "View Data Structures" };
    for (;;) {
        int c;
        submenu_frame(m, "DSA DEMONSTRATION", items, 4);
        c = submenu_choice(m, 4);
        if (c == END_OF_INPUT || c == 0) return;
        if (c < 0) continue;
        if (c == 4) { submenu_structures(m); if (m->eof) return; continue; }
        if (c == 1) opt_dijkstra(m);
        else if (c == 2) opt_bfs(m);
        else opt_greedy(m);
        if (m->eof) return;
        pause_menu(m);
    }
}

/* 6. Exit: close the menu only, or shut the backend down. */
static int opt_exit(Menu *m) {
    char raw[LINE];
    for (;;) {
        int c;
        lock(m);
        log_raw("\n%s========== EXIT ==========%s\n\n", Y(), R());
        log_raw(" 1. Close the terminal menu only (backend keeps serving the frontend)\n"
                " 2. Shut down the backend (save state and stop the server)\n\n 0. Back\n\n");
        unlock(m);
        c = read_choice(m, "Enter your choice: ", 2, raw, sizeof raw);
        if (c == END_OF_INPUT) return MENU_EOF;
        if (c == 0) return -1;
        if (c == 1) return MENU_CLOSED;
        if (c == 2) return MENU_SHUTDOWN;
        if (c == -4) error_line(m, "Invalid choice \"%s\" - enter 0, 1 or 2.", raw);
    }
}

int menu_run(CliContext *ctx, FILE *in, int interactive) {
    Menu menu;
    Menu *m = &menu;
    char raw[LINE];
    int show_menu = 1;
    menu.ctx = ctx;
    menu.in = in;
    menu.tty = interactive;
    menu.eof = 0;
    for (;;) {
        int c;
        if (show_menu) print_main_menu(m);
        show_menu = 1;
        c = read_choice(m, " Enter your choice: ", 6, raw, sizeof raw);
        if (c == END_OF_INPUT) return MENU_EOF;
        if (c == -3) { show_menu = 0; continue; }          /* empty line: just prompt again */
        if (c == -4) {
            /* not a menu number: accept the optional text commands (help, report ..., show heap ...) */
            if (isalpha((unsigned char)raw[0])) {
                int rc;
                lock(m);
                rc = cli_execute(sim(m), raw);
                unlock(m);
                if (rc == CLI_EXIT) return MENU_SHUTDOWN;
                show_menu = 0;
            } else {
                error_line(m, "Invalid choice \"%s\" - enter a number from 1 to 6.", raw);
                show_menu = 0;
            }
            continue;
        }
        switch (c) {
        case 0:                                            /* 0 is accepted as Exit too */
        case 6: {
            int r = opt_exit(m);
            if (r >= 0) return r;
            continue;
        }
        case 1: opt_report(m); break;
        case 2: submenu_emergencies(m); if (m->eof) return MENU_EOF; continue;
        case 3: submenu_roads(m); if (m->eof) return MENU_EOF; continue;
        case 4: submenu_simulation(m); if (m->eof) return MENU_EOF; continue;
        case 5: submenu_dsa(m); if (m->eof) return MENU_EOF; continue;
        }
        if (m->eof) return MENU_EOF;
        pause_menu(m);
    }
}
