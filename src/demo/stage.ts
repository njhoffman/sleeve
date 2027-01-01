import path from 'node:path';
import type { Picture } from '../core/tags/reader.ts';
import { CoverArt } from '../daemon/art.ts';
import { DEFAULT_HOST, defaultSocketPath } from '../daemon/paths.ts';
import { pageAddress, SleeveDaemon, type DemoControl, type DaemonOptions } from '../daemon/server.ts';
import { SOURCE_ROOT, StaticFiles, userStylesheet } from '../daemon/static.ts';
import { readOrCreateToken } from '../daemon/token.ts';
import { NowPlaying } from '../now/session.ts';
import type { PlayingTrack } from '../players/types.ts';
import type { DemoSong } from '../protocol/messages.ts';
import { DemoArtist } from './artist.ts';
import { demoCoverPng } from './cover.ts';
import { DemoPlayer } from './player.ts';
import { DEMO_TRACK, demoResult } from './song.ts';

// A server of its own (never sleeved, whose players and lyrics it leaves alone) on a free port, with no control socket,
// playing the demo's song: what sleeve demo and the preset gallery show looks on. It can play over what the system's
// players play instead, through a session of its own over them (openPlaying), opened the first time it is asked for.

// The demo's cover for its song, and the track's own for what the system plays
export class DemoCover extends CoverArt {
  private picture: Picture = { format: 'image/png', data: demoCoverPng() };

  override cover(track: PlayingTrack): Promise<Picture | null> {
    return track.key === DEMO_TRACK.key ? Promise.resolve(this.picture) : super.cover(track);
  }
}

export interface PlayingSession {
  session: NowPlaying;
  close(): unknown;
}

export interface DemoStageOptions {
  port?: number;
  // The user's stylesheet over sleeve's; without it a look is what the preset makes it
  userCss?: boolean;
  env?: NodeJS.ProcessEnv;
  demo?: DemoControl;
  openPlaying?: () => Promise<PlayingSession>;
  // The preset page, given what of the server it stands on
  pages?: (stage: { files: StaticFiles; token: string; display: SleeveDaemon['display'] }) => NonNullable<DaemonOptions['pages']>;
}

export class DemoStage {
  readonly daemon: SleeveDaemon;
  readonly player = new DemoPlayer(DEMO_TRACK);
  private session: NowPlaying;
  private token: string;
  private openPlaying: () => Promise<PlayingSession>;
  // Kept once opened, for the next switch
  private playing: Promise<PlayingSession> | null = null;

  constructor({ port = 0, userCss = false, env, demo, openPlaying, pages }: DemoStageOptions = {}) {
    this.session = new NowPlaying(this.player, { lookup: async () => demoResult(), prefetch: false, retryDelaysMs: [] });
    // sleeved's own token (the file beside its socket): the shell, which asks sleeved's socket or that file, opens the
    // page with it
    this.token = readOrCreateToken(path.dirname(defaultSocketPath(env)));
    this.openPlaying = openPlaying ?? (() => Promise.reject(new Error('Only the demo\'s song plays here')));
    const files = new StaticFiles(SOURCE_ROOT, userCss ? userStylesheet(env) : null);
    this.daemon = new SleeveDaemon(this.session, {
      host: DEFAULT_HOST, port, socketPath: null, renderer: files, art: new DemoCover(), artist: new DemoArtist(), ...(demo ? { demo } : {}), ...(pages ? { pages: pages({ files, token: this.token, display: request => this.daemon.display(request) }) } : {}), token: this.token
    });
  }

  async open(): Promise<void> {
    this.session.start();
    this.player.start();
    await this.daemon.listen();
  }

  // For the shell, which finds the token itself
  get url(): string {
    return `http://${DEFAULT_HOST}:${this.daemon.port}/`;
  }

  // For a browser, the token in it
  get address(): string {
    return pageAddress(DEFAULT_HOST, this.daemon.port!, this.token);
  }

  async useSong(song: DemoSong): Promise<void> {
    if (song === 'demo') {
      this.daemon.useSession(this.session);
      return;
    }
    this.playing ??= this.openPlaying().catch(error => {
      this.playing = null;
      throw error;
    });
    this.daemon.useSession((await this.playing).session);
  }

  async close(): Promise<void> {
    this.player.close();
    this.session.close();
    await this.daemon.close();
    if (this.playing) await this.playing.then(opened => opened.close(), () => {});
  }
}
