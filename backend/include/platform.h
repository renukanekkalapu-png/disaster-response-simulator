/*
 * platform.h - Tiny portability layer: threads, mutexes, clocks and console
 * setup. Win32 API on Windows, pthreads elsewhere. Nothing else in the
 * backend includes <windows.h> or <pthread.h> for threading.
 */
#ifndef PLATFORM_H
#define PLATFORM_H

typedef struct PlatMutex PlatMutex;
typedef void (*PlatThreadFn)(void *arg);

PlatMutex *plat_mutex_create(void);
void plat_mutex_destroy(PlatMutex *m);
void plat_mutex_lock(PlatMutex *m);
void plat_mutex_unlock(PlatMutex *m);

/* Starts a detached background thread. Returns 0 on success. */
int plat_thread_start(PlatThreadFn fn, void *arg);

/* Milliseconds since the Unix epoch (wall clock, for event timestamps). */
long long plat_time_ms(void);
/* Writes local time as HH:MM:SS.mmm into buf (at least 13 bytes). */
void plat_clock_string(char *buf, int size);
void plat_sleep_ms(int ms);

/* Enables ANSI escape sequences on Windows 10+ consoles. Returns 1 if colours can be used. */
int plat_console_init(void);
/* 1 if stdin is an interactive terminal. */
int plat_stdin_is_tty(void);

#endif
