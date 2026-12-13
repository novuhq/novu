---
name: novu-pr
description: >-
  How to open and update pull requests in the novu repo (github.com/novuhq/novu).
  Use it every time you open a PR, push to a branch that has a PR, or write or
  change a PR's title or description in novu. Takes priority over other PR
  guidance in that repo. Not for other repositories.
---

# Novu PR

Use these sections instead of the repo's PR template. Write the description, TesterArmy plan included, before you
push or mark the PR ready: TesterArmy reads it when the box applies a push.

Only these five sections, nothing else: no sensitive spots, reviewer notes, follow-ups or design discussions. Keep it
under about 400 words, not counting the diagram. The diff has the details.

- **Title:** must pass the "Lint PR title" check (`.github/workflows/conventional-commit.yml`). It adds
  `fixes NV-XXX` from the branch name, so the branch name must hold the Linear ticket (`nv-1234-...`). If there is
  no ticket, create it first.
- **Enterprise:** when the change touches `enterprise/`, also open a matching PR in `novuhq/packages-enterprise` on a
  branch from `next`, and link the two PR bodies to each other. The Validate Submodule Sync check then fails; that's
  expected, don't fix it.

## What

Describe in a few short sentences what changes, not how the code does it. Make it easy to read and understand.
Write in ASD-STE100 Simplified Technical English.

## Why

Explain why this change was made and why it's beneficial. Try to explain it with an actual user example: before, the
user did this and got this error; now the user does this and gets this, and that's good because...
Or, before the API request took 2s, now it takes 5ms, which makes the user interaction faster and heavy load don't block the worker.

## Visual

Try to add one visual artifact, whichever suits the change best:

- a Mermaid diagram (state, flow, hierarchy, whatever fits best);
- a benchmark chart (`benchmark-chart` skill) if the change is about a difference in size, performance and so on;
- a screenshot if it relates to the product's UI.
- anything else that would be absolutely useful and beneficial in that specific case

## Verification & proof

Always try to verify the change at runtime, on the most faithful reproduction there is: a Novu Box, a one-off
production-like environment. The `verify-in-box` skill explains how to start one from your local changes, and
everything that runs on it.

The output is a before/after artifact: a screenshot if the change is simple, otherwise a video (`proof-video`
skill). What matters is to show how it behaves from the actual user's point of view, so anyone watching sees the
exact problem before and the result after.

Example: a bug where HMAC is enabled but not working. The video first shows the integration, so it's visible that
HMAC is switched on. Then a demo "customer" app with an Inbox, hooked to the box, shows that with HMAC on Novu lets
in any subscriber, not just HMAC-signed ones. Then the same steps after the fix.

Show it where the user sees it:

- **In a UI** (the dashboard, `<box>-app`): record that UI. To play two users, open two windows, for example
  `<box>-app/subscription?subscriberId=alice` and `?subscriberId=bob`.
- **Through a request no UI sends:** send it, then show its effect in the UI, for example the dashboard showing the
  changed data.
- **Only in an API response:** make a one-off page that shows it visually: the steps, the answers before and after
  side by side, the wrong result marked. Record that page.
- **In a CLI:** record the terminal. That's the user's surface.

Never attach a video that only shows a terminal running scripts. If the change has no runtime effect (a refactor,
types, CI), say how it was checked.

- One artifact: a video, or a before/after table or image, not several. List tests one line each, with no commands.
- One-off scripts and pages made for the proof aren't part of the PR.
- Always create the box on Cloudflare (the default). Don't run it in Docker.
- Never show a password, sign-in link or secret key in the description, a screenshot or a video. PR attachments are
  public.

## TesterArmy plan

TesterArmy runs an exploration test on the Novu Box built from this PR. It has:

- a browser, signed in to the box's dashboard with its own account, plus `<box>-app` and Mailpit;
- Slack as a guest user in one channel of the workspace, where the bot app is also present. It can post in that
  channel and talk to the bot. It can't install or authorise apps, finish an OAuth consent screen, or reach other
  channels.

The box's Slack router links every Slack user to a subscriber (`slack-<user id>`) before their first message, so in
Slack TesterArmy is always a known subscriber: it can never be an unknown sender. When the change sits behind a
feature flag, the box has it off; force it on as the `verify-in-box` skill's Feature flags section says, and name
that in the plan.

Check every step against that list: only write steps TesterArmy can actually do. If none of them reaches the
changed code, write "Nothing new to test on this PR's box: <why>." and a few smoke steps beside it.

Write a short, concise and readable plan that lets it verify the changes in this PR the best way possible. For
example, if the in-app workflow node got a new setting, the plan would be roughly:

1. Go to the Workflows page.
2. Create a new workflow.
3. Add the changed node.
4. Modify the setting.
5. Trigger the workflow.
6. Check the Activity Feed that all is good.
