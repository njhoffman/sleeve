# sleeve tasks; `just` lists them

set positional-arguments

# List the recipes
default:
    @just --list --unsorted

# ~/.shell's test-progress runs npm test with mocha's TAP reporter, shows the run live and keeps
# it (~/.local/state/test-progress); without it, plain npm test
tpnpm := if path_exists(env_var("HOME") / ".shell/scripts/test-progress") == "true" { env_var("HOME") / ".shell/scripts/test-progress -C " + quote(justfile_directory()) } else { "npm test" }

# Every test, spec reporter
test:
    {{ tpnpm }}

# Every test, dot reporter (what agents run)
test-brief:
    npm run test:brief

# Only the files given, e.g. just test-file test/core/match.test.ts (.mocharc.json's spec would add every file)
test-file +files:
    npx mocha --no-config --require test/helpers/setup.ts --extension ts --reporter dot "$@"

# TypeScript checks (tsc --noEmit)
typecheck:
    npm run typecheck

# Tests and typecheck, as before every commit (the shell too, once installed)
check: test-brief typecheck shell-typecheck

# Run the CLI from the sources, e.g. just sleeve lyrics song.mp3 --all
sleeve *args:
    node src/cli/index.ts "$@"

# Lyrics for a file or --artist/--title
lyrics *args:
    node src/cli/index.ts lyrics "$@"

# Follow what MPD or Spotify plays
now *args:
    node src/cli/index.ts now "$@"

# Run sleeved in the foreground, e.g. just daemon --port 6621
daemon *args:
    node src/cli/index.ts daemon "$@"

# Dependencies (npm ci), ~/.local/bin/sleeve -> src/cli/index.ts, the sleeved unit (install-service), the manpage and completions (install-docs), enabled and started; the Electron shell stays separate (shell-install, install-shell-service: it needs sudo once for AppArmor)
install: && install-service install-docs install-enable
    #!/usr/bin/env bash
    set -euo pipefail
    npm ci --no-audit --no-fund
    bindir="${XDG_BIN_HOME:-$HOME/.local/bin}"
    src="$PWD/src/cli/index.ts"
    dest="$bindir/sleeve"
    mkdir -p "$bindir"
    if [[ -e "$dest" && ! -L "$dest" ]]; then
      echo "install: $dest exists and is not a symlink; remove it first" >&2
      exit 1
    fi
    ln -sfn "$src" "$dest"
    echo "$dest -> $src"

# Enable and (re)start sleeved after install wrote its unit; separate so install-service alone still only writes it
install-enable:
    systemctl --user enable sleeved.service
    systemctl --user restart sleeved.service

# exit 1 when the link, the dependencies or the enabled unit for this checkout is missing (deploy reinstalls then)
install-check:
    #!/usr/bin/env bash
    set -euo pipefail
    [[ $(readlink -f "${XDG_BIN_HOME:-$HOME/.local/bin}/sleeve") == "$(pwd -P)/src/cli/index.ts" ]]
    [[ -d node_modules ]]
    grep -qF "$PWD/src/cli/index.ts daemon" "${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/sleeved.service"
    systemctl --user is-enabled --quiet sleeved.service

# Write the systemd user unit for sleeved (this checkout, this node) and reload systemd; does not enable it
install-service:
    #!/usr/bin/env bash
    set -euo pipefail
    unit="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/sleeved.service"
    mkdir -p "$(dirname "$unit")"
    # The user manager starts sleeved before a login adds to its PATH: node's directory now, musicman's and notifyd's
    # (sleeved runs them), then the usual ones. A node that moves, or a moved checkout, needs this run again.
    found=$(command -v node)
    dirs=()
    for dir in "$(dirname "$found")" "$(dirname "$(command -v musicman || echo /usr/bin/-)")" "$(dirname "$(command -v notifyd || echo /usr/bin/-)")" \
      "$HOME/.local/bin" /usr/local/sbin /usr/local/bin /usr/sbin /usr/bin /sbin /bin; do
      [[ " ${dirs[*]-} " == *" $dir "* ]] || dirs+=("$dir")
    done
    path=$(IFS=:; echo "${dirs[*]}")
    printf '%s\n' \
      '[Unit]' \
      'Description=sleeve lyrics daemon (sleeved)' \
      'After=mpd.service' \
      '' \
      '[Service]' \
      "Environment=\"PATH=${path//%/%%}\"" \
      "ExecStart=/usr/bin/env node $PWD/src/cli/index.ts daemon" \
      'Restart=on-failure' \
      'RestartSec=5' \
      '' \
      '[Install]' \
      'WantedBy=default.target' > "$unit"
    systemctl --user daemon-reload
    echo "Wrote $unit (node: $found)"
    echo "Start it now and at login: systemctl --user enable --now sleeved"

