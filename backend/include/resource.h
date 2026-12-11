/*
 * resource.h - Rescue teams (simple fixed-size registry).
 */
#ifndef RESOURCE_H
#define RESOURCE_H

#include "graph.h"

#define MAX_TEAMS 32
#define TEAM_NAME_MAX 40

typedef struct {
    int id;                 /* generated internally */
    char name[NAME_LEN];
    int location_id;
    int available;          /* 1 = Available, 0 = Assigned */
} RescueTeam;

typedef struct {
    RescueTeam items[MAX_TEAMS];
    int count;
    int next_id;
} TeamRegistry;

void teams_init(TeamRegistry *r);
/* Returns new id, or -1 (invalid name, duplicate name, full). */
int  teams_add(TeamRegistry *r, const char *name, int location_id);
RescueTeam *teams_find(TeamRegistry *r, int id);
const RescueTeam *teams_find_const(const TeamRegistry *r, int id);
RescueTeam *teams_find_by_name(TeamRegistry *r, const char *name);
int  teams_available_count(const TeamRegistry *r);

#endif
