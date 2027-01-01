#!/usr/bin/env node
import { endOnClosedPipe } from './pipe.ts';
import { main } from './program.ts';

// `sleeved [options]`: the same as `sleeve daemon [options]`
const args = ['daemon', ...process.argv.slice(2)];
endOnClosedPipe(args);
process.exitCode = await main(args);
