// --help in help-format v1: line 1 `NAME [SUB] - summary`, then Usage, Description, Commands, Arguments, Switches,
// Environment, Files, Examples and See also, each heading at column 0 and its body indented 2, one blank line between.
// The text is laid out plain and colored afterwards piece by piece, so color never moves a column. What goes in a page
// comes from the program (docs.ts, helpPage); this file only lays it out.
import { styleText } from 'node:util';

export type Row = readonly [string, string];

export interface HelpPage {
  // 'sleeve' or 'sleeve cache clear'
  title: string;
  summary: string;
  usage: string[];
  description?: string[];
  commands?: Row[];
  arguments?: Row[];
  switches?: Row[];
  // The last line of Switches in a subcommand's help: `Global switches: sleeve --help`
  globalSwitches?: string;
  environment?: Row[];
  files?: Row[];
  examples?: Row[];
  seeAlso?: string[];
  // A line after the sections (the top-level help's `Run sleeve COMMAND --help for details.`)
  footer?: string;
  // Made of something that may change or go (a preset of the user's own), so never kept in the help cache
  passing?: boolean;
}

export interface HelpLook {
  width: number;
  color: boolean;
}

// A label wider than this puts its description on the next line, in the description column
const MAX_LABEL = 30;

const style = (format: Parameters<typeof styleText>[0]) => (text: string) => styleText(format, text, { validateStream: false });
const bold = style('bold');
const accent = style('cyan');
const dim = style('dim');

// Lines of at most width characters; a longer word keeps a line of its own
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  return [...lines, line];
}

const PLACEHOLDER = /(\b[A-Z][A-Z0-9_]*(?:[=+][A-Z0-9_]+)*\b(?: \.\.\.)?)/;

// A label: switch and command names in the accent color, UPPERCASE placeholders dim, the rest as it is
function paintLabel(text: string): string {
  return text.split(PLACEHOLDER).map((part, index) => index % 2 ? dim(part) : part.split(/([,|[\]]+ ?)/).map(piece => /^[-a-z0-9]/.test(piece) ? accent(piece) : piece).join('')).join('');
}

// Wrapped description lines with the closing parenthesis (allowed values, the default) dim, also where it wraps
function paintTail(lines: string[]): string[] {
  const match = /\([^()]*\)$/.exec(lines.join(' '));
  if (!match) return lines;
  let offset = 0;
  return lines.map(line => {
    const from = Math.max(match.index - offset, 0);
    offset += line.length + 1;
    return from >= line.length ? line : `${line.slice(0, from)}${dim(line.slice(from))}`;
  });
}

// Usage and example lines: the program and its subcommand words in the accent color, placeholders dim
function paintCommandLine(line: string, title: string): string {
  const name = [title, title.split(' ')[0]].find(start => line === start || line.startsWith(`${start} `));
  if (!name) return line;
  return accent(name) + line.slice(name.length).split(PLACEHOLDER).map((part, index) => index % 2 ? dim(part) : part).join('');
}

function table(rows: readonly Row[], width: number, color: boolean): string[] {
  // Labels too wide all of them: each description under its label, at indent 8
  const labelWidth = Math.max(0, ...rows.map(([label]) => label.length).filter(length => length <= MAX_LABEL));
  const column = (labelWidth || 4) + 4;
  const textWidth = Math.max(width - column, 20);
  return rows.flatMap(([label, text]) => {
    const plainLines = text ? wrap(text, textWidth) : [];
    const lines = color ? paintTail(plainLines) : plainLines;
    const head = `  ${color ? paintLabel(label) : label}`;
    const indent = ' '.repeat(column);
    if (label.length > labelWidth || !lines.length) return [head, ...lines.map(line => `${indent}${line}`)];
    return lines.map((line, index) => index === 0 ? `${head}${' '.repeat(column - 2 - label.length)}${line}` : `${indent}${line}`);
  });
}

export function renderHelp(page: HelpPage, { width, color }: HelpLook): string {
  const heading = (name: string) => color ? bold(`${name}:`) : `${name}:`;
  const paragraph = (text: string) => wrap(text, width - 2).map(line => `  ${line}`);
  const commandLine = (line: string) => color ? paintCommandLine(line, page.title) : line;
  const sections: string[][] = [
    [`${color ? bold(page.title) : page.title} - ${page.summary}`],
    [heading('Usage'), ...page.usage.map(line => `  ${commandLine(line)}`)]
  ];
  if (page.description?.length) sections.push([heading('Description'), ...page.description.flatMap(paragraph)]);
  if (page.commands?.length) sections.push([heading('Commands'), ...table(page.commands, width, color)]);
  if (page.arguments?.length) sections.push([heading('Arguments'), ...table(page.arguments, width, color)]);
  if (page.switches?.length || page.globalSwitches) {
    const global = page.globalSwitches ? [`  ${color ? dim(`Global switches: ${page.globalSwitches}`) : `Global switches: ${page.globalSwitches}`}`] : [];
    sections.push([heading('Switches'), ...table(page.switches ?? [], width, color), ...global]);
  }
  if (page.environment?.length) sections.push([heading('Environment'), ...table(page.environment, width, color)]);
  if (page.files?.length) sections.push([heading('Files'), ...table(page.files, width, color)]);
  if (page.examples?.length) {
    sections.push([heading('Examples'), ...page.examples.flatMap(([line, text]) => [`  ${commandLine(line)}`, ...wrap(text, width - 6).map(part => `      ${part}`)])]);
  }
  if (page.seeAlso?.length) sections.push([heading('See also'), ...paragraph(page.seeAlso.join(', '))]);
  if (page.footer) sections.push([page.footer]);
  return sections.map(lines => lines.join('\n')).join('\n\n');
}
