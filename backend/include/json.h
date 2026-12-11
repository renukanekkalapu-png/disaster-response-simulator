/*
 * json.h - Minimal JSON support.
 *
 * StrBuf: a growable string buffer used to build JSON responses.
 * json_get_*: read values from a flat top-level JSON object (request bodies).
 */
#ifndef JSON_H
#define JSON_H

#include <stddef.h>

typedef struct {
    char *data;
    size_t len;
    size_t cap;
    int failed;     /* set if an allocation failed */
} StrBuf;

void sb_init(StrBuf *sb);
void sb_free(StrBuf *sb);
void sb_reset(StrBuf *sb);
void sb_append(StrBuf *sb, const char *s);
void sb_append_n(StrBuf *sb, const char *s, size_t n);
void sb_appendf(StrBuf *sb, const char *fmt, ...);
/* Appends s as a quoted, escaped JSON string. NULL becomes null. */
void sb_json_str(StrBuf *sb, const char *s);

/* Returns a pointer to the value of a top-level key, or NULL. */
const char *json_find_key(const char *json, const char *key);
/* Each returns 1 if the key exists with the right type, else 0. */
int json_get_string(const char *json, const char *key, char *out, size_t out_size);
int json_get_int(const char *json, const char *key, int *out);
int json_get_bool(const char *json, const char *key, int *out);

#endif
