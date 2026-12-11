#include <stdlib.h>
#include "queue.h"

void queue_init(Queue *q) {
    q->front = q->rear = NULL;
    q->size = 0;
}

int queue_enqueue(Queue *q, int value, Trace *t) {
    QNode *n = (QNode *)malloc(sizeof *n);
    if (!n) return -1;
    n->value = value;
    n->next = NULL;
    if (q->rear) q->rear->next = n;
    else q->front = n;
    q->rear = n;
    q->size++;
    trace_add(t, QUEUE_STEP_ENQUEUE, value, q->size, 0, 0, 0);
    return 0;
}

int queue_dequeue(Queue *q, int *out, Trace *t) {
    QNode *n = q->front;
    if (!n) return -1;
    if (out) *out = n->value;
    q->front = n->next;
    if (!q->front) q->rear = NULL;
    q->size--;
    trace_add(t, QUEUE_STEP_DEQUEUE, n->value, q->size, 0, 0, 0);
    free(n);
    return 0;
}

int queue_peek(const Queue *q, int *out) {
    if (!q->front) return -1;
    if (out) *out = q->front->value;
    return 0;
}

int queue_is_empty(const Queue *q) {
    return q->front == NULL;
}

int queue_to_array(const Queue *q, int *out, int max) {
    int n = 0;
    QNode *p;
    for (p = q->front; p && n < max; p = p->next) out[n++] = p->value;
    return n;
}

void queue_clear(Queue *q) {
    while (!queue_is_empty(q)) queue_dequeue(q, NULL, NULL);
}

void queue_display(const Queue *q, FILE *f) {
    QNode *p;
    fprintf(f, "FRONT ->");
    for (p = q->front; p; p = p->next) fprintf(f, " %d", p->value);
    fprintf(f, " <- REAR (size %d)\n", q->size);
}
