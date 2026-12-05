import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Loaded before every test file (.mocharc.json): points XDG_DATA_HOME and XDG_CONFIG_HOME at a scratch directory for the
// whole run, so nothing a test does reaches the user's real database, and no test reads the user's own settings or keys
// (a Musixmatch key would put that provider into every lookup); MUSIXMATCH_API_KEY is cleared for the same reason. All
// are put back afterwards.

const scratch = mkdtempSync(path.join(os.tmpdir(), 'sleeve-test-'));
const saved = { XDG_DATA_HOME: process.env.XDG_DATA_HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, MUSIXMATCH_API_KEY: process.env.MUSIXMATCH_API_KEY };
process.env.XDG_DATA_HOME = path.join(scratch, 'data');
process.env.XDG_CONFIG_HOME = path.join(scratch, 'config');
delete process.env.MUSIXMATCH_API_KEY;

export const mochaHooks = {
  afterAll() {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(scratch, { recursive: true, force: true });
  }
};
