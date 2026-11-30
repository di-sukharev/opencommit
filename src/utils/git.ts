import { execa, ExecaError } from 'execa';
import { readFileSync, existsSync } from 'fs';
import ignore, { Ignore } from 'ignore';
import { join, resolve as pathResolve } from 'path';
import { homedir } from 'os';
import { outro, spinner } from '@clack/prompts';

/**
 * Returns what git printed, or the reason why it failed without output. It
 * leaves out the command line, which can have a message or many paths.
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

  await execa('git', ['add', ...files], { cwd: gitDir });

  gitAddSpinner.stop(`Staged ${files.length} files`);
};

const isFileExcludedFromDiff = (file: string) =>
  file.includes('.lock') ||
  file.includes('-lock.') ||
  file.includes('.svg') ||
  file.includes('.png') ||
  file.includes('.jpg') ||
  file.includes('.jpeg') ||
  file.includes('.webp') ||
  file.includes('.gif');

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

  const { stdout: diff } = await execa(
    'git',
    ['diff', '--staged', '--no-ext-diff', '--', ...diffableFiles],
    { cwd: gitDir }
  );

  return diff;
};

export const getCurrentBranch = async (): Promise<string> => {
  const { stdout } = await execa('git', ['branch', '--show-current']);
  return stdout.trim();
};

export const getGitDir = async (): Promise<string> => {
  const { stdout: gitDir } = await execa('git', [
    'rev-parse',
    '--show-toplevel'
  ]);

  return gitDir;
};
