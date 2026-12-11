#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "platform.h"

#ifdef _WIN32
#  include <winsock2.h>
#  include <windows.h>
#  ifndef ENABLE_VIRTUAL_TERMINAL_PROCESSING
#    define ENABLE_VIRTUAL_TERMINAL_PROCESSING 0x0004
#  endif

struct PlatMutex { CRITICAL_SECTION cs; };

PlatMutex *plat_mutex_create(void) {
    PlatMutex *m = (PlatMutex *)malloc(sizeof *m);
    if (m) InitializeCriticalSection(&m->cs);
    return m;
}
void plat_mutex_destroy(PlatMutex *m) {
    if (!m) return;
    DeleteCriticalSection(&m->cs);
    free(m);
}
void plat_mutex_lock(PlatMutex *m) { if (m) EnterCriticalSection(&m->cs); }
void plat_mutex_unlock(PlatMutex *m) { if (m) LeaveCriticalSection(&m->cs); }

typedef struct { PlatThreadFn fn; void *arg; } ThreadStart;

static DWORD WINAPI thread_entry(LPVOID p) {
    ThreadStart ts = *(ThreadStart *)p;
    free(p);
    ts.fn(ts.arg);
    return 0;
}

int plat_thread_start(PlatThreadFn fn, void *arg) {
    HANDLE h;
    ThreadStart *ts = (ThreadStart *)malloc(sizeof *ts);
    if (!ts) return -1;
    ts->fn = fn;
    ts->arg = arg;
    h = CreateThread(NULL, 0, thread_entry, ts, 0, NULL);
    if (!h) { free(ts); return -1; }
    CloseHandle(h);
    return 0;
}

long long plat_time_ms(void) {
    FILETIME ft;
    ULARGE_INTEGER u;
    GetSystemTimeAsFileTime(&ft);
    u.LowPart = ft.dwLowDateTime;
    u.HighPart = ft.dwHighDateTime;
    /* 100 ns intervals since 1601 -> ms since 1970 */
    return (long long)(u.QuadPart / 10000ULL) - 11644473600000LL;
}

void plat_clock_string(char *buf, int size) {
    SYSTEMTIME st;
    GetLocalTime(&st);
    snprintf(buf, (size_t)size, "%02d:%02d:%02d.%03d", st.wHour, st.wMinute, st.wSecond, st.wMilliseconds);
}

void plat_sleep_ms(int ms) { Sleep((DWORD)ms); }

int plat_console_init(void) {
    HANDLE h = GetStdHandle(STD_OUTPUT_HANDLE);
    DWORD mode = 0;
    if (h == INVALID_HANDLE_VALUE || !GetConsoleMode(h, &mode)) return 0;   /* redirected: no colours */
    if (!SetConsoleMode(h, mode | ENABLE_VIRTUAL_TERMINAL_PROCESSING)) return 0;
    SetConsoleOutputCP(65001);   /* UTF-8 */
    return 1;
}

int plat_stdin_is_tty(void) {
    DWORD mode;
    HANDLE h = GetStdHandle(STD_INPUT_HANDLE);
    return h != INVALID_HANDLE_VALUE && GetConsoleMode(h, &mode) ? 1 : 0;
}

#else  /* POSIX */
#  include <pthread.h>
#  include <sys/time.h>
#  include <unistd.h>

struct PlatMutex { pthread_mutex_t mu; };

PlatMutex *plat_mutex_create(void) {
    PlatMutex *m = (PlatMutex *)malloc(sizeof *m);
    if (m) pthread_mutex_init(&m->mu, NULL);
    return m;
}
void plat_mutex_destroy(PlatMutex *m) {
    if (!m) return;
    pthread_mutex_destroy(&m->mu);
    free(m);
}
void plat_mutex_lock(PlatMutex *m) { if (m) pthread_mutex_lock(&m->mu); }
void plat_mutex_unlock(PlatMutex *m) { if (m) pthread_mutex_unlock(&m->mu); }

typedef struct { PlatThreadFn fn; void *arg; } ThreadStart;

static void *thread_entry(void *p) {
    ThreadStart ts = *(ThreadStart *)p;
    free(p);
    ts.fn(ts.arg);
    return NULL;
}

int plat_thread_start(PlatThreadFn fn, void *arg) {
    pthread_t t;
    ThreadStart *ts = (ThreadStart *)malloc(sizeof *ts);
    if (!ts) return -1;
    ts->fn = fn;
    ts->arg = arg;
    if (pthread_create(&t, NULL, thread_entry, ts) != 0) { free(ts); return -1; }
    pthread_detach(t);
    return 0;
}

long long plat_time_ms(void) {
    struct timeval tv;
    gettimeofday(&tv, NULL);
    return (long long)tv.tv_sec * 1000LL + tv.tv_usec / 1000;
}

void plat_clock_string(char *buf, int size) {
    struct timeval tv;
    struct tm tmv;
    gettimeofday(&tv, NULL);
    localtime_r(&tv.tv_sec, &tmv);
    snprintf(buf, (size_t)size, "%02d:%02d:%02d.%03d", tmv.tm_hour, tmv.tm_min, tmv.tm_sec, (int)(tv.tv_usec / 1000));
}

void plat_sleep_ms(int ms) {
    struct timespec ts;
    ts.tv_sec = ms / 1000;
    ts.tv_nsec = (long)(ms % 1000) * 1000000L;
    nanosleep(&ts, NULL);
}

int plat_console_init(void) { return isatty(fileno(stdout)); }
int plat_stdin_is_tty(void) { return isatty(fileno(stdin)); }
#endif