# Write docs/sleeve.1 again from the program (a test fails while it differs)
man:
    node src/cli/index.ts manpage > docs/sleeve.1

# Write the README's usage (the examples of every command's help) again from the program (a test fails while it differs)
readme:
    @node --input-type=module -e "import { readFileSync, writeFileSync } from 'node:fs'; import { buildProgram } from './src/cli/program.ts'; import { readmeUsage, README_BEGIN, README_END } from './src/cli/docs.ts'; const text = readFileSync('README.md', 'utf8'); const start = text.indexOf(README_BEGIN), end = text.indexOf(README_END) + README_END.length; if (start < 0 || end < start) throw new Error('README.md lacks the usage markers'); writeFileSync('README.md', text.slice(0, start) + readmeUsage(buildProgram({ out() {}, err() {} }, () => {})) + text.slice(end));"

# The manpage and the zsh and bash completions, made from this checkout's program, where each looks for them
install-docs:
    #!/usr/bin/env bash
    set -euo pipefail
    data="${XDG_DATA_HOME:-$HOME/.local/share}"
    mkdir -p "$data/man/man1" "$data/zsh/site-functions" "$data/bash-completion/completions"
    node src/cli/index.ts manpage > "$data/man/man1/sleeve.1"
    node src/cli/index.ts completion zsh > "$data/zsh/site-functions/_sleeve"
    node src/cli/index.ts completion bash > "$data/bash-completion/completions/sleeve"
    echo "Wrote $data/man/man1/sleeve.1, $data/zsh/site-functions/_sleeve and $data/bash-completion/completions/sleeve"

# Install the Electron shell (shell/, ~100 MB; the daemon and CLI never need it)
shell-install:
    cd shell && npm install --no-audit --no-fund
    # Electron's package has no install script: it fetches its binary on the first run unless asked here, and
    # shell-sandbox and install-shell-service need that binary before anything has run it
    cd shell && node node_modules/electron/install.js

# Install what sleeve check listens with: ONNX Runtime into listen/ (300 MB) and the model (1.2 GB) into ~/.local/share/sleeve/listen
listen-install:
    #!/usr/bin/env bash
    set -euo pipefail
    command -v ffmpeg >/dev/null || echo "ffmpeg is missing: sleeve check needs it too" >&2
    # Its install script only fetches what a graphics card needs
    (cd listen && npm ci --ignore-scripts --no-audit --no-fund)
    dir="${XDG_DATA_HOME:-$HOME/.local/share}/sleeve/listen"
    model="$dir/model.onnx"
    sum=e8bad67fd3533b3d3c145b0ca31bb15383945c13384dd8975baaa7b73f7b61ac
    echo "The model is Meta's MMS forced aligner, as ONNX by deskpai: CC BY-NC 4.0, not for commercial use"
    mkdir -p "$dir"
    if [ ! -f "$model" ]; then
      curl -fL --retry 3 -C - -o "$model.part" \
        https://huggingface.co/deskpai/ctc_forced_aligner/resolve/77d85f9ffaa8cd367699ecff985c70e9064ca41c/04ac86b67129634da93aea76e0147ef3.onnx
      echo "$sum  $model.part" | sha256sum -c - || { command rm -f "$model.part"; echo "The download is damaged: run this again" >&2; exit 1; }
      mv "$model.part" "$model"
    fi
    echo "Installed: $model"

