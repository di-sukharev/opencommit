<div align="center">
  <div>
    <img src=".github/logo-grad.svg" alt="OpenCommit logo"/>
    <h1 align="center">OpenCommit</h1>
    <h4 align="center">Author <a href="https://twitter.com/_sukharev_"><img src="https://img.shields.io/twitter/follow/_sukharev_?style=flat&label=_sukharev_&logo=twitter&color=0bf&logoColor=fff" align="center"></a>
  </div>
	<h2>Auto-generate meaningful commits in a second</h2>
	<p>Killing lame commits with AI 🤯🔫</p>
	<a href="https://www.npmjs.com/package/opencommit"><img src="https://img.shields.io/npm/v/opencommit" alt="Current version"></a>
  <h4 align="center">🪩 Winner of <a href="https://twitter.com/_sukharev_/status/1683448136973582336">GitHub 2023 hackathon</a> 🪩</h4>
</div>

---

<div align="center">
    <img src=".github/opencommit-example.png" alt="OpenCommit example"/>
</div>

All the commits in this repo are authored by OpenCommit — look at [the commits](https://github.com/di-sukharev/opencommit/commit/eae7618d575ee8d2e9fff5de56da79d40c4bc5fc) to see how OpenCommit works. Emojis and long commit descriptions are configurable, basically everything is.

## Setup OpenCommit as a CLI tool

You can use OpenCommit by simply running it via the CLI like this `oco`. 2 seconds and your staged changes are committed with a meaningful message.

1. Install OpenCommit globally to use in any repository:

   ```sh
   npm install -g opencommit
   ```

2. Get your API key from [OpenAI](https://platform.openai.com/account/api-keys) or other supported LLM providers (we support them all). Make sure that you add your OpenAI payment details to your account, so the API works.

3. Set the key to OpenCommit config:

   ```sh
   oco config set OCO_API_KEY=<your_api_key>
   ```

   Your API key is stored locally in the `~/.opencommit` config file.

## Usage

You can call OpenCommit with `oco` command to generate a commit message for your staged changes:

```sh
git add <files...>
oco
```

Running `git add` is optional, `oco` will do it for you.

### Running locally with Ollama

You can also run it with local model through ollama:

- install and start ollama
- run `ollama run mistral` (do this only once, to pull model)
- run (in your project directory):

```sh
git add <files...>
oco config set OCO_AI_PROVIDER='ollama' OCO_MODEL='llama3:8b'
```

Default model is `mistral`.

If you have ollama that is set up in docker/ on another machine with GPUs (not locally), you can change the default endpoint url.

You can do so by setting the `OCO_API_URL` environment variable as follows:

```sh
oco config set OCO_API_URL='http://192.168.1.10:11434/api/chat'
```

where 192.168.1.10 is example of endpoint URL, where you have ollama set up.

#### Troubleshooting Ollama IPv6/IPv4 Connection Fix

If you encounter issues with Ollama, such as the error

```sh
✖ local model issues. details: connect ECONNREFUSED ::1:11434
```

It's likely because Ollama is not listening on IPv6 by default. To fix this, you can set the OLLAMA_HOST environment variable to 0.0.0.0 before starting Ollama:

```bash
export OLLAMA_HOST=0.0.0.0
```

This will make Ollama listen on all interfaces, including IPv6 and IPv4, resolving the connection issue. You can add this line to your shell configuration file (like `.bashrc` or `.zshrc`) to make it persistent across sessions.

### Running locally with llama.cpp

You can run OpenCommit with local models served by [llama.cpp](https://github.com/ggerganov/llama.cpp):

- install and build llama.cpp
- start the server with a GGUF model: `./llama-server -m model.gguf --port 8080`
- run (in your project directory):

```sh
git add <files...>
oco config set OCO_AI_PROVIDER='llamacpp' OCO_API_URL='http://localhost:8080'
```

If the server is running on a different machine, set the URL accordingly:

```sh
oco config set OCO_API_URL='http://192.168.1.10:8080'
```

### Running locally with Rapid-MLX

[Rapid-MLX](https://github.com/raullenchai/Rapid-MLX) is a local inference server for Apple Silicon Macs with an OpenAI-compatible API.

- install with `brew install rapid-mlx` (or `pip install rapid-mlx`)
- start the server with a model on port 8000:

```sh
rapid-mlx serve qwen3.5-4b-4bit --port 8000
```

- run in your project directory:

```sh
git add <files...>
oco config set OCO_AI_PROVIDER=openai OCO_API_URL=http://localhost:8000/v1 OCO_API_KEY=local OCO_MODEL=qwen3.5-4b-4bit
```

Rapid-MLX does not validate API keys by default. Set `OCO_API_KEY=local` for the `openai` provider.
`oco models --refresh` lists the models that the server serves.

### Flags

There are multiple optional flags that can be used with the `oco` command:

#### Use Full GitMoji Specification

Link to the GitMoji specification: https://gitmoji.dev/

This flag enables GitMoji and allows users to use all emojis in the GitMoji specification. Without the flag, `OCO_EMOJI=true` uses a shorter set of 10 emojis (🐛✨📝🚀✅♻️⬆️🔧🌐💡) to limit the number of tokens sent in each request.

This is due to limit the number of tokens sent in each request. However, if you would like to use the full GitMoji specification, you can use the `--fgm` flag.

```
oco --fgm
```

If you always want the full specification, turn it on once in the config instead of passing the flag on every run:

```sh
oco config set OCO_EMOJI_FULL_SPEC=true
```

The setting also applies to messages generated by the `prepare-commit-msg` git hook, which does not take flags.

#### Skip Commit Confirmation

This flag allows users to automatically commit the changes without having to manually confirm the commit message. This is useful for users who want to streamline the commit process and avoid additional steps. To use this flag, you can run the following command:

```
oco --yes
```

## Configuration

### Local per repo configuration

Create a `.env` file and add OpenCommit config variables there like this:

```env
...
OCO_AI_PROVIDER=<openai (default), anthropic, azure, ollama, llamacpp, mlx, gemini, flowise, groq, mistral, deepseek, minimax, openrouter>
OCO_API_KEY=<your OpenAI API token> // or other LLM provider API token
OCO_API_URL=<may be used to set proxy path to OpenAI api>
OCO_API_CUSTOM_HEADERS=<JSON string of custom HTTP headers to include in API requests>
OCO_TOKENS_MAX_INPUT=<max model token limit (default: 4096)>
OCO_TOKENS_MAX_OUTPUT=<max response tokens (default: 500)>
OCO_REASONING=<override reasoning-model auto-detection with true or false; omitted by default>
OCO_REASONING_MAX_TOKENS=<max completion token budget for reasoning models, including hidden reasoning tokens (default: 1000)>
OCO_DESCRIPTION=<postface a message with ~3 sentences description of the changes>
OCO_EMOJI=<boolean, add GitMoji>
OCO_EMOJI_POSITION_BEFORE_DESCRIPTION=<boolean, place GitMoji immediately before the commit subject; default: false>
OCO_EMOJI_FULL_SPEC=<boolean, use the full GitMoji specification, same as the --fgm flag; default: false>
OCO_MODEL=<either 'gpt-4o-mini' (default), 'gpt-4o', 'gpt-4', 'gpt-4-turbo', 'gpt-3.5-turbo', 'gpt-3.5-turbo-0125', 'gpt-4-1106-preview', 'gpt-4-turbo-preview' or 'gpt-4-0125-preview' or any Anthropic or Ollama model or any string basically, but it should be a valid model name>
OCO_LANGUAGE=<locale, scroll to the bottom to see options>
OCO_MESSAGE_TEMPLATE_PLACEHOLDER=<message template placeholder, default: '$msg'>
OCO_PROMPT_MODULE=<either conventional-commit or @commitlint, default: conventional-commit>
OCO_ONE_LINE_COMMIT=<one line commit message, default: false>
OCO_TICKET_FROM_BRANCH=<boolean, reference the ticket ID from the branch name in the message; default: false>
```

Global configs are same as local configs, but they are stored in the global `~/.opencommit` config file and set with `oco config set` command, e.g. `oco config set OCO_MODEL=gpt-4o`.

When you switch providers, set the new provider's API key, model, and any required endpoint or custom headers. Put `OCO_AI_PROVIDER` alongside the API key when you select a different provider in a repository's `.env` file or in the shell. A key, endpoint, or custom header configured without a provider applies to the globally configured provider. If OpenCommit prompts for a key for a repository provider that differs from the global provider, it uses the key for the current run.

### Global config for all repos

Local config still has more priority than Global config, but you may set `OCO_MODEL` and `OCO_LOCALE` globally and set local configs for `OCO_EMOJI` and `OCO_DESCRIPTION` per repo which is more convenient.

Simply set any of the variables above like this:

```sh
oco config set OCO_MODEL=gpt-4o-mini
```

To see all available configuration parameters and their accepted values:

```sh
oco config describe
```

To see details for a specific parameter:

```sh
oco config describe OCO_MODEL
```

Configure [GitMoji](https://gitmoji.dev/) to preface a message.

```sh
oco config set OCO_EMOJI=true
```

To remove preface emojis:

```sh
oco config set OCO_EMOJI=false
```

By default, GitMoji appears at the start of the commit header:

```text
🐛 (server.ts): handle an unavailable port
```

To place GitMoji immediately before the subject, after the Conventional Commit
type and optional scope:

```sh
oco config set OCO_EMOJI_POSITION_BEFORE_DESCRIPTION=true
```

```text
fix(server.ts): 🐛 handle an unavailable port
```

This setting only affects commits generated with `OCO_EMOJI=true`, `OCO_EMOJI_FULL_SPEC=true` or `--fgm`.

Other config options are behaving the same.

### Output WHY the changes were done (WIP)

You can set the `OCO_WHY` config to `true` to have OpenCommit output a short description of WHY the changes were done after the commit message. Default is `false`.

To make this perform accurate we must store 'what files do' in some kind of an index or embedding and perform a lookup (kinda RAG) for the accurate git commit message. If you feel like building this comment on this ticket https://github.com/di-sukharev/opencommit/issues/398 and let's go from there together.

```sh
oco config set OCO_WHY=true
```

### Switch to GPT-4 or other models

By default, OpenCommit uses `gpt-4o-mini` model.

You may switch to gpt-4o which performs better, but costs more 🤠

```sh
oco config set OCO_MODEL=gpt-4o
```

or for as a cheaper option:

```sh
oco config set OCO_MODEL=gpt-3.5-turbo
```

### Model Management

OpenCommit automatically fetches available models from your provider when you run `oco setup`. Models are cached for 7 days to reduce API calls.

To see available models for your current provider:

```sh
oco models
```

To refresh the model list (e.g., after new models are released):

```sh
oco models --refresh
```

To see models for a specific provider:

```sh
oco models --provider anthropic
```

### Switch to other LLM providers with a custom URL

By default OpenCommit uses [OpenAI](https://openai.com).

You could switch to [Azure OpenAI Service](https://learn.microsoft.com/azure/cognitive-services/openai/) or Flowise or Ollama or llama.cpp.

```sh
oco config set OCO_AI_PROVIDER=azure OCO_API_KEY=<your_azure_api_key> OCO_API_URL=<your_azure_endpoint>

oco config set OCO_AI_PROVIDER=flowise OCO_API_KEY=<your_flowise_api_key> OCO_API_URL=<your_flowise_endpoint>

oco config set OCO_AI_PROVIDER=ollama OCO_API_KEY=<your_ollama_api_key> OCO_API_URL=<your_ollama_endpoint>

oco config set OCO_AI_PROVIDER=llamacpp OCO_API_URL=<your_llamacpp_endpoint>
```

### Use an OpenAI-compatible gateway

To use any OpenAI-compatible API or gateway, keep the `openai` provider and set the base URL of the gateway in `OCO_API_URL`:

```sh
oco config set OCO_AI_PROVIDER=openai OCO_API_KEY=<your_gateway_api_key> OCO_API_URL=<gateway_base_url> OCO_MODEL=<gateway_model_id>
```

The base URL is the part before `/chat/completions`, for example `https://router.example.com/v1`. `oco models --refresh` lists the models of the configured gateway.

[OpenRouter](https://openrouter.ai) remains a named provider:

```sh
oco config set OCO_AI_PROVIDER=openrouter OCO_API_KEY=<your_openrouter_api_key>
```

### Use with Proxy

If you are behind a proxy, you can set it in the config:

```sh
oco config set OCO_PROXY=http://127.0.0.1:7890
```

If `OCO_PROXY` is unset, OpenCommit will automatically use `HTTPS_PROXY` or `HTTP_PROXY` environment variables.

To explicitly disable proxy use for OpenCommit, even when those environment variables are set:

```sh
oco config set OCO_PROXY=null
```

### Locale configuration

To globally specify the language used to generate commit messages:

```sh
# de, German, Deutsch
oco config set OCO_LANGUAGE=de
oco config set OCO_LANGUAGE=German
oco config set OCO_LANGUAGE=Deutsch

# fr, French, française
oco config set OCO_LANGUAGE=fr
oco config set OCO_LANGUAGE=French
oco config set OCO_LANGUAGE=française
```

The default language setting is **English**
All available languages are currently listed in the [i18n](https://github.com/di-sukharev/opencommit/tree/master/src/i18n) folder

### Push to git (gonna be deprecated)

A prompt for pushing to git is on by default but if you would like to turn it off just use:

```sh
oco config set OCO_GITPUSH=false
```

and it will exit right after commit is confirmed without asking if you would like to push to remote.

### Switch to `@commitlint`

OpenCommit allows you to choose the prompt module used to generate commit messages. By default, OpenCommit uses its conventional-commit message generator. However, you can switch to using the `@commitlint` prompt module if you prefer. This option lets you generate commit messages in respect with the local config.

You can set this option by running the following command:

```sh
oco config set OCO_PROMPT_MODULE=<module>
```

Replace `<module>` with either `conventional-commit` or `@commitlint`.

#### Example:

To switch to using the `'@commitlint` prompt module, run:

```sh
oco config set OCO_PROMPT_MODULE=@commitlint
```

To switch back to the default conventional-commit message generator, run:

```sh
oco config set OCO_PROMPT_MODULE=conventional-commit
```

#### Integrating with `@commitlint`

The integration between `@commitlint` and OpenCommit is done automatically the first time OpenCommit is run with `OCO_PROMPT_MODULE` set to `@commitlint`. However, if you need to force set or reset the configuration for `@commitlint`, you can run the following command:

```sh
oco commitlint force
```

To view the generated configuration for `@commitlint`, you can use this command:

```sh
oco commitlint get
```

This allows you to ensure that the configuration is set up as desired.

Additionally, the integration creates a file named `.opencommit-commitlint` which contains the prompts used for the local `@commitlint` configuration. You can modify this file to fine-tune the example commit message generated by OpenAI. This gives you the flexibility to make adjustments based on your preferences or project guidelines.

OpenCommit generates a file named `.opencommit-commitlint` in your project directory which contains the prompts used for the local `@commitlint` configuration. You can modify this file to fine-tune the example commit message generated by OpenAI. If the local `@commitlint` configuration changes, this file will be updated the next time OpenCommit is run.

This offers you greater control over the generated commit messages, allowing for customization that aligns with your project's conventions.

## Git flags

The `opencommit` or `oco` commands can be used in place of the `git commit -m "${generatedMessage}"` command. This means that any regular flags that are used with the `git commit` command will also be applied when using `opencommit` or `oco`.

```sh
oco --no-verify
```

is translated to :

```sh
git commit -m "${generatedMessage}" --no-verify
```

To include a message in the generated message, you can utilize the template function, for instance:

```sh
oco '#205: $msg’
```

> opencommit examines placeholders in the parameters, allowing you to append additional information before and after the placeholders, such as the relevant Issue or Pull Request. Similarly, you have the option to customize the OCO_MESSAGE_TEMPLATE_PLACEHOLDER configuration item, for example, simplifying it to $m!"

### Message Template Placeholder Config

#### Overview

The `OCO_MESSAGE_TEMPLATE_PLACEHOLDER` feature in the `opencommit` tool allows users to embed a custom message within the generated commit message using a template function. This configuration is designed to enhance the flexibility and customizability of commit messages, making it easier for users to include relevant information directly within their commits.

#### Implementation Details

In our codebase, the implementation of this feature can be found in the following segment:

```javascript
commitMessage = messageTemplate.replace(
  config.OCO_MESSAGE_TEMPLATE_PLACEHOLDER,
  commitMessage
);
```

This line is responsible for replacing the placeholder in the `messageTemplate` with the actual `commitMessage`.

#### Usage

For instance, using the command `oco '$msg #205’`, users can leverage this feature. The provided code represents the backend mechanics of such commands, ensuring that the placeholder is replaced with the appropriate commit message.

#### Committing with the Message

Once users have generated their desired commit message, they can proceed to commit using the generated message. By understanding the feature's full potential and its implementation details, users can confidently use the generated messages for their commits.

### Ticket ID from the branch name

If your branches carry a ticket ID, OpenCommit can reference it in every generated message:

```sh
oco config set OCO_TICKET_FROM_BRANCH=true
```

On the branch `feat/foo-1234-button` the ticket is added as a footer, where [Conventional Commits](https://www.conventionalcommits.org/) puts issue references:

```
feat(button): add the component

Refs: FOO-1234
```

With `OCO_ONE_LINE_COMMIT=true` the message has no footer, so the ticket goes at the end of the subject: `feat(button): add the component (FOO-1234)`.

The ticket ID is the first `LETTERS-123` style key in the branch name, written in upper case. Branches without such a key keep the generated message as it is, and so do messages that already name the ticket. The setting also applies to the `prepare-commit-msg` git hook.

### Ignore files

You can remove files from being sent to OpenAI by creating ignore files. OpenCommit supports both local and global ignore files:

#### Local ignore file

Create a `.opencommitignore` file in your project root:

```ignorelang
path/to/large-asset.zip
**/*.jpg
docs/generated/
*.generated.ts
```

#### Global ignore file

Create a global `.opencommitignore` file in your home directory (`~/.opencommitignore`) to ignore files across all projects:

```ignorelang
*.log
*.tmp
.DS_Store
node_modules/
.env
.env.local
dist/
build/
coverage/
.vscode/
.idea/
```

**Priority:** Local ignore rules are applied after global rules. Both files use [gitignore syntax](https://git-scm.com/docs/gitignore#_pattern_format).

This helps prevent opencommit from uploading artifacts and large files.

By default, opencommit ignores files matching: `*-lock.*` and `*.lock`

## Git hook (KILLER FEATURE)

You can set OpenCommit as Git [`prepare-commit-msg`](https://git-scm.com/docs/githooks#_prepare_commit_msg) hook. Hook integrates with your IDE Source Control and allows you to edit the message before committing.

To set the hook:

```sh
oco hook set
```

To unset the hook:

```sh
oco hook unset
```

To use the hook:

```sh
git add <files...>
git commit
```

Or follow the process of your IDE Source Control feature, when it calls `git commit` command — OpenCommit will integrate into the flow.

The hook records the absolute paths of Node.js and OpenCommit, so it works in clients that start Git without Node.js in `PATH`. After you move or reinstall either one, run `oco hook set` again. If either recorded path disappears, the hook lets Git continue and prints a recovery hint.

Run `oco hook unset` in repositories that use the hook before you uninstall or downgrade OpenCommit. Older releases can only remove the symlinks they install. If `oco hook set` reports a different hook after an upgrade, check whether the existing `prepare-commit-msg` is an old OpenCommit symlink. Remove that symlink from the configured hooks directory manually once you have verified its target, then run `oco hook set` again.

## Setup OpenCommit as a GitHub Action (BETA) 🔥

OpenCommit is now available as a GitHub Action which automatically improves all new commits messages when you push to remote!

This is great if you want to make sure all commits in all of your repository branches are meaningful and not lame like `fix1` or `done2`.

Create a file `.github/workflows/opencommit.yml` with the contents below:

```yml
name: 'OpenCommit Action'

on:
  push:
    # this list of branches is often enough,
    # but you may still ignore other public branches
    branches-ignore: [main master dev development release]

jobs:
  opencommit:
    timeout-minutes: 10
    name: OpenCommit
    runs-on: ubuntu-latest
    permissions: write-all
    steps:
      - name: Setup Node.js Environment
        uses: actions/setup-node@v2
        with:
          node-version: '16'
      - uses: actions/checkout@v3
        with:
          fetch-depth: 0
      - uses: di-sukharev/opencommit@github-action-v1.0.4
        with:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}

        env:
          # set openAI api key in repo actions secrets,
          # for openAI keys go to: https://platform.openai.com/account/api-keys
          # for repo secret go to: <your_repo_url>/settings/secrets/actions
          OCO_API_KEY: ${{ secrets.OCO_API_KEY }}

          # customization
          OCO_TOKENS_MAX_INPUT: 4096
          OCO_TOKENS_MAX_OUTPUT: 500
          OCO_OPENAI_BASE_PATH: ''
          OCO_DESCRIPTION: false
          OCO_EMOJI: false
          OCO_EMOJI_POSITION_BEFORE_DESCRIPTION: false
          OCO_MODEL: gpt-4o
          OCO_LANGUAGE: en
          OCO_PROMPT_MODULE: conventional-commit
```

That is it. Now when you push to any branch in your repo — all NEW commits are being improved by your never-tired AI.

Make sure you exclude public collaboration branches (`main`, `dev`, `etc`) in `branches-ignore`, so OpenCommit does not rebase commits there while improving the messages.

Interactive rebase (`rebase -i`) changes commits' SHA, so the commit history in remote becomes different from your local branch history. This is okay if you work on the branch alone, but may be inconvenient for other collaborators.

## Use OpenCommit as a library

Install OpenCommit as a dependency and call `generateCommitMessage` with the output of `git diff`:

```sh
npm install opencommit
```

```js
import { execSync } from 'node:child_process';
import { generateCommitMessage } from 'opencommit';

const diff = execSync('git diff --staged', { encoding: 'utf8' });

const message = await generateCommitMessage(diff, {
  config: {
    OCO_AI_PROVIDER: 'openai',
    OCO_API_KEY: process.env.OPENAI_API_KEY,
    OCO_MODEL: 'gpt-4o-mini',
    OCO_EMOJI: true
  },
  context: 'Optional context for the model, like oco --context',
  fullGitMojiSpec: false
});
```

The `config` keys are the same as the [configuration](#configuration) keys of the CLI. Keys that you omit get the CLI default values. The library does not read `~/.opencommit`, `.env` or `OCO_*` environment variables, and it does not prompt or commit. The library always uses the `conventional-commit` prompt module. Errors from the provider are thrown to the caller.

[`OCO_PROXY`](#use-with-proxy) applies only to the requests to the AI provider. The library does not change the global proxy settings of your process. The library throws an error if you set `OCO_PROXY` with the `gemini` or `azure` provider.

## Payments

You pay for your requests to OpenAI API on your own.

OpenCommit stores your key locally.

OpenCommit by default uses 3.5-turbo model, it should not exceed $0.10 per casual working day.

You may switch to gpt-4, it's better, but more expensive.
