import { jest } from '@jest/globals';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import * as os from 'os';
import { join } from 'path';

const testHome = mkdtempSync(join(os.tmpdir(), 'opencommit-setup-'));
const select = jest.fn();
const text = jest.fn();
const password = jest.fn();

jest.unstable_mockModule('os', () => ({
  ...os,
  default: { ...os.default, homedir: () => testHome },
  homedir: () => testHome
}));
jest.unstable_mockModule('@clack/prompts', () => ({
  intro: jest.fn(),
  outro: jest.fn(),
  select,
  text,
  password,
  isCancel: (value: unknown) => typeof value === 'symbol',
  spinner: () => ({ start: jest.fn(), stop: jest.fn() })
}));

const { getConfig, getGlobalConfig } =
  await import('../../src/commands/config');
const { runSetup } = await import('../../src/commands/setup');
const { fetchModelsForProvider } = await import('../../src/utils/modelCache');

const configPath = join(testHome, '.opencommit');
const envPath = join(testHome, '.env');

// Setup never reaches a real provider in these tests.
const fetch = jest.spyOn(globalThis, 'fetch');

beforeEach(() => {
  jest.clearAllMocks();
  fetch.mockRejectedValue(new Error('Unexpected request'));
  rmSync(join(testHome, '.opencommit-models.json'), { force: true });
});

afterAll(() => {
  fetch.mockRestore();
  rmSync(testHome, { force: true, recursive: true });
});

it.each(['ollama', 'openrouter'])(
  'sets up OpenRouter with existing settings from %s',
  async (previousProvider) => {
    const model = 'openai/gpt-4o-mini';
    writeFileSync(
      configPath,
      [
        `OCO_AI_PROVIDER=${previousProvider}`,
        'OCO_API_URL=https://configured.example/v1',
        'OCO_API_CUSTOM_HEADERS={"X-Provider":"configured"}'
      ].join('\n')
    );
    fetch.mockResolvedValueOnce(
      Response.json({ data: [{ id: model, context_length: 1 }] })
    );
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      OCO_API_KEY: '',
      OCO_API_URL: 'https://temporary.example/v1'
    });
    select
      .mockResolvedValueOnce('other')
      .mockResolvedValueOnce('openrouter')
      .mockResolvedValueOnce(model);
    password.mockResolvedValueOnce('openrouter-test-key');

    try {
      await expect(runSetup()).resolves.toBe(true);
      expect(getConfig({ envPath })).toMatchObject({
        OCO_API_KEY: 'openrouter-test-key',
        OCO_API_URL: 'https://temporary.example/v1'
      });
    } finally {
      env.restore();
    }

    const savedConfig = getGlobalConfig();
    expect(savedConfig).toMatchObject({
      OCO_AI_PROVIDER: 'openrouter',
      OCO_API_KEY: 'openrouter-test-key',
      OCO_MODEL: model
    });
    expect(savedConfig).not.toHaveProperty('OCO_API_URL');
    expect(savedConfig).not.toHaveProperty('OCO_API_CUSTOM_HEADERS');
  }
);

it('keeps a new OpenAI key away from the saved gateway', async () => {
  const gatewayUrl = 'https://gateway.example/v1';
  writeFileSync(
    configPath,
    [
      'OCO_AI_PROVIDER=openai',
      'OCO_API_KEY=old-gateway-key',
      `OCO_API_URL=${gatewayUrl}`,
      'OCO_API_CUSTOM_HEADERS={"X-Provider":"gateway"}',
      'OCO_LANGUAGE=fr'
    ].join('\n')
  );
  // The gateway models are in the cache, for example after oco models.
  fetch.mockResolvedValueOnce(
    Response.json({ data: [{ id: 'vendor/gateway-model' }] })
  );
  await fetchModelsForProvider('openai', 'old-gateway-key', gatewayUrl);
  fetch.mockClear();

  fetch.mockResolvedValueOnce(Response.json({ data: [{ id: 'gpt-4o' }] }));
  select.mockResolvedValueOnce('openai').mockResolvedValueOnce('gpt-4o');
  password.mockResolvedValueOnce('new-openai-key');

  await expect(runSetup()).resolves.toBe(true);

  expect(fetch.mock.calls).toEqual([
    [
      'https://api.openai.com/v1/models',
      { headers: { Authorization: 'Bearer new-openai-key' } }
    ]
  ]);
  expect(JSON.stringify(select.mock.calls)).not.toContain('gateway-model');

  const savedConfig = getGlobalConfig();
  expect(savedConfig).toMatchObject({
    OCO_AI_PROVIDER: 'openai',
    OCO_API_KEY: 'new-openai-key',
    OCO_MODEL: 'gpt-4o',
    OCO_LANGUAGE: 'fr'
  });
  expect(savedConfig).not.toHaveProperty('OCO_API_URL');
  expect(savedConfig).not.toHaveProperty('OCO_API_CUSTOM_HEADERS');
});

it('saves the endpoint that Azure needs', async () => {
  const endpoint = 'https://new-resource.openai.azure.com';
  writeFileSync(
    configPath,
    [
      'OCO_AI_PROVIDER=azure',
      'OCO_API_KEY=old-azure-key',
      'OCO_API_URL=https://old-resource.openai.azure.com'
    ].join('\n')
  );
  select
    .mockResolvedValueOnce('other')
    .mockResolvedValueOnce('azure')
    .mockResolvedValueOnce('test-deployment');
  text.mockResolvedValueOnce(endpoint);
  password.mockResolvedValueOnce('new-azure-key');

  await expect(runSetup()).resolves.toBe(true);

  expect(getGlobalConfig()).toMatchObject({
    OCO_AI_PROVIDER: 'azure',
    OCO_API_KEY: 'new-azure-key',
    OCO_API_URL: endpoint,
    OCO_MODEL: 'test-deployment'
  });
});

it('clears the saved endpoint in the MLX setup, which asks for no URL', async () => {
  writeFileSync(
    configPath,
    'OCO_AI_PROVIDER=mlx\nOCO_API_URL=http://127.0.0.1:8888'
  );
  select.mockResolvedValueOnce('mlx');
  text.mockResolvedValueOnce('local-model');

  await expect(runSetup()).resolves.toBe(true);

  expect(getGlobalConfig()).toMatchObject({ OCO_MODEL: 'local-model' });
  expect(getGlobalConfig()).not.toHaveProperty('OCO_API_URL');
});

it('keeps the new endpoint selected in the llama.cpp setup wizard', async () => {
  writeFileSync(
    configPath,
    [
      'OCO_AI_PROVIDER=openrouter',
      'OCO_API_URL=https://configured.example/v1',
      'OCO_API_CUSTOM_HEADERS={"X-Provider":"configured"}'
    ].join('\n')
  );
  select.mockResolvedValueOnce('llamacpp');
  const apiUrl = 'http://127.0.0.1:8888';
  text.mockResolvedValueOnce(apiUrl);

  await expect(runSetup()).resolves.toBe(true);

  expect(getGlobalConfig()).toMatchObject({
    OCO_AI_PROVIDER: 'llamacpp',
    OCO_API_URL: apiUrl,
    OCO_MODEL: ''
  });
  expect(getGlobalConfig().OCO_API_CUSTOM_HEADERS).toBeUndefined();
});
