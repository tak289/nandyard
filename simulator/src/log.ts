/**
 * Logging for the browser console.
 *
 * Every module gets its own named logger: `const log = logger("bench")`. The levels are debug, info, warn
 * and error. The default level is "info". It can be changed
 *  - in the address: `?log=debug` or `?log=info,engine=debug` (one level for everything, then overrides per logger),
 *  - in the console: `nandyard.log.setLevel("debug")`, which is remembered in localStorage.
 *
 * Disabled levels cost nothing: their method is replaced by an empty function, so no text is built and nothing
 * is sent to the console. Enabled levels are the console's own functions with the prefix bound in front, which
 * keeps the file and line shown in the console pointing at the caller. Pass values as separate arguments
 * instead of building strings, and guard expensive preparation with `log.enabled("debug")`.
 */

export type Level = "debug" | "info" | "warn" | "error" | "off";
type LogFunction = (...data: unknown[]) => void;

export interface Logger {
  debug: LogFunction;
  info: LogFunction;
  warn: LogFunction;
  error: LogFunction;
  /** True if messages of this level are written; use it to skip expensive preparation. */
  enabled(level: Level): boolean;
}

const ORDER: Level[] = ["debug", "info", "warn", "error", "off"];
const STORE = "bitbench-log";
const DEFAULT: Level = "info";
const noop: LogFunction = () => { /* level disabled */ };

let baseLevel: Level = DEFAULT;
let overrides: Record<string, Level> = {};
const loggers = new Map<string, Logger>();

/** Tells whether a text names a level. */
function isLevel(text: string): text is Level {
  return (ORDER as string[]).includes(text);
}

/**
 * Reads a level setting such as "debug" or "info,engine=debug".
 * Unknown parts are ignored, so a typo never switches logging off by accident.
 */
function parse(setting: string | null): void {
  baseLevel = DEFAULT;
  overrides = {};
  for (const part of (setting || "").split(",")) {
    const [name, level] = part.trim().split("=");
    if (level === undefined) { if (isLevel(name)) baseLevel = name; }
    else if (isLevel(level)) overrides[name] = level;
  }
}

/** Points the four methods of one logger at the console or at the empty function. */
function configure(name: string, log: Logger): void {
  const threshold = ORDER.indexOf(overrides[name] ?? baseLevel);
  const prefix = `[${name}]`;
  log.debug = threshold <= 0 ? console.debug.bind(console, prefix) : noop;
  log.info = threshold <= 1 ? console.info.bind(console, prefix) : noop;
  log.warn = threshold <= 2 ? console.warn.bind(console, prefix) : noop;
  log.error = threshold <= 3 ? console.error.bind(console, prefix) : noop;
  log.enabled = (level) => ORDER.indexOf(level) >= threshold && level !== "off";
}

/**
 * Returns the logger with the given name and creates it on first use.
 * @param name short name of the part of the program, shown in front of every message
 */
export function logger(name: string): Logger {
  let log = loggers.get(name);
  if (!log) {
    log = { debug: noop, info: noop, warn: noop, error: noop, enabled: () => false };
    configure(name, log);
    loggers.set(name, log);
  }
  return log;
}

/**
 * Changes the level while the page is running and remembers it for the next visit.
 * @param setting a level, optionally followed by overrides per logger: "debug" or "info,engine=debug"
 */
export function setLevel(setting: string): void {
  parse(setting);
  try { localStorage.setItem(STORE, setting); } catch { /* storage blocked */ }
  for (const [name, log] of loggers) configure(name, log);
  for (const listener of listeners) listener();
}

/** The current setting of one logger, used to pass the level on to the engine worker. */
export function levelOf(name: string): Level {
  return overrides[name] ?? baseLevel;
}

const listeners: (() => void)[] = [];
/** Registers a function that is called whenever the level changes. */
export function onLevelChange(listener: () => void): void { listeners.push(listener); }

// The address wins over the remembered setting, so a link with ?log=debug can be handed to someone for support.
let initial: string | null = null;
try { initial = new URLSearchParams(location.search).get("log") ?? localStorage.getItem(STORE); } catch { /* storage blocked */ }
parse(initial);
