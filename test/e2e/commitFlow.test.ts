import { execFileSync } from 'child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'fs';
import { resolve } from 'path';
import 'cli-testing-library/extend-expect';
import {
  assertGitStatus,
  assertHeadCommit,
  getCurrentBranchName,
  getHeadCommitFiles,
  getHeadCommitMessage,
  getMockOpenAiEnv,
  getRemoteBranchHeadSubject,
  prepareEnvironment,
  prepareRepo,
  remoteBranchExists,
  runCli,
  runCliInTerminal,
  runGit,
  runProcess,
  seedMigrations,
  startMockOpenAiServer,
  wait,
  waitForExit,
  writeGlobalConfig,
  writeRepoFile
} from './utils';

type MockResponse = Parameters<typeof startMockOpenAiServer>[0];

// The test process runs the CLI through a shell. Without a terminal and
// without input, a prompt cannot get an answer.
const NO_TTY = '< /dev/null';

const MESSAGE = 'feat(cli): add a greeting';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const prepare = async ({
  response = MESSAGE,
  remotes = 0
}: { response?: MockResponse; remotes?: 0 | 1 | 2 } = {}) => {
  const environment = await prepareEnvironment({ remotes });
  cleanups.push(environment.cleanup);
  const server = await startMockOpenAiServer(response);
  cleanups.push(server.cleanup);

  return {
    ...environment,
    server,
    env: getMockOpenAiEnv(server.baseUrl, { HOME: environment.tempDir })
  };
};

const getRequestDiffs = ({
  requestBodies
}: Pick<
  Awaited<ReturnType<typeof startMockOpenAiServer>>,
  'requestBodies'
>): string[] => requestBodies.map(({ messages }) => messages.at(-1).content);

const stageGreeting = (gitDir: string) =>
  prepareRepo(gitDir, { 'index.ts': 'console.log("Hi");\n' }, { stage: true });

// Makes git diff fail: git must read a blob that does not exist.
const removeStagedBlob = async (gitDir: string, file: string) => {
  const { stdout } = await runGit(['rev-parse', `:${file}`], gitDir);
  const blob = stdout.trim();
  rmSync(resolve(gitDir, '.git/objects', blob.slice(0, 2), blob.slice(2)), {
    force: true
  });
  // Git reads the working tree file instead when it has the same content.
  rmSync(resolve(gitDir, file));
  return blob;
};

const writeHook = (hooksDir: string, name: string, script: string) => {
  const hookPath = resolve(hooksDir, name);
  writeFileSync(hookPath, `#!/bin/sh\n${script}\n`);
  chmodSync(hookPath, 0o755);
  return hookPath;
};

const writeGitHook = (gitDir: string, name: string, script: string) =>
  writeHook(resolve(gitDir, '.git/hooks'), name, script);

const writeEditor = (dir: string, script: string) => {
  const editorPath = resolve(dir, 'editor.sh');
  writeFileSync(editorPath, script);
  return { GIT_EDITOR: `sh '${editorPath}'` };
};

type Cli = Awaited<ReturnType<typeof runCli>>;

const chooseEdit = async (oco: Cli) => {
  await oco.findByText('Confirm the commit message?');
  oco.userEvent.keyboard('[ArrowDown][ArrowDown][Enter]');
};

const confirmMessage = async (oco: Cli) => {
  await oco.findByText('Confirm the commit message?');
  oco.userEvent.keyboard('[Enter]');
};

