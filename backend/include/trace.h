/*
 * trace.h - Execution trace recorder.
 *
 * Data structures and algorithms record their individual steps here
 * (compare, swap, relax, enqueue ...). The API layer converts the steps
 * to JSON so the frontend can replay exactly what the C code did.
 * Passing a NULL Trace* disables recording.
 */
#ifndef TRACE_H
#define TRACE_H

#define TRACE_MAX_STEPS 4096

typedef struct {
    int kind;           /* module specific step kind */
    int a, b, c, d, e;  /* step arguments (meaning depends on kind) */
} TraceStep;

typedef struct {
    TraceStep *steps;
    int count;
    int capacity;
    int overflow;       /* set when TRACE_MAX_STEPS was reached */
} Trace;

void trace_init(Trace *t);
void trace_free(Trace *t);
void trace_add(Trace *t, int kind, int a, int b, int c, int d, int e);

#endif
