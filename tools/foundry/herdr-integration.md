# Private Herdr integration

`tools/foundry/install.py` installs a reviewed copy of `foundry`,
`monash-foundry`, `config.json`, and the pinned `codex-models.json` into `~/.local/share/monash-foundry`.
It also installs `CODEX-CATALOG-LICENSE` and `CODEX-CATALOG-NOTICE` beside the
catalogue to retain upstream attribution.
It writes an installation manifest with the source revision hash, and creates
only these command links:

```text
~/.local/bin/foundry -> ~/.local/share/monash-foundry/foundry
~/.local/bin/monash-foundry -> ~/.local/share/monash-foundry/monash-foundry
```

It never uses `~/.config/herdr`: that path is public-dotfiles-owned. On first
installation, it copies the complete current `~/.config/herdr/config.toml` to
`~/.local/share/monash-foundry/herdr.toml` and appends this one binding:

```toml
[[keys.command]]
key = "prefix+f"
type = "pane"
command = 'exec /Users/example/.local/share/monash-foundry/foundry --menu'
description = "Monash Foundry (Codex or Claude)"
```

The installed command path is rendered as an absolute shell-quoted path. The
normal Ctrl+G prefix remains part of the copied configuration. The private
file is a full Herdr configuration because `HERDR_CONFIG_PATH` replaces the
default path, it does not layer on it. Later installs preserve private Herdr
customizations and refuse a duplicate or foreign Ctrl+G F binding.

## Entry points

On a laptop install, outside Herdr, `foundry` attaches to the Mini's dedicated
session:

```sh
ssh -tt mac-mini \
  'HERDR_CONFIG_PATH="$HOME/.local/share/monash-foundry/herdr.toml" exec /opt/homebrew/bin/herdr --session monash-foundry'
```

`foundry --local` instead attaches to the local dedicated session with the
same private config. `foundry --mini` explicitly selects the Mini. A Mini
install records `--host-role mini` in its manifest, so bare `foundry` outside
Herdr attaches locally rather than SSHing back to itself. Inside an existing
Herdr pane, bare `foundry` and `foundry --menu` run the adjacent private
`monash-foundry` menu with no arguments rather than starting nested Herdr.
An explicit `--mini` can still attach to the dedicated remote session; it does
not retarget a pane in an unrelated session.

The temporary Ctrl+G F pane closes when its native agent exits. If preflight
fails, the wrapper waits for Enter only when stdin is a TTY, leaving the repair
message visible without blocking noninteractive callers.

## Installer behavior

```sh
python3 tools/foundry/install.py --dry-run
python3 tools/foundry/install.py --host-role laptop
python3 tools/foundry/install.py --check --host-role laptop
python3 tools/foundry/install.py --host-role mini
```

`--prefix PATH` defaults to `~/.local`; `--herdr-config PATH` selects the
baseline to copy on first install. Those two options permit isolated installer
tests without changing `HOME`. The installer refuses an incomplete source
directory, an unmanaged existing installation directory, symlinked private
destinations, edited managed source files, or either existing command path
unless it is already the expected managed link. Reinstalls create a timestamped backup below
`~/.local/share/monash-foundry/backups/` before replacing the managed snapshot.
It does not SSH, install remotely, create a saved Herdr machine, reload or stop
a Herdr server, or change a default shell.

The remote Herdr server starts in its home directory. The person using the
session chooses a project there; this integration never silently synchronizes a
local workspace or current directory to the Mini.
