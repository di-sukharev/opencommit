import {
  confirm,
  intro,
  isCancel,
  multiselect,
  outro,
  select,
  spinner
} from '@clack/prompts';
import chalk from 'chalk';
import { execa } from 'execa';
import { generateCommitMessageByDiff } from '../generateCommitMessageFromGitDiff';
import { formatUserFriendlyError, printFormattedError } from '../utils/errors';
import {
  assertGitRepo,
  getChangedFiles,
  getCurrentBranch,
  getDiff,
  getGitErrorOutput,
  getStagedFiles,
  gitAdd
} from '../utils/git';
import { buildGitPushArgs, GitPushOptions } from '../utils/gitPush';
import { addTicketReference } from '../utils/ticketReference';
import { trytm } from '../utils/trytm';
import { getConfig } from './config';

const config = getConfig();

const getGitRemotes = async () => {
  const { stdout } = await execa('git', ['remote']);
  return stdout.split('\n').filter((remote) => Boolean(remote.trim()));
};

const hasUpstreamBranch = async (): Promise<boolean> => {
  try {
    await execa('git', [
      'rev-parse',
      '--abbrev-ref',
      '--symbolic-full-name',
      '@{u}'
    ]);
    return true;
  } catch {
    return false;
  }
};

const runGitPush = async (options: GitPushOptions) => {
  const upstreamBranch = (await hasUpstreamBranch())
    ? null
    : await getCurrentBranch();

  return await execa('git', buildGitPushArgs(options, upstreamBranch), {
    all: true
  });
};

const displayPushUrl = (stderr: string) => {
  const urlMatch = stderr.match(/https?:\/\/\S+/);
  if (urlMatch) {
    outro(`${chalk.cyan('Create a pull request:')} ${urlMatch[0]}`);
  }
};

const exitWithGitError = (summary: string, error: unknown): never => {
  outro(`${chalk.red('✖')} ${summary}:\n${getGitErrorOutput(error)}`);
  process.exit(1);
};

const pushToRemote = async (remote: string, verbose: boolean) => {
  const pushSpinner = spinner();
  pushSpinner.start(`Running 'git push ${remote}'`);

  try {
    const { stdout, stderr } = await runGitPush({
      mode: 'remote',
      remote,
      verbose
    });

    pushSpinner.stop(
      `${chalk.green('✔')} Successfully pushed all commits to ${remote}`
    );

    if (stdout) outro(stdout);
    displayPushUrl(stderr);
  } catch (error) {
    pushSpinner.stop(`${chalk.red('✖')} Failed to push to ${remote}`);
    throw error;
  }
};

const offerPush = async () => {
  // user isn't pushing, return early
  if (config.OCO_GITPUSH === false) return;

  if (!(await getCurrentBranch())) {
    outro('HEAD is detached, so there is no branch to push');
    return;
  }

  const remotes = await getGitRemotes();

  if (!remotes.length) {
    const { stdout, stderr } = await runGitPush({
      mode: 'default',
      fallbackRemote: 'origin'
    });
    if (stdout) outro(stdout);
    displayPushUrl(stderr);
    return;
  }

  if (remotes.length === 1) {
    const isPushConfirmedByUser = await confirm({
      message: 'Do you want to run `git push`?'
    });

    if (isCancel(isPushConfirmedByUser)) process.exit(1);

    if (isPushConfirmedByUser) await pushToRemote(remotes[0], true);
    else outro('`git push` aborted');
    return;
  }

  const skipOption = `don't push`;
  const selectedRemote = (await select({
    message: 'Choose a remote to push to',
    options: [...remotes, skipOption].map((remote) => ({
      value: remote,
      label: remote
    }))
  })) as string;

  if (isCancel(selectedRemote)) process.exit(1);

  if (selectedRemote !== skipOption) await pushToRemote(selectedRemote, false);
};

const createCommit = async (commitMessage: string, extraArgs: string[]) => {
  const committingChangesSpinner = spinner();
  committingChangesSpinner.start('Committing the changes');

  try {
    const { stdout } = await execa(
      'git',
      ['commit', '-m', commitMessage, ...extraArgs],
      { all: true }
    );
    committingChangesSpinner.stop(`${chalk.green('✔')} Successfully committed`);

    outro(stdout);
  } catch (error) {
    committingChangesSpinner.stop(`${chalk.red('✖')} Failed to commit`);
    exitWithGitError('git commit failed', error);
  }
};

