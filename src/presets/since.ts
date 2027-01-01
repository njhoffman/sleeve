// The version each setting of a look came in (the first release whose stylesheet or display change has it), which `sleeve
// presets properties --json` says for programs that talk to other versions of sleeve. A new one goes under the version
// being made; values added to a setting later are not told apart.
const CAME_IN: Record<string, string> = {
  '0.23.0': '--art-background --art-animation --art-duration --art-timing --art-delay --art-iteration --art-direction --art-scale ' +
    '--art-opacity --art-dim --art-saturation --art-blur --art-fade',
  '0.30.0': '--flow-speed --flow-amount --flow-detail --flow-zoom --flow-resolution --flow-fps',
  '0.32.0': '--now-scale --now-margin',
  '0.33.0': 'preset position align',
  '0.34.0': 'nowArea lyricsArea',
  '0.35.0': 'background',
  '0.38.0': '--lyrics-fade-top --lyrics-fade-bottom --lyrics-clear-top --lyrics-clear-bottom',
  '0.44.0': '--art-size --swirl-period --swirl-delay --swirl-size --swirl-brightness --swirl-timing --swirl-blur',
  '0.45.0': '--lyrics-scrim --lyrics-scrim-blur --lyrics-scrim-edge',
  '0.48.0': '--art-fit --art-fit-position --art-fit-margin --art-fit-radius --art-fit-shadow',
  '0.50.0': '--swirl-tint',
  '0.56.0': '--lyrics-scale --lyrics-color --lyrics-color-coming --lyrics-current-glow --lyrics-weight --lyrics-current-weight',
  '0.57.0': 'lyricsBackground --lyrics-background-edge --lyrics-background-radius',
  '0.57.3': '--art-release',
  '0.67.0': 'words',
  '0.68.0': '--lyrics-sung-color --lyrics-sung-glow',
  '0.69.0': 'wordEase',
  '0.70.0': '--lyrics-count-in',
  '0.72.0': '--lyrics-backing-size --lyrics-backing-opacity',
  '0.77.0': 'wordEffects --lyrics-current-color --lyrics-word-color --lyrics-word-glow --lyrics-word-scale --lyrics-word-lift ' +
    '--lyrics-pulse-glow --lyrics-swell-size',
  '0.78.0': '--background-opacity --lyrics-background-opacity --lyrics-glow-opacity --lyrics-opacity --lyrics-current-opacity ' +
    '--lyrics-coming-opacity --lyrics-past-opacity --now-opacity --now-cover-opacity --now-text-opacity',
  '0.79.0': '--lyrics-background-shape --lyrics-background-blur --lyrics-halo --lyrics-halo-size',
  '0.80.0': '--now-text-scale --now-cover-scale --now-background --now-background-padding --now-background-radius ' +
    '--now-background-edge --now-background-shape --now-color --now-color-dim --now-glow --now-weight --now-title-weight',
  '0.81.0': '--song-fade',
  '0.82.0': '--now-halo --now-halo-size',
  '0.97.0': 'direction --lyrics-row-gap --lyrics-fade-side',
  '0.100.0': '--lyrics-margin --lyrics-anchor --lyrics-tilt --now-cover-radius --now-cover-shadow --now-cover-spin --art-vignette ' +
    '--art-fit-opacity --lyrics-background-falloff --lyrics-background-saturate --lyrics-background-brightness ' +
    '--lyrics-background-gradient --lyrics-background-mask --lyrics-background-shadow --lyrics-background-inner-shadow ' +
    '--lyrics-background-border --lyrics-mask --lyrics-mask-edge --lyrics-current-background --now-background-opacity ' +
    '--now-background-falloff --now-background-blur --now-background-saturate --now-background-brightness ' +
    '--now-background-gradient --now-background-mask --now-background-shadow --now-background-inner-shadow ' +
    '--now-background-border --lyrics-sung-opacity --lyrics-word-opacity --lyrics-ahead-opacity ' +
    '--lyrics-translation-opacity --lyrics-message-opacity --now-title-opacity --now-artist-opacity --now-album-opacity ' +
    '--now-source-opacity --now-seek-opacity --now-track-opacity --now-times-opacity --now-badge-opacity --lyrics-font ' +
    '--lyrics-font-style --lyrics-case --lyrics-letter-spacing --lyrics-line-gap --lyrics-outline --lyrics-shadow-opacity ' +
    '--lyrics-rest-scale --lyrics-rest-blur --now-font --now-letter-spacing --now-shadow-opacity --lyrics-effects-opacity ' +
    '--lyrics-count-in-opacity',
  '0.101.0': '--lyrics-background-blend',
  '0.110.0': '--now-art',
  '0.112.0': '--motion',
  '0.116.0': '--art-soft --art-soft-second --art-soft-to --art-soft-period --art-soft-phase --art-soft-repeat --art-soft-shape ' +
    '--art-soft-edge --swirl-blend'
};

const SINCE = new Map(Object.entries(CAME_IN).flatMap(([version, names]) => names.split(' ').map(name => [name, version] as const)));

export const sinceOf = (name: string): string | null => SINCE.get(name) ?? null;
export const DATED = [...SINCE.keys()];
