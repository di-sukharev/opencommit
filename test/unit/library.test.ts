import { jest } from '@jest/globals';
import { createServer, IncomingMessage, Server } from 'http';
import { AddressInfo } from 'net';
import { DEFAULT_CONFIG, MODEL_LIST } from '../../src/commands/config';
import { generateCommitMessage } from '../../src/index';
import { GenerateCommitMessageErrorEnum } from '../../src/utils/generateCommitMessageErrors';
import { startProxy } from '../proxyDouble';

type ChatRequest = {
  authorization?: string;
  body: {
    model: string;
    messages: Array<{ role: string; content: string }>;
  };
};

const DIFF = `diff --git a/src/server.ts b/src/server.ts
--- a/src/server.ts
+++ b/src/server.ts
@@ -1 +1 @@
-const port = 7799;
+const PORT = 7799;
`;

const ADDED_LINES = Array.from(
  { length: 300 },
  (_, index) => `+export const value${index} = ${index};`
);

// A unified diff without the `diff --git` file header, like the output of
// `diff -u` or of the `diff` npm package.
const LARGE_HUNK = `--- a/src/values.ts
+++ b/src/values.ts
@@ -0,0 +1,300 @@
${ADDED_LINES.join('\n')}
`;

const LARGE_DIFF = `diff --git a/src/values.ts b/src/values.ts
${LARGE_HUNK}`;

const createLongLine = (name: string) =>
  Array.from({ length: 800 }, (_, index) => `"${name}${index}":${index}`).join(
    ','
  );

const DATA_HEADER = `diff --git a/data.json b/data.json
--- a/data.json
+++ b/data.json
`;

const NO_NEWLINE = '\\ No newline at end of file';

// Returns the lines of the hunks that start with the marker, without it. One
// line of the diff can be in several requests, so the result is one string.
const joinLines = (diff: string, marker: string) =>
  diff
    .slice(diff.startsWith(DATA_HEADER) ? DATA_HEADER.length : 0)
    .split('\n')
    .filter((line) => line.startsWith(marker))
    .map((line) => line.slice(1))
    .join('');

// Requests run concurrently, so they can arrive in a different order.
const joinSentLines = (sentDiffs: string[], diff: string, marker: string) => {
  const expected = joinLines(diff, marker);
  return sentDiffs
    .map((sentDiff) => joinLines(sentDiff, marker))
    .sort((a, b) => expected.indexOf(a) - expected.indexOf(b))
    .join('');
};

// A small input limit makes the library split these diffs into several
// requests.
const SPLIT_LIMITS = { OCO_TOKENS_MAX_INPUT: 1500, OCO_TOKENS_MAX_OUTPUT: 100 };

const completion = (content: string) => ({
  status: 200,
  body: {
    id: 'chatcmpl-test',
    object: 'chat.completion',
    created: 0,
    model: 'test-model',
    choices: [
      {
        index: 0,
        finish_reason: 'stop',
        message: { role: 'assistant', content }
      }
    ],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
  }
});

const PROXIED_MESSAGE = 'fix(server): rename port';

// Nothing listens on the discard port, so a request to it fails locally.
const CLOSED_URL = 'http://127.0.0.1:9';

const PROVIDER_RESPONSES = {
  openai: completion(PROXIED_MESSAGE),
  mistral: completion(PROXIED_MESSAGE),
  anthropic: {
    status: 200,
    body: {
      id: 'msg-test',
      type: 'message',
      role: 'assistant',
      model: 'test-model',
      content: [{ type: 'text', text: PROXIED_MESSAGE }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 1, output_tokens: 1 }
    }
  },
  ollama: {
    status: 200,
    body: { message: { role: 'assistant', content: PROXIED_MESSAGE } }
  }
};

const readBody = async (request: IncomingMessage): Promise<string> => {
  let body = '';
  for await (const chunk of request) body += chunk;
  return body;
};

