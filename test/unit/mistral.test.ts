import { OpenAI } from 'openai';
import {
  DEFAULT_CONFIG,
  OCO_AI_PROVIDER_ENUM
} from '../../src/commands/config';
import { getEngine } from '../../src/utils/engine';
import { AuthenticationError } from '../../src/utils/errors';

describe('Mistral provider', () => {
  const mistralConfig = {
    ...DEFAULT_CONFIG,
    OCO_AI_PROVIDER: OCO_AI_PROVIDER_ENUM.MISTRAL,
    OCO_MODEL: 'ministral-8b-latest',
    OCO_API_KEY: 'test-mistral-key',
    OCO_API_URL: undefined,
    OCO_TOKENS_MAX_OUTPUT: 256
  };

  const messages: Array<OpenAI.Chat.Completions.ChatCompletionMessageParam> = [
    { role: 'system', content: 'system message' },
    { role: 'user', content: 'diff --git a/file b/file' }
  ];

  const mockResponse = (body: object, status = 200) =>
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json(body, { status }));

  const completion = {
    id: 'test-completion',
    object: 'chat.completion',
    model: 'ministral-8b-latest',
    created: 1,
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: 'feat(mistral): send the diff' },
        finish_reason: 'stop'
      }
    ]
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('sends the completion to the Mistral API with its default temperature', async () => {
    const fetch = mockResponse(completion);

    const result =
      await getEngine(mistralConfig).generateCommitMessage(messages);

    expect(result).toBe('feat(mistral): send the diff');
    const request = new Request(...fetch.mock.calls[0]);
    expect(request.url).toBe('https://api.mistral.ai/v1/chat/completions');
    expect(request.headers.get('authorization')).toBe(
      'Bearer test-mistral-key'
    );
    const body = await request.json();
    expect(body).toMatchObject({
      model: 'ministral-8b-latest',
      messages,
      max_tokens: 256,
      top_p: 0.1
    });
    expect(body).not.toHaveProperty('temperature');
  });

  it.each(['https://mistral.example', 'https://mistral.example/'])(
    'adds the API version to the OCO_API_URL %s',
    async (url) => {
      const fetch = mockResponse(completion);

      await getEngine({
        ...mistralConfig,
        OCO_API_URL: url
      }).generateCommitMessage(messages);

      expect(new Request(...fetch.mock.calls[0]).url).toBe(
        'https://mistral.example/v1/chat/completions'
      );
    }
  );

  it('keeps the details of an API error', async () => {
    mockResponse(
      { object: 'error', message: 'Invalid model: test', code: '1500' },
      400
    );

    await expect(
      getEngine(mistralConfig).generateCommitMessage(messages)
    ).rejects.toThrow('Invalid model: test');
  });

  it('reports a rejected key as an authentication error', async () => {
    mockResponse({ message: 'Unauthorized', request_id: 'test' }, 401);

    await expect(
      getEngine(mistralConfig).generateCommitMessage(messages)
    ).rejects.toThrow(AuthenticationError);
  });
});
