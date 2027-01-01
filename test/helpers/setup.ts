import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startWatchdog } from './watchdog.ts';

// Loaded before every test file (.mocharc.json): points XDG_DATA_HOME, XDG_CONFIG_HOME, XDG_CACHE_HOME (the help cache)
// XDG_STATE_HOME (the look sleeved keeps) and XDG_RUNTIME_DIR (sleeved's socket and token) at a scratch directory for the whole run, so nothing a test does reaches the user's real database, and no test reads the user's own settings or keys
// (a Musixmatch key would put that provider into every lookup); MUSIXMATCH_API_KEY is cleared for the same reason. All
// are put back afterwards. Also ends a run that blocks (watchdog.ts), after SLEEVE_TEST_BLOCKED_S seconds (60; 0: never).

const scratch = mkdtempSync(path.join(os.tmpdir(), 'sleeve-test-'));
const saved = { XDG_DATA_HOME: process.env.XDG_DATA_HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, XDG_CACHE_HOME: process.env.XDG_CACHE_HOME, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR, XDG_STATE_HOME: process.env.XDG_STATE_HOME, MUSIXMATCH_API_KEY: process.env.MUSIXMATCH_API_KEY };
process.env.XDG_DATA_HOME = path.join(scratch, 'data');
process.env.XDG_CONFIG_HOME = path.join(scratch, 'config');
process.env.XDG_CACHE_HOME = path.join(scratch, 'cache');
process.env.XDG_RUNTIME_DIR = path.join(scratch, 'run');
process.env.XDG_STATE_HOME = path.join(scratch, 'state');
delete process.env.MUSIXMATCH_API_KEY;

const blockedSeconds = Number(process.env.SLEEVE_TEST_BLOCKED_S ?? 60);
const watchdog = blockedSeconds > 0 ? startWatchdog(blockedSeconds) : null;

export const mochaHooks = {
  beforeEach(this: Mocha.Context) {
    watchdog?.running(this.currentTest?.fullTitle() ?? '');
  },
  afterAll() {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(scratch, { recursive: true, force: true });
  }
};