# Every preset and every style in headless Chrome (about a minute): page errors, the word sung in sight and readable, the
# panel not over it, with a picture of each in ~/.cache/sleeve/presets. --all tries every preset with every style (about
# half an hour); --kind colors only that kind's styles, --look NAME only looks with that in their name, --pairs every
# color style on every background (ten minutes; what is hard to read goes in src/presets/readable.ts), --no-pictures
# neither pictures nor contrast
test-presets *args:
    node src/bench/tryPresets.ts "$@"

# The picture each preset has in the list of sleeve presets web, yours too, into ~/.cache/sleeve/presets (a minute or so);
# --look NAME only those with that in their name
preset-pictures *args:
    node src/bench/tryPresets.ts --presets "$@"

# A video clip of each preset, yours too, into ~/Videos/sleeve/NAME.mp4: 12 silent seconds of the demo's song, 1280x720 (about
# ten minutes; needs ffmpeg, and other heavy work meanwhile makes them less smooth). --look NAME only those with that in
# their name, --pages N how many at once (2), --out DIR another directory
preset-videos *args:
    node src/bench/presetVideos.ts "$@"

# What each background costs the GPU, the CPU and memory in the real shell (overlays, and a floated 1280x720 --window), kept in
# benchmarks/gpu.jsonl, with the average of every run so far. NVIDIA's driver is sampled with nvidia-smi pmon.
# Placeholder lyrics show on the desktop while it runs, ignoring clicks. E.g. just bench-gpu --rounds 3; --show only prints
# the averages; --no-save tries it without keeping the result; --scene flow runs only the scenes with that in their name
bench-gpu *args:
    node src/bench/run.ts "$@"

# What every preset and every style costs in the real shell, over the whole monitor: GPU, CPU and memory, kept in
# benchmarks/presets.jsonl (about 11 minutes; leave the machine alone meanwhile, as other work raises the numbers). --look NAME
# only looks with that in their name, --no-save keeps nothing, --show only prints this machine's numbers
bench-presets *args:
    node src/bench/presetsRun.ts "$@"

# The lyrics window: an overlay (stacked by backdrop, else by sleeve), or --window; e.g. just shell --position above
shell *args:
    #!/usr/bin/env bash
    set -euo pipefail
    # Ubuntu's AppArmor blocks the user namespaces Electron's sandbox needs; say what to do rather than let Electron
    # abort with a chrome-sandbox trace
    sandbox="shell/node_modules/electron/dist/chrome-sandbox"
    if [[ " $* " != *" --no-sandbox "* ]] && [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ] \
      && [ ! -e /etc/apparmor.d/sleeve-electron ] && ! { [ "$(stat -c %u "$sandbox" 2>/dev/null)" = 0 ] && [ -u "$sandbox" ]; }; then
      echo "AppArmor blocks Electron's sandbox here: run 'just shell-sandbox' once (sudo), or 'just shell --no-sandbox'" >&2
      exit 1
    fi
    exec shell/node_modules/.bin/electron shell "$@"

