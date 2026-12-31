const OCO_LONG_FLAGS = ['--context', '--yes', '--fgm'];

// Only exact options take the next argument. --message=value is self-contained.
const GIT_VALUE_OPTIONS = new Set([
  '--message',
  '--file',
  '--reuse-message',
  '--reedit-message',
  '--template',
  '--author',
  '--date',
  '--fixup',
  '--squash',
  '--cleanup',
  '--trailer',
  '--pathspec-from-file'
]);

// A group of short flags, such as `-ny`. These options of `git commit` take
// the rest of the group as their value, as in `-nmfix`. `-c` is the context
// flag of OpenCommit, but `-cHEAD` is the git option.
const SHORT_FLAGS =
  /^-(?=[A-Za-z])([A-Za-z]*?)(?:(=.*)|((?:[CFSmtu]|c(?=[A-Za-z])).*))?$/s;

const parseShortFlags = (argument: string) => {
  const match = SHORT_FLAGS.exec(argument);
  if (!match) return undefined;

  const [, flags, value = '', gitOption = ''] = match;
  return {
    flags,
    value,
    gitOption,
    // Without a value in the group, these options take the next argument.
    gitOptionTakesNext: /^[CFmt]$/.test(gitOption)
  };
};

/** Returns the arguments for `git commit`, without the OpenCommit flags. */
export function stripOcoFlags(argv: readonly string[]): string[] {
  const forwardedArgs: string[] = [];
  let hasSeparator = false;

  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    hasSeparator ||= argument === '--';

    const [name] = argument.split('=', 1);
    if (['-c', '-y', ...OCO_LONG_FLAGS].includes(name)) {
      if (argument === '-c' || argument === '--context') index++;
      continue;
    }

    const group = hasSeparator ? undefined : parseShortFlags(argument);
    if (!group) {
      forwardedArgs.push(argument);
      if (
        !hasSeparator &&
        GIT_VALUE_OPTIONS.has(argument) &&
        index + 1 < argv.length
      ) {
        forwardedArgs.push(argv[++index]);
      }
      continue;
    }

    const { flags, value, gitOption, gitOptionTakesNext } = group;
    const gitFlags = flags.replace(/[cy]/g, '');
    const gitValue = /[cy]$/.test(flags) ? '' : value;
    if (gitFlags || gitOption) {
      forwardedArgs.push(`-${gitFlags}${gitValue}${gitOption}`);
    }

    if (flags.endsWith('c') && !value) index++;
    if (gitOptionTakesNext && index + 1 < argv.length) {
      forwardedArgs.push(argv[++index]);
    }
  }

  return forwardedArgs;
}

/**
 * Removes the git options that take a value, and their values. Without
 * this, the CLI parser reads the `y` in `-Skey` as `--yes`.
 */
export function hideGitValues(argv: readonly string[]): string[] {
  const visibleArgs: string[] = [];

  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--') return visibleArgs.concat(argv.slice(index));
    if (GIT_VALUE_OPTIONS.has(argv[index])) {
      index++;
      continue;
    }
    const group = parseShortFlags(argv[index]);

    if (!group?.gitOption) {
      visibleArgs.push(argv[index]);
      if (
        (argv[index] === '--context' ||
          (group?.flags.endsWith('c') && !group.value)) &&
        index + 1 < argv.length
      ) {
        visibleArgs.push(argv[++index]);
      }
      continue;
    }

    if (group.flags) visibleArgs.push(`-${group.flags}`);
    if (group.gitOptionTakesNext) index++;
  }

  return visibleArgs;
}
