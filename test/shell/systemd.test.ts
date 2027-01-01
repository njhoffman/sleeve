import { expect } from 'chai';
import { systemdArgument } from '../../src/shell/systemd.ts';

describe('systemdArgument', () => {
  it('leaves plain arguments as they are, and quotes and escapes what systemd reads its own way', () => {
    expect(systemdArgument('--position')).to.equal('--position');
    expect(systemdArgument('50%x20%+25%+70%')).to.equal('50%%x20%%+25%%+70%%');
    expect(systemdArgument('--style=--lyrics-font: Fira Sans')).to.equal('"--style=--lyrics-font: Fira Sans"');
    expect(systemdArgument('a "b" \\ $HOME')).to.equal('"a \\"b\\" \\\\ $$HOME"');
    expect(systemdArgument('')).to.equal('""');
    expect(systemdArgument('#1e1e2e')).to.equal('"#1e1e2e"');
  });
});