# A systemd user unit bound to the graphical session, after sleeved, waiting up to 20 s for backdrop (which i3
# starts); extra arguments go to the shell, e.g. just install-shell-service --position above
# The overlay at every login (systemd user unit sleeve-shell)
install-shell-service *args:
    #!/usr/bin/env bash
    set -euo pipefail
    binary="$PWD/shell/node_modules/electron/dist/electron"
    [ -x "$binary" ] || { echo "Run just shell-install first" >&2; exit 1; }
    sandbox="shell/node_modules/electron/dist/chrome-sandbox"
    if [[ " $* " != *" --no-sandbox "* ]] && [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ] \
      && [ ! -e /etc/apparmor.d/sleeve-electron ] && ! { [ "$(stat -c %u "$sandbox" 2>/dev/null)" = 0 ] && [ -u "$sandbox" ]; }; then
      echo "AppArmor blocks Electron's sandbox here: run 'just shell-sandbox' once (sudo) first, or pass --no-sandbox" >&2
      exit 1
    fi
    extra=$(node src/shell/systemd.ts "$@")
    unit="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/sleeve-shell.service"
    mkdir -p "$(dirname "$unit")"
    printf '%s\n' \
      '[Unit]' \
      'Description=sleeve overlay (Electron shell)' \
      'PartOf=graphical-session.target' \
      'After=graphical-session.target sleeved.service' \
      'Wants=sleeved.service' \
      '' \
      '[Service]' \
      "WorkingDirectory=$PWD" \
      "ExecStart=$binary shell --wait-backdrop 20${extra:+ $extra}" \
      'Restart=on-failure' \
      'RestartSec=5' \
      '' \
      '[Install]' \
      'WantedBy=graphical-session.target' > "$unit"
    systemctl --user daemon-reload
    echo "Wrote $unit"
    echo "Start it now and with every session: systemctl --user enable --now sleeve-shell"

# Typecheck the shell, when it is installed
shell-typecheck:
    @if [ -d shell/node_modules/electron ]; then npx tsc --noEmit -p shell; else echo "shell not installed; skipping its typecheck"; fi

# Let Electron's sandbox run on Ubuntu (AppArmor blocks the user namespaces it needs): installs a profile, needs sudo
shell-sandbox:
    #!/usr/bin/env bash
    set -euo pipefail
    [ -x shell/node_modules/electron/dist/electron ] || { echo "Run just shell-install first" >&2; exit 1; }
    # Any sleeve checkout's Electron under your home, so a moved checkout or a reinstall keeps working, as Ubuntu's
    # own profiles for Electron apps do (code, slack): unconfined, with the user namespaces the sandbox needs
    printf '%s\n' 'abi <abi/4.0>,' 'include <tunables/global>' '' \
      'profile sleeve-electron @{HOME}/**/shell/node_modules/electron/dist/electron flags=(unconfined) {' '  userns,' \
      '  include if exists <local/sleeve-electron>' '}' \
      | sudo tee /etc/apparmor.d/sleeve-electron >/dev/null
    sudo apparmor_parser -r /etc/apparmor.d/sleeve-electron
    echo "Installed /etc/apparmor.d/sleeve-electron for every sleeve checkout's Electron under your home"

# sleeved's log
logs:
    journalctl --user -u sleeved -f

# What plays, once, as JSON
status:
    node src/cli/index.ts now --once --json

# The version in package.json
version:
    @node -p "require('./package.json').version"

# Annotated tag for the version in package.json, after the checks; push with git push --follow-tags
tag: check
    #!/usr/bin/env bash
    set -euo pipefail
    version=$(node -p "require('./package.json').version")
    if [ -n "$(git status --porcelain)" ]; then echo "Commit first: the tree has changes" >&2; exit 1; fi
    if git rev-parse -q --verify "refs/tags/v$version" >/dev/null; then echo "v$version is already tagged" >&2; exit 1; fi
    git tag -a "v$version" -m "v$version"
    echo "Tagged v$version"

# How far ?words=estimate puts each word from where it is sung, against LRCLIB records with word times (one JSON each,
# by default in ~/.cache/sleeve/word-truth/records; lyrics, so never in the repository). --grid tries other shapes.
bench-words *args:
    node src/bench/words.ts "$@"

# An MPD playlist (m3u, paths from the music directory) of the songs the word-time scan found word-timed LRCLIB records
# for, to try the display on real songs. musicman's working directories (.musicman/trash, upload, download, damaged),
# which MPD indexes too, are left out: they are not the library.
# E.g. just words-playlist > ~/.mpd/playlists/sleeve-words.m3u, then mpc load sleeve-words
words-playlist scan=(env_var("HOME") / ".local/state/sleeve/wordsync-scan.jsonl"):
    @jq -r 'select((.wordSynced // []) | length > 0) | .file | select(startswith(".musicman/") | not)' "$1"
