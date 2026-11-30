import chalk from 'chalk';
import fs from 'fs/promises';

import { intro, outro, spinner } from '@clack/prompts';

import { generateCommitMessageByDiff } from '../generateCommitMessageFromGitDiff';
import {
  getChangedFiles,
  getCommentChar,
  getCurrentBranch,
  getDiff,
  getGitErrorOutput,
  getStagedFiles,
  gitAdd
} from '../utils/git';
import { getProviderConfigRequirement } from '../utils/provider';
import { addTicketReference } from '../utils/ticketReference';
import { getConfig, OCO_AI_PROVIDER_ENUM } from './config';

const [messageFilePath, commitSource] = process.argv.slice(2);

// Comment every line, or an untouched message would commit the other lines
const commentLines = (text: string, commentChar: string): string =>
  text
    .split('\n')
    .map((line) => (line ? `${commentChar} ${line}` : commentChar))
    .join('\n');

const getHelp = (instruction: string, commentChar: string): string =>
  commentLines(
    [
      `---------- [OpenCommit] ---------- ${commentChar}`,
      instruction,
      'To cancel the commit, just close this window without making any changes.'
    ].join('\n'),
    commentChar
  );

export const prepareCommitMessageHook = async (
  isStageAllFlag: Boolean = false
) => {
  try {
    if (!messageFilePath) {
      throw new Error(
        'Commit message file path is missing. This file should be called from the "prepare-commit-msg" git hook'
      );
    }

    if (commitSource) return;

    if (isStageAllFlag) {
      const changedFiles = await getChangedFiles();

      if (changedFiles) await gitAdd({ files: changedFiles });
      else {
        outro('No changes detected, write some code and run `oco` again');
        process.exit(1);
      }
    }

    const staged = await getStagedFiles();

    if (!staged) return;

    intro('opencommit');

    const config = getConfig();
    const provider = config.OCO_AI_PROVIDER || OCO_AI_PROVIDER_ENUM.OPENAI;

    if (
      getProviderConfigRequirement(provider) === 'apiKey' &&
      !config.OCO_API_KEY
    ) {
      outro(
        `No OCO_API_KEY is set. Add it to the repository .env file or configure ${provider} globally with oco config set OCO_AI_PROVIDER=${provider} OCO_API_KEY=<value>.`
      );
      return;
    }

    const spin = spinner();
    spin.start('Generating commit message');

    let commitMessage: string;
    try {
      commitMessage = await generateCommitMessageByDiff(
        await getDiff({ files: staged }),
        false,
        '',
        Boolean(process.stdin.isTTY)
      );
    } catch (error) {
      spin.stop('Done');
      throw error;
    }

    spin.stop('Done');

    if (config.OCO_TICKET_FROM_BRANCH) {
      commitMessage = addTicketReference(
        commitMessage,
        await getCurrentBranch(),
        { oneLine: config.OCO_ONE_LINE_COMMIT }
      );
    }

    const fileContent = await fs.readFile(messageFilePath);
    const commentChar = await getCommentChar();
    const help = getHelp(
      `Remove the ${commentChar} above to use this generated commit message.`,
      commentChar
    );

    const messageWithComment = `${commentLines(commitMessage, commentChar)}\n\n${help}\n\n${fileContent.toString()}`;
    const messageWithoutComment = `${commitMessage}\n\n${fileContent.toString()}`;

    const message = config.OCO_HOOK_AUTO_UNCOMMENT
      ? messageWithoutComment
      : messageWithComment;

    await fs.writeFile(messageFilePath, message);
  } catch (error) {
    try {
      const errorMessage = getGitErrorOutput(error);
      outro(`${chalk.red('✖')} ${errorMessage}`);
      const fileContent = await fs.readFile(messageFilePath);

      const commentChar = await getCommentChar();
      const help = getHelp(
        'Failed to generate the commit message.',
        commentChar
      );
      const message = `\n\n${help}\n\n${commentLines(errorMessage, commentChar)}\n\n${fileContent.toString()}`;

      await fs.writeFile(messageFilePath, message);
    } catch (error) {
      outro(`${chalk.red('✖')} ${error}`);
      process.exit(1);
    }
  }
};
