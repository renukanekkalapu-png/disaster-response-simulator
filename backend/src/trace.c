#include <stdlib.h>
#include "trace.h"

void trace_init(Trace *t) {
    if (!t) return;
    t->steps = NULL;
    t->count = 0;
    t->capacity = 0;
    t->overflow = 0;
}

void trace_free(Trace *t) {
    if (!t) return;
    free(t->steps);
    trace_init(t);
}

void trace_add(Trace *t, int kind, int a, int b, int c, int d, int e) {
    if (!t) return;
    if (t->count >= TRACE_MAX_STEPS) { t->overflow = 1; return; }
    if (t->count == t->capacity) {
        int cap = t->capacity ? t->capacity * 2 : 32;
        TraceStep *grown = (TraceStep *)realloc(t->steps, (size_t)cap * sizeof(TraceStep));
        if (!grown) { t->overflow = 1; return; }
        t->steps = grown;
        t->capacity = cap;
    }
    t->steps[t->count].kind = kind;
    t->steps[t->count].a = a;
    t->steps[t->count].b = b;
    t->steps[t->count].c = c;
    t->steps[t->count].d = d;
    t->steps[t->count].e = e;
    t->count++;
}
