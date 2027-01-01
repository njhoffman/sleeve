// Defaults the help names, apart from the code that uses them, so that printing help or starting another command loads
// none of it

// sleeve tag: the least time between two requests to one service, and the files looked up at once
export const DEFAULT_DELAY_MS = 300;
export const DEFAULT_JOBS = 2;
// sleeve cache fill: the same
export const DEFAULT_FILL_DELAY_MS = 300;
export const DEFAULT_FILL_JOBS = 2;
// sleeve demo: how long each preset shows
export const DEFAULT_INTERVAL_S = 20;

// The most an offset may move lyrics either way; more is a mistake (or an LRC [offset:] tag holding something else)
export const MAX_OFFSET_MS = 10 * 60_000;