describe('editing the message', () => {
  it.each([undefined, ';', 'auto'])(
    'commits the whole message from the git editor with core.commentChar=%s',
    async (commentChar) => {
      const generated = '#12 add a greeting\n\n; first reason\n# last reason';
      const edited = `${generated}\n\nRefs: #13`;
      const { gitDir, tempDir, env } = await prepare({ response: generated });
      await stageGreeting(gitDir);
      if (commentChar) {
        await runGit(['config', 'core.commentChar', commentChar], gitDir);
      }
      const shown = resolve(tempDir, 'shown');

      const oco = await runCli([], {
        cwd: gitDir,
        env: {
          ...env,
          ...writeEditor(
            tempDir,
            `cp "$1" '${shown}'\nprintf '\\nRefs: #13\\n' >> "$1"\n`
          )
        }
      });
      await chooseEdit(oco);

      expect(await waitForExit(oco)).toBe(0);
      expect(readFileSync(shown, 'utf8').trim()).toBe(generated);
      expect(await getHeadCommitMessage(gitDir)).toBe(edited);
    }
  );

  it('keeps git arguments and hooks', async () => {
    const { gitDir, tempDir, env } = await prepare();
    await stageGreeting(gitDir);
    writeGitHook(
      gitDir,
      'prepare-commit-msg',
      'printf "\\nFrom: prepare-commit-msg\\n" >> "$1"'
    );
    writeGitHook(gitDir, 'commit-msg', 'printf "From: commit-msg\\n" >> "$1"');

    const oco = await runCli(['--signoff', '--no-edit'], {
      cwd: gitDir,
      env: {
        ...env,
        ...writeEditor(tempDir, 'printf "From: editor\\n" >> "$1"\n')
      }
    });
    await chooseEdit(oco);

    expect(await waitForExit(oco)).toBe(0);
    expect(await getHeadCommitMessage(gitDir)).toBe(
      [
        MESSAGE,
        '',
        'Signed-off-by: Test User <test@example.com>',
        '',
        'From: prepare-commit-msg',
        'From: editor',
        'From: commit-msg'
      ].join('\n')
    );
  });

  it('keeps the editor open when it sends an interrupt', async () => {
    const { gitDir, tempDir, env } = await prepare();
    await stageGreeting(gitDir);
    const preload = resolve(tempDir, 'preload.cjs');
    writeFileSync(preload, 'process.env.OCO_PID = process.pid;\n');

    const oco = await runCli([], {
      cwd: gitDir,
      env: {
        ...env,
        NODE_OPTIONS: `--require ${JSON.stringify(preload)}`,
        ...writeEditor(
          tempDir,
          'kill -INT "$OCO_PID"\nsleep 1\necho "Refs: #13" >> "$1"\n'
        )
      }
    });
    await chooseEdit(oco);

    expect(await waitForExit(oco)).toBe(0);
    expect(await getHeadCommitMessage(gitDir)).toBe(`${MESSAGE}\nRefs: #13`);
  });

  it.each([
    ['empties the message', ': > "$1"'],
    ['aborts the editor', 'exit 1']
  ])('commits nothing when the user %s', async (_, script) => {
    const { gitDir, tempDir, env } = await prepare();
    await stageGreeting(gitDir);

    const oco = await runCli([], {
      cwd: gitDir,
      env: { ...env, ...writeEditor(tempDir, `${script}\n`) }
    });
    await chooseEdit(oco);

    expect(await waitForExit(oco)).toBe(1);
    expect(oco.getStdallStr()).toMatch(/nothing was committed/i);
    await assertGitStatus(gitDir, 'A  index.ts');
  });
});

describe('errors', () => {
  it('shows the output of a failed git commit instead of a provider error', async () => {
    const { gitDir, env } = await prepare();
    await stageGreeting(gitDir);
    writeGitHook(
      gitDir,
      'pre-commit',
      'echo "complexity limit exceeded in index.ts"; exit 1'
    );

    const oco = await runCli(['--yes'], { cwd: gitDir, env });

    expect(await waitForExit(oco)).toBe(1);
    const output = oco.getStdallStr();
    expect(output).toContain('complexity limit exceeded in index.ts');
    expect(output).not.toMatch(/credit|billing|api key|model|oco setup/i);
    expect(output).not.toContain('git commit -m');
    await assertGitStatus(gitDir, 'A  index.ts');
  });

  it.each([1, 2] as const)(
    'reports a failed push after the commit with %s remote(s)',
    async (remotes) => {
      const { gitDir, remoteDir, env } = await prepare({ remotes });
      await stageGreeting(gitDir);
      writeHook(
        resolve(remoteDir!, 'hooks'),
        'pre-receive',
        'echo "model quota exceeded for this branch"; exit 1'
      );

      const oco = await runCli([], {
        cwd: gitDir,
        env: { ...env, OCO_GITPUSH: 'true' }
      });
      await confirmMessage(oco);
      await oco.findByText(/Do you want to run `git push`|Choose a remote/);
      oco.userEvent.keyboard('[Enter]');

      expect(await waitForExit(oco)).toBe(1);
      const output = oco.getStdallStr();
      expect(output).toMatch(/commit was created, but the push failed/i);
      expect(output).toContain('model quota exceeded for this branch');
      expect(output).not.toMatch(/credits|billing|api key|oco setup/i);
      await assertHeadCommit(gitDir, MESSAGE);
    }
  );

  it('does not push from a detached HEAD', async () => {
    const { gitDir, remoteDir, env } = await prepare({ remotes: 1 });
    await prepareRepo(
      gitDir,
      { 'README.md': '# Test\n' },
      { commitMessage: 'docs: add a readme' }
    );
    const branch = await getCurrentBranchName(gitDir);
    await runGit(['checkout', '--detach'], gitDir);
    await stageGreeting(gitDir);

    const oco = await runCli([], {
      cwd: gitDir,
      env: { ...env, OCO_GITPUSH: 'true' }
    });
    await confirmMessage(oco);

    expect(await waitForExit(oco)).toBe(0);
    expect(oco.getStdallStr()).toMatch(/HEAD is detached/);
    await assertHeadCommit(gitDir, MESSAGE);
    expect(await remoteBranchExists(remoteDir!, branch)).toBe(false);
  });

  it('does not report its own token limit error as insufficient credits', async () => {
    const { gitDir, server, env } = await prepare();
    await stageGreeting(gitDir);

    const oco = await runCli(['--yes'], {
      cwd: gitDir,
      env: {
        ...env,
        OCO_TOKENS_MAX_INPUT: '4096',
        OCO_TOKENS_MAX_OUTPUT: '4096'
      }
    });

    expect(await waitForExit(oco)).toBe(1);
    expect(oco.getStdallStr()).toContain('OCO_TOKENS_MAX_OUTPUT');
    expect(oco.getStdallStr()).not.toMatch(/credits/i);
    expect(server.requestBodies).toHaveLength(0);
  });
});

