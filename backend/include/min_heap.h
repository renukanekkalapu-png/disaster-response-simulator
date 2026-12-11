/*
 * min_heap.h - Array-based binary min heap used as the emergency
 * priority queue.
 *
 * key = -priority_score (inverted), so the smallest key is the most
 * urgent emergency. Ties are broken by seq (earlier report first).
 * Parent of i = (i-1)/2, children = 2i+1, 2i+2.
 */
#ifndef MIN_HEAP_H
#define MIN_HEAP_H

#include <stdio.h>
#include "trace.h"

#define HEAP_KEY(score) (-(score))

typedef struct {
    int key;            /* inverted priority */
    long seq;           /* report order, for tie breaking */
    int emergency_id;
} HeapNode;

typedef struct {
    HeapNode *items;
    int size;
    int capacity;
} MinHeap;

/* Trace step kinds */
enum {
    HEAP_STEP_APPEND = 1,   /* a=index, b=emergency id            */
    HEAP_STEP_COMPARE,      /* a=i, b=j, c=1 if items[a] < items[b] */
    HEAP_STEP_SWAP,         /* a=i, b=j                           */
    HEAP_STEP_REMOVE_ROOT,  /* a=emergency id                     */
    HEAP_STEP_MOVE_LAST,    /* a=from index, b=to index (0)       */
    HEAP_STEP_UPDATE,       /* a=index, b=old key, c=new key      */
    HEAP_STEP_SETTLED       /* a=final index                      */
};

int  heap_init(MinHeap *h, int capacity);
void heap_free(MinHeap *h);
int  heap_less(const HeapNode *a, const HeapNode *b);
int  heap_insert(MinHeap *h, int emergency_id, int priority_score, long seq, Trace *t);
int  heap_extract(MinHeap *h, HeapNode *out, Trace *t);
int  heap_peek(const MinHeap *h, HeapNode *out);
int  heap_update_priority(MinHeap *h, int emergency_id, int new_score, Trace *t);
int  heap_index_of(const MinHeap *h, int emergency_id);
int  heap_heapify_up(MinHeap *h, int i, Trace *t);
int  heap_heapify_down(MinHeap *h, int i, Trace *t);
int  heap_copy(MinHeap *dst, const MinHeap *src);
void heap_display(const MinHeap *h, FILE *f);

#endif
