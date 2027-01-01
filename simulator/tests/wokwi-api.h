// Stand-in for the chip interface of the Wokwi simulator, so that the exported chips can be compiled and
// tried without Wokwi. tests/test_wokwi_chips.py adds it in front of every chip. Commands on the standard
// input: "S pin level" sets an input and lets 1 µs pass, "W us" lets time pass; every command prints the
// levels of all pins that the chip drives ("Z" for high impedance).
#define __timer_t_defined 1
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
typedef int32_t pin_t;
typedef uint32_t timer_t;
enum { LOW, HIGH };
enum { INPUT, OUTPUT, INPUT_PULLUP, INPUT_PULLDOWN };
enum { BOTH, FALLING, RISING };
typedef struct { void *user_data; uint32_t edge; void (*pin_change)(void *, pin_t, uint32_t); } pin_watch_config_t;
typedef struct { void *user_data; void (*callback)(void *); } timer_config_t;
static struct { const char *name; uint32_t mode, outside, inside; bool watched; pin_watch_config_t watch; } pins[64];
static struct { timer_config_t config; uint64_t due; bool on; } timers[32];
static int pin_count, timer_count;
static uint64_t now;
static pin_t pin_init(const char *name, uint32_t mode) { pins[pin_count].name = strdup(name); pins[pin_count].mode = mode; return pin_count++; }
static uint32_t pin_read(pin_t p) { return pins[p].mode == OUTPUT ? pins[p].inside : pins[p].outside; }
static void pin_write(pin_t p, uint32_t level) { pins[p].inside = level; }
static void pin_mode(pin_t p, uint32_t mode) { pins[p].mode = mode; }
static bool pin_watch(pin_t p, const pin_watch_config_t *watch) { pins[p].watched = true; pins[p].watch = *watch; return true; }
static timer_t timer_init(const timer_config_t *config) { timers[timer_count].config = *config; return timer_count++; }
static void timer_start_ns(timer_t t, uint64_t ns, bool repeat) { (void)repeat; timers[t].due = now + ns; timers[t].on = true; }
static void timer_start(timer_t t, uint32_t us, bool repeat) { timer_start_ns(t, us * 1000ull, repeat); }
static uint64_t get_sim_nanos(void) { return now; }
static uint32_t attr_init_float(const char *name, float value) { (void)name; (void)value; return 0; }
static float attr_read_float(uint32_t attr) { (void)attr; return 2; }
void chip_init(void);
static void pass(uint64_t ns) {
  const uint64_t end = now + ns;
  for (;;) {
    int next = -1;
    for (int i = 0; i < timer_count; i++) if (timers[i].on && timers[i].due <= end && (next < 0 || timers[i].due < timers[next].due)) next = i;
    if (next < 0) break;
    now = timers[next].due;
    timers[next].on = false;
    timers[next].config.callback(timers[next].config.user_data);
  }
  now = end;
}
int main(void) {
  char command, name[32];
  unsigned value;
  (void)pin_write; (void)pin_mode; (void)timer_start; (void)attr_init_float; (void)attr_read_float; (void)get_sim_nanos;
  chip_init();
  while (scanf(" %c", &command) == 1) {
    if (command == 'W' && scanf("%u", &value) == 1) pass(value * 1000ull);
    if (command == 'S' && scanf("%31s %u", name, &value) == 2) {
      for (int p = 0; p < pin_count; p++) if (!strcmp(pins[p].name, name) && pins[p].outside != value) {
        pins[p].outside = value;
        if (pins[p].watched && pins[p].mode != OUTPUT) pins[p].watch.pin_change(pins[p].watch.user_data, p, value);
      }
      pass(1000);
    }
    for (int p = 0; p < pin_count; p++) printf("%s=%c ", pins[p].name, pins[p].mode == OUTPUT ? '0' + pins[p].inside : 'Z');
    printf("\n");
  }
  return 0;
}
