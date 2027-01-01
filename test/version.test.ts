import { expect } from 'chai';
import { readFileSync } from 'node:fs';

const json = (file: string) => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));

describe('the version', () => {
  it('is the same in package.json and package-lock.json (bump with npm version --no-git-tag-version)', () => {
    const { version } = json('package.json') as { version: string };
    const lock = json('package-lock.json') as { version: string; packages: Record<string, { version: string }> };
    expect([lock.version, lock.packages[''].version]).to.deep.equal([version, version]);
  });
});
