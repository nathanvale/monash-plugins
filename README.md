# Monash Plugins

Native Claude Code and Codex plugins. The root Pi package currently exposes
only the packaged Bitbucket skill. Pi loads that skill's instructions and CLI;
it does not acquire Codex or Claude browser tools from this package.

Shared release checks, installation verification and update commands live in
[plugin updates](docs/plugin-updates.md).
Run `python3 -m unittest discover -s tests -v` for the shared tooling tests.
