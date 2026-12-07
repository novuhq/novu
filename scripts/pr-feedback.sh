#!/usr/bin/env bash
#
# Print the review feedback on a pull request that an agent may act on, as JSON.
#
# This repository is public, so anyone with a GitHub account can comment on a PR.
# Trust comes from who wrote a comment, never from what it says:
#   - people need OWNER, MEMBER or COLLABORATOR on the repository. CONTRIBUTOR is
#     not enough: one merged typo fix earns it.
#   - bots must be a GitHub App account on TRUSTED_BOTS. Every App that can comment
#     is installed by the org, but some relay text written elsewhere (Linear
#     tickets, deploy previews), so only review and CI bots count.
# Text from anyone else never reaches the output. They appear under `skipped`
# (people) or `skippedBots` with a link only, for a person to read.
#
# Resolved threads and minimized comments are left out. Lists stop at 100 items
# (50 comments per thread). `truncated` names any list that was cut.
#
# Usage: scripts/pr-feedback.sh [<number> | <url> | <branch>]
#        Defaults to the current branch's PR. A URL works for any repository.

set -euo pipefail

TRUSTED_ASSOCIATIONS='["OWNER", "MEMBER", "COLLABORATOR"]'
# GraphQL logins (no "[bot]" suffix).
TRUSTED_BOTS='["greptile-apps", "claude", "cursor", "github-advanced-security", "hacktron-app", "github-actions", "testerarmy"]'

# `gh pr view` prints a polling hint on stderr, so show stderr only when it fails.
url=$(gh pr view ${1:+"$1"} --json url --jq .url 2>/dev/null) || exec gh pr view ${1:+"$1"} --json url
# https://github.com/<owner>/<repo>/pull/<number>
IFS=/ read -r _ _ _ owner repo _ number <<<"$url"

read -r -d '' QUERY <<'GRAPHQL' || true
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      number
      url
      comments(first: 100) {
        pageInfo { hasNextPage }
        nodes { author { __typename login } authorAssociation body url isMinimized }
      }
      reviews(first: 100) {
        pageInfo { hasNextPage }
        nodes { author { __typename login } authorAssociation body url state }
      }
      reviewThreads(first: 100) {
        pageInfo { hasNextPage }
        nodes {
          id
          isResolved
          isOutdated
          path
          line
          comments(first: 50) {
            pageInfo { hasNextPage }
            nodes { author { __typename login } authorAssociation body url databaseId isMinimized }
          }
        }
      }
    }
  }
}
GRAPHQL

read -r -d '' FILTER <<JQ || true
${TRUSTED_ASSOCIATIONS} as \$associations
| ${TRUSTED_BOTS} as \$bots
| .data.repository.pullRequest as \$pr
| def trusted:
    .author != null and (
      (.author.__typename == "Bot" and (.author.login | IN(\$bots[])))
      or (.author.__typename == "User" and (.authorAssociation | IN(\$associations[])))
    );
  def visible: (.isMinimized // false) | not;
  def who: {author: (.author.login // "ghost"), association: .authorAssociation};
  def untrusted(\$kind): select(visible and (trusted | not)) | {kind: \$kind, bot: (.author.__typename == "Bot")} + who + {url};
  [\$pr.reviewThreads.nodes[] | select(.isResolved | not)] as \$threads
  | [
      (\$threads[] | .comments.nodes as \$c
        | if (\$c[0] | trusted) then (\$c[1:][] | untrusted("reply")) else (\$c[0] | untrusted("thread")) end),
      (\$pr.comments.nodes[] | untrusted("comment")),
      (\$pr.reviews.nodes[] | select(.body != "") | untrusted("review"))
    ] as \$untrusted
  | {
      pr: {number: \$pr.number, url: \$pr.url},
      threads: [\$threads[] | select(.comments.nodes[0] | trusted) | {
        threadId: .id, path, line, isOutdated,
        comments: [.comments.nodes[] | select(visible and trusted) | who + {commentId: .databaseId, body, url}]
      }],
      comments: [\$pr.comments.nodes[] | select(visible and trusted) | who + {body, url}],
      reviews: [\$pr.reviews.nodes[] | select(.body != "" and trusted) | who + {state, body, url}],
      skipped: [\$untrusted[] | select(.bot | not) | del(.bot)],
      skippedBots: ([\$untrusted[] | select(.bot) | .author] | unique),
      truncated: [
        (if \$pr.comments.pageInfo.hasNextPage then "comments" else empty end),
        (if \$pr.reviews.pageInfo.hasNextPage then "reviews" else empty end),
        (if \$pr.reviewThreads.pageInfo.hasNextPage then "threads" else empty end),
        (\$threads[] | select(.comments.pageInfo.hasNextPage) | "thread \(.id) comments")
      ]
    }
JQ

gh api graphql -f owner="$owner" -f name="$repo" -F number="$number" -f query="$QUERY" --jq "$FILTER"
