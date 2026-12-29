#!/bin/bash

# Configuration
SUBMODULES_SSH_KEY="$SUBMODULES_SSH_KEY"
TARGET_BRANCH="${1:-next}"
SOURCE_SUBMODULE=".source"
TIMEOUT_SECONDS=10  # Timeout after 10 seconds

# Validate inputs
if [ -z "$SUBMODULES_SSH_KEY" ]; then
  echo "Error: SUBMODULES_SSH_KEY variable is required."
  exit 1
fi

# Read-only deploy key on novuhq/packages-enterprise, removed when the script exits.
# GitHub's SSH host keys are pinned (https://api.github.com/meta), so the host isn't trusted on first use.
SSH_DIR=$(mktemp -d)
trap 'rm -rf "$SSH_DIR"' EXIT
printf '%s\n' "$SUBMODULES_SSH_KEY" > "$SSH_DIR/key"
chmod 600 "$SSH_DIR/key"
cat > "$SSH_DIR/known_hosts" <<'HOSTS'
github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl
github.com ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBEmKSENjQEezOmxkZMy7opKgwFB9nkt5YRrYMjNuG5N87uRgg6CLrbo5wAdT/y6v0mKV0U2w0WZ2YB/++Tpockg=
github.com ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABgQCj7ndNxQowgcQnjshcLrqPEiiphnt+VTTvDP6mHBL9j1aNUkY4Ue1gvwnGLVlOhGeYrnZaMgRK6+PKCUXaDbC7qtbW8gIkhL7aGCsOr/C56SJMy/BCZfxd1nWzAOxSDPgVsmerOBYfNqltV9/hWCqBywINIR+5dIg6JTJ72pcEpEjcYgXkE2YEFXV1JHnsKgbLWNlhScqb2UmyRkQyytRLtL+38TGxkxCflmO+5Z8CSSNY7GidjMIZ7Q4zMjA2n1nGrlTDkzwDCsw+wqFPGQA179cnfGWOWRVruj16z6XyvxvjJwbz0wQZ75XK5tKSb7FNyeIEs4TT4jk+S4dhPeAUC5y+bDYirYgM4GC7uEnztnZyaVWQ7B381AK4Qdrwt51ZqExKbQpTUNn+EjqoTwvqNj4kqx5QUCI0ThS/YkOxJCXmPUWZbhjpCg56i+2aB6CmK2JGhn57K5mj0MNdBXA4/WnwH6XoPWJzK5Nyu2zB3nAZp+S5hpQs+p1vN1/wsjk=
HOSTS
export GIT_SSH_COMMAND="ssh -i $SSH_DIR/key -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$SSH_DIR/known_hosts"

echo "
🔍 Starting submodule synchronization check...
"

# Step 1: Fetch the latest commit hash from the private repository's target branch
echo "📡 Fetching latest commit hash from private repository..."
echo "   Branch: $TARGET_BRANCH"
echo ""

PRIVATE_REPO_URL="git@github.com:novuhq/packages-enterprise.git"
PRIVATE_BRANCH_HASH=$(timeout $TIMEOUT_SECONDS git ls-remote "$PRIVATE_REPO_URL" "refs/heads/$TARGET_BRANCH" | awk '{print $1}')

if [ $? -eq 124 ]; then
  echo "❌ Error: Operation timed out after $TIMEOUT_SECONDS seconds."
  echo "   The git ls-remote command took too long to complete."
  echo "   Please check:"
  echo "   - Network connectivity"
  echo "   - GitHub API availability"
  echo "   - VPN or proxy settings if applicable"
  echo ""
  exit 1
fi

if [ -z "$PRIVATE_BRANCH_HASH" ]; then
  echo "❌ Error: Failed to fetch commit hash from private repository."
  echo "   Possible reasons:"
  echo "   - No access to the private repository"
  echo "   - Network connectivity issues"
  echo "   - Invalid repository URL or branch"
  echo "   - Branch '$TARGET_BRANCH' might not exist"
  echo "   Please check your access and ensure the branch exists."
  echo ""
  exit 1
fi
echo "✅ Successfully fetched private repository hash"
echo "   Commit hash: $PRIVATE_BRANCH_HASH"
echo ""

# Step 2: Get the current commit hash from the .source submodule
echo "📂 Checking .source submodule..."
if [ ! -d "$SOURCE_SUBMODULE" ]; then
  echo "❌ Error: .source submodule directory not found!"
  echo "   Please ensure:"
  echo "   1. Submodules are properly initialized (git submodule init)"
  echo "   2. Submodules are updated (git submodule update)"
  echo "   3. You're in the correct directory"
  echo ""
  exit 1
fi

MAIN_BRANCH_HASH=$(cd "$SOURCE_SUBMODULE" && git rev-parse HEAD)
if [ -z "$MAIN_BRANCH_HASH" ]; then
  echo "❌ Error: Failed to get commit hash from .source submodule."
  echo "   Please ensure:"
  echo "   1. The submodule contains a valid git repository"
  echo "   2. You have necessary permissions"
  echo ""
  exit 1
fi
echo "✅ Successfully retrieved submodule hash"
echo "   Commit hash: $MAIN_BRANCH_HASH"
echo ""

# Step 3: Compare the hashes
echo "🔄 Comparing repository states..."
if [ "$MAIN_BRANCH_HASH" != "$PRIVATE_BRANCH_HASH" ]; then
  echo "❌ Synchronization check failed!"
  echo "   The .source submodule is out of sync with the private repository."
  echo ""
  echo "   Current state:"
  echo "   - Private repo hash ($TARGET_BRANCH):  $PRIVATE_BRANCH_HASH"
  echo "   - Submodule hash:            $MAIN_BRANCH_HASH"
  echo ""
  echo "   To fix this:"
  echo "   1. Ensure the private repository's '$TARGET_BRANCH' branch is up to date"
  echo "   2. Ensure the monorepo repository point to the '$TARGET_BRANCH' branch at the private repository"
  echo ""
  exit 1
else
  echo "✅ Success! Everything is in sync."
  echo "   Both repositories are at commit: $MAIN_BRANCH_HASH"
  echo ""
fi
