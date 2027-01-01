// An argument as systemd's ExecStart= and Environment= take it: quoted, with its own marks escaped. % starts a specifier
// there ("50%x20%" is none it knows, and the unit would not start) and $ a variable. Run as a program it prints its
// arguments so, on one line: the justfile's units are written with it.
export function systemdArgument(text: string): string {
  const escaped = text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, '$$$$').replace(/\n/g, '\\n');
  return /^[\w@+=:,./%$-]+$/.test(escaped) ? escaped : `"${escaped}"`;
}

if (import.meta.main) console.log(process.argv.slice(2).map(systemdArgument).join(' '));
