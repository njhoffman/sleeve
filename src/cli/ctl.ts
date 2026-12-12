import { formatRef, parseRef } from '../core/prefs.ts';
import type { LyricsResult, ScoredCandidate, TrackMark } from '../core/types.ts';
import { DaemonClient, SleevedNotRunning } from '../daemon/client.ts';
import { defaultSocketPath } from '../daemon/paths.ts';
import { describeReport, describeSync, parseStylePairs, type ClientCommand, type SyncReply, type DisplayCommand, type LyricsAlign, type LyricsDirection, type WordEase, type WordStyle, type NowPosition, type NowPreset, type LatencyReply, type OffsetReply, type OffsetsReply, type ReportReply, type TapReply } from '../protocol/messages.ts';
import { candidateRows, describeCandidate, done, formatOffset, outStyle, problem, type Io } from './lyrics.ts';
import { parseOffset } from './prefs.ts';
import { UsageError } from './usage.ts';
import pkg from '../../package.json' with { type: 'json' };

// `sleeve ctl`: one command to the running sleeved, for key bindings (i3's bindsym) and scripts. It acts on
// whatever plays, so every display (the overlay included) follows. Exit status 0 when done, 1 when sleeved
// could not do it (no lyrics to move, nothing playing), 2 on a usage error, 3 when sleeved is not running (2 before
// 0.87.0; backdrop reads it by version).

export interface CtlOptions {
  socket?: string;
  json?: boolean;
  // display
  instance?: string;
  preset?: string;
  position?: string;
  align?: string;
  direction?: string;
  words?: string;
  wordEase?: string;
  wordEffects?: string;
  lyricsArea?: string;
  nowArea?: string;
  background?: string;
  lyricsBackground?: string;
  // NAME=VALUE stylesheet variables, the flag given once for each
  style?: string[];
  hide?: boolean;
  show?: boolean;
  reset?: boolean;
  replace?: boolean;
  // nudge, offset: the offset shared by every player without its own, not the playing player's
  shared?: boolean;
}

// "Offset +250ms (mpd)": the offset applied now and whose it is
export function describeOffset({ offsetMs, scope, player }: OffsetReply): string {
  if (!scope) return 'No offset';
  return `Offset ${formatOffset(offsetMs)} (${scope === 'player' ? player ?? 'player' : 'shared'})`;
}

// One line per stored offset, the one applied marked
export function describeOffsets(reply: OffsetsReply): string[] {
  const line = (who: string, offset: OffsetsReply['shared'] & object, used: boolean) =>
    `${used ? '*' : ' '} ${who}: ${formatOffset(offset.ms)} for ${offset.ref}${offset.applies ? '' : ' (other lyrics; not applied)'}`;
  const own = reply.player ? reply.players[reply.player] : undefined;
  const lines = [
    ...(reply.shared ? [line('shared', reply.shared, reply.scope === 'shared')] : []),
    ...Object.entries(reply.players).sort(([a], [b]) => a.localeCompare(b)).map(([name, offset]) => line(name, offset, reply.scope === 'player' && name === reply.player))
  ];
  if (!lines.length) return [`No offsets${reply.player ? ` (playing in ${reply.player})` : ''}`];
  return own || !reply.player ? lines : [...lines, `  ${reply.player}: none of its own`];
}

type Unsent = ClientCommand extends infer T ? T extends unknown ? Omit<T, 'id'> : never : never;

async function connect(options: CtlOptions): Promise<DaemonClient> {
  const socketPath = options.socket ?? defaultSocketPath();
  const client = await DaemonClient.connect(socketPath);
  if (!client) throw new SleevedNotRunning(socketPath);
  return client;
}

// How long a command waits for its reply: longer than any one lookup sleeved runs for it
export const CTL_REPLY_MS = 30_000;

async function send(client: DaemonClient, command: Unsent, io: Io): Promise<unknown | undefined> {
  const reply = await client.send(command, CTL_REPLY_MS);
  if (!reply.ok) {
    problem(io, reply.error ?? 'Failed');
    return undefined;
  }
  return reply.data ?? null;
}

