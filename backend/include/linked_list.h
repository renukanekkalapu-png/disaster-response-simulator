/*
 * linked_list.h - Singly linked list storing completed rescue history.
 * Insert-at-end walks from the head (O(n)), demonstrating traversal.
 */
#ifndef LINKED_LIST_H
#define LINKED_LIST_H

#include <stdio.h>
#include "emergency.h"
#include "graph.h"
#include "trace.h"

#define ROUTE_LEN 512
#define HIST_STATUS_LEN 16

typedef struct HistoryNode {
    char emergency_code[CODE_LEN];
    char team_name[NAME_LEN];
    char route[ROUTE_LEN];
    char status[HIST_STATUS_LEN];
    struct HistoryNode *next;
} HistoryNode;

typedef struct {
    HistoryNode *head;
    int size;
} HistoryList;

enum {
    LIST_STEP_VISIT = 1,    /* a=node index           */
    LIST_STEP_MATCH,        /* a=node index           */
    LIST_STEP_LINK,         /* a=new node index (link from a-1, or head if 0) */
    LIST_STEP_NOT_FOUND,
    LIST_STEP_UNLINK        /* a=node index removed   */
};

typedef void (*HistoryVisitor)(const HistoryNode *node, int index, void *ctx);

void history_init(HistoryList *l);
void history_free(HistoryList *l);
int  history_insert_end(HistoryList *l, const char *code, const char *team,
                        const char *route, const char *status, Trace *t);
HistoryNode *history_search(const HistoryList *l, const char *code, int *index, Trace *t);
int  history_delete(HistoryList *l, const char *code, Trace *t);
int  history_traverse(const HistoryList *l, HistoryVisitor visit, void *ctx, Trace *t);
void history_display(const HistoryList *l, FILE *f);

#endif
