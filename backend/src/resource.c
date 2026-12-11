#include <string.h>
#include "resource.h"
#include "emergency.h"

void teams_init(TeamRegistry *r) {
    memset(r, 0, sizeof *r);
    r->next_id = 1;
}

RescueTeam *teams_find(TeamRegistry *r, int id) {
    int i;
    for (i = 0; i < r->count; i++)
        if (r->items[i].id == id) return &r->items[i];
    return NULL;
}

const RescueTeam *teams_find_const(const TeamRegistry *r, int id) {
    int i;
    for (i = 0; i < r->count; i++)
        if (r->items[i].id == id) return &r->items[i];
    return NULL;
}

RescueTeam *teams_find_by_name(TeamRegistry *r, const char *name) {
    int i;
    for (i = 0; i < r->count; i++)
        if (strcmp(r->items[i].name, name) == 0) return &r->items[i];
    return NULL;
}

int teams_add(TeamRegistry *r, const char *name, int location_id) {
    RescueTeam *t;
    char clean[NAME_LEN];
    int len;
    if (r->count >= MAX_TEAMS || !name) return -1;
    if ((int)strlen(name) > TEAM_NAME_MAX) return -1;
    len = sanitize_text(clean, NAME_LEN, name);
    if (len == 0) return -1;
    if (teams_find_by_name(r, clean)) return -1;
    t = &r->items[r->count++];
    t->id = r->next_id++;
    strcpy(t->name, clean);
    t->location_id = location_id;
    t->available = 1;
    return t->id;
}

int teams_available_count(const TeamRegistry *r) {
    int i, n = 0;
    for (i = 0; i < r->count; i++) n += r->items[i].available ? 1 : 0;
    return n;
}