describe('in a terminal', () => {
  // Like pinentry and ssh, asks in the terminal and not on stdin. Fails at once
  // in the raw mode of a spinner, where the Enter key does not end a line.
  const ASK_FOR_PIN = `
printf 'PIN: ' > /dev/tty
stty -a < /dev/tty | grep -q -e -icanon && exit 1
read -r pin < /dev/tty
[ "$pin" = 1234 ] || exit 1`;

  // The input must end, or cat keeps running on macOS.
  const typeLastInput = async (oco: Cli, prompt: string, input: string) => {
    await oco.findByText(prompt);
    oco.process.stdin.end(input);
  };

  // When the input ends, script on macOS drops the keys that nobody has read.
  const typePin = async (oco: Cli, textAfterIt: string) => {
    await oco.findByText('PIN:');
    oco.process.stdin.write('1234\r');
    await oco.findByText(textAfterIt);
    oco.process.stdin.end();
  };

  it.each([
    ['openpgp', "echo signature; echo '[GNUPG:] SIG_CREATED ' >&2"],
    // Git gives its stdin to ssh-keygen, which wants a terminal there.
    ['ssh', '[ -t 0 ] || exit 1; for file; do :; done; echo sign > "$file.sig"']
  ])(
    'signs the commit with a PIN from the terminal, gpg.format=%s',
    async (format, sign) => {
      const { gitDir, tempDir, env } = await prepare();
      await stageGreeting(gitDir);
      const program = writeHook(tempDir, 'sign', `${ASK_FOR_PIN}\n${sign}`);
      await runGit(['config', 'commit.gpgSign', 'true'], gitDir);
      await runGit(['config', 'user.signingKey', 'test'], gitDir);
      await runGit(['config', 'gpg.format', format], gitDir);
      await runGit(['config', `gpg.${format}.program`, program], gitDir);

      const oco = await runCliInTerminal({ cwd: gitDir, env });
      await confirmMessage(oco);
      await typePin(oco, 'Successfully committed');

      expect(await waitForExit(oco)).toBe(0);
      await assertHeadCommit(gitDir, MESSAGE);
    }
  );

  it('pushes over SSH with a PIN from the terminal', async () => {
    const { gitDir, tempDir, remoteDir, env } = await prepare({ remotes: 1 });
    await stageGreeting(gitDir);
    await runGit(
      ['remote', 'set-url', 'origin', `ssh://localhost${remoteDir}`],
      gitDir
    );
    // The arguments are the host and the command to run there.
    const ssh = writeHook(tempDir, 'ssh', `${ASK_FOR_PIN}\neval "$2"`);

    const oco = await runCliInTerminal({
      cwd: gitDir,
      env: {
        ...env,
        OCO_GITPUSH: 'true',
        GIT_SSH: ssh,
        GIT_SSH_VARIANT: 'simple'
      }
    });
    await confirmMessage(oco);
    await oco.findByText('Do you want to run `git push`?');
    oco.userEvent.keyboard('[Enter]');
    await typePin(oco, 'Successfully pushed all commits');

    expect(await waitForExit(oco)).toBe(0);
    expect(
      await getRemoteBranchHeadSubject(
        remoteDir!,
        await getCurrentBranchName(gitDir)
      )
    ).toBe(MESSAGE);
  });

  it('does not push because of a key typed during the commit', async () => {
    const { gitDir, remoteDir, env } = await prepare({ remotes: 1 });
    await stageGreeting(gitDir);
    writeGitHook(gitDir, 'pre-commit', 'echo Checking > /dev/tty; sleep 1');

    const oco = await runCliInTerminal({
      cwd: gitDir,
      env: { ...env, OCO_GITPUSH: 'true' }
    });
    await confirmMessage(oco);
    await oco.findByText('Checking');
    oco.userEvent.keyboard('y');
    await typeLastInput(oco, 'Do you want to run `git push`?', 'n');

    expect(await waitForExit(oco)).toBe(0);
    await assertHeadCommit(gitDir, MESSAGE);
    expect(
      await remoteBranchExists(remoteDir!, await getCurrentBranchName(gitDir))
    ).toBe(false);
  });

  it('waits until a hook stops after Ctrl+C', async () => {
    const { gitDir, env } = await prepare();
    await stageGreeting(gitDir);
    writeGitHook(
      gitDir,
      'pre-commit',
      `
trap 'sleep 1; echo Restoring; touch restored; exit 1' INT
echo Checking > /dev/tty
for i in 1 2 3 4 5 6 7 8 9; do sleep 1; done`
    );

    const oco = await runCliInTerminal({ cwd: gitDir, env });
    await confirmMessage(oco);
    await typeLastInput(oco, 'Checking', '\x03');

    expect(await waitForExit(oco)).toBe(1);
    expect(existsSync(resolve(gitDir, 'restored'))).toBe(true);
    await assertGitStatus(gitDir, 'A  index.ts');
  });

  it('does not wait for a hook after a second Ctrl+C', async () => {
    const { gitDir, env } = await prepare();
    await stageGreeting(gitDir);
    writeGitHook(
      gitDir,
      'pre-commit',
      "trap '' INT; echo Checking > /dev/tty; sleep 15"
    );

    const oco = await runCliInTerminal({ cwd: gitDir, env });
    await confirmMessage(oco);
    await oco.findByText('Checking');
    oco.process.stdin.write('\x03');
    await wait(1_000);
    oco.process.stdin.end('\x03');

    expect(await waitForExit(oco, 10_000)).not.toBe(1);
  });
});

