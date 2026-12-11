#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <limits.h>
#include "json.h"

void sb_init(StrBuf *sb) {
    sb->data = NULL;
    sb->len = 0;
    sb->cap = 0;
    sb->failed = 0;
}

void sb_free(StrBuf *sb) {
    free(sb->data);
    sb_init(sb);
}

void sb_reset(StrBuf *sb) {
    sb->len = 0;
    if (sb->data) sb->data[0] = '\0';
}

static int sb_reserve(StrBuf *sb, size_t extra) {
    size_t need, cap;
    char *grown;
    if (sb->failed) return 0;
    need = sb->len + extra + 1;
    if (need <= sb->cap) return 1;
    cap = sb->cap ? sb->cap : 256;
    while (cap < need) cap *= 2;
    grown = (char *)realloc(sb->data, cap);
    if (!grown) { sb->failed = 1; return 0; }
    sb->data = grown;
    sb->cap = cap;
    return 1;
}

void sb_append_n(StrBuf *sb, const char *s, size_t n) {
    if (!s || !sb_reserve(sb, n)) return;
    memcpy(sb->data + sb->len, s, n);
    sb->len += n;
    sb->data[sb->len] = '\0';
}

void sb_append(StrBuf *sb, const char *s) {
    if (s) sb_append_n(sb, s, strlen(s));
}

void sb_appendf(StrBuf *sb, const char *fmt, ...) {
    va_list ap, ap2;
    int n;
    va_start(ap, fmt);
    va_copy(ap2, ap);
    n = vsnprintf(NULL, 0, fmt, ap);
    va_end(ap);
    if (n < 0 || !sb_reserve(sb, (size_t)n)) { va_end(ap2); return; }
    vsnprintf(sb->data + sb->len, (size_t)n + 1, fmt, ap2);
    va_end(ap2);
    sb->len += (size_t)n;
}

void sb_json_str(StrBuf *sb, const char *s) {
    const unsigned char *p;
    if (!s) { sb_append(sb, "null"); return; }
    sb_append(sb, "\"");
    for (p = (const unsigned char *)s; *p; p++) {
        switch (*p) {
        case '"':  sb_append(sb, "\\\""); break;
        case '\\': sb_append(sb, "\\\\"); break;
        case '\n': sb_append(sb, "\\n"); break;
        case '\r': sb_append(sb, "\\r"); break;
        case '\t': sb_append(sb, "\\t"); break;
        default:
            if (*p < 0x20) sb_appendf(sb, "\\u%04x", (unsigned)*p);
            else sb_append_n(sb, (const char *)p, 1);
        }
    }
    sb_append(sb, "\"");
}

/* ---------------- parsing ---------------- */

static const char *skip_ws(const char *p) {
    while (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r') p++;
    return p;
}

/* p points at an opening quote; returns pointer just past the closing quote. */
static const char *skip_string(const char *p) {
    p++;
    while (*p) {
        if (*p == '\\') {
            if (!p[1]) return NULL;
            p += 2;
            continue;
        }
        if (*p == '"') return p + 1;
        p++;
    }
    return NULL;
}

static const char *skip_value(const char *p) {
    p = skip_ws(p);
    if (*p == '"') return skip_string(p);
    if (*p == '{' || *p == '[') {
        int depth = 0;
        while (*p) {
            if (*p == '"') {
                p = skip_string(p);
                if (!p) return NULL;
                continue;
            }
            if (*p == '{' || *p == '[') depth++;
            else if (*p == '}' || *p == ']') {
                depth--;
                if (depth == 0) return p + 1;
            }
            p++;
        }
        return NULL;
    }
    while (*p && *p != ',' && *p != '}' && *p != ']' &&
           *p != ' ' && *p != '\t' && *p != '\n' && *p != '\r') p++;
    return p;
}

const char *json_find_key(const char *json, const char *key) {
    const char *p;
    size_t klen;
    if (!json || !key) return NULL;
    klen = strlen(key);
    p = skip_ws(json);
    if (*p != '{') return NULL;
    p++;
    for (;;) {
        const char *ks, *ke;
        size_t len;
        p = skip_ws(p);
        if (*p != '"') return NULL;
        ks = p + 1;
        ke = skip_string(p);
        if (!ke) return NULL;
        len = (size_t)(ke - 1 - ks);
        p = skip_ws(ke);
        if (*p != ':') return NULL;
        p = skip_ws(p + 1);
        if (len == klen && strncmp(ks, key, klen) == 0) return p;
        p = skip_value(p);
        if (!p) return NULL;
        p = skip_ws(p);
        if (*p == ',') { p++; continue; }
        return NULL;
    }
}

static int hexval(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

int json_get_string(const char *json, const char *key, char *out, size_t out_size) {
    const char *p = json_find_key(json, key);
    size_t n = 0;
    if (!p || *p != '"' || !out || out_size == 0) return 0;
    p++;
    while (*p && *p != '"') {
        char buf[4];
        size_t blen = 1;
        if (*p == '\\') {
            p++;
            switch (*p) {
            case 'n': buf[0] = '\n'; break;
            case 't': buf[0] = '\t'; break;
            case 'r': buf[0] = '\r'; break;
            case 'b': buf[0] = ' '; break;
            case 'f': buf[0] = ' '; break;
            case 'u': {
                int i, cp = 0;
                for (i = 1; i <= 4; i++) {
                    int h = hexval(p[i]);
                    if (h < 0) return 0;
                    cp = cp * 16 + h;
                }
                p += 4;
                if (cp < 0x80) { buf[0] = (char)cp; }
                else if (cp < 0x800) {
                    buf[0] = (char)(0xC0 | (cp >> 6));
                    buf[1] = (char)(0x80 | (cp & 0x3F));
                    blen = 2;
                } else {
                    buf[0] = (char)(0xE0 | (cp >> 12));
                    buf[1] = (char)(0x80 | ((cp >> 6) & 0x3F));
                    buf[2] = (char)(0x80 | (cp & 0x3F));
                    blen = 3;
                }
                break;
            }
            case '\0': return 0;
            default: buf[0] = *p; break;
            }
        } else {
            buf[0] = *p;
        }
        if (n + blen >= out_size) return 0;   /* too long: reject, never truncate silently */
        memcpy(out + n, buf, blen);
        n += blen;
        p++;
    }
    if (*p != '"') return 0;
    out[n] = '\0';
    return 1;
}

int json_get_int(const char *json, const char *key, int *out) {
    const char *p = json_find_key(json, key);
    char *end;
    long v;
    if (!p || !out) return 0;
    if (!(*p == '-' || (*p >= '0' && *p <= '9'))) return 0;
    errno = 0;
    v = strtol(p, &end, 10);
    if (errno || end == p || v < INT_MIN || v > INT_MAX) return 0;
    if (*end == '.' || *end == 'e' || *end == 'E') return 0;
    *out = (int)v;
    return 1;
}

int json_get_bool(const char *json, const char *key, int *out) {
    const char *p = json_find_key(json, key);
    if (!p || !out) return 0;
    if (strncmp(p, "true", 4) == 0) { *out = 1; return 1; }
    if (strncmp(p, "false", 5) == 0) { *out = 0; return 1; }
    return 0;
}
