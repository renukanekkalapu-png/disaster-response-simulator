#include <stdlib.h>
#include <string.h>
#include "min_heap.h"

int heap_init(MinHeap *h, int capacity) {
    if (capacity < 4) capacity = 4;
    h->items = (HeapNode *)malloc((size_t)capacity * sizeof(HeapNode));
    h->size = 0;
    h->capacity = h->items ? capacity : 0;
    return h->items ? 0 : -1;
}

void heap_free(MinHeap *h) {
    free(h->items);
    h->items = NULL;
    h->size = 0;
    h->capacity = 0;
}

/* Comparator: smaller key first, then earlier seq. */
int heap_less(const HeapNode *a, const HeapNode *b) {
    if (a->key != b->key) return a->key < b->key;
    return a->seq < b->seq;
}

static void heap_swap(MinHeap *h, int i, int j) {
    HeapNode tmp = h->items[i];
    h->items[i] = h->items[j];
    h->items[j] = tmp;
}

int heap_heapify_up(MinHeap *h, int i, Trace *t) {
    while (i > 0) {
        int parent = (i - 1) / 2;
        int less = heap_less(&h->items[i], &h->items[parent]);
        trace_add(t, HEAP_STEP_COMPARE, i, parent, less, 0, 0);
        if (!less) break;
        heap_swap(h, i, parent);
        trace_add(t, HEAP_STEP_SWAP, i, parent, 0, 0, 0);
        i = parent;
    }
    trace_add(t, HEAP_STEP_SETTLED, i, 0, 0, 0, 0);
    return i;
}

int heap_heapify_down(MinHeap *h, int i, Trace *t) {
    for (;;) {
        int l = 2 * i + 1, r = 2 * i + 2, smallest = i;
        if (l < h->size) {
            int less = heap_less(&h->items[l], &h->items[smallest]);
            trace_add(t, HEAP_STEP_COMPARE, l, smallest, less, 0, 0);
            if (less) smallest = l;
        }
        if (r < h->size) {
            int less = heap_less(&h->items[r], &h->items[smallest]);
            trace_add(t, HEAP_STEP_COMPARE, r, smallest, less, 0, 0);
            if (less) smallest = r;
        }
        if (smallest == i) break;
        heap_swap(h, i, smallest);
        trace_add(t, HEAP_STEP_SWAP, i, smallest, 0, 0, 0);
        i = smallest;
    }
    trace_add(t, HEAP_STEP_SETTLED, i, 0, 0, 0, 0);
    return i;
}

int heap_index_of(const MinHeap *h, int emergency_id) {
    int i;
    for (i = 0; i < h->size; i++)
        if (h->items[i].emergency_id == emergency_id) return i;
    return -1;
}

int heap_insert(MinHeap *h, int emergency_id, int priority_score, long seq, Trace *t) {
    if (heap_index_of(h, emergency_id) >= 0) return -1;
    if (h->size == h->capacity) {
        int cap = h->capacity ? h->capacity * 2 : 8;
        HeapNode *grown = (HeapNode *)realloc(h->items, (size_t)cap * sizeof(HeapNode));
        if (!grown) return -1;
        h->items = grown;
        h->capacity = cap;
    }
    h->items[h->size].key = HEAP_KEY(priority_score);
    h->items[h->size].seq = seq;
    h->items[h->size].emergency_id = emergency_id;
    trace_add(t, HEAP_STEP_APPEND, h->size, emergency_id, 0, 0, 0);
    h->size++;
    heap_heapify_up(h, h->size - 1, t);
    return 0;
}

int heap_peek(const MinHeap *h, HeapNode *out) {
    if (h->size == 0) return -1;
    if (out) *out = h->items[0];
    return 0;
}

int heap_extract(MinHeap *h, HeapNode *out, Trace *t) {
    if (h->size == 0) return -1;
    if (out) *out = h->items[0];
    trace_add(t, HEAP_STEP_REMOVE_ROOT, h->items[0].emergency_id, 0, 0, 0, 0);
    h->size--;
    if (h->size > 0) {
        h->items[0] = h->items[h->size];
        trace_add(t, HEAP_STEP_MOVE_LAST, h->size, 0, 0, 0, 0);
        heap_heapify_down(h, 0, t);
    }
    return 0;
}

int heap_update_priority(MinHeap *h, int emergency_id, int new_score, Trace *t) {
    int idx = heap_index_of(h, emergency_id);
    int old_key, new_key;
    if (idx < 0) return -1;
    old_key = h->items[idx].key;
    new_key = HEAP_KEY(new_score);
    h->items[idx].key = new_key;
    trace_add(t, HEAP_STEP_UPDATE, idx, old_key, new_key, 0, 0);
    if (new_key < old_key) heap_heapify_up(h, idx, t);
    else heap_heapify_down(h, idx, t);
    return 0;
}

int heap_copy(MinHeap *dst, const MinHeap *src) {
    if (heap_init(dst, src->capacity) != 0) return -1;
    memcpy(dst->items, src->items, (size_t)src->size * sizeof(HeapNode));
    dst->size = src->size;
    return 0;
}

void heap_display(const MinHeap *h, FILE *f) {
    int i;
    fprintf(f, "Heap (size %d):", h->size);
    for (i = 0; i < h->size; i++)
        fprintf(f, " [%d] id=%d key=%d seq=%ld", i, h->items[i].emergency_id,
                h->items[i].key, h->items[i].seq);
    fprintf(f, "\n");
}
