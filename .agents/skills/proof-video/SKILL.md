---
name: proof-video
description: Proof video of a web UI, CLI or TUI change, bug reproduction or feature. A recorder on top of agent-browser that captions steps, cuts idle time and renders an MP4 plus a review sheet. Use when the user asks for a video, demo, screen or terminal recording, or visual proof.
---

# Proof video

`scripts/pv` (in this skill folder; call it by absolute path) records whatever you do in agent-browser, a web page or a terminal, and edits it into a short MP4. You drive the browser exactly as you normally would; `pv` only adds recording, optional captions and editing around it. Shape the video to what the user asked for: the commands below are building blocks with defaults, not a script to follow.

## Setup

- `npm i -g agent-browser && agent-browser install` (browser), `brew install ffmpeg` and `python3 -m pip install pillow` (render), `brew install ttyd` (terminal recordings only).
- New to agent-browser? Run `agent-browser skills get core` for its commands.

## The loop

```bash
pv start <name> [--url <url>]          # starts recording the active agent-browser page
pv step "<caption>"                    # optional: caption the next thing you do
agent-browser click @e3                # drive the app as usual
pv stop                                # ends the take
pv render                              # -> final.mp4, sheet.png, report.json
```

## Terminals: CLI and TUI

`pv start <name> --term` records a terminal instead of a page: it serves a real terminal through `ttyd` in the agent-browser page, in the current directory, with a clean `$ ` prompt. `--term "<command>"` launches a program directly (a TUI, a REPL, a dev server); when it exits, a shell takes over so the end state stays on screen. Drive it with keystrokes:

```bash
pv start <name> --term                       # or --term "htop", --term "npm run cli -- init"
agent-browser keyboard type "mytool --help"  # types into the terminal
agent-browser press Enter                    # keys: Enter, Escape, Tab, ArrowDown, Control+c, q
pv stop                                      # also shuts the terminal down
```

The terminal's text is not in `agent-browser snapshot`; read it with `pv screen` (last 40 lines) and block on output with `pv wait "<text>" [--timeout 30]`, which ignores the command lines you typed. Defaults for terminals: 1280x720, font size 22 (`--font-size`), no pointer. Everything else (captions, takes, render options) is the same as for pages.

## Output

Output goes to `<git root or cwd>/.proof-video/<name>/` (git-excluded automatically; `PROOF_VIDEO_DIR` overrides). Raw takes stay in `takes/`, untouched.

## What happens by default

- **Pacing is automatic.** Stretches where the screen does not change (your thinking time between commands) are compressed, so drive at your natural speed instead of sleeping for pacing. The final state of each take is held for 2 s.
- **The video is the recording.** Nothing is drawn over the app. When there are captions or several takes, a thin one-line strip above the app shows the take tag and the current caption (at the top, so a player's control bar never covers it).
- **Viewport** 1280x800, pointer visible when the installed agent-browser supports `--cursor`.

## Options to choose from

| Want | Use |
| --- | --- |
| Just the flow, one recording | `pv start <name>`, no `--take` |
| Bug reproduction alone | one take, last caption names the wrong result |
| Before/after of a fix | `--take before` on the unfixed code, `--take after` on the fix; same actions both times. Takes render in that order with a hard cut |
| Captions | `pv step "..."` right before each action; skip them when the flow is self-explanatory |
| No additions at all | `pv render --plain` |
| A more presented video | `pv render --cards` adds title, take and verdict cards (`--title`, `--subtitle`, `--note` on `pv start` feed them) |
| Faster or slower | `--speed`, `--idle` (seconds kept per still stretch), `--tail` |
| A different size | `pv start --size 1440x900` |

`--verdict "<what the video proves>"` on render is cheap and worth passing: it lands in `report.json` (and on the closing card with `--cards`). Everything else: `pv <command> --help`.

## Suggestions

- Captions read best short and concrete: one action each, present tense, at most about 8 words ("Save the form", "Error: only 1 of 3 items saved"). Outcome captions quote what is on screen.
- Prepare the page before `pv start`: signed in, realistic data, devtools and stray toasts closed.
- For a fix, recording the broken state before changing code is the strongest evidence; if the fix already landed, one take of the fixed behaviour is fine.
- A render warning about a long constant-motion stretch means an animation kept idle detection off; re-render with `--speed 1.5`.
- `pv status` shows the active take; `pv abort` discards a botched one; `pv start <name> --take <same>` re-records a take.

## Before handing it over

Read `sheet.png`: it holds one labelled frame per caption plus each take's end state. Confirm the frames show what the captions and verdict claim; re-record a take when they do not. Then give the user the `final.mp4` path (offer `open <path>`), and mention any warnings from `report.json`. To put it on a PR, `gh pr edit <n> --attach <path>/final.mp4` uploads it and renders it as a player (videos take no alt text); `gh pr create --attach` works the same.

## Other tools

- A polished, scripted terminal demo that should re-render identically (README GIF, docs): `vhs` with a `.tape` file.
- Native desktop apps on macOS: `screencapture -v <file>.mov`; `pv render` does not take external files yet.
