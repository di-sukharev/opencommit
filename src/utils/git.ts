import { execa, ExecaError } from 'execa';
import { readFileSync, existsSync } from 'fs';
import ignore, { Ignore } from 'ignore';
import { join, resolve as pathResolve } from 'path';
import { homedir } from 'os';
import { outro, spinner } from '@clack/prompts';

/**
 * Returns what git printed, or the reason why it failed without output. It
 * leaves out the command line, which can have a message or many paths. For
 * other errors, it returns the error message.
 */
export const getGitErrorOutput = (error: unknown): string => {
  const { all, stderr, command, message } = error as ExecaError;
  return all?.trim() || stderr?.trim() || message.replace(`: ${command}`, '');
};

export const assertGitRepo = async () => {
  try {
    await execa('git', ['rev-parse']);
  } catch (error) {
    throw new Error(getGitErrorOutput(error));
  }
};

// Git quotes special characters in file names, except in output with `-z`.
const splitFields = (output: string): string[] =>
  output.split('\0').filter(Boolean);

// Windows limits a command line to 32,767 characters. The rest is for the
// other arguments and for quotes.
const MAX_PATHS_LENGTH = 24_000;

// Keeps each group of paths in one batch.
const splitIntoBatches = (groups: string[][]): string[][] => {
  const batches: string[][] = [[]];
  let batchLength = 0;

  for (const group of groups) {
    const groupLength = group.join(' ').length + 1;

    if (batchLength > 0 && batchLength + groupLength > MAX_PATHS_LENGTH) {
      batches.push([]);
      batchLength = 0;
    }

    batches[batches.length - 1].push(...group);
    batchLength += groupLength;
  }

  return batches;
};

export const getOpenCommitIgnore = async (): Promise<Ignore> => {
  const gitDir = await getGitDir();
  const ig = ignore();

  const globalIgnorePath = join(homedir(), '.opencommitignore');
  if (existsSync(globalIgnorePath)) {
    try {
      const globalIgnoreContent = readFileSync(globalIgnorePath, 'utf8');
      ig.add(globalIgnoreContent.split('\n'));
    } catch (e) {
      // do nothing
    }
  }

  const localIgnorePath = join(gitDir, '.opencommitignore');
  if (existsSync(localIgnorePath)) {
    try {
      const localIgnoreContent = readFileSync(localIgnorePath, 'utf8');
      ig.add(localIgnoreContent.split('\n'));
    } catch (e) {
      // do nothing
    }
  }

  return ig;
};

export const getGitHooksPath = async (): Promise<string> => {
  const gitDir = await getGitDir();

  const { stdout } = await execa('git', ['rev-parse', '--git-path', 'hooks'], {
    cwd: gitDir
  });

  return pathResolve(gitDir, stdout);
};

export const getStagedFiles = async (): Promise<string[]> => {
  const gitDir = await getGitDir();

  const { stdout: files } = await execa(
    'git',
    [
      'diff',
      '--name-only',
      '--cached',
      '--relative',
      // A renamed file needs both paths, or git shows it as a new file
      '--no-renames',
      '-z'
    ],
    { cwd: gitDir }
  );

  if (!files) return [];

  const filesList = splitFields(files);

  const ig = await getOpenCommitIgnore();
  const allowedFiles = filesList.filter((file) => !ig.ignores(file));

  if (!allowedFiles) return [];

  return allowedFiles.sort();
};

export const getChangedFiles = async (): Promise<string[]> => {
  const gitDir = await getGitDir();

  const { stdout: modified } = await execa(
    'git',
    ['ls-files', '--modified', '-z'],
    { cwd: gitDir }
  );

  const { stdout: others } = await execa(
    'git',
    ['ls-files', '--others', '--exclude-standard', '-z'],
    { cwd: gitDir }
  );

  return [...splitFields(modified), ...splitFields(others)].sort();
};

export const gitAdd = async ({ files }: { files: string[] }) => {
  const gitDir = await getGitDir();

  const gitAddSpinner = spinner();

  gitAddSpinner.start('Adding files to commit');

  try {
    for (const paths of splitIntoBatches(files.map((file) => [file]))) {
      await execa('git', ['add', ...paths], { cwd: gitDir });
    }
  } catch (error) {
    gitAddSpinner.stop('Failed to stage the files');
    throw error;
  }

  gitAddSpinner.stop(`Staged ${files.length} files`);
};

// Lock files contain data, so a source file such as mutex-lock.ts is not one.
// With branch lock files, pnpm adds the branch name to pnpm-lock.yaml.
const LOCK_FILE =
  /(\.lock(b|ed|file)?|[-.]lock\.(hcl|json|toml|txt|ya?ml)|pnpm-lock\.[^/]+\.yaml)$/;

const isFileExcludedFromDiff = (file: string) =>
  LOCK_FILE.test(file) ||
  file.includes('.svg') ||
  file.includes('.png') ||
  file.includes('.jpg') ||
  file.includes('.jpeg') ||
  file.includes('.webp') ||
  file.includes('.gif');

// Git shows a rename only when one command gets both of its paths.
const groupRenamedPaths = async (
  files: string[],
  gitDir: string
): Promise<string[][]> => {
  const { stdout } = await execa(
    'git',
    ['diff', '--cached', '--name-status', '--diff-filter=R', '-z'],
    { cwd: gitDir }
  );

  // Each rename has three fields: the status, the old path and the new path
  const fields = splitFields(stdout);
  const newPaths = new Map<string, string>();
  for (let index = 0; index < fields.length; index += 3) {
    newPaths.set(fields[index + 1], fields[index + 2]);
  }

  const groups = new Map<string, string[]>();
  for (const file of files) {
    const newPath = newPaths.get(file) ?? file;
    groups.set(newPath, [...(groups.get(newPath) ?? []), file]);
  }

  return [...groups.values()];
};

export const getDiff = async ({ files }: { files: string[] }) => {
  const gitDir = await getGitDir();

  const excludedFiles = files.filter(isFileExcludedFromDiff);

  if (excludedFiles.length) {
    outro(
      `Some files are excluded by default from 'git diff'. No commit messages are generated for this files:\n${excludedFiles.join(
        '\n'
      )}`
    );
  }

  const diffableFiles = files.filter((file) => !isFileExcludedFromDiff(file));

  const groups = await groupRenamedPaths(diffableFiles, gitDir);
  const diffs: string[] = [];

  for (const paths of splitIntoBatches(groups)) {
    const { stdout } = await execa(
      'git',
      ['diff', '--staged', '--no-ext-diff', '--no-color', '--', ...paths],
      { cwd: gitDir }
    );
    diffs.push(stdout);
  }

  return diffs.join('\n');
};

export const getCurrentBranch = async (): Promise<string> => {
  const { stdout } = await execa('git', ['branch', '--show-current']);
  return stdout.trim();
};

// Git resolves this setting, because its names and values depend on the
// version of Git.
export const getCommentChar = async (): Promise<string> => {
  const { stdout } = await execa('git', ['stripspace', '--comment-lines'], {
    input: 'x'
  });
  return stdout.slice(0, -' x'.length);
};

export const getGitDir = async (): Promise<string> => {
  const { stdout: gitDir } = await execa('git', [
    'rev-parse',
    '--show-toplevel'
  ]);

  return gitDir;
};
