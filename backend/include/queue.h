/*
 * queue.h - Linked-list FIFO queue of integers.
 *
 * Used for the incoming-emergency queue (values = emergency ids)
 * and by BFS (values = vertex ids).
 */
#ifndef QUEUE_H
#define QUEUE_H

#include <stdio.h>
#include "trace.h"

typedef struct QNode {
    int value;
    struct QNode *next;
} QNode;

typedef struct {
    QNode *front;
    QNode *rear;
    int size;
} Queue;

enum {
    QUEUE_STEP_ENQUEUE = 1, /* a=value, b=new size */
    QUEUE_STEP_DEQUEUE      /* a=value, b=new size */
};

void queue_init(Queue *q);
int  queue_enqueue(Queue *q, int value, Trace *t);
int  queue_dequeue(Queue *q, int *out, Trace *t);
int  queue_peek(const Queue *q, int *out);
int  queue_is_empty(const Queue *q);
int  queue_to_array(const Queue *q, int *out, int max);
void queue_clear(Queue *q);
void queue_display(const Queue *q, FILE *f);

#endif