describe('--yes', () => {
  it.each([1, 2] as const)(
    'commits without a prompt or a push with %s remote(s)',
    async (remotes) => {
      const { gitDir, remoteDir, env } = await prepare({ remotes });
      await stageGreeting(gitDir);

      const oco = await runCli(['--yes', NO_TTY], {
        cwd: gitDir,
        env: { ...env, OCO_GITPUSH: 'true' }
      });

      expect(await waitForExit(oco)).toBe(0);
      await assertHeadCommit(gitDir, MESSAGE);
      expect(
        await remoteBranchExists(remoteDir!, await getCurrentBranchName(gitDir))
      ).toBe(false);
    }
  );

  it('asks the user to stage files when nothing is staged', async () => {
    const { gitDir, server, env } = await prepare();
    await prepareRepo(gitDir, { 'index.ts': 'console.log("Hi");\n' });

    const oco = await runCli(['--yes', NO_TTY], { cwd: gitDir, env });

    expect(await waitForExit(oco)).toBe(1);
    expect(oco.getStdallStr()).toContain('git add');
    expect(server.requestBodies).toHaveLength(0);
    await assertGitStatus(gitDir, '?? index.ts');
  });

  it('shows the error of a missing model', async () => {
    const { gitDir, server, env } = await prepare({
      response: ({ body }) => ({
        status: 404,
        body: {
          error: { message: `The model '${body?.model}' does not exist` }
        }
      })
    });
    await stageGreeting(gitDir);

    const oco = await runCli(['--yes', NO_TTY], { cwd: gitDir, env });

    expect(await waitForExit(oco)).toBe(1);
    expect(oco.getStdallStr()).toContain("'gpt-4o-mini' is not available");
    expect(server.requestBodies).toHaveLength(1);
    await assertGitStatus(gitDir, 'A  index.ts');
  });

  it.each([
    ['on the first run', undefined],
    ['when the saved config has no key', 'OCO_AI_PROVIDER=openai\n']
  ])('does not ask for an API key %s', async (_, globalConfig) => {
    const { gitDir, tempDir, server, env } = await prepare();
    await stageGreeting(gitDir);
    const configPath = resolve(tempDir, '.opencommit');
    if (globalConfig) writeFileSync(configPath, globalConfig);
    seedMigrations(tempDir);

    const oco = await runCli(['--yes', NO_TTY], {
      cwd: gitDir,
      env: { ...env, OCO_API_KEY: '' }
    });

    expect(await waitForExit(oco)).toBe(1);
    expect(oco.getStdallStr()).toContain('oco setup');
    expect(oco.getStdallStr()).not.toMatch(/TTY|Enter your API key|Select/);
    expect(server.requestBodies).toHaveLength(0);
    expect(existsSync(configPath)).toBe(globalConfig !== undefined);
  });
});

