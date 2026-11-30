#!/usr/bin/env node

import { outro } from '@clack/prompts';
import chalk from 'chalk';
import { cli } from 'cleye';

import packageJSON from '../package.json' with { type: 'json' };
import { commit } from './commands/commit';
import { commitlintConfigCommand } from './commands/commitlint';
import { configCommand, getConfig } from './commands/config';
import { hookCommand, isHookCalled } from './commands/githook.js';
import { prepareCommitMessageHook } from './commands/prepare-commit-msg-hook';
import { resolveProxy, setupProxy } from './utils/proxy';
import {
  setupCommand,
  isFirstRun,
  runSetup,
  promptForMissingApiKey
} from './commands/setup';
import { modelsCommand } from './commands/models';
import { checkIsLatestVersion } from './utils/checkIsLatestVersion';
import { runMigrations } from './migrations/_run.js';
import { getRemovedProviderMessage } from './utils/provider';
import { stripOcoFlags } from './utils/stripOcoFlags';

const config = getConfig();
setupProxy(resolveProxy(config.OCO_PROXY));

const rawArgv = process.argv.slice(2);
const extraArgs = stripOcoFlags(rawArgv);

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
    // it, getConfig returns the provider of the shell or repository .env file.
    const removedProviderMessage = getRemovedProviderMessage(
      getConfig({ globalPath: '' }).OCO_AI_PROVIDER
    );
    if (removedProviderMessage) {
      outro(`${chalk.red('✖')} ${removedProviderMessage}`);
      process.exit(1);
    }

    await runMigrations();
    await checkIsLatestVersion();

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

    commit(extraArgs, flags.context, false, flags.fgm, flags.yes);
  },
  rawArgv
);
