import { note } from '@clack/prompts';
import { OpenAI } from 'openai';
import { ConfigType, getConfig } from './commands/config';
import { i18n, I18nLocals } from './i18n';
import { configureCommitlintIntegration } from './modules/commitlint/config';
import { commitlintPrompts } from './modules/commitlint/prompts';
import { ConsistencyPrompt } from './modules/commitlint/types';
import * as utils from './modules/commitlint/utils';
import {
  formatGitMojiCommit,
  getGitMojiPositionInstruction
} from './utils/gitmoji';

export const IDENTITY =
  'You are to act as an author of a commit message in git.';

export const DIFF_LINES_INSTRUCTION =
  'Within each diff hunk, lines that start with + or - are the actual changes; the +++ and --- lines are file headers, not changes. Lines starting with a space are unchanged context. Describe only the changed lines, and use context lines solely to understand them. When a change touches only a few lines, never describe the surrounding unchanged lines as the change.';

const GITMOJI_HELP = `Use GitMoji convention to preface the commit. Here are some help to choose the right emoji (emoji, description): 
🐛, Fix a bug; 
✨, Introduce new features; 
📝, Add or update documentation; 
🚀, Deploy stuff; 
✅, Add, update, or pass tests; 
♻️, Refactor code; 
⬆️, Upgrade dependencies; 
🔧, Add or update configuration files; 
🌐, Internationalization and localization; 
💡, Add or update comments in source code;`;

const FULL_GITMOJI_SPEC = `${GITMOJI_HELP}
🎨, Improve structure / format of the code; 
⚡️, Improve performance; 
🔥, Remove code or files; 
🚑️, Critical hotfix; 
💄, Add or update the UI and style files; 
🎉, Begin a project; 
🔒️, Fix security issues; 
🔐, Add or update secrets; 
🔖, Release / Version tags; 
🚨, Fix compiler / linter warnings; 
🚧, Work in progress; 
💚, Fix CI Build; 
⬇️, Downgrade dependencies; 
📌, Pin dependencies to specific versions; 
👷, Add or update CI build system; 
📈, Add or update analytics or track code; 
➕, Add a dependency; 
➖, Remove a dependency; 
🔨, Add or update development scripts; 
✏️, Fix typos; 
💩, Write bad code that needs to be improved; 
⏪️, Revert changes; 
🔀, Merge branches; 
📦️, Add or update compiled files or packages; 
👽️, Update code due to external API changes; 
🚚, Move or rename resources (e.g.: files, paths, routes); 
📄, Add or update license; 
💥, Introduce breaking changes; 
🍱, Add or update assets; 
♿️, Improve accessibility; 
🍻, Write code drunkenly; 
💬, Add or update text and literals; 
🗃️, Perform database related changes; 
🔊, Add or update logs; 
🔇, Remove logs; 
👥, Add or update contributor(s); 
🚸, Improve user experience / usability; 
🏗️, Make architectural changes; 
📱, Work on responsive design; 
🤡, Mock things; 
🥚, Add or update an easter egg; 
🙈, Add or update a .gitignore file; 
📸, Add or update snapshots; 
⚗️, Perform experiments; 
🔍️, Improve SEO; 
🏷️, Add or update types; 
🌱, Add or update seed files; 
🚩, Add, update, or remove feature flags; 
🥅, Catch errors; 
💫, Add or update animations and transitions; 
🗑️, Deprecate code that needs to be cleaned up; 
🛂, Work on code related to authorization, roles and permissions; 
🩹, Simple fix for a non-critical issue; 
🧐, Data exploration/inspection; 
⚰️, Remove dead code; 
🧪, Add a failing test; 
👔, Add or update business logic; 
🩺, Add or update healthcheck; 
🧱, Infrastructure related changes; 
🧑‍💻, Improve developer experience; 
💸, Add sponsorships or money related infrastructure; 
🧵, Add or update code related to multithreading or concurrency; 
🦺, Add or update code related to validation.`;

const CONVENTIONAL_COMMIT_KEYWORDS =
  'Do not preface the commit with anything, except for the conventional commit keywords: fix, feat, build, chore, ci, docs, style, refactor, perf, test.';