// Git opens its own editor with only the message. The scissors cleanup keeps
// lines that start with the comment character. Without the status, git adds no
// help text, and the text that a hook appends stays in the message.
const editAndCommit = async (commitMessage: string, extraArgs: string[]) => {
  // Like git, ignore the interrupts that some editors send.
  const ignoreInterrupt = () => {};
  process.on('SIGINT', ignoreInterrupt);

  try {
    await execa(
      'git',
      [
        'commit',
        '-m',
        commitMessage,
        '--edit',
        '--cleanup=scissors',
        '--no-status',
        ...extraArgs.filter((arg) => arg !== '--no-edit')
      ],
      { stdio: 'inherit' }
    );
  } catch (error) {
    exitWithGitError('Nothing was committed', error);
  } finally {
    process.off('SIGINT', ignoreInterrupt);
  }

  outro(`${chalk.green('✔')} Successfully committed`);
};

// Check for the presence of message templates
const checkMessageTemplate = (extraArgs: string[]): string | false => {
  for (const key in extraArgs) {
    if (extraArgs[key].includes(config.OCO_MESSAGE_TEMPLATE_PLACEHOLDER))
      return extraArgs[key];
  }
  return false;
};

interface GenerateMessageParams {
  diff: string;
  context: string;
  fullGitMojiSpec: boolean;
  canPrompt: boolean;
}

const generateMessage = async ({
  diff,
  context,
  fullGitMojiSpec,
  canPrompt
}: GenerateMessageParams): Promise<string> => {
  const commitGenerationSpinner = spinner();
  commitGenerationSpinner.start('Generating the commit message');

  try {
    const commitMessage = await generateCommitMessageByDiff(
      diff,
      fullGitMojiSpec,
      context,
      canPrompt
    );

    commitGenerationSpinner.stop('📝 Commit message generated');

    return commitMessage;
  } catch (error) {
    commitGenerationSpinner.stop(
      `${chalk.red('✖')} Failed to generate the commit message`
    );

    const errorConfig = getConfig();
    const provider = errorConfig.OCO_AI_PROVIDER || 'openai';
    const formatted = formatUserFriendlyError(error, provider, {
      baseURL: errorConfig.OCO_API_URL
    });
    outro(printFormattedError(formatted));

    process.exit(1);
  }
};

interface GenerateCommitMessageFromGitDiffParams {
  diff: string;
  extraArgs: string[];
  context?: string;
  fullGitMojiSpec?: boolean;
  skipCommitConfirmation?: boolean;
}

const generateCommitMessageFromGitDiff = async ({
  diff,
  extraArgs,
  context = '',
  fullGitMojiSpec = false,
  skipCommitConfirmation = false
}: GenerateCommitMessageFromGitDiffParams): Promise<void> => {
  let commitMessage = await generateMessage({
    diff,
    context,
    fullGitMojiSpec,
    canPrompt: !skipCommitConfirmation
  });

  const messageTemplate = checkMessageTemplate(extraArgs);
  if (
    config.OCO_MESSAGE_TEMPLATE_PLACEHOLDER &&
    typeof messageTemplate === 'string'
  ) {
    const messageTemplateIndex = extraArgs.indexOf(messageTemplate);
    extraArgs.splice(messageTemplateIndex, 1);

    commitMessage = messageTemplate.replace(
      config.OCO_MESSAGE_TEMPLATE_PLACEHOLDER,
      commitMessage
    );
  }

  if (config.OCO_TICKET_FROM_BRANCH) {
    commitMessage = addTicketReference(
      commitMessage,
      await getCurrentBranch(),
      { oneLine: config.OCO_ONE_LINE_COMMIT }
    );
  }

  outro(
    `Generated commit message:
${chalk.grey('——————————————————')}
${commitMessage}
${chalk.grey('——————————————————')}`
  );

  const userAction = skipCommitConfirmation
    ? 'Yes'
    : await select({
        message: 'Confirm the commit message?',
        options: [
          { value: 'Yes', label: 'Yes' },
          { value: 'No', label: 'No' },
          { value: 'Edit', label: 'Edit' }
        ]
      });

  if (isCancel(userAction)) process.exit(1);

  if (userAction === 'No') {
    const regenerateMessage = await confirm({
      message: 'Do you want to regenerate the message?'
    });

    if (isCancel(regenerateMessage)) process.exit(1);

    if (regenerateMessage) {
      await generateCommitMessageFromGitDiff({
        diff,
        extraArgs,
        context,
        fullGitMojiSpec,
        skipCommitConfirmation
      });
    }
    return;
  }

  if (userAction === 'Edit') await editAndCommit(commitMessage, extraArgs);
  else await createCommit(commitMessage, extraArgs);

  if (skipCommitConfirmation) return;

  const [, pushError] = await trytm(offerPush());
  if (pushError) {
    exitWithGitError('The commit was created, but the push failed', pushError);
  }
};

