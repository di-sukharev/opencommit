import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { OllamaEngine } from '../../src/engine/ollama';

describe('OllamaEngine', () => {
  const config = {
    apiKey: 'ollama',
    model: 'qwen2.5-coder',
    maxTokensOutput: 500,
    maxTokensInput: 4096
  };

  it('sends think=false when configured', async () => {
    const engine = new OllamaEngine({
      ...config,
      ollamaThink: false
    });

    const post = jest.fn().mockResolvedValue({
      data: {
        message: {
          content: 'feat: add support for ollama think config'
        }
      }
    });

    engine.client = { post } as any;

    await engine.generateCommitMessage([
      { role: 'user', content: 'diff --git a/file b/file' }
    ]);

    expect(post).toHaveBeenCalledWith(
      'http://localhost:11434/api/chat',
      expect.objectContaining({
        think: false
      }),
      { signal: expect.any(AbortSignal) }
    );
  });

  it('omits think when not configured', async () => {
    const engine = new OllamaEngine(config);

    const post = jest.fn().mockResolvedValue({
      data: {
        message: {
          content: 'feat: add support for ollama think config'
        }
      }
    });

    engine.client = { post } as any;

    await engine.generateCommitMessage([
      { role: 'user', content: 'diff --git a/file b/file' }
    ]);

    expect(post).toHaveBeenCalledWith(
      'http://localhost:11434/api/chat',
      expect.not.objectContaining({
        think: expect.anything()
      }),
      { signal: expect.any(AbortSignal) }
    );
  });

  it.each([
    ['plain text', 'fix(auth): refresh token', 'fix(auth): refresh token'],
    [
      'a multi-line message',
      'fix(auth): refresh token\n\n- retry once\n- log failures',
      'fix(auth): refresh token\n\n- retry once\n- log failures'
    ],
    [
      'a message with a fenced JSON example',
      'docs: show reply\n\n```json\n{"response": "ok"}\n```',
      'docs: show reply\n\n```json\n{"response": "ok"}\n```'
    ],
    [
      'fenced JSON with a response field',
      '```json\n{\n  "response": "fix: a \\"b\\"\\n\\n- c"\n}\n```',
      'fix: a "b"\n\n- c'
    ],
    [
      'fenced JSON with a content field',
      '```json\n{"content": "fix: a"}\n```',
      'fix: a'
    ],
    [
      'fenced JSON on one line without a language',
      '``` {"response": "fix: a"} ```',
      'fix: a'
    ],
    [
      'fenced JSON after a think block',
      '<think>hmm</think>\n```json\n{"response": "\\nfix: a\\n"}\n```',
      'fix: a'
    ],
    [
      'malformed fenced JSON',
      '```json\n{"response": "fix: a\n```',
      '```json\n{"response": "fix: a\n```'
    ],
    [
      'invalid JSON between braces',
      '```json\n{"response": fix}\n```',
      '```json\n{"response": fix}\n```'
    ],
    [
      'fenced JSON without a string message',
      '```json\n{"response": null, "feat": "a"}\n```',
      '```json\n{"response": null, "feat": "a"}\n```'
    ],
    [
      'a refusal in fenced JSON',
      '```json\n{"response": "I\'m sorry, but I can\'t assist."}\n```',
      "I'm sorry, but I can't assist."
    ],
    ['an empty message in fenced JSON', '```json\n{"response": ""}\n```', ''],
    ['an empty reply', '', ''],
    ['a reply without content', undefined, undefined]
  ])('handles %s', async (_, content, expected) => {
    const engine = new OllamaEngine(config);
    engine.client = {
      post: jest.fn().mockResolvedValue({ data: { message: { content } } })
    } as any;

    await expect(
      engine.generateCommitMessage([{ role: 'user', content: 'diff' }])
    ).resolves.toBe(expected);
  });

  describe('request timeouts and connection failures', () => {
    const messages = [{ role: 'user' as const, content: 'diff' }];
    let server: Server;
    let host: string;

    beforeEach(async () => {
      server = createServer(() => {
        // Keeps the request open and never replies.
      });
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
      );
      host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterEach(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });

    it('stops at the configured timeout and names the server', async () => {
      const engine = new OllamaEngine({
        ...config,
        baseURL: `http://user:secret@${host}`,
        ollamaTimeout: 1
      });

      const error = await engine
        .generateCommitMessage(messages)
        .catch((error) => error);

      expect(error.message).toContain(`http://${host} `);
      expect(error.message).toContain('OCO_OLLAMA_TIMEOUT');
      expect(error.message).not.toContain('secret');
    });

    it('limits the whole request even when the server keeps sending data', async () => {
      server.once('request', (_, response) => {
        response.write(' ');
        const interval = setInterval(() => response.write(' '), 100);
        const finish = setTimeout(() => {
          response.end(JSON.stringify({ message: { content: 'fix: late' } }));
        }, 2000);
        response.on('close', () => {
          clearInterval(interval);
          clearTimeout(finish);
        });
      });
      const engine = new OllamaEngine({
        ...config,
        baseURL: `http://${host}`,
        ollamaTimeout: 1
      });

      await expect(engine.generateCommitMessage(messages)).rejects.toThrow(
        'OCO_OLLAMA_TIMEOUT'
      );
    });

    it('names the server when the connection fails', async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      const engine = new OllamaEngine({
        ...config,
        baseURL: `http://${host}`
      });

      await expect(engine.generateCommitMessage(messages)).rejects.toThrow(
        `http://${host} (connect ECONNREFUSED`
      );
    });

    it('has a timeout by default', () => {
      const engine = new OllamaEngine(config);

      expect(engine.config.ollamaTimeout).toBe(600);
    });
  });
});