const getCommitConvention = (fullGitMojiSpec: boolean, config: ConfigType) =>
  fullGitMojiSpec
    ? FULL_GITMOJI_SPEC
    : config.OCO_EMOJI
      ? GITMOJI_HELP
      : CONVENTIONAL_COMMIT_KEYWORDS;

const getDescriptionInstruction = (config: ConfigType) =>
  config.OCO_DESCRIPTION
    ? 'Add a short description of WHY the changes are done after the commit message. Don\'t start it with "This commit", just describe the changes.'
    : "Don't add any descriptions to the commit, only commit message.";

const getOneLineCommitInstruction = (config: ConfigType) =>
  config.OCO_ONE_LINE_COMMIT
    ? 'Craft a concise, single sentence, commit message that encapsulates all changes made, with an emphasis on the primary updates. If the modifications share a common theme or scope, mention it succinctly; otherwise, leave the scope out to maintain focus. The goal is to provide a clear and unified overview of the changes in one single message.'
    : '';

const getScopeInstruction = (config: ConfigType) =>
  config.OCO_OMIT_SCOPE
    ? 'Do not include a scope in the commit message format. Use the format: <type>: <subject>'
    : '';

/**
 * Get the context of the user input
 * @param extraArgs - The arguments passed to the command line
 * @example
 *  $ oco -- This is a context used to generate the commit message
 * @returns - The context of the user input
 */
export const userInputCodeContext = (context: string | undefined | null) => {
  const trimmed = (context ?? '').trim();
  if (trimmed === '') {
    return '';
  }
  return `Additional context provided by the user: <context>${trimmed}</context>\nConsider this context when generating the commit message, incorporating relevant information when appropriate.`;
};

const INIT_MAIN_PROMPT = (
  language: string,
  fullGitMojiSpec: boolean,
  context: string,
  config: ConfigType
): OpenAI.Chat.Completions.ChatCompletionMessageParam => {
  const commitConvention = fullGitMojiSpec
    ? 'GitMoji specification'
    : 'Conventional Commit Convention';
  const missionStatement = `${IDENTITY} Your mission is to create clean and comprehensive commit messages as per the ${commitConvention} and explain WHAT were the changes and mainly WHY the changes were done.`;
  const diffInstruction =
    "I'll send you an output of 'git diff --staged' command, and you are to convert it into a commit message.";
  const conventionGuidelines = getCommitConvention(fullGitMojiSpec, config);
  const useGitMoji = fullGitMojiSpec || config.OCO_EMOJI;
  const gitMojiPositionGuideline = useGitMoji
    ? getGitMojiPositionInstruction(
        config.OCO_EMOJI_POSITION_BEFORE_DESCRIPTION
      )
    : '';
  const descriptionGuideline = getDescriptionInstruction(config);
  const oneLineCommitGuideline = getOneLineCommitInstruction(config);
  const scopeInstruction = getScopeInstruction(config);
  const generalGuidelines = `Use the present tense. Lines must not be longer than 74 characters. Use ${language} for the commit message.`;
  const userInputContext = userInputCodeContext(context);

  const content = `${missionStatement}\n${diffInstruction}\n${DIFF_LINES_INSTRUCTION}\n${conventionGuidelines}\n${gitMojiPositionGuideline}\n${descriptionGuideline}\n${oneLineCommitGuideline}\n${scopeInstruction}\n${generalGuidelines}\n${userInputContext}`;

  return { role: 'system', content };
};

export const INIT_DIFF_PROMPT: OpenAI.Chat.Completions.ChatCompletionMessageParam =
  {
    role: 'user',
    content: [
      'diff --git a/src/server.ts b/src/server.ts',
      'index ad4db42..f3b18a9 100644',
      '--- a/src/server.ts',
      '+++ b/src/server.ts',
      '@@ -10,7 +10,7 @@',
      ' initWinstonLogger();',
      ' ',
      ' const app = express();',
      '-const port = 7799;',
      '+const PORT = 7799;',
      ' ',
      ' app.use(express.json());',
      ' ',
      '@@ -34,6 +34,6 @@',
      ' // ROUTES',
      ' app.use(PROTECTED_ROUTER_URL, protectedRouter);',
      ' ',
      '-app.listen(port, () => {',
      '-  console.log(`Server listening on port ${port}`);',
      '+app.listen(process.env.PORT || PORT, () => {',
      '+  console.log(`Server listening on port ${PORT}`);',
      ' });'
    ].join('\n')
  };

