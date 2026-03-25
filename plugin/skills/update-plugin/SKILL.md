---
name: update-plugin
description: "Bump monash-tools plugin version, commit, and push to GitHub. Auto-update handles the rest. Use after modifying plugin skills or agents."
argument-hint: "[patch|minor|major]"
disable-model-invocation: true
allowed-tools: "Read, Edit, Bash(git *), Bash(cd *)"
---

# Update Plugin

Publish changes to the monash-tools plugin. Bumps the version, commits, and pushes to GitHub. Claude Code's auto-update will pick up the new version automatically.

## Instructions

### Step 1: Determine bump type

Parse `$ARGUMENTS`. Valid values: `patch`, `minor`, `major`. Default to `patch` if empty or unrecognised.

### Step 2: Read current version

Read `~/code/monash-plugins/plugin/.claude-plugin/plugin.json` and extract the current `version` field.

### Step 3: Bump version

Apply semver bump:
- **patch**: 1.0.0 → 1.0.1
- **minor**: 1.0.0 → 1.1.0
- **major**: 1.0.0 → 2.0.0

Edit the `version` field in `plugin.json`. Do not change any other fields.

### Step 4: Commit and push

```bash
cd ~/code/monash-plugins
git add -A
git commit -m "chore(plugin): bump monash-tools to <new-version>"
git push
```

### Step 5: Report

Print:
- Previous version → new version
- Bump type applied
- Remind: "Auto-update will pick this up on next session start, or run `/plugin` > Update marketplace to pull now."

## Done When

- [ ] Version bumped in plugin.json
- [ ] Changes committed and pushed to GitHub
- [ ] Summary printed