// Candidates in the order `sleeve lyrics --all` numbers them, those without an id left out (they cannot be picked)
function numbered(result: LyricsResult): ScoredCandidate[] {
  return [...result.candidates, ...result.rejected].filter(candidate => candidate.id);
}

// `latency [ms | +ms | -ms] [player]`, in either order: a number sets it, a signed one moves it, a name picks the player
export function parseLatencyArgs(args: string[]): { player?: string; ms?: number; nudge?: number } {
  const out: { player?: string; ms?: number; nudge?: number } = {};
  for (const arg of args) {
    if (/^[+-]\d+$/.test(arg) && out.ms === undefined && out.nudge === undefined) out.nudge = Number(arg);
    else if (/^\d+$/.test(arg) && out.ms === undefined && out.nudge === undefined) out.ms = Number(arg);
    else if (/^[A-Za-z][\w.-]*$/.test(arg) && out.player === undefined) out.player = arg;
    else throw new UsageError(`Invalid latency: ${arg} (milliseconds, +ms or -ms, and a player name)`);
  }
  return out;
}

// Every action sleeve ctl takes, for its help, its errors and the completions (docs.ts)
export const CTL_ACTIONS = ['nudge', 'offset', 'offsets', 'tap', 'pick', 'mark', 'unpick', 'wrong', 'mistimed', 'words', 'unreport', 'refresh', 'candidates', 'display', 'latency', 'sync', 'version', 'page'] as const;

// Each action as sleeve ctl --help lists it: the action with its arguments, and what it does
export const CTL_ACTION_HELP: Record<typeof CTL_ACTIONS[number], readonly [string, string]> = {
  nudge: ['nudge MS', 'move the lyrics by MS from where they are, for the playing player; --shared: for every player without its own'],
  offset: ['offset MS | reset', 'set the offset to MS, for the playing player, or with --shared for every player without its own; reset forgets it, falling back to the shared one'],
  offsets: ['offsets', 'every offset stored for the track'],
  tap: ['tap', 'as the current line or word starts: the offset that puts it here'],
  pick: ['pick CANDIDATE', 'show this candidate for the track: provider:id, or its number from sleeve ctl candidates'],
  mark: ['mark none | instrumental', 'no lyrics are right for the track, or it has no words'],
  unpick: ['unpick', 'forget the pick or mark, so the ranking decides again'],
  wrong: ['wrong', 'report the lyrics as wrong, as the x key does'],
  mistimed: ['mistimed', 'report the lyrics as mistimed, as the t key does'],
  words: ['words', 'report the word times as wrong, as the w key does'],
  unreport: ['unreport', 'forget what was reported about the track'],
  refresh: ['refresh', 'look the track up again, asking online providers anew'],
  candidates: ['candidates', 'list the candidates found for the track, numbered'],
  display: ['display', 'change how the pages show the lyrics, with the display switches below'],
  latency: ['latency [MS | +MS | -MS] [PLAYER]', 'show or set a player\'s output latency, so lyrics show that much later: the playing player\'s by default'],
  sync: ['sync', 'how far the player is from the lyrics\' clock'],
  version: ['version', 'the running sleeved\'s version; exits 3 when none runs'],
  page: ['page', 'the page\'s address with the token its WebSocket wants, to open in a browser']
};

