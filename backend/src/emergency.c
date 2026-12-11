#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "emergency.h"

int severity_score(Severity s) {
    switch (s) {
    case SEV_CRITICAL: return 100;
    case SEV_HIGH: return 75;
    case SEV_MEDIUM: return 50;
    default: return 25;
    }
}

const char *severity_name(Severity s) {
    switch (s) {
    case SEV_CRITICAL: return "Critical";
    case SEV_HIGH: return "High";
    case SEV_MEDIUM: return "Medium";
    default: return "Low";
    }
}

static int ieq(const char *a, const char *b) {
    while (*a && *b) {
        char x = *a, y = *b;
        if (x >= 'A' && x <= 'Z') x = (char)(x - 'A' + 'a');
        if (y >= 'A' && y <= 'Z') y = (char)(y - 'A' + 'a');
        if (x != y) return 0;
        a++; b++;
    }
    return *a == *b;
}

int severity_parse(const char *s, Severity *out) {
    if (!s) return -1;
    if (ieq(s, "critical")) *out = SEV_CRITICAL;
    else if (ieq(s, "high")) *out = SEV_HIGH;
    else if (ieq(s, "medium")) *out = SEV_MEDIUM;
    else if (ieq(s, "low")) *out = SEV_LOW;
    else return -1;
    return 0;
}

static const char *STATUS_NAMES[] = {
    "Reported", "Queued", "Prioritised", "Assigned", "In Progress", "Completed"
};

const char *status_name(EmergencyStatus s) {
    if ((int)s < 0 || (int)s > (int)ST_COMPLETED) return "Unknown";
    return STATUS_NAMES[s];
}

int status_parse(const char *s, EmergencyStatus *out) {
    int i;
    if (!s) return -1;
    for (i = 0; i <= (int)ST_COMPLETED; i++)
        if (ieq(s, STATUS_NAMES[i])) { *out = (EmergencyStatus)i; return 0; }
    return -1;
}

void emergency_format_code(int id, char *out, int out_size) {
    snprintf(out, (size_t)out_size, "EM-%d", id);
}

int sanitize_text(char *dst, int dst_size, const char *src) {
    int n = 0;
    const char *p = src;
    if (!dst || dst_size <= 0) return 0;
    if (!src) { dst[0] = '\0'; return 0; }
    while (*p == ' ' || *p == '\t' || *p == '\n' || *p == '\r') p++;
    while (*p && n < dst_size - 1) {
        unsigned char c = (unsigned char)*p++;
        dst[n++] = (c < 0x20 || c == '|') ? ' ' : (char)c;
    }
    while (n > 0 && dst[n - 1] == ' ') n--;
    dst[n] = '\0';
    return n;
}

Emergency *emergency_create(int id, int location_id, Severity sev,
                            const char *description, int people, long seq) {
    Emergency *e = (Emergency *)calloc(1, sizeof *e);
    if (!e) return NULL;
    e->id = id;
    emergency_format_code(id, e->code, CODE_LEN);
    e->location_id = location_id;
    e->severity = sev;
    if (sanitize_text(e->description, DESC_LEN, description) == 0) {
        free(e);
        return NULL;
    }
    e->status = ST_REPORTED;
    e->people = people < 0 ? 0 : people;
    e->seq = seq;
    return e;
}
