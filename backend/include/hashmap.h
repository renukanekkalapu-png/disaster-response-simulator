/*
 * hashmap.h - Hash table with separate chaining.
 *
 * The primary store for emergency records, keyed by emergency code
 * ("EM-1001"). Hash: h = (h * 31 + c) mod HASH_BUCKETS (7) for each char.
 * Collisions are resolved by a singly linked chain per bucket.
 * The table owns the Emergency records it stores.
 */
#ifndef HASHMAP_H
#define HASHMAP_H

#include <stdio.h>
#include "emergency.h"
#include "trace.h"

#define HASH_BUCKETS 7
#define HASH_MULTIPLIER 31

typedef struct HashEntry {
    char key[CODE_LEN];
    Emergency *value;
    struct HashEntry *next;
} HashEntry;

typedef struct {
    HashEntry *buckets[HASH_BUCKETS];
    int size;
} HashMap;

enum {
    HASH_STEP_CHAR = 1,     /* a=char index, b=char code, c=h before, d=h after */
    HASH_STEP_BUCKET,       /* a=bucket index, b=chain length                  */
    HASH_STEP_COMPARE,      /* a=bucket, b=chain position, c=1 if keys match   */
    HASH_STEP_COLLISION,    /* a=bucket, b=existing chain length               */
    HASH_STEP_INSERTED,     /* a=bucket, b=chain position                      */
    HASH_STEP_NOT_FOUND,    /* a=bucket                                        */
    HASH_STEP_FOUND         /* a=bucket, b=chain position                      */
};

void hashmap_init(HashMap *m);
void hashmap_free(HashMap *m);
unsigned hash_string(const char *key, Trace *t);
int  hashmap_insert(HashMap *m, Emergency *e, Trace *t);
Emergency *hashmap_search(const HashMap *m, const char *key, Trace *t);
int  hashmap_update(HashMap *m, const char *key, const Emergency *src);
int  hashmap_delete(HashMap *m, const char *key);
int  hashmap_chain_length(const HashMap *m, int bucket);
/* Collects all records ordered by seq (report order). Returns count. */
int  hashmap_collect(const HashMap *m, Emergency **out, int max);
void hashmap_display(const HashMap *m, FILE *f);

#endif
