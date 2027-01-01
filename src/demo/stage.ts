import path from 'node:path';
import type { Picture } from '../core/tags/reader.ts';
import { CoverArt } from '../daemon/art.ts';
import { DEFAULT_HOST, defaultSocketPath } from '../daemon/paths.ts';
import { pageAddress, SleeveDaemon, type DaemonSession, type DemoControl, type DaemonOptions } from '../daemon/server.ts';
import { SOURCE_ROOT, StaticFiles, userStylesheet } from '../daemon/static.ts';
import { readOrCreateToken } from '../daemon/token.ts';
import { NowPlaying } from '../now/session.ts';
import type { PlayingTrack } from '../players/types.ts';
import type { DemoSong } from '../protocol/messages.ts';
import { DemoArtist } from './artist.ts';
import { demoCoverPng } from './cover.ts';
import { SongFollower } from './follow.ts';
import { DemoPlayer } from './player.ts';
import { DEMO_TRACK, demoResult } from './song.ts';

// A server of its own (never sleeved, whose players and lyrics it leaves alone) on a free port, with no control socket,
// playing the demo's song: what sleeve demo, the preset gallery and the preset page show looks on. Given a session over the
// system's players (openPlaying), it shows what they play instead while that has synced lyrics (follow.ts), until a song
// is chosen by hand (useSong), which then stays.

// How long the start waits for the players and the lyrics of what plays; later ones are switched to as they come
const START_WAIT_MS = 1000;
// How long closing waits for players still being opened
const CLOSE_WAIT_MS = 2000;

// The demo's cover for its song, and the track's own for what the system plays
export class DemoCover extends CoverArt {
  private picture: Picture = { format: 'image/png', data: demoCoverPng() };

  override cover(track: PlayingTrack): Promise<Picture | null> {
    return track.key === DEMO_TRACK.key ? Promise.resolve(this.picture) : super.cover(track);
  }
}

export interface PlayingSession {
  session: DaemonSession;
  close(): unknown;
}

export interface DemoStageOptions {
  port?: number;
  // The user's stylesheet over sleeve's; without it a look is what the preset makes it
  userCss?: boolean;
  env?: NodeJS.ProcessEnv;
  demo?: DemoControl;
  openPlaying?: () => Promise<PlayingSession>;
  // The song changed by itself, as the players started or stopped
  onSong?: (song: DemoSong) => void;
  graceMs?: number;
  // The preset page, given what of the server it stands on
  pages?: (stage: { files: StaticFiles; token: string; display: SleeveDaemon['display'] }) => NonNullable<DaemonOptions['pages']>;
}

export class DemoStage {
  readonly daemon: SleeveDaemon;
  readonly player = new DemoPlayer(DEMO_TRACK);
  private session: NowPlaying;
  private token: string;
  private openPlaying: (() => Promise<PlayingSession>) | null;
  private onSong: (song: DemoSong) => void;
  private graceMs: number | undefined;
  private follower: SongFollower | null = null;
  // Chosen by hand: the players no longer change it
  private chosen = false;
  private closing: Promise<void> | null = null;
  // Kept once opened, for the next switch
  private playing: Promise<PlayingSession> | null = null;

  constructor({ port = 0, userCss = false, env, demo, openPlaying, onSong, graceMs, pages }: DemoStageOptions = {}) {
    this.session = new NowPlaying(this.player, { lookup: async () => demoResult(), prefetch: false, retryDelaysMs: [] });
    // sleeved's own token (the file beside its socket): the shell, which asks sleeved's socket or that file, opens the
    // page with it
    this.token = readOrCreateToken(path.dirname(defaultSocketPath(env)));
    this.openPlaying = openPlaying ?? null;
    this.onSong = onSong ?? (() => {});
    this.graceMs = graceMs;
    const files = new StaticFiles(SOURCE_ROOT, userCss ? userStylesheet(env) : null);
    this.daemon = new SleeveDaemon(this.session, {
      host: DEFAULT_HOST, port, socketPath: null, renderer: files, art: new DemoCover(), artist: new DemoArtist(), ...(demo ? { demo } : {}), ...(pages ? { pages: pages({ files, token: this.token, display: request => this.daemon.display(request) }) } : {}), token: this.token
    });
  }

  async open(): Promise<void> {
    this.session.start();
    this.player.start();
    try {
      if (this.openPlaying) await within(START_WAIT_MS, this.follow());
      await this.daemon.listen();
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  // Resolves once it is known which song to start over; players that cannot be had leave the demo's
  private async follow(): Promise<void> {
    let session: DaemonSession;
    try {
      ({ session } = await this.system());
    } catch {
      return;
    }
    if (this.closing || this.chosen) return;
    this.follower = new SongFollower(session, {
      onSong: song => {
        this.daemon.useSession(song === 'demo' ? this.session : session);
        this.onSong(song);
      },
      ...(this.graceMs === undefined ? {} : { graceMs: this.graceMs })
    });
    await this.follower.decided;
  }

  private system(): Promise<PlayingSession> {
    if (!this.openPlaying) return Promise.reject(new Error('Only the demo\'s song plays here'));
    this.playing ??= this.openPlaying().catch(error => {
      this.playing = null;
      throw error;
    });
    return this.playing;
  }

  // For the shell, which finds the token itself
  get url(): string {
    return `http://${DEFAULT_HOST}:${this.daemon.port}/`;
  }

  // For a browser, the token in it
  get address(): string {
    return pageAddress(DEFAULT_HOST, this.daemon.port!, this.token);
  }

  // By hand: it stays until another is chosen
  async useSong(song: DemoSong): Promise<void> {
    const session = song === 'demo' ? this.session : (await this.system()).session;
    this.chosen = true;
    this.follower?.close();
    this.daemon.useSession(session);
  }

  close(): Promise<void> {
    this.closing ??= this.end();
    return this.closing;
  }

  private async end(): Promise<void> {
    this.follower?.close();
    this.player.close();
    this.session.close();
    await this.daemon.close();
    if (this.playing) await within(CLOSE_WAIT_MS, this.playing.then(async opened => { await opened.close(); }, () => {}));
  }
}

// Resolves with the work, or after ms while it goes on
function within(ms: number, work: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<void>(resolve => { timer = setTimeout(resolve, ms); });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
