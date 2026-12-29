// Offers to turn on pnpm's global virtual store for this developer (https://pnpm.io/git-worktrees).
//
// With it on, packages live once in the shared pnpm store and each checkout's node_modules is
// symlinks into it: `pnpm install` in a new git worktree takes ~3s and a few MB instead of ~55s
// and ~5 GB. The setting goes in the user's pnpm config, not the repo, so CI, Docker images and
// deploys keep the per-project store.
//
// Runs from `setup:project` before the install. Skips without a terminal or in CI, because it
// changes pnpm's config for every project on this machine.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';

const ENABLE_COMMAND = 'pnpm config set virtualStoreType global --location=global';

const pnpmVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).packageManager?.split(
  '@'
)[1];

function runPnpm(args) {
  const direct = spawnSync('pnpm', args, { encoding: 'utf8', shell: process.platform === 'win32' });
  if (!direct.error && direct.status === 0) return direct.stdout.trim();

  const viaNpx = spawnSync('npx', ['--yes', `pnpm@${pnpmVersion}`, ...args], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (viaNpx.status !== 0) throw new Error(viaNpx.stderr || `pnpm ${args.join(' ')} failed`);

  return viaNpx.stdout.trim();
}

async function main() {
  const current = runPnpm(['config', 'get', 'virtualStoreType', '--location=global']);
  if (current === 'global') {
    console.log('pnpm global virtual store: already on.');

    return;
  }

  if (process.env.CI || !process.stdin.isTTY) {
    console.log(`pnpm global virtual store: off. To share one store across git worktrees, run: ${ENABLE_COMMAND}`);

    return;
  }

  console.log(
    [
      '',
      'pnpm can keep one shared store and link each checkout to it (https://pnpm.io/git-worktrees).',
      'A `pnpm install` in a new git worktree then takes ~3s and a few MB instead of ~55s and ~5 GB.',
      'This changes your pnpm config for every project on this machine. CI and Docker are not affected.',
      '',
    ].join('\n')
  );

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl+C or Ctrl+D at the prompt counts as "no".
  const answer = await rl
    .question('Turn on the pnpm global virtual store? (Y/n) ')
    .then((text) => text.trim().toLowerCase())
    .catch(() => 'n');
  rl.close();

  if (answer && answer !== 'y' && answer !== 'yes') {
    console.log(`Skipped. To turn it on later, run: ${ENABLE_COMMAND}`);

    return;
  }

  runPnpm(['config', 'set', 'virtualStoreType', 'global', '--location=global']);
  console.log(
    'pnpm global virtual store: on. In other checkouts that already have node_modules, run `pnpm install` once and confirm the rebuild.'
  );
}

main().catch((error) => {
  // Never block project setup on this optional step.
  console.warn(`Could not check the pnpm global virtual store setting: ${error.message}`);
});
