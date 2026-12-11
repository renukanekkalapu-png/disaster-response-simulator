/*
 * cli.h - Interactive terminal interface ("DRS > ").
 *
 * The CLI is a second, complete interface to the same Simulation the HTTP API
 * serves. Every state-changing command is executed through api_execute() with
 * source TERMINAL, i.e. the exact code path the React frontend uses, so both
 * interfaces share one implementation of every operation, one set of data
 * structures, the same terminal logs and the same live events.
 *
 * Inspection commands (show ...) walk the real C structures directly.
 */
#ifndef CLI_H
#define CLI_H

#include "platform.h"
#include <stdio.h>
#include "simulation.h"

#define CLI_MAX_ARGS 16
#define CLI_TOKEN_LEN 256

enum { CLI_EMPTY = 0, CLI_OK = 1, CLI_ERROR = 2, CLI_EXIT = 3 };

typedef struct {
    Simulation *sim;
    PlatMutex *lock;            /* the simulation lock shared with the HTTP thread */
    volatile int *stop;         /* set to 1 by "exit" */
    int port;
} CliContext;

/*
 * Splits a command line into tokens. Supports "double" and 'single' quotes
 * (and \" inside double quotes). Returns the token count, or -1 on an
 * unterminated quote or too many/too long tokens.
 */
int cli_tokenize(const char *line, char argv[][CLI_TOKEN_LEN], int max);

/* Executes one text command line. Caller must hold the simulation lock. */
int cli_execute(Simulation *s, const char *line);
/* Same, with arguments already split (used by the numbered menu). */
int cli_execute_args(Simulation *s, int argc, char argv[][CLI_TOKEN_LEN]);

/* Resolvers shared by text commands and the menu. */
int  cli_resolve_location(const Simulation *s, const char *arg);   /* -1 if unknown/ambiguous */
void cli_normalize_code(const char *arg, char *out, size_t n);     /* "1004" -> "EM-1004" */
RescueTeam *cli_resolve_team(Simulation *s, const char *arg);

/*
 * Numbered menu (menu.c) - the primary terminal interface. Reads from `in`
 * (stdin in the server). The simulation lock is taken only while an operation
 * runs or a list is printed, never while waiting for input. Every option runs
 * through cli_execute_args() -> api_execute(), the same path as the frontend.
 */
enum { MENU_EOF = 0, MENU_CLOSED = 1, MENU_SHUTDOWN = 2 };
int menu_run(CliContext *ctx, FILE *in, int interactive);

/* Clean mode: whether text commands print a one-line outcome (the menu turns it off). */
void cli_set_text_summary(int on);

void cli_print_banner(const Simulation *s, int port, int cli_active);

/* Starts the input thread. Returns 0 on success. */
int cli_start(CliContext *ctx);

/* The prompt currently waiting for input; redrawn after asynchronous output. */
void cli_set_prompt(const char *prompt);
void cli_redraw_prompt(void);

#endif
