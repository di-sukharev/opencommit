import { OllamaEngine } from '../../src/engine/ollama';

describe('OllamaEngine', () => {
  it('sends think=false when configured', async () => {
    const engine = new OllamaEngine({
      apiKey: 'ollama',
      model: 'qwen3.5:2b',
      maxTokensOutput: 500,
      maxTokensInput: 4096,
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
      })
    );
  });

  it('omits think when not configured', async () => {
    const engine = new OllamaEngine({
      apiKey: 'ollama',
      model: 'qwen3.5:2b',
      maxTokensOutput: 500,
      maxTokensInput: 4096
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
      expect.not.objectContaining({
        think: expect.anything()
      })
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
    const engine = new OllamaEngine({ model: 'qwen2.5-coder' });
    engine.client = {
      post: jest.fn().mockResolvedValue({ data: { message: { content } } })
    } as any;

    await expect(
      engine.generateCommitMessage([{ role: 'user', content: 'diff' }])
    ).resolves.toBe(expected);
  });
});