describe('generateCommitMessage', () => {
  const originalEnv = { ...process.env };
  const requests: ChatRequest[] = [];
  let connections = 0;
  let server: Server;
  let apiUrl: string;
  let apiHost: string;
  let proxy: Awaited<ReturnType<typeof startProxy>>;
  let respond: () => { status: number; body: unknown };

  beforeAll(async () => {
    server = createServer(async (request, response) => {
      requests.push({
        authorization: request.headers.authorization,
        body: JSON.parse(await readBody(request))
      });
      const { status, body } = respond();
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    });
    server.on('connection', () => connections++);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve)
    );
    apiHost = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    apiUrl = `http://${apiHost}/v1`;
    proxy = await startProxy();
  });

  afterAll(async () => {
    await proxy.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    requests.length = 0;
    connections = 0;
    proxy.targets.length = 0;
    respond = () => completion('fix(server): rename port');
  });

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
  });

  it.each([0, -1, 0.5, 2_147_484])(
    'rejects an invalid Ollama timeout of %s seconds before sending the diff',
    async (timeout) => {
      respond = () => PROVIDER_RESPONSES.ollama;
      await expect(
        generateCommitMessage(DIFF, {
          config: {
            OCO_AI_PROVIDER: 'ollama',
            OCO_API_URL: apiUrl,
            OCO_OLLAMA_TIMEOUT: timeout
          }
        })
      ).rejects.toThrow('OCO_OLLAMA_TIMEOUT');
      expect(connections).toBe(0);
    }
  );

  it('generates a message with the given config', async () => {
    const message = await generateCommitMessage(DIFF, {
      config: {
        OCO_AI_PROVIDER: 'openai',
        OCO_API_KEY: 'library-key',
        OCO_API_URL: apiUrl,
        OCO_MODEL: 'library-model',
        OCO_EMOJI: true,
        OCO_LANGUAGE: 'German'
      },
      context: 'Rename for consistency'
    });

    expect(message).toBe('fix(server): rename port');
    expect(requests).toHaveLength(1);

    const [{ authorization, body }] = requests;
    expect(authorization).toBe('Bearer library-key');
    expect(body.model).toBe('library-model');

    const systemPrompt = body.messages[0].content;
    expect(systemPrompt).toContain('Use GitMoji convention');
    expect(systemPrompt).toContain('Use Deutsch for the commit message.');
    expect(systemPrompt).toContain('<context>Rename for consistency</context>');
    expect(body.messages.at(-1)).toEqual({ role: 'user', content: DIFF });
  });

  it.each([
    [true, false, 'fix(server): rename port'],
    [false, false, 'fix(server): rename port\n\nUse a consistent name.'],
    [true, true, 'fix(server): rename port'],
    [false, true, 'fix(server): rename port\n\nUse a consistent name.']
  ])(
    'formats one response with one-line mode=%s and description=%s',
    async (oneLine, description, expected) => {
      respond = () =>
        completion('fix(server): rename port\n\nUse a consistent name.');

      const message = await generateCommitMessage(DIFF, {
        config: {
          OCO_API_KEY: 'library-key',
          OCO_API_URL: apiUrl,
          OCO_ONE_LINE_COMMIT: oneLine,
          OCO_DESCRIPTION: description
        }
      });

      expect(requests).toHaveLength(1);
      expect(message).toBe(expected);
    }
  );

  it('formats split responses as a single line even with descriptions enabled', async () => {
    const subject = 'fix(server): rename port';
    respond = () => completion(`\n${subject}\r\n\r\nUse a consistent name.`);

    const message = await generateCommitMessage(LARGE_DIFF, {
      config: {
        OCO_API_KEY: 'library-key',
        OCO_API_URL: apiUrl,
        OCO_ONE_LINE_COMMIT: true,
        OCO_DESCRIPTION: true,
        ...SPLIT_LIMITS
      }
    });

    expect(requests.length).toBeGreaterThan(1);
    expect(message).toBe(requests.map(() => subject).join('; '));
  });

  it('generates a message for a diff with special tokens', async () => {
    const diff = DIFF.replace('7799', "'<|endoftext|><|fim_prefix|>'");

    await generateCommitMessage(diff, {
      config: { OCO_API_KEY: 'library-key', OCO_API_URL: apiUrl }
    });

    expect(requests[0].body.messages.at(-1)!.content).toBe(diff);
  });

  it('does not read OCO_* environment variables', async () => {
    Object.assign(process.env, {
      OCO_API_KEY: 'env-key',
      OCO_MODEL: 'env-model',
      OCO_EMOJI: 'true'
    });

    await generateCommitMessage(DIFF, {
      config: { OCO_API_KEY: 'library-key', OCO_API_URL: apiUrl }
    });

    const [{ authorization, body }] = requests;
    expect(authorization).toBe('Bearer library-key');
    expect(body.model).toBe(MODEL_LIST.openai[0]);
    expect(body.messages[0].content).not.toContain('GitMoji');
  });

  it('treats an undefined option as omitted', async () => {
    const config = { OCO_API_KEY: 'library-key', OCO_API_URL: apiUrl };
    const undefinedOptions = Object.fromEntries(
      Object.keys(DEFAULT_CONFIG).map((key) => [key, undefined])
    );

    await generateCommitMessage(DIFF, { config });
    await generateCommitMessage(DIFF, {
      config: { ...undefinedOptions, ...config }
    });

    expect(requests[1].body).toEqual(requests[0].body);
  });

  it('uses the conventional commit prompt module', async () => {
    await generateCommitMessage(DIFF, {
      config: {
        OCO_API_KEY: 'library-key',
        OCO_API_URL: apiUrl,
        OCO_PROMPT_MODULE: '@commitlint'
      } as object
    });

    expect(requests[0].body.messages[0].content).toContain(
      'Conventional Commit Convention'
    );
  });

  it.each(['openai', 'anthropic', 'mistral'])(
    'does not send keys from the environment with the provider %s',
    async (provider) => {
      Object.assign(process.env, {
        OPENAI_API_KEY: 'env-openai-key',
        ANTHROPIC_API_KEY: 'env-anthropic-key',
        MISTRAL_API_KEY: 'env-mistral-key'
      });

      await expect(
        generateCommitMessage(DIFF, {
          config: {
            OCO_AI_PROVIDER: provider,
            OCO_API_URL: apiUrl,
            OCO_MODEL: 'test-model'
          }
        })
      ).rejects.toThrow();
      expect(requests).toEqual([]);
    }
  );

  it('removes control characters and keeps newlines and tabs', async () => {
    respond = () =>
      completion(
        'fix: \u001b]0;title\u0007rename \u009b31mport\u007f\r\n\n- one\n\u0000- two'
      );

    const message = await generateCommitMessage(DIFF, {
      config: { OCO_API_KEY: 'library-key', OCO_API_URL: apiUrl }
    });

    expect(message).toBe('fix: ]0;titlerename 31mport\n\n- one\n- two');
  });

  it('rejects provider errors without interactive recovery', async () => {
    respond = () => ({
      status: 404,
      body: {
        error: {
          message: 'The model `missing-model` does not exist',
          type: 'invalid_request_error',
          code: 'model_not_found'
        }
      }
    });

    await expect(
      generateCommitMessage(DIFF, {
        config: {
          OCO_API_KEY: 'library-key',
          OCO_API_URL: apiUrl,
          OCO_MODEL: 'missing-model'
        }
      })
    ).rejects.toThrow("Model 'missing-model' not found");
    expect(requests).toHaveLength(1);
  });

  it.each([
    ['a git file header', LARGE_HUNK],
    ['a hunk header', `${ADDED_LINES.join('\n')}\n`]
  ])('sends every line of a split diff without %s', async (_, diff) => {
    const message = await generateCommitMessage(diff, {
      config: {
        OCO_API_KEY: 'library-key',
        OCO_API_URL: apiUrl,
        ...SPLIT_LIMITS
      }
    });

    expect(requests.length).toBeGreaterThan(1);
    expect(message).toContain('fix(server): rename port');

    const sentLines = requests.flatMap(({ body }) =>
      body.messages
        .at(-1)!
        .content.split('\n')
        .filter((line) => line.startsWith('+export'))
    );
    expect(sentLines).toEqual(ADDED_LINES);
  });

  it.each([
    ['one added line', `@@ -0,0 +1 @@\n+${createLongLine('new')}\n`],
    [
      'one added line without a newline at the end',
      `@@ -0,0 +1 @@\n+${createLongLine('new')}\n${NO_NEWLINE}\n`
    ],
    [
      'one replaced line without a newline at the end',
      `@@ -1 +1 @@\n-${createLongLine('old')}\n${NO_NEWLINE}\n+${createLongLine('new')}\n${NO_NEWLINE}\n`
    ],
    [
      'a long added line between unchanged lines',
      `@@ -1,2 +1,3 @@\n {\n+${createLongLine('new')}\n }\n`
    ]
  ])('sends changed lines in every request for %s', async (_, hunk) => {
    const diff = DATA_HEADER + hunk;

    await generateCommitMessage(diff, {
      config: {
        OCO_API_KEY: 'library-key',
        OCO_API_URL: apiUrl,
        ...SPLIT_LIMITS
      }
    });

    expect(requests.length).toBeGreaterThan(1);
    const sentDiffs = requests.map(({ body }) => body.messages.at(-1)!.content);
    for (const sentDiff of sentDiffs) {
      expect(sentDiff.startsWith(DATA_HEADER)).toBe(true);
      expect(joinLines(sentDiff, '+') + joinLines(sentDiff, '-')).not.toBe('');
    }
    // Every line starts with one of these markers.
    for (const marker of ['+', '-', ' ', '@', '\\']) {
      expect(joinSentLines(sentDiffs, diff, marker)).toBe(
        joinLines(diff, marker)
      );
    }
  });

  it.each([
    ['before', `@@ -1,2 +1,2 @@\n ${createLongLine('same')}\n-old\n+new\n`],
    ['after', `@@ -1,2 +1,2 @@\n-old\n+new\n ${createLongLine('same')}\n`]
  ])(
    'sends only changed content for a short change next to a long unchanged line (%s)',
    async (_, hunk) => {
      await generateCommitMessage(DATA_HEADER + hunk, {
        config: {
          OCO_API_KEY: 'library-key',
          OCO_API_URL: apiUrl,
          ...SPLIT_LIMITS
        }
      });

      const sentDiffs = requests.map(
        ({ body }) => body.messages.at(-1)!.content
      );
      for (const sentDiff of sentDiffs) {
        expect(joinLines(sentDiff, '+') + joinLines(sentDiff, '-')).not.toBe(
          ''
        );
      }
      expect(sentDiffs.map((sent) => joinLines(sent, '-')).join('')).toBe(
        'old'
      );
      expect(sentDiffs.map((sent) => joinLines(sent, '+')).join('')).toBe(
        'new'
      );
    }
  );

  it('leaves empty chunk messages out of a split diff message', async () => {
    let responses = 0;
    respond = () => completion(responses++ === 0 ? '' : 'feat: add values');

    const message = await generateCommitMessage(LARGE_DIFF, {
      config: {
        OCO_API_KEY: 'library-key',
        OCO_API_URL: apiUrl,
        ...SPLIT_LIMITS
      }
    });

    expect(requests.length).toBeGreaterThan(2);
    expect(message.split('\n\n')).toEqual(
      Array(requests.length - 1).fill('feat: add values')
    );
  });

  it('rejects a split diff when every chunk message is empty', async () => {
    respond = () => completion('');

    await expect(
      generateCommitMessage(LARGE_DIFF, {
        config: {
          OCO_API_KEY: 'library-key',
          OCO_API_URL: apiUrl,
          ...SPLIT_LIMITS
        }
      })
    ).rejects.toThrow(GenerateCommitMessageErrorEnum.emptyMessage);
    expect(requests.length).toBeGreaterThan(1);
  });

  it.each([
    { name: 'the API key', config: {}, authorization: 'Bearer library-key' },
    {
      name: 'no key when none is set',
      config: { OCO_API_KEY: undefined },
      authorization: undefined
    },
    {
      name: 'a custom authorization header instead of the key',
      config: { OCO_API_CUSTOM_HEADERS: '{"authorization":"Basic custom"}' },
      authorization: 'Basic custom'
    }
  ])('sends Ollama $name', async ({ config, authorization }) => {
    respond = () => PROVIDER_RESPONSES.ollama;

    await generateCommitMessage(DIFF, {
      config: {
        OCO_AI_PROVIDER: 'ollama',
        OCO_API_KEY: 'library-key',
        OCO_API_URL: apiUrl,
        ...config
      }
    });

    expect(requests[0].authorization).toBe(authorization);
  });

  describe.each([
    {
      route: 'through OCO_PROXY despite NO_PROXY',
      configure: () => {
        process.env.NO_PROXY = '127.0.0.1';
        return { OCO_PROXY: proxy.url };
      },
      usesProxy: true
    },
    {
      route: 'through HTTPS_PROXY',
      configure: () => {
        process.env.HTTPS_PROXY = proxy.url;
      },
      usesProxy: true
    },
    ...['NO_PROXY', 'no_proxy'].map((variable) => ({
      route: `directly to a host in ${variable}`,
      configure: () => {
        process.env.HTTPS_PROXY = proxy.url;
        process.env[variable] = 'other.example, 127.0.0.1';
      },
      usesProxy: false
    })),
    {
      route: 'directly with HTTPS_PROXY and an OCO_PROXY of null',
      configure: () => {
        process.env.HTTPS_PROXY = proxy.url;
        return { OCO_PROXY: null };
      },
      usesProxy: false
    },
    ...[
      'socks5://127.0.0.1:9',
      '127.0.0.1:9',
      'http://user:100%@127.0.0.1:9'
    ].map((url) => ({
      route: `directly with the unsupported HTTPS_PROXY ${url}`,
      configure: () => {
        process.env.HTTPS_PROXY = url;
      },
      usesProxy: false
    }))
  ])('sends requests $route', ({ configure, usesProxy }) => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    afterAll(() => {
      warn.mockRestore();
    });

    it.each(Object.entries(PROVIDER_RESPONSES))(
      'for %s',
      async (provider, response) => {
        respond = () => response;

        const message = await generateCommitMessage(DIFF, {
          config: {
            OCO_AI_PROVIDER: provider,
            OCO_API_KEY: 'library-key',
            OCO_API_URL: apiUrl,
            ...configure()
          }
        });

        expect(message).toBe(PROXIED_MESSAGE);
        expect(proxy.targets).toEqual(usesProxy ? [apiHost] : []);
        expect(requests).toHaveLength(1);
      }
    );

    // The Azure SDK accepts only HTTPS URLs, and the API double has no
    // certificate. The TLS handshake fails, but the connection shows the route.
    it('for azure', async () => {
      await expect(
        generateCommitMessage(DIFF, {
          config: {
            OCO_AI_PROVIDER: 'azure',
            OCO_API_KEY: 'library-key',
            OCO_API_URL: `https://${apiHost}`,
            ...configure()
          }
        })
      ).rejects.toThrow('EPROTO');

      expect(proxy.targets).toEqual(usesProxy ? [apiHost] : []);
      expect(connections).toBe(1);
    });
  });

  it('warns once about an unsupported HTTPS_PROXY', async () => {
    jest.resetModules();
    const library = await import('../../src/index');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.HTTPS_PROXY = 'socks5://user:test-proxy-password@127.0.0.1:9';

    try {
      for (let call = 0; call < 2; call++) {
        await library.generateCommitMessage(DIFF, {
          config: { OCO_API_KEY: 'library-key', OCO_API_URL: apiUrl }
        });
      }

      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('HTTPS_PROXY');
      expect(warn.mock.calls[0][0]).not.toContain('test-proxy-password');
    } finally {
      warn.mockRestore();
    }
  });

  it.each(['openai', 'mistral', 'anthropic', 'ollama', 'azure'])(
    'rejects an unsupported OCO_PROXY for %s',
    async (provider) => {
      const error = await generateCommitMessage(DIFF, {
        config: {
          OCO_AI_PROVIDER: provider,
          OCO_API_KEY: 'library-key',
          OCO_API_URL: apiUrl,
          OCO_PROXY: 'socks5://user:test-proxy-password@127.0.0.1:9'
        }
      }).catch((error: Error) => error.message);

      expect(error).toContain('OCO_PROXY');
      expect(error).not.toContain('test-proxy-password');
      expect(connections).toBe(0);
    }
  );

  it.each([
    ['an empty diff', ' \n', {}, 'The diff is empty.'],
    [
      'an unknown provider',
      DIFF,
      { OCO_AI_PROVIDER: 'unknown' },
      'OCO_AI_PROVIDER "unknown" is not supported.'
    ],
    [
      'an unsupported language',
      DIFF,
      { OCO_LANGUAGE: 'Klingon' },
      'OCO_LANGUAGE "Klingon" is not supported.'
    ],
    [
      'OCO_PROXY with the gemini provider',
      DIFF,
      {
        OCO_AI_PROVIDER: 'gemini',
        OCO_API_URL: CLOSED_URL,
        OCO_PROXY: CLOSED_URL
      },
      'OCO_PROXY is not supported with OCO_AI_PROVIDER "gemini".'
    ]
  ])('rejects %s', async (_, diff, config, error) => {
    await expect(generateCommitMessage(diff, { config })).rejects.toThrow(
      error
    );
    expect(requests).toHaveLength(0);
  });
});