it('applies the message template to a regenerated message as it is', async () => {
  const { gitDir, env } = await prepare({
    response: ({ requestIndex }) => ({
      body: {
        choices: [
          {
            message: { content: `fix: charge $$5, $& and $1 (${requestIndex})` }
          }
        ]
      }
    })
  });
  await stageGreeting(gitDir);

  const oco = await runCli(["'#205: $msg'"], { cwd: gitDir, env });
  await oco.findByText('Confirm the commit message?');
  oco.userEvent.keyboard('[ArrowDown][Enter]');
  await oco.findByText('Do you want to regenerate the message?');
  oco.clear();
  oco.userEvent.keyboard('[Enter]');
  await confirmMessage(oco);

  expect(await waitForExit(oco)).toBe(0);
  await assertHeadCommit(gitDir, '#205: fix: charge $$5, $& and $1 (1)');
});

describe('a missing model', () => {
  it.each(['the environment', 'the global config'])(
    'retries with a model for one run when %s has the missing model',
    async (source) => {
      const consistency = JSON.stringify({
        commitFix: 'fix: correct the port',
        commitFeat: 'feat: add the port',
        commitDescription: 'Use the port from the environment'
      });
      const { gitDir, tempDir, server, env } = await prepare({
        response: ({ body, requestIndex }) =>
          body?.model === 'missing-model'
            ? {
                status: 404,
                body: { error: { message: 'The model does not exist' } }
              }
            : {
                body: {
                  choices: [
                    {
                      message: {
                        content: requestIndex === 1 ? consistency : MESSAGE
                      }
                    }
                  ]
                }
              }
      });
      await stageGreeting(gitDir);
      writeRepoFile(
        gitDir,
        'node_modules/@commitlint/load/package.json',
        '{"main":"index.js"}'
      );
      writeRepoFile(
        gitDir,
        'node_modules/@commitlint/load/index.js',
        'exports.default = async () => ({ rules: {} });\n'
      );
      const { OCO_MODEL: _, ...envWithoutModel } = env;
      const configPath = writeGlobalConfig(tempDir, [
        'OCO_AI_PROVIDER=openai',
        `OCO_MODEL=${source === 'the environment' ? 'gpt-4o' : 'missing-model'}`
      ]);
      seedMigrations(tempDir);
      const savedConfig = readFileSync(configPath, 'utf8');

      const oco = await runCli([], {
        cwd: gitDir,
        env: {
          ...envWithoutModel,
          ...(source === 'the environment' && { OCO_MODEL: 'missing-model' }),
          // This module reads the config again before its own request.
          OCO_PROMPT_MODULE: '@commitlint'
        }
      });
      await oco.findByText('Select an alternative model:');
      // The last option asks for a custom model.
      oco.userEvent.keyboard('[ArrowUp][Enter]');
      await oco.findByText('Enter model name:');
      oco.userEvent.keyboard('replacement-model[Enter]');
      await oco.findByText('Save as default model?');
      oco.userEvent.keyboard('[ArrowDown][Enter]');
      await confirmMessage(oco);

      expect(await waitForExit(oco)).toBe(0);
      await assertHeadCommit(gitDir, MESSAGE);
      expect(server.requestBodies.map(({ model }) => model)).toEqual([
        'missing-model',
        'replacement-model',
        'replacement-model'
      ]);
      expect(readFileSync(configPath, 'utf8')).toBe(savedConfig);
    }
  );
});

