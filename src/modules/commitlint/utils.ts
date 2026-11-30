import fs from 'fs/promises';
import { join } from 'path';

import { getGitDir } from '../../utils/git';
import { CommitlintLLMConfig } from './types';

export const getCommitlintLLMConfigPath = async (): Promise<string> =>
  join(await getGitDir(), '.opencommit-commitlint');

/**
 * Removes the "\n" only if occurring twice
 */
export const removeDoubleNewlines = (input: string): string => {
  const pattern = /\\n\\n/g;
  if (pattern.test(input)) {
    const newInput = input.replace(pattern, '');
    return removeDoubleNewlines(newInput);
  }

  return input;
};

export const getJSONBlock = (input: string): string => {
  const jsonIndex = input.search('```json');
  if (jsonIndex > -1) {
    input = input.slice(jsonIndex + 8);
    const endJsonIndex = input.search('```');
    input = input.slice(0, endJsonIndex);
  }
  return input;
};

export const commitlintLLMConfigExists = async (): Promise<boolean> => {
  const configPath = await getCommitlintLLMConfigPath();
  let exists;
  try {
    await fs.access(configPath);
    exists = true;
  } catch (e) {
    exists = false;
  }

  return exists;
};

export const writeCommitlintLLMConfig = async (
  commitlintLLMConfig: CommitlintLLMConfig
): Promise<void> => {
  await fs.writeFile(
    await getCommitlintLLMConfigPath(),
    JSON.stringify(commitlintLLMConfig, null, 2)
  );
};

export const getCommitlintLLMConfig =
  async (): Promise<CommitlintLLMConfig> => {
    const content = await fs.readFile(await getCommitlintLLMConfigPath());
    const commitLintLLMConfig = JSON.parse(
      content.toString()
    ) as CommitlintLLMConfig;
    return commitLintLLMConfig;
  };
