import { Command } from 'commander';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const SECRET_KEY = 'secret-key-that-help-must-not-print';

// The real services write to the user's config file and send analytics.
vi.mock('./services', () => ({
  AnalyticService: class {
    track() {}
  },
  ConfigService: class {
    getValue(): string | undefined {
      return undefined;
    }
    setValue() {}
    clearStore() {}
  },
}));

function withSubcommands(command: Command): Command[] {
  return [command, ...command.commands.flatMap(withSubcommands)];
}

function pathOf(command: Command): string {
  return command.parent ? `${pathOf(command.parent)} ${command.name()}` : command.name();
}

/** What `--help` prints, including the text `addHelpText` adds. */
function helpOf(command: Command): string {
  let help = '';
  command.configureOutput({
    writeOut: (text) => {
      help += text;
    },
  });
  command.outputHelp();

  return help;
}

describe('CLI commands with NOVU_SECRET_KEY set', () => {
  let commands: Command[];

  beforeAll(async () => {
    vi.stubEnv('NOVU_SECRET_KEY', SECRET_KEY);
    // `index.ts` parses `process.argv` on import; keep the program it built instead of running a command.
    const parse = vi.spyOn(Command.prototype, 'parse').mockReturnThis();
    await import('./index');
    commands = withSubcommands(parse.mock.contexts[0] as Command);
  }, 60_000);

  afterAll(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('never prints the key in --help', () => {
    const helpByCommand = commands.map((command) => ({ name: pathOf(command), help: helpOf(command) }));

    expect(helpByCommand.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['novu', 'novu sync', 'novu setup env', 'novu translations pull', 'novu step publish'])
    );
    expect(helpByCommand.every(({ help }) => help.includes('Usage:'))).toBe(true);
    expect(helpByCommand.filter(({ help }) => help.includes(SECRET_KEY)).map(({ name }) => name)).toEqual([]);
  });

  it('still uses the key when no flag is passed', () => {
    const withKey = commands.filter((command) => command.opts().secretKey === SECRET_KEY).map(pathOf);

    expect(withKey.sort()).toEqual([
      'novu copilot',
      'novu setup done',
      'novu setup env',
      'novu setup next',
      'novu setup status',
      'novu setup test',
      'novu setup workflow',
      'novu step publish',
      'novu sync',
      'novu translations pull',
      'novu translations push',
    ]);
  });
});
