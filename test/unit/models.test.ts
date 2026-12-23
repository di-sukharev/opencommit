import { jest } from '@jest/globals';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import * as os from 'os';
import { join } from 'path';

const testHome = mkdtempSync(join(os.tmpdir(), 'opencommit-models-'));

jest.unstable_mockModule('os', () => ({
  ...os,
  default: { ...os.default, homedir: () => testHome },
  homedir: () => testHome
}));
jest.unstable_mockModule('@clack/prompts', () => ({
  intro: jest.fn(),
  outro: jest.fn(),
  spinner: () => ({ start: jest.fn(), stop: jest.fn() })
}));

const { MODEL_LIST } = await import('../../src/commands/config');
const { modelsCommand } = await import('../../src/commands/models');
const { fetchModelsForProvider } = await import('../../src/utils/modelCache');
const apiKey = 'test-provider-key';

afterAll(() => {
  rmSync(testHome, { force: true, recursive: true });
});

const apiUrl = 'https://gateway.example/v1';

it.each([
  ['anthropic', `${apiUrl}/v1/models`],
  ['mistral', `${apiUrl}/v1/models`],
  ['deepseek', `${apiUrl}/models`],
  ['minimax', `${apiUrl}/models`]
])(
  'sends the %s key only to the configured URL',
  async (provider, modelsUrl) => {
    const fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json({ data: [] }));

    try {
      await fetchModelsForProvider(provider, apiKey, `${apiUrl}/`, true);
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([modelsUrl]);
    } finally {
      fetch.mockRestore();
    }
  }
);

it.each([
  {
    configured: 'deepseek',
    requested: 'openai',
    requests: []
  },
  {
    configured: 'openai',
    requested: 'OpenAI',
    requests: [
      [
        'https://api.openai.com/v1/models',
        { headers: { Authorization: `Bearer ${apiKey}` } }
      ]
    ]
  },
  {
    configured: undefined,
    requested: undefined,
    requests: [
      [
        'https://api.openai.com/v1/models',
        { headers: { Authorization: `Bearer ${apiKey}` } }
      ]
    ]
  },
  {
    configured: 'openai',
    apiUrl,
    requested: undefined,
    requests: [
      [`${apiUrl}/models`, { headers: { Authorization: `Bearer ${apiKey}` } }]
    ]
  },
  {
    configured: 'openai',
    apiUrl,
    requested: 'Ollama',
    requests: [['http://localhost:11434/api/tags']]
  }
])(
  'refreshes models for $requested with $configured at $apiUrl configured',
  async ({ configured, apiUrl, requested, requests }) => {
    writeFileSync(
      join(testHome, '.opencommit'),
      [
        `OCO_API_KEY=${apiKey}`,
        configured && `OCO_AI_PROVIDER=${configured}`,
        apiUrl && `OCO_API_URL=${apiUrl}`
      ]
        .filter(Boolean)
        .join('\n')
    );
    const env = jest.replaceProperty(process, 'env', {});
    const fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json({ data: [] }));
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});

    try {
      await modelsCommand.callback!({
        flags: { refresh: true, provider: requested }
      });
      expect(fetch.mock.calls).toEqual(requests);
    } finally {
      log.mockRestore();
      fetch.mockRestore();
      env.restore();
    }
  }
);

describe('the model cache', () => {
  const configPath = join(testHome, '.opencommit');
  const cachePath = join(testHome, '.opencommit-models.json');
  let fetch: jest.SpiedFunction<typeof globalThis.fetch>;

  const runModels = async (
    apiUrl?: string,
    refresh = false,
    provider?: string
  ) => {
    writeFileSync(
      configPath,
      [
        'OCO_AI_PROVIDER=openai',
        `OCO_API_KEY=${apiKey}`,
        apiUrl && `OCO_API_URL=${apiUrl}`
      ]
        .filter(Boolean)
        .join('\n')
    );
    const env = jest.replaceProperty(process, 'env', {});
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await modelsCommand.callback!({ flags: { refresh, provider } });
      return log.mock.calls.join('\n');
    } finally {
      log.mockRestore();
      env.restore();
    }
  };

  beforeEach(() => {
    rmSync(cachePath, { force: true });
    fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () =>
        Response.json({ data: [{ id: 'gpt-gateway' }] })
      );
  });

  afterEach(() => {
    fetch.mockRestore();
  });

  it('lists MiniMax-M4 without a cached model list', async () => {
    const output = await runModels(undefined, false, 'minimax');
    expect(output).toContain('MiniMax-M4');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shows a list only for the URL that returned it', async () => {
    await runModels(apiUrl, true);

    expect(await runModels(apiUrl)).toContain('gpt-gateway');
    expect(await runModels('https://other.example/v1')).not.toContain(
      'gpt-gateway'
    );
    expect(await runModels()).not.toContain('gpt-gateway');
  });

  it('keeps the lists of other URLs when it refreshes one URL', async () => {
    await runModels(apiUrl, true);
    fetch.mockImplementation(async () =>
      Response.json({ data: [{ id: 'gpt-default' }] })
    );
    await runModels(undefined, true);

    expect(await runModels(apiUrl)).toContain('gpt-gateway');
    expect(await runModels()).toContain('gpt-default');
  });

  it('updates the same list when the provider name changes case', async () => {
    await runModels(undefined, true);
    fetch.mockImplementation(async () =>
      Response.json({ data: [{ id: 'gpt-new' }] })
    );
    await runModels(undefined, true, 'OpenAI');

    expect(await runModels()).toContain('gpt-new');
  });

  it('expires each list seven days after its own refresh', async () => {
    const start = Date.now();
    const day = 24 * 60 * 60 * 1000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    try {
      await runModels(apiUrl, true);
      clock.mockReturnValue(start + 6 * day);
      await runModels(undefined, true);
      clock.mockReturnValue(start + 7 * day);
      fetch.mockClear();

      await fetchModelsForProvider('openai', apiKey, apiUrl);
      await fetchModelsForProvider('openai', apiKey);
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([
        `${apiUrl}/models`
      ]);
    } finally {
      clock.mockRestore();
    }
  });

  it('fetches the models of a URL without a cached list', async () => {
    await fetchModelsForProvider('openai', apiKey, apiUrl);
    await fetchModelsForProvider('openai', apiKey, apiUrl);
    await fetchModelsForProvider('openai', apiKey);

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${apiUrl}/models`,
      'https://api.openai.com/v1/models'
    ]);
  });

  it.each([
    ['an interrupted refresh', '{}'],
    [
      'an older version',
      JSON.stringify({
        timestamp: Date.now(),
        models: { openai: ['gpt-old-cache'] }
      })
    ]
  ])('ignores the file of %s', async (_, content) => {
    writeFileSync(cachePath, content);

    const output = await runModels();
    expect(output).toContain(MODEL_LIST.openai[0]);
    expect(output).not.toContain('gpt-old-cache');

    await expect(fetchModelsForProvider('openai', apiKey)).resolves.toEqual([
      'gpt-gateway'
    ]);
    expect(await runModels()).toContain('gpt-gateway');
  });
});