describe('the staged diff', () => {
  it('includes files with special characters in their names', async () => {
    const { gitDir, server, env } = await prepare();
    const untracked = ['quote".ts', 'tab\tname.ts', 'back\\slash.ts'];
    await prepareRepo(
      gitDir,
      { '日本.ts': 'export const old = true;\n' },
      { commitMessage: 'feat: add a file' }
    );
    const files = ['日本.ts', ...untracked];
    for (const [index, file] of files.entries()) {
      writeRepoFile(gitDir, file, `export const value${index} = true;\n`);
    }

    const oco = await runCli([], { cwd: gitDir, env });
    await oco.findByText(/Do you want to stage all files/);
    oco.userEvent.keyboard('[Enter]');
    await confirmMessage(oco);

    expect(await waitForExit(oco)).toBe(0);
    const [diff] = getRequestDiffs(server);
    for (const index of files.keys()) {
      expect(diff).toContain(`+export const value${index} = true;`);
    }
    const { stdout } = await runGit(
      ['show', '--name-only', '--pretty=', '-z'],
      gitDir
    );
    expect(stdout.split('\0').filter(Boolean).sort()).toEqual(files.sort());
  });

  it('shows a rename without the content of the file', async () => {
    const { gitDir, server, env } = await prepare();
    await prepareRepo(
      gitDir,
      { 'old.ts': 'export const value = true;\n' },
      { commitMessage: 'feat: add a file' }
    );
    await runGit(['mv', 'old.ts', 'new.ts'], gitDir);

    const oco = await runCli(['--yes'], { cwd: gitDir, env });

    expect(await waitForExit(oco)).toBe(0);
    const [diff] = getRequestDiffs(server);
    expect(diff).toContain('rename from old.ts\nrename to new.ts');
    expect(diff).not.toContain('export const value');
  });

  it('keeps renames together when the paths do not fit in one command', async () => {
    const { gitDir, tempDir, server, env } = await prepare();
    const directory = 'nested/'.repeat(12);
    const fileCount = 500;
    for (let index = 0; index < fileCount; index++) {
      writeRepoFile(
        gitDir,
        `old/${directory}${index}.ts`,
        `export const value = ${index};\n`
      );
    }
    await runGit(['add', '.'], gitDir);
    await runGit(['commit', '-m', 'feat: add files'], gitDir);
    renameSync(resolve(gitDir, 'old'), resolve(gitDir, 'new'));

    // Windows limits a command line to 32,767 characters.
    const gitPath = execFileSync('/bin/sh', ['-c', 'command -v git'], {
      encoding: 'utf8'
    }).trim();
    const binDir = resolve(tempDir, 'bin');
    mkdirSync(binDir);
    writeHook(
      binDir,
      'git',
      `[ "$(printf '%s ' "$@" | wc -c)" -le 32767 ] || exit 126\nexec '${gitPath}' "$@"`
    );

    const oco = await runCli([], {
      cwd: gitDir,
      env: {
        ...env,
        PATH: `${binDir}:${process.env.PATH}`,
        OCO_TOKENS_MAX_INPUT: '1000000'
      }
    });
    await oco.findByText(/Do you want to stage all files/);
    oco.userEvent.keyboard('[Enter]');
    await confirmMessage(oco);

    expect(await waitForExit(oco)).toBe(0);
    const diff = getRequestDiffs(server).join('\n');
    expect(diff.match(/^rename from /gm)).toHaveLength(fileCount);
    expect(diff).not.toMatch(/^(new|deleted) file mode/m);
    expect(diff.match(/^diff --git /gm)).toHaveLength(fileCount);
  });

  it('reports a failed git diff as a short error', async () => {
    const { gitDir, server, env } = await prepare();
    await stageGreeting(gitDir);
    const blob = await removeStagedBlob(gitDir, 'index.ts');

    const oco = await runCli(['--yes'], { cwd: gitDir, env });

    expect(await waitForExit(oco)).toBe(1);
    const output = oco.getStdallStr();
    expect(output).toContain(blob);
    expect(output).not.toMatch(/^\s+at |node:internal|git diff/m);
    expect(server.requestBodies).toHaveLength(0);
  });

  it('excludes lock files and keeps source files with similar names', async () => {
    const { gitDir, server, env } = await prepare();
    const sources = [
      'index.ts',
      'mutex-lock.ts',
      'src/file.lock.ts',
      'src/cache.locks/index.ts',
      'yarn.lock.d/index.ts'
    ];
    const lockFiles = [
      'package-lock.json',
      'yarn.lock',
      'pnpm-lock.yaml',
      'pnpm-lock.feature.yaml',
      'Cargo.lock',
      'composer.lock',
      'poetry.lock',
      'bun.lockb',
      'gradle.lockfile',
      'demo.opam.locked',
      'conda-lock.yml',
      'requirements-lock.txt',
      'packages.lock.json',
      'packages/app/.terraform.lock.hcl'
    ];
    const files = [...sources, ...lockFiles];
    await prepareRepo(
      gitDir,
      Object.fromEntries(files.map((file) => [file, `content of ${file}\n`])),
      { stage: true }
    );

    const oco = await runCli(['--yes'], { cwd: gitDir, env });

    expect(await waitForExit(oco)).toBe(0);
    const sentFiles = [
      ...getRequestDiffs(server)
        .join('\n')
        .matchAll(/^\+content of (.+)$/gm)
    ].map(([, file]) => file);
    expect(sentFiles.sort()).toEqual(sources.sort());
  });

  it('keeps file names in a split diff when git always uses colors', async () => {
    const { gitDir, server, env } = await prepare();
    await runGit(['config', 'color.ui', 'always'], gitDir);
    const lines = (file: string) =>
      Array.from({ length: 900 }, (_, line) => `${file} line ${line}\n`);
    const files = ['first.txt', 'second.txt'];
    await prepareRepo(
      gitDir,
      Object.fromEntries(files.map((file) => [file, lines(file).join('')])),
      { stage: true }
    );

    const oco = await runCli(['--yes'], {
      cwd: gitDir,
      env: {
        ...env,
        OCO_TOKENS_MAX_INPUT: '4096',
        OCO_TOKENS_MAX_OUTPUT: '500'
      }
    });

    expect(await waitForExit(oco)).toBe(0);
    const diffs = getRequestDiffs(server);
    expect(diffs.length).toBeGreaterThan(files.length);
    for (const diff of diffs) {
      expect(diff).toMatch(/^diff --git a\/(\S+) b\/\1\n/);
      expect(diff).not.toContain('\u001b');
    }
  });
});