const COMMIT_TYPES = {
  fix: '🐛',
  feat: '✨'
} as const;

const generateCommitString = (
  type: keyof typeof COMMIT_TYPES,
  message: string,
  useGitMoji: boolean,
  config: ConfigType
): string => {
  if (!useGitMoji) return message;

  return formatGitMojiCommit({
    beforeDescription: config.OCO_EMOJI_POSITION_BEFORE_DESCRIPTION,
    emoji: COMMIT_TYPES[type],
    message
  });
};

const getConsistencyContent = (
  translation: ConsistencyPrompt,
  useGitMoji: boolean,
  config: ConfigType
) => {
  const fixMessage =
    config.OCO_OMIT_SCOPE && translation.commitFixOmitScope
      ? translation.commitFixOmitScope
      : translation.commitFix;

  const featMessage =
    config.OCO_OMIT_SCOPE && translation.commitFeatOmitScope
      ? translation.commitFeatOmitScope
      : translation.commitFeat;

  const fix = generateCommitString('fix', fixMessage, useGitMoji, config);
  const feat = config.OCO_ONE_LINE_COMMIT
    ? ''
    : generateCommitString('feat', featMessage, useGitMoji, config);

  const description = config.OCO_DESCRIPTION
    ? translation.commitDescription
    : '';

  return [fix, feat, description].filter(Boolean).join('\n');
};

const INIT_CONSISTENCY_PROMPT = (
  translation: ConsistencyPrompt,
  useGitMoji: boolean,
  config: ConfigType
): OpenAI.Chat.Completions.ChatCompletionMessageParam => ({
  role: 'assistant',
  content: getConsistencyContent(translation, useGitMoji, config)
});

export const getMainCommitPrompt = async (
  fullGitMojiSpec: boolean,
  context: string,
  config: ConfigType = getConfig()
): Promise<Array<OpenAI.Chat.Completions.ChatCompletionMessageParam>> => {
  const translation = i18n[(config.OCO_LANGUAGE as I18nLocals) || 'en'];
  // --fgm turns the full spec on for one run, OCO_EMOJI_FULL_SPEC keeps it on
  const useFullGitMojiSpec = fullGitMojiSpec || config.OCO_EMOJI_FULL_SPEC;
  const useGitMoji = useFullGitMojiSpec || config.OCO_EMOJI;

  switch (config.OCO_PROMPT_MODULE) {
    case '@commitlint':
      if (!(await utils.commitlintLLMConfigExists())) {
        note(
          `OCO_PROMPT_MODULE is @commitlint but you haven't generated consistency for this project yet.`
        );
        await configureCommitlintIntegration(config);
      }

      // Replace example prompt with a prompt that's generated by OpenAI for the commitlint config.
      let commitLintConfig = await utils.getCommitlintLLMConfig();

      // Guard against outdated or corrupted config files that are missing the
      // prompts field (e.g. generated by an older version of opencommit).
      if (!Array.isArray(commitLintConfig.prompts)) {
        note('Commitlint LLM config is missing prompts, regenerating...');
        await configureCommitlintIntegration(config, true);
        commitLintConfig = await utils.getCommitlintLLMConfig();
      }

      return [
        commitlintPrompts.INIT_MAIN_PROMPT(
          translation.localLanguage,
          commitLintConfig.prompts,
          useGitMoji,
          context,
          config
        ),
        INIT_DIFF_PROMPT,
        INIT_CONSISTENCY_PROMPT(
          // The file has no example for a language set after it was generated.
          commitLintConfig.consistency[translation.localLanguage] ??
            translation,
          useGitMoji,
          config
        )
      ];

    default:
      return [
        INIT_MAIN_PROMPT(
          translation.localLanguage,
          useFullGitMojiSpec,
          context,
          config
        ),
        INIT_DIFF_PROMPT,
        INIT_CONSISTENCY_PROMPT(translation, useGitMoji, config)
      ];
  }
};
