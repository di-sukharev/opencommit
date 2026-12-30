import { select, confirm, isCancel } from '@clack/prompts';
import chalk from 'chalk';
import { OpenAI } from 'openai';
import {
  ConfigType,
  DEFAULT_TOKEN_LIMITS,
  getConfig,
  setGlobalConfig,
  getGlobalConfig,
  OCO_AI_PROVIDER_ENUM,
  RECOMMENDED_MODELS
} from './commands/config';
import { isGroqReasoningModel } from './engine/groq';
import { getMainCommitPrompt } from './prompts';
import { getEngine } from './utils/engine';
import { isModelNotFoundError, getSuggestedModels } from './utils/errors';
import { GenerateCommitMessageErrorEnum } from './utils/generateCommitMessageErrors';
import { mergeDiffs } from './utils/mergeDiffs';
import { isReasoningModel } from './utils/reasoningModel';
import {
  AsyncTask,
  runTasksWithConcurrency
} from './utils/runTasksWithConcurrency';
import {
  splitByTokenLimit,
  TOKEN_BOUNDARY_RESERVE,
  tokenCount,
  tokenCountAsync
} from './utils/tokenCount';

const generateCommitMessageChatCompletionPrompt = async (
  diff: string,
  fullGitMojiSpec: boolean,
  context: string,
  config: ConfigType
): Promise<Array<OpenAI.Chat.Completions.ChatCompletionMessageParam>> => {
  const INIT_MESSAGES_PROMPT = await getMainCommitPrompt(
    fullGitMojiSpec,
    context,
    config
  );

  const chatContextAsCompletionRequest = [...INIT_MESSAGES_PROMPT];

  chatContextAsCompletionRequest.push({
    role: 'user',
    content: diff
  });

  return chatContextAsCompletionRequest;
};

async function handleModelNotFoundError(
  provider: string,
  currentModel: string
): Promise<string | null> {
  console.log(chalk.red(`\n✖ Model '${currentModel}' not found\n`));

  const suggestedModels = getSuggestedModels(provider, currentModel);
  const recommended =
    RECOMMENDED_MODELS[provider as keyof typeof RECOMMENDED_MODELS];

  if (suggestedModels.length === 0) {
    console.log(
      chalk.yellow(
        `No alternative models available. Run 'oco setup' to configure a different model.`
      )
    );
    return null;
  }

  const options: Array<{ value: string; label: string }> = [];

  // Add recommended first if available
  if (recommended && suggestedModels.includes(recommended)) {
    options.push({
      value: recommended,
      label: `${recommended} (Recommended)`
    });
  }

  // Add other suggestions
  suggestedModels
    .filter((m) => m !== recommended)
    .forEach((model) => {
      options.push({ value: model, label: model });
    });

  options.push({ value: '__custom__', label: 'Enter custom model...' });

  const selection = await select({
    message: 'Select an alternative model:',
    options
  });

  if (isCancel(selection)) {
    return null;
  }

  let newModel: string;
  if (selection === '__custom__') {
    const { text } = await import('@clack/prompts');
    const customModel = await text({
      message: 'Enter model name:',
      validate: (value) => {
        if (!value || value.trim().length === 0) {
          return 'Model name is required';
        }
        return undefined;
      }
    });

    if (isCancel(customModel)) {
      return null;
    }
    newModel = customModel as string;
  } else {
    newModel = selection as string;
  }

  // Ask if user wants to save as default
  const saveAsDefault = await confirm({
    message: 'Save as default model?'
  });

  if (!isCancel(saveAsDefault) && saveAsDefault) {
    const existingConfig = getGlobalConfig();
    setGlobalConfig({
      ...existingConfig,
      OCO_MODEL: newModel
    } as any);
    console.log(chalk.green('√') + ' Model saved as default\n');
  }

  return newModel;
}

const ADJUSTMENT_FACTOR = 20;
const MAX_CONCURRENT_GENERATIONS = 3;
type CommitMessage = string | null | undefined;

// A message can contain terminal commands, such as escape sequences.
const removeControlCharacters = (message: string): string =>
  message.replace(/[^\P{Cc}\n\t]/gu, '');

/**
 * Generates a commit message for `diff` with an already resolved config.
 * Errors go to the caller. Interactive recovery stays in
 * `generateCommitMessageByDiff`.
 */
