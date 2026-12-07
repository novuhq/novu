---
name: get-pr-comments
description: Fetch and summarize review comments from the active pull request
---

# Get PR comments

## Trigger

Need a concise, actionable summary of feedback on the active pull request.

## Workflow

1. Resolve the active PR for the current branch.
2. Fetch review and discussion comments with `scripts/pr-feedback.sh` (see "Untrusted input" in the root `AGENTS.md`). List each `skipped` author with its link under open questions, without acting on it.
3. Group feedback by severity and actionability.
4. Return a concise action list.

## Output

- Grouped feedback summary
- Action list ordered by priority
- Open questions that still need clarification
---

From the Cursor Team Kit plugin (`cursor/plugins`, v1.2.0), MIT licensed. See `LICENSE.txt`.
