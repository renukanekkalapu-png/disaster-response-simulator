#include <stdlib.h>
#include <string.h>
#include "hashmap.h"

void hashmap_init(HashMap *m) {
    memset(m, 0, sizeof *m);
}

void hashmap_free(HashMap *m) {
    int i;
    for (i = 0; i < HASH_BUCKETS; i++) {
        HashEntry *e = m->buckets[i];
        while (e) {
            HashEntry *n = e->next;
            free(e->value);
            free(e);
            e = n;
        }
        m->buckets[i] = NULL;
    }
    m->size = 0;
}

unsigned hash_string(const char *key, Trace *t) {
    unsigned h = 0;
    int i;
    for (i = 0; key[i]; i++) {
        unsigned c = (unsigned char)key[i];
        unsigned nh = (h * HASH_MULTIPLIER + c) % HASH_BUCKETS;
        trace_add(t, HASH_STEP_CHAR, i, (int)c, (int)h, (int)nh, 0);
        h = nh;
    }
    return h;
}

int hashmap_chain_length(const HashMap *m, int bucket) {
    int n = 0;
    HashEntry *e;
    if (bucket < 0 || bucket >= HASH_BUCKETS) return 0;
    for (e = m->buckets[bucket]; e; e = e->next) n++;
    return n;
}

int hashmap_insert(HashMap *m, Emergency *value, Trace *t) {
    unsigned idx;
    HashEntry **pp, *entry;
    int pos = 0;
    if (!value || strlen(value->code) >= CODE_LEN) return -1;
    idx = hash_string(value->code, t);
    trace_add(t, HASH_STEP_BUCKET, (int)idx, hashmap_chain_length(m, (int)idx), 0, 0, 0);
    if (m->buckets[idx])
        trace_add(t, HASH_STEP_COLLISION, (int)idx, hashmap_chain_length(m, (int)idx), 0, 0, 0);
    for (pp = &m->buckets[idx]; *pp; pp = &(*pp)->next, pos++) {
        int match = strcmp((*pp)->key, value->code) == 0;
        trace_add(t, HASH_STEP_COMPARE, (int)idx, pos, match, 0, 0);
        if (match) return -1;               /* duplicate key */
    }
    entry = (HashEntry *)malloc(sizeof *entry);
    if (!entry) return -1;
    strcpy(entry->key, value->code);
    entry->value = value;
    entry->next = NULL;
    *pp = entry;                            /* append to chain tail */
    m->size++;
    trace_add(t, HASH_STEP_INSERTED, (int)idx, pos, 0, 0, 0);
    return 0;
}

Emergency *hashmap_search(const HashMap *m, const char *key, Trace *t) {
    unsigned idx;
    HashEntry *e;
    int pos = 0;
    if (!key || !*key) return NULL;
    idx = hash_string(key, t);
    trace_add(t, HASH_STEP_BUCKET, (int)idx, hashmap_chain_length(m, (int)idx), 0, 0, 0);
    for (e = m->buckets[idx]; e; e = e->next, pos++) {
        int match = strcmp(e->key, key) == 0;
        trace_add(t, HASH_STEP_COMPARE, (int)idx, pos, match, 0, 0);
        if (match) {
            trace_add(t, HASH_STEP_FOUND, (int)idx, pos, 0, 0, 0);
            return e->value;
        }
    }
    trace_add(t, HASH_STEP_NOT_FOUND, (int)idx, 0, 0, 0, 0);
    return NULL;
}

int hashmap_update(HashMap *m, const char *key, const Emergency *src) {
    Emergency *e = hashmap_search(m, key, NULL);
    char code[CODE_LEN];
    if (!e || !src) return -1;
    if (e == src) return 0;
    strcpy(code, e->code);
    *e = *src;
    strcpy(e->code, code);                  /* the key never changes */
    return 0;
}

int hashmap_delete(HashMap *m, const char *key) {
    unsigned idx;
    HashEntry **pp;
    if (!key || !*key) return -1;
    idx = hash_string(key, NULL);
    for (pp = &m->buckets[idx]; *pp; pp = &(*pp)->next) {
        if (strcmp((*pp)->key, key) == 0) {
            HashEntry *dead = *pp;
            *pp = dead->next;
            free(dead->value);
            free(dead);
            m->size--;
            return 0;
        }
    }
    return -1;
}

int hashmap_collect(const HashMap *m, Emergency **out, int max) {
    int n = 0, i, j;
    HashEntry *e;
    for (i = 0; i < HASH_BUCKETS; i++)
        for (e = m->buckets[i]; e && n < max; e = e->next) out[n++] = e->value;
    /* insertion sort by seq */
    for (i = 1; i < n; i++) {
        Emergency *x = out[i];
        j = i - 1;
        while (j >= 0 && out[j]->seq > x->seq) { out[j + 1] = out[j]; j--; }
        out[j + 1] = x;
    }
    return n;
}

void hashmap_display(const HashMap *m, FILE *f) {
    int i;
    HashEntry *e;
    for (i = 0; i < HASH_BUCKETS; i++) {
        fprintf(f, "bucket %2d:", i);
        for (e = m->buckets[i]; e; e = e->next) fprintf(f, " %s ->", e->key);
        fprintf(f, " NULL\n");
    }
}
