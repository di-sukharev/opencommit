#!/usr/bin/env node

import { outro } from '@clack/prompts';
import chalk from 'chalk';
import { cli } from 'cleye';

import packageJSON from '../package.json' with { type: 'json' };
import { commit } from './commands/commit';
import { commitlintConfigCommand } from './commands/commitlint';
import {
  configCommand,
  getConfig,
  restrictGlobalConfigAccess
} from './commands/config';
import { hookCommand, isHookCalled } from './commands/githook.js';
import { prepareCommitMessageHook } from './commands/prepare-commit-msg-hook';
import { setupProxy } from './utils/proxy';
import {
  setupCommand,
  isFirstRun,
  runSetup,
  promptForMissingApiKey
} from './commands/setup';
import { modelsCommand } from './commands/models';
import { checkIsLatestVersion } from './utils/checkIsLatestVersion';
import { getGitErrorOutput } from './utils/git';
import {
  getProviderConfigRequirement,
  getProviderError
} from './utils/provider';
import { runMigrations } from './migrations/_run.js';
import { hideGitValues, stripOcoFlags } from './utils/stripOcoFlags';
import { restoreCursorOnExit } from './utils/terminal';

restoreCursorOnExit();
restrictGlobalConfigAccess();
const config = getConfig();
setupProxy(config.OCO_PROXY);

const rawArgv = process.argv.slice(2);
const extraArgs = stripOcoFlags(rawArgv);

const isSetupRequired = () => {
  const { OCO_AI_PROVIDER, OCO_API_KEY } = getConfig();
  const isApiKeyMissing =
    getProviderConfigRequirement(OCO_AI_PROVIDER) === 'apiKey' && !OCO_API_KEY;

  return isApiKeyMissing || isFirstRun();
};

cli(
  {
    version: packageJSON.version,
    name: 'opencommit',
    commands: [
      configCommand,
      hookCommand,
      commitlintConfigCommand,
      setupCommand,
      modelsCommand
    ],
    flags: {
      fgm: {
        type: Boolean,
        description: 'Use full GitMoji specification',
        default: false
      },
      context: {
        type: String,
        alias: 'c',
        description: 'Additional user input context for the commit message',
        default: ''
      },
      yes: {
        type: Boolean,
        alias: 'y',
        description: 'Skip commit confirmation prompt',
        default: false
      }
    },
    ignoreArgv: (type) => type === 'unknown-flag' || type === 'argument',
    help: { description: packageJSON.description }
  },
  async ({ flags }) => {
    if (await isHookCalled()) {
      await prepareCommitMessageHook();
      return;
    }

    // Migrations replace a removed provider only in the global config. Without
    // it, getConfig returns the provider of the shell.
    const providerError = getProviderError(
      getConfig({ globalPath: '' }).OCO_AI_PROVIDER
    );
    if (providerError) {
      outro(`${chalk.red('✖')} ${providerError}`);
      process.exit(1);
    }

    await runMigrations();
    await checkIsLatestVersion();

    // `--yes` never prompts, so it cannot run the setup
    if (flags.yes && isSetupRequired()) {
      outro(
        `${chalk.red('✖')} OpenCommit is not configured. Run \`oco setup\` before \`oco --yes\``
      );
      process.exit(1);
    }

    // Check for first run and trigger setup wizard
    if (isFirstRun()) {
      const setupComplete = await runSetup();
      if (!setupComplete) {
        process.exit(1);
      }
    }

    // Check for missing API key and prompt if needed
    const hasApiKey = await promptForMissingApiKey();
    if (!hasApiKey) {
      process.exit(1);
    }

    try {
      await commit(extraArgs, flags.context, false, flags.fgm, flags.yes);
    } catch (error) {
      outro(`${chalk.red('✖')} ${getGitErrorOutput(error)}`);
      process.exit(1);
    }
  },
  hideGitValues(rawArgv)
);