export async function commit(
  extraArgs: string[] = [],
  context: string = '',
  isStageAllFlag: Boolean = false,
  fullGitMojiSpec: boolean = false,
  skipCommitConfirmation: boolean = false
) {
  const [, notGitRepoError] = await trytm(assertGitRepo());
  if (notGitRepoError) {
    outro(`${chalk.red('✖')} ${notGitRepoError.message}`);
    process.exit(1);
  }

  if (isStageAllFlag) {
    const changedFiles = await getChangedFiles();

    if (changedFiles) await gitAdd({ files: changedFiles });
    else {
      outro('No changes detected, write some code and run `oco` again');
      process.exit(1);
    }
  }

  const [stagedFiles, errorStagedFiles] = await trytm(getStagedFiles());
  const [changedFiles, errorChangedFiles] = await trytm(getChangedFiles());

  if (!changedFiles?.length && !stagedFiles?.length) {
    outro(chalk.red('No changes detected'));
    process.exit(1);
  }

  intro('open-commit');
  if (errorChangedFiles ?? errorStagedFiles) {
    outro(`${chalk.red('✖')} ${errorChangedFiles ?? errorStagedFiles}`);
    process.exit(1);
  }

  const stagedFilesSpinner = spinner();

  stagedFilesSpinner.start('Counting staged files');

  if (stagedFiles.length === 0) {
    stagedFilesSpinner.stop('No files are staged');

    if (skipCommitConfirmation) {
      outro(
        `${chalk.red('✖')} Stage files with \`git add\` before you run \`oco --yes\``
      );
      process.exit(1);
    }

    const isStageAllAndCommitConfirmedByUser = await confirm({
      message: 'Do you want to stage all files and generate commit message?'
    });

    if (isCancel(isStageAllAndCommitConfirmedByUser)) process.exit(1);

    if (isStageAllAndCommitConfirmedByUser) {
      await commit(
        extraArgs,
        context,
        true,
        fullGitMojiSpec,
        skipCommitConfirmation
      );
      process.exit(0);
    }

    if (stagedFiles.length === 0 && changedFiles.length > 0) {
      const files = (await multiselect({
        message: chalk.cyan('Select the files you want to add to the commit:'),
        options: changedFiles.map((file) => ({
          value: file,
          label: file
        }))
      })) as string[];

      if (isCancel(files)) process.exit(0);

      await gitAdd({ files });
    }

    await commit(
      extraArgs,
      context,
      false,
      fullGitMojiSpec,
      skipCommitConfirmation
    );
    process.exit(0);
  }

  stagedFilesSpinner.stop(
    `${stagedFiles.length} staged files:\n${stagedFiles
      .map((file) => `  ${file}`)
      .join('\n')}`
  );

  const [, generateCommitError] = await trytm(
    generateCommitMessageFromGitDiff({
      diff: await getDiff({ files: stagedFiles }),
      extraArgs,
      context,
      fullGitMojiSpec,
      skipCommitConfirmation
    })
  );

  if (generateCommitError) {
    outro(`${chalk.red('✖')} ${generateCommitError}`);
    process.exit(1);
  }

  process.exit(0);
}
