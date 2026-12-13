import { OpenAI } from 'openai';
import {
  DEFAULT_CONFIG,
  getConfig,
  OCO_AI_PROVIDER_ENUM
} from '../../src/commands/config';
import { GroqEngine } from '../../src/engine/groq';
import { OpenAiEngine } from '../../src/engine/openAi';
import { getEngine } from '../../src/utils/engine';
import { prepareFile } from './utils';

describe('OpenAiEngine', () => {
  const baseConfig = {
    apiKey: 'test-openai-key',
    maxTokensInput: 4096,
    maxTokensOutput: 256,
    tokensMaxReasoning: 1024
  };

  const messages: Array<OpenAI.Chat.Completions.ChatCompletionMessageParam> = [
    { role: 'system', content: 'system message' },
    { role: 'user', content: 'diff --git a/file b/file' }
  ];

  it('uses the configured key with the OpenAI organization and project of the environment', () => {
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      OPENAI_API_KEY: 'test-ambient-openai-key',
      OPENAI_ORG_ID: 'test-openai-org',
      OPENAI_PROJECT_ID: 'test-openai-project'
    });

    try {
      const engine = getEngine({
        ...DEFAULT_CONFIG,
        OCO_API_KEY: 'test-configured-key'
      }) as OpenAiEngine;

      expect(engine.client.apiKey).toBe('test-configured-key');
      expect(engine.client.organization).toBe('test-openai-org');
      expect(engine.client.project).toBe('test-openai-project');
    } finally {
      env.restore();
    }
  });

  describe.each([
    OCO_AI_PROVIDER_ENUM.DEEPSEEK,
    OCO_AI_PROVIDER_ENUM.GROQ,
    OCO_AI_PROVIDER_ENUM.MINIMAX,
    OCO_AI_PROVIDER_ENUM.MISTRAL
  ])('with the OpenAI-compatible %s provider', (provider) => {
    let env: jest.ReplaceProperty<NodeJS.ProcessEnv>;

    beforeEach(() => {
      env = jest.replaceProperty(process, 'env', {
        ...process.env,
        OPENAI_API_KEY: 'test-ambient-openai-key',
        OPENAI_ORG_ID: 'test-openai-org',
        OPENAI_PROJECT_ID: 'test-openai-project'
      });
    });

    afterEach(() => {
      env.restore();
    });

    it('requires its own key instead of OPENAI_API_KEY', () => {
      expect(() =>
        getEngine({
          ...DEFAULT_CONFIG,
          OCO_AI_PROVIDER: provider,
          OCO_API_KEY: undefined
        })
      ).toThrow(new RegExp(provider, 'i'));
    });

    it('does not send the OpenAI organization and project', () => {
      const engine = getEngine({
        ...DEFAULT_CONFIG,
        OCO_AI_PROVIDER: provider,
        OCO_API_KEY: `test-${provider}-key`
      }) as OpenAiEngine;

      expect(engine.client.apiKey).toBe(`test-${provider}-key`);
      expect(engine.client.organization).toBeNull();
      expect(engine.client.project).toBeNull();
    });
  });

  it.each([
    OCO_AI_PROVIDER_ENUM.OPENAI,
    OCO_AI_PROVIDER_ENUM.DEEPSEEK,
    OCO_AI_PROVIDER_ENUM.GROQ,
    OCO_AI_PROVIDER_ENUM.MINIMAX,
    OCO_AI_PROVIDER_ENUM.MISTRAL
  ])(
    'sends only the key and the headers of the config to %s',
    async (provider) => {
      const env = jest.replaceProperty(process, 'env', {
        ...process.env,
        OPENAI_ADMIN_KEY: 'test-ambient-admin-key',
        OPENAI_CUSTOM_HEADERS:
          'Authorization: Bearer test-ambient-key\nx-ambient: test'
      });
      const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
        Response.json({
          choices: [{ message: { content: 'fix: send the config' } }]
        })
      );

      try {
        await getEngine({
          ...DEFAULT_CONFIG,
          OCO_AI_PROVIDER: provider,
          OCO_API_KEY: 'test-configured-key',
          OCO_API_CUSTOM_HEADERS: '{"x-configured":"test"}'
        }).generateCommitMessage(messages);

        const headers = new Headers(fetch.mock.calls[0][1]?.headers);
        expect(headers.get('authorization')).toBe('Bearer test-configured-key');
        expect(headers.get('x-configured')).toBe('test');
        expect(headers.has('x-ambient')).toBe(false);
      } finally {
        fetch.mockRestore();
        env.restore();
      }
    }
  );

  it('uses max_completion_tokens for reasoning models', async () => {
    const engine = new OpenAiEngine({
      ...baseConfig,
      model: 'o3-mini'
    });

    const create = jest
      .spyOn(engine.client.chat.completions, 'create')
      .mockResolvedValue({
        choices: [{ message: { content: 'feat(openai): reasoning path' } }]
      } as any);

    await engine.generateCommitMessage(messages);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'o3-mini',
        max_completion_tokens: 1024
      })
    );
    expect(create).toHaveBeenCalledWith(
      expect.not.objectContaining({
        max_tokens: expect.anything()
      })
    );
  });

  it('uses max_tokens and sampling params for non-reasoning models', async () => {
    const engine = new OpenAiEngine({
      ...baseConfig,
      model: 'gpt-4o-mini'
    });

    const create = jest
      .spyOn(engine.client.chat.completions, 'create')
      .mockResolvedValue({
        choices: [{ message: { content: 'feat(openai): standard path' } }]
      } as any);

    await engine.generateCommitMessage(messages);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gpt-4o-mini',
        max_tokens: 256,
        temperature: 0,
        top_p: 0.1
      })
    );
    expect(create).toHaveBeenCalledWith(
      expect.not.objectContaining({
        max_completion_tokens: expect.anything()
      })
    );
  });

  it.each([
    {
      model: 'gpt-6-luna',
      isReasoning: undefined,
      expected: { max_completion_tokens: 256, reasoning_effort: 'none' }
    },
    {
      model: 'gpt-6-luna',
      isReasoning: false,
      expected: { max_completion_tokens: 256, reasoning_effort: 'none' }
    },
    {
      model: 'gpt-6-luna',
      isReasoning: true,
      expected: { max_completion_tokens: 1024 }
    },
    {
      model: 'gpt-6.1-terra',
      isReasoning: undefined,
      expected: { max_completion_tokens: 256, reasoning_effort: 'none' }
    },
    {
      model: 'gpt-6.1-sol',
      isReasoning: undefined,
      expected: { max_completion_tokens: 1024 }
    },
    {
      model: 'gpt-5.6-sol',
      isReasoning: undefined,
      expected: { max_completion_tokens: 1024 }
    }
  ])(
    'sends only supported params to $model with isReasoning=$isReasoning',
    async ({ model, isReasoning, expected }) => {
      const engine = new OpenAiEngine({ ...baseConfig, model, isReasoning });
      const create = jest
        .spyOn(engine.client.chat.completions, 'create')
        .mockResolvedValue({
          choices: [{ message: { content: 'feat(openai): current model' } }]
        } as any);

      await engine.generateCommitMessage(messages);

      expect(create).toHaveBeenCalledWith({ model, messages, ...expected });
    }
  );

  it('forces standard params when isReasoning is explicitly false', async () => {
    const engine = new OpenAiEngine({
      ...baseConfig,
      model: 'o3-mini',
      isReasoning: false
    });

    const create = jest
      .spyOn(engine.client.chat.completions, 'create')
      .mockResolvedValue({
        choices: [{ message: { content: 'feat(openai): forced standard' } }]
      } as any);

    await engine.generateCommitMessage(messages);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'o3-mini',
        max_tokens: 256,
        temperature: 0,
        top_p: 0.1
      })
    );
  });

  it('throws TOO_MUCH_TOKENS error when input exceeds token limit boundary', async () => {
    const engine = new OpenAiEngine({
      ...baseConfig,
      model: 'o3-mini',
      maxTokensInput: 1024,
      tokensMaxReasoning: 1024
      // 1024 (input) - 1024 (reasoning limit) leaves 0 tokens for the prompt.
      // This guarantees the request will exceed the allowed boundary.
    });

    await expect(engine.generateCommitMessage(messages)).rejects.toThrow(
      /TOO_MUCH_TOKENS/
    );
  });

  it('forces reasoning params when isReasoning is explicitly true', async () => {
    const engine = new OpenAiEngine({
      ...baseConfig,
      model: 'gpt-4',
      isReasoning: true
    });

    const create = jest
      .spyOn(engine.client.chat.completions, 'create')
      .mockResolvedValue({
        choices: [{ message: { content: 'feat(openai): forced reasoning' } }]
      } as any);

    await engine.generateCommitMessage(messages);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gpt-4',
        max_completion_tokens: 1024
      })
    );
  });

  it('uses max_completion_tokens for Groq gpt-oss reasoning models', async () => {
    const engine = new GroqEngine({
      ...baseConfig,
      model: 'openai/gpt-oss-120b'
    });

    const create = jest
      .spyOn(engine.client.chat.completions, 'create')
      .mockResolvedValue({
        choices: [{ message: { content: 'feat(groq): reasoning path' } }]
      } as any);

    await engine.generateCommitMessage(messages);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'openai/gpt-oss-120b',
        max_completion_tokens: 1024
      })
    );
    expect(create).toHaveBeenCalledWith(
      expect.not.objectContaining({
        max_tokens: expect.anything()
      })
    );
  });

  it('auto-detects a reasoning model through the real default config and engine path', async () => {
    const envFile = await prepareFile('.env', '');

    try {
      const config = getConfig({
        envPath: envFile.filePath,
        globalPath: `${envFile.filePath}.missing`
      });
      config.OCO_MODEL = 'o3-mini';
      config.OCO_API_KEY = 'test-key';

      expect(config.OCO_REASONING).toBeUndefined();
      expect(config.OCO_REASONING_MAX_TOKENS).toBe(1000);

      const engine = getEngine(config) as OpenAiEngine;
      const create = jest
        .spyOn(engine.client.chat.completions, 'create')
        .mockResolvedValue({
          choices: [{ message: { content: 'feat(default): success' } }]
        } as any);

      const result = await engine.generateCommitMessage(messages);

      expect(result).toBe('feat(default): success');
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'o3-mini',
          max_completion_tokens: 1000
        })
      );
    } finally {
      await envFile.cleanup();
    }
  });
});