export async function ctlCommand(action: string, args: string[], options: CtlOptions, io: Io): Promise<number> {
  const needs = (count: number, usage: string) => {
    if (args.length !== count) throw new UsageError(`Usage: sleeve ctl ${action}${usage ? ` ${usage}` : ''}`);
  };
  switch (action) {
    case 'nudge': needs(1, '<ms | 2.5s>'); break;
    case 'offset': needs(1, '<ms | 2.5s | reset>'); break;
    case 'offsets': needs(0, ''); break;
    case 'pick': needs(1, '<provider:id | number>'); break;
    case 'mark': needs(1, '<none | instrumental>'); break;
    case 'unpick': case 'wrong': case 'mistimed': case 'words': case 'unreport': case 'refresh': case 'candidates': case 'display': case 'tap': case 'sync': case 'version': case 'page': needs(0, ''); break;
    case 'latency': if (args.length > 2) throw new UsageError('Usage: sleeve ctl latency [ms | +ms | -ms] [player]'); break;
    default: throw new UsageError(`Unknown action: ${action} (${CTL_ACTIONS.join(', ')})`);
  }
  const latency = action === 'latency' ? parseLatencyArgs(args) : null;
  const reset = action === 'offset' && args[0] === 'reset';
  const ms = (action === 'nudge' || action === 'offset') && !reset ? parseOffset(args[0]) : 0;
  if (options.shared && action !== 'nudge' && action !== 'offset') throw new UsageError('--shared goes with nudge and offset');
  const scope = options.shared ? 'shared' as const : 'player' as const;
  const picked = action === 'pick' && !/^\d+$/.test(args[0]) ? parseRef(args[0]) : null;
  if (action === 'pick' && !picked && !/^\d+$/.test(args[0])) throw new UsageError(`Invalid candidate: ${args[0]} (provider:id, or a number from sleeve ctl candidates)`);
  if (action === 'mark' && args[0] !== 'none' && args[0] !== 'instrumental') throw new UsageError(`Invalid mark: ${args[0]} (none or instrumental)`);
  const client = await connect(options);
  try {
    switch (action) {
      case 'nudge':
      case 'offset': {
        const command = reset ? { type: 'unoffset' as const, scope } : { type: action, ms, scope };
        const data = await send(client, command, io) as OffsetReply | undefined;
        if (!data) return 1;
        if (options.json) io.out(JSON.stringify(data, null, 2));
        else done(io, describeOffset(data));
        return 0;
      }
      case 'offsets': {
        const data = await send(client, { type: 'offsets' }, io) as OffsetsReply | undefined;
        if (!data) return 1;
        if (options.json) io.out(JSON.stringify(data, null, 2));
        else for (const line of describeOffsets(data)) io.out(line);
        return 0;
      }
      case 'version': {
        // sleeved's own version, from its hello: older than this sleeve's when it was not restarted after an upgrade
        const version = client.mirror.version;
        if (options.json) io.out(JSON.stringify({ sleeved: version, sleeve: pkg.version }, null, 2));
        else io.out(version ?? 'unknown');
        return 0;
      }
      case 'page': {
        // From hello, which says it over the Unix socket only
        const page = client.mirror.page;
        if (!page) {
          io.err('sleeved gives no page address: its WebSocket is off, wants no token (--no-token), or it is older than 0.105.0');
          return 1;
        }
        if (options.json) io.out(JSON.stringify({ page, token: client.mirror.token }, null, 2));
        else io.out(page);
        return 0;
      }
      case 'sync': {
        const data = await send(client, { type: 'sync' }, io) as SyncReply | undefined;
        if (!data) return 1;
        if (options.json) io.out(JSON.stringify(data, null, 2));
        else done(io, describeSync(data));
        return 0;
      }
      case 'tap': {
        // Pressed when this process started (Node's time origin), not when it got through to sleeved
        const at = Math.round(performance.timeOrigin + client.mirror.skew);
        const data = await send(client, { type: 'tap', at }, io) as TapReply | undefined;
        if (!data) return 1;
        done(io, `${data.offsetMs ? `Offset ${formatOffset(data.offsetMs)}` : 'Offset removed'}: ${data.word ? `"${data.word}" in ` : ''}"${data.line}" starts here`);
        return 0;
      }
      case 'latency': {
        const data = await send(client, { type: 'latency', ...latency }, io) as LatencyReply | undefined;
        if (!data) return 1;
        done(io, `${data.player}: latency ${data.latencyMs} ms`);
        return 0;
      }
      case 'refresh': {
        if (await send(client, { type: 'refresh' }, io) === undefined) return 1;
        const best = client.mirror.current().result?.best;
        done(io, best ? `Looked up again: ${describeCandidate(best)}` : 'Looked up again: no lyrics found');
        return 0;
      }
      case 'mark': {
        if (await send(client, { type: 'mark', mark: args[0] as TrackMark }, io) === undefined) return 1;
        done(io, args[0] === 'none' ? 'Marked: no correct lyrics' : 'Marked: instrumental');
        return 0;
      }
      case 'wrong':
      case 'mistimed':
      case 'words': {
        const data = await send(client, { type: 'report', kind: action }, io) as ReportReply | undefined;
        if (!data) return 1;
        done(io, describeReport(data));
        return 0;
      }
      case 'unreport': {
        const data = await send(client, { type: 'unreport' }, io) as { removed: boolean } | undefined;
        if (!data) return 1;
        done(io, data.removed ? 'Forgot what was reported' : 'Nothing reported for this track');
        return 0;
      }
      case 'display': {
        // Refusals exit 1, as the server's do: 3 is for sleeved not running (backdrop's docs/specs/sleeve.md)
        const style = parseStylePairs(options.style ?? [], '=');
        if ('error' in style) {
          problem(io, `Invalid --style: ${style.error}`);
          return 1;
        }
        if (options.hide && options.show) {
          problem(io, 'Give --hide or --show, not both');
          return 1;
        }
        const command: Omit<DisplayCommand, 'id'> = {
          type: 'display',
          ...(options.instance ? { instance: options.instance } : {}),
          ...(options.preset ? { preset: options.preset as NowPreset } : {}),
          ...(options.position ? { position: options.position as NowPosition } : {}),
          ...(options.align ? { align: options.align as LyricsAlign } : {}),
          ...(options.direction ? { direction: options.direction as LyricsDirection } : {}),
          ...(options.words ? { words: options.words as WordStyle } : {}),
          ...(options.wordEase ? { wordEase: options.wordEase as WordEase } : {}),
          ...(options.wordEffects ? { wordEffects: options.wordEffects } : {}),
          ...(options.lyricsArea ? { lyricsArea: options.lyricsArea } : {}),
          ...(options.nowArea ? { nowArea: options.nowArea } : {}),
          ...(options.background ? { background: options.background } : {}),
          ...(options.lyricsBackground ? { lyricsBackground: options.lyricsBackground } : {}),
          ...(Object.keys(style.style).length ? { style: style.style } : {}),
          ...(options.hide ? { visible: false } : options.show ? { visible: true } : {}),
          ...(options.reset ? { reset: true } : {}),
          ...(options.replace ? { replace: true } : {})
        };
        if (await send(client, command, io) === undefined) return 1;
        done(io, `Display of ${options.instance ?? 'every page'} changed`);
        return 0;
      }
      case 'unpick': {
        const data = await send(client, { type: 'unpick' }, io) as { removed: boolean } | undefined;
        if (!data) return 1;
        done(io, data.removed ? 'Removed the pick' : 'No pick for this track');
        return 0;
      }
      case 'candidates': {
        const result = await send(client, { type: 'candidates' }, io) as LyricsResult | undefined;
        if (!result) return 1;
        if (options.json) {
          io.out(JSON.stringify(result, null, 2));
          return 0;
        }
        const shown = client.mirror.current().result?.best;
        const list = numbered(result);
        if (!list.length) io.out('No candidates');
        if (outStyle(io).rich) {
          const same = list.find(candidate => shown && candidate.provider === shown.provider && candidate.id === shown.id);
          for (const line of candidateRows(list, outStyle(io), { shown: same ?? null })) io.out(line);
          return 0;
        }
        list.forEach((candidate, index) => {
          const mark = shown && candidate.provider === shown.provider && candidate.id === shown.id ? '*' : ' ';
          io.out(`${mark}${String(index + 1).padStart(2)}. ${formatRef(candidate)}  ${describeCandidate(candidate)}`);
        });
        return 0;
      }
      case 'pick': {
        let ref = picked;
        if (!ref) {
          const result = await send(client, { type: 'candidates' }, io) as LyricsResult | undefined;
          if (!result) return 1;
          const candidate = numbered(result)[Number(args[0]) - 1];
          if (!candidate) {
            problem(io, `No candidate ${args[0]}; list them with sleeve ctl candidates`);
            return 1;
          }
          ref = { provider: candidate.provider, id: candidate.id! };
        }
        const data = await send(client, { type: 'pick', ref: formatRef(ref) }, io) as { ref: string } | undefined;
        if (!data) return 1;
        done(io, `Picked ${data.ref}`);
        return 0;
      }
    }
    return 1;
  } finally {
    client.close();
  }
}
