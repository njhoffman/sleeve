// A reader that has gone (`sleeve lyrics | head`, a bar closing `sleeve line`) ends the command quietly, where Node would
// end it with a stack trace of EPIPE. sleeved itself ends with 1, so systemd starts it again.
export function endOnClosedPipe(args: readonly string[], streams: NodeJS.EventEmitter[] = [process.stdout, process.stderr], exit: (code: number) => unknown = code => process.exit(code)): void {
  for (const stream of streams) {
    stream.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') throw error;
      exit(args[0] === 'daemon' ? 1 : 0);
    });
  }
}