describe('excluded files', () => {
  const SECRET = 'private-content';

  const runHook = async (gitDir: string, env: NodeJS.ProcessEnv) => {
    const setHook = await runCli(['hook', 'set'], { cwd: gitDir, env });
    expect(await waitForExit(setHook)).toBe(0);
    const messageFile = resolve(gitDir, '.git/COMMIT_EDITMSG');
    writeFileSync(messageFile, '');
    const hook = await runProcess(
      resolve(gitDir, '.git/hooks/prepare-commit-msg'),
      [messageFile],
      { cwd: gitDir, env }
    );
    expect(await waitForExit(hook)).toBe(0);
    return readFileSync(messageFile, 'utf8');
  };

  it('sends nothing when the CLI excludes every staged file', async () => {
    const { gitDir, server, env } = await prepare();
    await prepareRepo(gitDir, { 'yarn.lock': SECRET }, { stage: true });

    const oco = await runCli(['--yes'], { cwd: gitDir, env });

    expect(await waitForExit(oco)).toBe(1);
    expect(oco.getStdallStr()).toContain('git commit');
    expect(server.requestBodies).toEqual([]);
    await assertGitStatus(gitDir, 'A  yarn.lock');
  });

  it.each([
    ['by default', 'yarn.lock'],
    ['in .opencommitignore', 'ignored.ts']
  ])(
    'sends nothing when the hook excludes every staged file %s',
    async (_, file) => {
      const { gitDir, server, env } = await prepare();
      await prepareRepo(
        gitDir,
        { '.opencommitignore': 'ignored.ts\n' },
        { commitMessage: 'chore: ignore a file' }
      );
      writeRepoFile(gitDir, file, SECRET);
      await runGit(['add', file], gitDir);

      expect(await runHook(gitDir, env)).toBe('');
      expect(server.requestBodies).toEqual([]);
    }
  );

  it.each(['*', ':(glob)**', ':!missing'])(
    'reads the file name %s literally',
    async (file) => {
      const { gitDir, server, env } = await prepare();
      await prepareRepo(gitDir, { 'yarn.lock': SECRET }, { stage: true });
      writeRepoFile(gitDir, file, 'public-content\n');
      await runGit(['--literal-pathspecs', 'add', '--', file], gitDir);

      const oco = await runCli(['--yes'], { cwd: gitDir, env });

      expect(await waitForExit(oco)).toBe(0);
      const [diff] = getRequestDiffs(server);
      expect(diff).toContain('public-content');
      expect(diff).not.toContain(SECRET);
    }
  );

  it('excludes files in a directory that replaces a file', async () => {
    const { gitDir, server, env } = await prepare();
    await prepareRepo(
      gitDir,
      { data: 'old-content\n' },
      { commitMessage: 'chore: add data' }
    );
    await runGit(['rm', 'data'], gitDir);
    await prepareRepo(
      gitDir,
      { 'data/greeting.ts': 'public-content\n', 'data/yarn.lock': SECRET },
      { stage: true }
    );

    const oco = await runCli(['--yes'], { cwd: gitDir, env });

    expect(await waitForExit(oco)).toBe(0);
    const [diff] = getRequestDiffs(server);
    expect(diff).toContain('public-content');
    expect(diff).not.toContain(SECRET);
  });

  it('does not convert the diff to text', async () => {
    const { gitDir, server, env } = await prepare();
    await runGit(
      ['config', 'diff.decrypt.textconv', `echo ${SECRET} #`],
      gitDir
    );
    await prepareRepo(
      gitDir,
      { '.gitattributes': '*.enc diff=decrypt\n', 'data.enc': 'encrypted\n' },
      { stage: true }
    );

    const oco = await runCli(['--yes'], { cwd: gitDir, env });

    expect(await waitForExit(oco)).toBe(0);
    const [diff] = getRequestDiffs(server);
    expect(diff).toContain('+encrypted');
    expect(diff).not.toContain(SECRET);
  });

  it('stages files with option names and wildcards but no ignored files', async () => {
    const { gitDir, env } = await prepare();
    await prepareRepo(
      gitDir,
      { '.gitignore': 'ignored.txt\n' },
      { commitMessage: 'chore: ignore a file' }
    );
    writeRepoFile(gitDir, 'ignored.txt', SECRET);
    writeRepoFile(gitDir, '-f', 'option\n');
    writeRepoFile(gitDir, '*', 'wildcard\n');

    const oco = await runCli([], { cwd: gitDir, env });
    await oco.findByText(/Do you want to stage all files/);
    oco.userEvent.keyboard('[Enter]');
    await confirmMessage(oco);

    expect(await waitForExit(oco)).toBe(0);
    expect((await getHeadCommitFiles(gitDir)).sort()).toEqual(['*', '-f']);
  });
});