export const generateCommitMessageWithConfig = async (
  diff: string,
  config: ConfigType,
  fullGitMojiSpec: boolean = false,
  context: string = ''
): Promise<string> => {
  const INIT_MESSAGES_PROMPT = await getMainCommitPrompt(
    fullGitMojiSpec,
    context,
    config
  );

  const INIT_MESSAGES_PROMPT_LENGTH = INIT_MESSAGES_PROMPT.map(
    (msg) => tokenCount(msg.content as string) + 4
  ).reduce((a, b) => a + b, 0);

  const isGroqReasoning =
    config.OCO_AI_PROVIDER === OCO_AI_PROVIDER_ENUM.GROQ &&
    isGroqReasoningModel(config.OCO_MODEL);
  const isReasoning = isReasoningModel(
    config.OCO_MODEL,
    config.OCO_REASONING ?? (isGroqReasoning || undefined)
  );

  const maxInputTokens =
    config.OCO_TOKENS_MAX_INPUT ??
    DEFAULT_TOKEN_LIMITS.DEFAULT_MAX_TOKENS_INPUT;

  const maxOutputTokens = isReasoning
    ? (config.OCO_REASONING_MAX_TOKENS ??
      DEFAULT_TOKEN_LIMITS.DEFAULT_MAX_REASONING)
    : (config.OCO_TOKENS_MAX_OUTPUT ??
      DEFAULT_TOKEN_LIMITS.DEFAULT_MAX_TOKENS_OUTPUT);

  const MAX_REQUEST_TOKENS =
    maxInputTokens -
    ADJUSTMENT_FACTOR -
    INIT_MESSAGES_PROMPT_LENGTH -
    maxOutputTokens;

  let commitMessage: CommitMessage;

  if ((await tokenCountAsync(diff)) >= MAX_REQUEST_TOKENS) {
    const commitMessageTasks = await getCommitMessageTasksFromFileDiffs(
      diff,
      MAX_REQUEST_TOKENS,
      fullGitMojiSpec,
      context,
      config
    );

    // A chunk without a message adds nothing to the combined message.
    const commitMessages = (
      await runTasksWithConcurrency(
        commitMessageTasks,
        MAX_CONCURRENT_GENERATIONS
      )
    ).filter((message): message is string => Boolean(message));

    // Keep one-line mode intact when a large diff is split into multiple
    // requests by combining the subject from each generated message.
    commitMessage = config.OCO_ONE_LINE_COMMIT
      ? commitMessages
          .map((message) => message.split('\n')[0].trim())
          .join('; ')
      : commitMessages.join('\n\n');
  } else {
    const messages = await generateCommitMessageChatCompletionPrompt(
      diff,
      fullGitMojiSpec,
      context,
      config
    );

    commitMessage = await getEngine(config).generateCommitMessage(messages);
    if (config.OCO_ONE_LINE_COMMIT && !config.OCO_DESCRIPTION) {
      commitMessage = commitMessage?.trimStart().split('\n', 1)[0].trimEnd();
    }
  }

  commitMessage = removeControlCharacters(commitMessage ?? '');
  if (!commitMessage)
    throw new Error(GenerateCommitMessageErrorEnum.emptyMessage);

  return commitMessage;
};

export const generateCommitMessageByDiff = async (
  diff: string,
  fullGitMojiSpec: boolean = false,
  context: string = '',
  canPrompt: boolean = true
): Promise<string> => {
  const config = getConfig();

  try {
    return await generateCommitMessageWithConfig(
      diff,
      config,
      fullGitMojiSpec,
      context
    );
  } catch (error) {
    // Handle model-not-found errors with interactive recovery
    if (canPrompt && isModelNotFoundError(error)) {
      const newModel = await handleModelNotFoundError(
        config.OCO_AI_PROVIDER || 'openai',
        config.OCO_MODEL
      );

      if (newModel) {
        console.log(chalk.cyan(`Retrying with ${newModel}...\n`));
        // The environment has the highest priority in getConfig(), so all
        // code in this run uses the new model. The saved config stays as is.
        process.env.OCO_MODEL = newModel;

        return generateCommitMessageByDiff(diff, fullGitMojiSpec, context);
      }
    }

    throw error;
  }
};

async function getMessageTasksByChangesInFile(
  fileDiff: string,
  maxChangeLength: number,
  fullGitMojiSpec: boolean,
  context: string,
  config: ConfigType
): Promise<Array<AsyncTask<CommitMessage>>> {
  // The file header is the text before the first hunk. A diff without hunks
  // has no header and is split by lines.
  const firstHunkIndex = Math.max(fileDiff.search(/^@@ /m), 0);
  const fileHeader = fileDiff.slice(0, firstHunkIndex);
  const hunks = fileDiff.slice(firstHunkIndex).split(/(?=^@@ )/m);

  // merge multiple hunks into 1 to save tokens
  const mergedChanges = await mergeDiffs(hunks, maxChangeLength);

  const lineDiffsWithHeader = [] as string[];
  for (const change of mergedChanges) {
    const totalChange = fileHeader + change;
    if ((await tokenCountAsync(totalChange)) > maxChangeLength) {
      // If the totalChange is too large, split it into smaller pieces
      const splitChanges = await splitDiff(change, fileHeader, maxChangeLength);
      lineDiffsWithHeader.push(...splitChanges);
    } else {
      lineDiffsWithHeader.push(totalChange);
    }
  }

  return lineDiffsWithHeader.map(
    (lineDiff) => async (): Promise<CommitMessage> => {
      const messages = await generateCommitMessageChatCompletionPrompt(
        lineDiff,
        fullGitMojiSpec,
        context,
        config
      );

      const engine = getEngine(config);
      return engine.generateCommitMessage(messages);
    }
  );
}

