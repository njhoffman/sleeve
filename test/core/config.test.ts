import { expect } from 'chai';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { configFile, parseConfig, readConfig } from '../../src/core/config.ts';

describe('config.json', () => {
  it('lives in XDG_CONFIG_HOME, else ~/.config', () => {
    expect(configFile({ XDG_CONFIG_HOME: '/c' })).to.equal('/c/sleeve/config.json');
    expect(configFile({})).to.equal(path.join(os.homedir(), '.config', 'sleeve', 'config.json'));
  });

  it('keeps the fields it knows that are well formed, and says what was not', () => {
    expect(parseConfig('{"latency": {"mpd": 200.4, "spotify": 0}, "musixmatch": {"dailyLyricsCalls": 500}, "other": 1}'))
      .to.deep.equal({ config: { latency: { mpd: 200, spotify: 0 }, musixmatch: { dailyLyricsCalls: 500 } }, problems: [] });
    expect(parseConfig('{"latency": {"mpd": "200"}, "musixmatch": {"dailyCalls": -1}}')).to.deep.equal({
      config: { latency: {}, musixmatch: {} },
      problems: ['latency.mpd is not a number of milliseconds', 'musixmatch.dailyCalls is not a count']
    });
    expect(parseConfig('[]').problems).to.deep.equal(['not a JSON object']);
    expect(parseConfig('{').problems[0]).to.match(/^not JSON: /);
  });

  it('reads nothing, without a problem, when there is no file', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sleeve-config-'));
    try {
      expect(readConfig(path.join(dir, 'none.json'))).to.deep.equal({ config: {}, problems: [] });
      const file = path.join(dir, 'config.json');
      await writeFile(file, '{"latency": 5}');
      expect(readConfig(file)).to.deep.equal({ config: { }, problems: [`${file}: latency is not an object of players and milliseconds`] });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
