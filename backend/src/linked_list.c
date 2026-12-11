#include <stdlib.h>
#include <string.h>
#include "linked_list.h"

void history_init(HistoryList *l) {
    l->head = NULL;
    l->size = 0;
}

void history_free(HistoryList *l) {
    HistoryNode *n = l->head;
    while (n) {
        HistoryNode *next = n->next;
        free(n);
        n = next;
    }
    history_init(l);
}

static void copy_field(char *dst, size_t size, const char *src) {
    size_t n = src ? strlen(src) : 0;
    if (n >= size) n = size - 1;
    if (n) memcpy(dst, src, n);
    dst[n] = '\0';
}

int history_insert_end(HistoryList *l, const char *code, const char *team,
                       const char *route, const char *status, Trace *t) {
    HistoryNode *node, **pp;
    int index = 0;
    if (!code || !*code) return -1;
    node = (HistoryNode *)calloc(1, sizeof *node);
    if (!node) return -1;
    copy_field(node->emergency_code, sizeof node->emergency_code, code);
    copy_field(node->team_name, sizeof node->team_name, team);
    copy_field(node->route, sizeof node->route, route);
    copy_field(node->status, sizeof node->status, status ? status : "Completed");
    node->next = NULL;
    for (pp = &l->head; *pp; pp = &(*pp)->next, index++)
        trace_add(t, LIST_STEP_VISIT, index, 0, 0, 0, 0);
    *pp = node;
    l->size++;
    trace_add(t, LIST_STEP_LINK, index, 0, 0, 0, 0);
    return 0;
}

HistoryNode *history_search(const HistoryList *l, const char *code, int *index, Trace *t) {
    HistoryNode *n;
    int i = 0;
    if (!code) return NULL;
    for (n = l->head; n; n = n->next, i++) {
        trace_add(t, LIST_STEP_VISIT, i, 0, 0, 0, 0);
        if (strcmp(n->emergency_code, code) == 0) {
            trace_add(t, LIST_STEP_MATCH, i, 0, 0, 0, 0);
            if (index) *index = i;
            return n;
        }
    }
    trace_add(t, LIST_STEP_NOT_FOUND, 0, 0, 0, 0, 0);
    return NULL;
}

int history_delete(HistoryList *l, const char *code, Trace *t) {
    HistoryNode **pp;
    int i = 0;
    if (!code) return -1;
    for (pp = &l->head; *pp; pp = &(*pp)->next, i++) {
        trace_add(t, LIST_STEP_VISIT, i, 0, 0, 0, 0);
        if (strcmp((*pp)->emergency_code, code) == 0) {
            HistoryNode *dead = *pp;
            *pp = dead->next;
            free(dead);
            l->size--;
            trace_add(t, LIST_STEP_UNLINK, i, 0, 0, 0, 0);
            return 0;
        }
    }
    trace_add(t, LIST_STEP_NOT_FOUND, 0, 0, 0, 0, 0);
    return -1;
}

int history_traverse(const HistoryList *l, HistoryVisitor visit, void *ctx, Trace *t) {
    HistoryNode *n;
    int i = 0;
    for (n = l->head; n; n = n->next, i++) {
        trace_add(t, LIST_STEP_VISIT, i, 0, 0, 0, 0);
        if (visit) visit(n, i, ctx);
    }
    return i;
}

void history_display(const HistoryList *l, FILE *f) {
    HistoryNode *n;
    fprintf(f, "HEAD");
    for (n = l->head; n; n = n->next)
        fprintf(f, " -> [%s | %s | %s | %s]", n->emergency_code, n->team_name, n->route, n->status);
    fprintf(f, " -> NULL\n");
}
