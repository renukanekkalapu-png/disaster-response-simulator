/*
 * emergency.h - Emergency record (stored in the hash table).
 */
#ifndef EMERGENCY_H
#define EMERGENCY_H

#define CODE_LEN 16
#define DESC_LEN 201        /* 200 chars + NUL */

typedef enum { SEV_LOW = 0, SEV_MEDIUM, SEV_HIGH, SEV_CRITICAL } Severity;

typedef enum {
    ST_REPORTED = 0,
    ST_QUEUED,
    ST_PRIORITISED,
    ST_ASSIGNED,
    ST_IN_PROGRESS,
    ST_COMPLETED
} EmergencyStatus;

typedef struct {
    int id;                     /* numeric id, e.g. 1001 */
    char code[CODE_LEN];        /* display / hash key, e.g. "EM-1001" */
    int location_id;
    Severity severity;
    char description[DESC_LEN];
    EmergencyStatus status;
    int people;                 /* optional, 0 = unknown */
    long seq;                   /* report order */
} Emergency;

int  severity_score(Severity s);
const char *severity_name(Severity s);
int  severity_parse(const char *s, Severity *out);
const char *status_name(EmergencyStatus s);
int  status_parse(const char *s, EmergencyStatus *out);
void emergency_format_code(int id, char *out, int out_size);
/* Allocates a new record. Returns NULL on failure or invalid description. */
Emergency *emergency_create(int id, int location_id, Severity sev,
                            const char *description, int people, long seq);
/* Copies src into dst (size dst_size), trimming and replacing control
 * characters and '|' with spaces. Returns resulting length. */
int  sanitize_text(char *dst, int dst_size, const char *src);

#endif