const getLinesWithEndings = (content: string): string[] =>
  content.match(/[^\n]*\n|[^\n]+$/g) ?? [];

const isChangedLine = (line: string): boolean => /^[+-]/.test(line);

// Each group has one changed line and the unchanged lines before it. The last
// group also has the unchanged lines after it. A "\\ No newline" marker stays
// with the line that it describes.
const getChangeGroups = (diff: string): string[] => {
  const groups: string[] = [];
  let group = '';
  let hasChange = false;

  for (const line of getLinesWithEndings(diff)) {
    if (hasChange && !line.startsWith('\\')) {
      groups.push(group);
      group = '';
      hasChange = false;
    }

    group += line;
    hasChange ||= isChangedLine(line);
  }

  if (!hasChange && groups.length > 0) group = groups.pop() + group;

  return [...groups, group];
};

const takeLines = async (
  lines: string[],
  maxTokens: number
): Promise<string[]> => {
  let tokens = 0;

  for (const [index, line] of lines.entries()) {
    tokens += await tokenCountAsync(line);
    if (tokens > maxTokens) return lines.slice(0, index);
  }

  return lines;
};

// Splits the changed line of a group. Each part keeps the marker of the line.
// The nearest unchanged lines stay if they leave half of the space or more.
async function splitChangeGroup(
  group: string,
  maxTokens: number
): Promise<string[]> {
  const lines = getLinesWithEndings(group);
  const changeIndex = lines.findIndex(isChangedLine);
  if (changeIndex === -1) return splitByTokenLimit(group, maxTokens);

  const availableTokens = maxTokens - TOKEN_BOUNDARY_RESERVE;
  const maxContextTokens = availableTokens / 4;
  const linesBefore = lines.slice(0, changeIndex).reverse();
  const linesAfter = lines.slice(changeIndex + 1);
  const before = (await takeLines(linesBefore, maxContextTokens))
    .reverse()
    .join('');
  const after = (await takeLines(linesAfter, maxContextTokens)).join('');

  const [, marker, content, lineEnd] = lines[changeIndex].match(
    /^([+-])([^\n]*)(\n?)$/
  )!;
  const contextTokens = await tokenCountAsync(
    before + marker + lineEnd + after
  );
  const maxContentTokens = availableTokens - contextTokens;

  if (maxContentTokens <= 0) {
    throw new Error(GenerateCommitMessageErrorEnum.outputTokensTooHigh);
  }

  // An empty changed line has no content to split.
  const contentParts = content
    ? await splitByTokenLimit(content, maxContentTokens)
    : [content];
  const parts = contentParts.map((part) => marker + part + lineEnd);
  parts[0] = before + parts[0];
  parts[parts.length - 1] += after;

  return parts;
}

async function splitDiff(
  diff: string,
  prefix: string,
  maxChangeLength: number
) {
  if (maxChangeLength <= 0) {
    throw new Error(GenerateCommitMessageErrorEnum.outputTokensTooHigh);
  }

  const prefixTokens = await tokenCountAsync(prefix);
  const maxDiffTokens = maxChangeLength - prefixTokens - TOKEN_BOUNDARY_RESERVE;

  if (maxDiffTokens <= 0) {
    throw new Error(GenerateCommitMessageErrorEnum.outputTokensTooHigh);
  }

  const chunks = await mergeDiffs(getChangeGroups(diff), maxDiffTokens);
  const splitDiffs: string[] = [];

  for (const chunk of chunks) {
    const parts =
      (await tokenCountAsync(chunk)) <= maxDiffTokens
        ? [chunk]
        : await splitChangeGroup(chunk, maxDiffTokens);
    splitDiffs.push(...parts.map((part) => prefix + part));
  }

  return splitDiffs;
}

export const getCommitMessageTasksFromFileDiffs = async (
  diff: string,
  maxDiffLength: number,
  fullGitMojiSpec: boolean,
  context: string,
  config: ConfigType
) => {
  // Split before each file header. Text without a file header stays in its
  // own part, so no part of the diff is lost.
  const diffByFiles = diff.split(/(?=^diff --git )/m);

  // merge multiple files-diffs into 1 prompt to save tokens
  const mergedFilesDiffs = await mergeDiffs(diffByFiles, maxDiffLength);

  const commitMessageTasks: Array<AsyncTask<CommitMessage>> = [];

  for (const fileDiff of mergedFilesDiffs) {
    if ((await tokenCountAsync(fileDiff)) > maxDiffLength) {
      // if file-diff is bigger than gpt context — split fileDiff into lineDiff
      const messageTasks = await getMessageTasksByChangesInFile(
        fileDiff,
        maxDiffLength,
        fullGitMojiSpec,
        context,
        config
      );

      commitMessageTasks.push(...messageTasks);
    } else {
      commitMessageTasks.push(async (): Promise<CommitMessage> => {
        const messages = await generateCommitMessageChatCompletionPrompt(
          fileDiff,
          fullGitMojiSpec,
          context,
          config
        );

        const engine = getEngine(config);
        return engine.generateCommitMessage(messages);
      });
    }
  }

  return commitMessageTasks;
};