describe('the prepare-commit-msg hook', () => {
  const installHook = async (gitDir: string, env: NodeJS.ProcessEnv) => {
    const oco = await runCli(['hook', 'set'], { cwd: gitDir, env });
    expect(await waitForExit(oco)).toBe(0);
  };

  // Keeps the file that git opens in the editor and does not change it.
  const commitWithUntouchedMessage = async (
    gitDir: string,
    tempDir: string,
    env: NodeJS.ProcessEnv
  ) => {
    const shown = resolve(tempDir, 'shown');
    const git = await runProcess('git', ['commit'], {
      cwd: gitDir,
      env: { ...env, ...writeEditor(tempDir, `cp "$1" '${shown}'\n`) }
    });

    return {
      exitCode: await waitForExit(git),
      message: readFileSync(shown, 'utf8')
    };
  };

  describe.each([';', 'auto'])('with core.commentChar=%s', (value) => {
    const commentChar = value === 'auto' ? '#' : value;

    it('does not commit an untouched message', async () => {
      const { gitDir, tempDir, env } = await prepare({
        response: `${MESSAGE}\n\nExplain the change`
      });
      await stageGreeting(gitDir);
      await installHook(gitDir, env);
      await runGit(['config', 'core.commentChar', value], gitDir);

      const { exitCode, message } = await commitWithUntouchedMessage(
        gitDir,
        tempDir,
        env
      );

      expect(exitCode).toBe(1);
      expect(message).toContain(
        `${commentChar} ${MESSAGE}\n${commentChar}\n${commentChar} Explain the change\n`
      );
      expect(message).toContain(`Remove the ${commentChar} above`);
      await assertGitStatus(gitDir, 'A  index.ts');
    });
  });

  it('does not commit an error as the message', async () => {
    const { gitDir, tempDir, server, env } = await prepare({
      response: () => ({
        status: 404,
        body: { error: { message: 'The model does not exist' } }
      })
    });
    await stageGreeting(gitDir);
    await installHook(gitDir, env);
    await runGit(['config', 'core.commentChar', ';'], gitDir);

    const { exitCode, message } = await commitWithUntouchedMessage(
      gitDir,
      tempDir,
      env
    );

    expect(exitCode).toBe(1);
    expect(message).toMatch(/^; .*Model 'gpt-4o-mini' not found/m);
    expect(message).not.toContain('TTY');
    expect(server.requestBodies).toHaveLength(1);
    await assertGitStatus(gitDir, 'A  index.ts');
  });

  it('writes a failed git diff as a short error', async () => {
    const { gitDir, server, env } = await prepare();
    await stageGreeting(gitDir);
    await installHook(gitDir, env);
    const blob = await removeStagedBlob(gitDir, 'index.ts');
    const messageFile = resolve(gitDir, '.git/COMMIT_EDITMSG');
    writeFileSync(messageFile, '');

    const hook = await runProcess(
      resolve(gitDir, '.git/hooks/prepare-commit-msg'),
      [messageFile],
      { cwd: gitDir, env }
    );

    expect(await waitForExit(hook)).toBe(0);
    const message = readFileSync(messageFile, 'utf8');
    expect(message).toContain(blob);
    expect(message).not.toContain('git diff');
    expect(server.requestBodies).toHaveLength(0);
  });
});

describe('grouped short flags', () => {
  it('applies the flags of OpenCommit and git', async () => {
    const { gitDir, env } = await prepare();
    await stageGreeting(gitDir);
    writeGitHook(gitDir, 'pre-commit', 'exit 1');

    const oco = await runCli(['-ny', NO_TTY], { cwd: gitDir, env });

    expect(await waitForExit(oco)).toBe(0);
    await assertHeadCommit(gitDir, MESSAGE);
  });

  it('does not read the value of a git option as flags', async () => {
    const { gitDir, env } = await prepare();
    await stageGreeting(gitDir);

    const oco = await runCli(['-mtypo'], { cwd: gitDir, env });
    await confirmMessage(oco);

    expect(await waitForExit(oco)).toBe(0);
    expect(await getHeadCommitMessage(gitDir)).toBe(`${MESSAGE}\n\ntypo`);
  });
});
