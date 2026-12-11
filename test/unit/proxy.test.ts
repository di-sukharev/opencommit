import axios from 'axios';
import { createServer, Server } from 'http';
import { AddressInfo } from 'net';
import { getGlobalDispatcher, request } from 'undici';
import { AnthropicEngine } from '../../src/engine/anthropic';
import { OpenAiEngine } from '../../src/engine/openAi';
import {
  isNoProxyTarget,
  resolveProxy,
  setupProxy
} from '../../src/utils/proxy';

describe('proxy utilities', () => {
  const originalEnv = { ...process.env };
  const originalAxiosProxy = axios.defaults.proxy;
  const originalAxiosHttpAgent = axios.defaults.httpAgent;
  const originalAxiosHttpsAgent = axios.defaults.httpsAgent;

  function resetEnv(env: NodeJS.ProcessEnv) {
    Object.keys(process.env).forEach((key) => {
      if (!(key in env)) {
        delete process.env[key];
      } else {
        process.env[key] = env[key];
      }
    });
  }

  beforeEach(() => {
    resetEnv(originalEnv);
    setupProxy(undefined);
  });

  afterEach(() => {
    resetEnv(originalEnv);
    setupProxy(undefined);
    axios.defaults.proxy = originalAxiosProxy;
    axios.defaults.httpAgent = originalAxiosHttpAgent;
    axios.defaults.httpsAgent = originalAxiosHttpsAgent;
  });

  it('should prefer an explicit proxy URL over ambient proxy env vars', () => {
    process.env.HTTPS_PROXY = 'http://ambient-proxy:8080';
    process.env.NO_PROXY = 'localhost';

    expect(resolveProxy('http://explicit-proxy:8080')).toEqual({
      url: 'http://explicit-proxy:8080'
    });
  });

  it('should return null when proxy is explicitly disabled', () => {
    process.env.HTTPS_PROXY = 'http://ambient-proxy:8080';

    expect(resolveProxy(null)).toEqual(null);
  });

  it('should fall back to ambient proxy env vars when proxy is unset', () => {
    process.env.HTTPS_PROXY = 'http://ambient-proxy:8080';
    process.env.NO_PROXY = 'upper.example';
    process.env.no_proxy = 'lower.example';

    expect(resolveProxy(undefined)).toEqual({
      url: 'http://ambient-proxy:8080',
      noProxy: 'lower.example'
    });
  });

  it.each([
    [undefined, 'localhost', 80, false],
    ['', 'localhost', 80, false],
    ['*', 'api.example', 443, true],
    ['localhost', 'LOCALHOST', 11434, true],
    ['localhost', 'my-localhost', 80, false],
    ['example.com', 'api.example.com', 443, false],
    ['.example.com', 'api.example.com', 443, true],
    ['*.example.com', 'api.example.com', 443, true],
    ['*.example.com', 'badexample.com', 443, false],
    ['localhost:11434', 'localhost', 11434, true],
    ['localhost:11434', 'localhost', 8080, false],
    ['a.example, 127.0.0.1\tb.example', '127.0.0.1', 80, true],
    ['::1', '[::1]', 11434, true],
    ['[::1]:11434', '::1', 11434, true],
    ['[::1]:11434', '::1', 8080, false]
  ])(
    'should match NO_PROXY=%s for %s:%d as %s',
    (noProxy, host, port, match) => {
      expect(isNoProxyTarget(noProxy, host, port)).toBe(match);
    }
  );

  it('should disable proxy usage when setupProxy receives null', () => {
    process.env.HTTPS_PROXY = 'http://ambient-proxy:8080';

    setupProxy(null);

    expect(getGlobalDispatcher().constructor.name).toEqual('Agent');
    expect(axios.defaults.proxy).toEqual(false);
    expect(axios.defaults.httpAgent).toBeUndefined();
    expect(axios.defaults.httpsAgent).toBeUndefined();
  });

  it('should install proxy agents when setupProxy receives a proxy URL', () => {
    setupProxy('http://127.0.0.1:7890');

    expect(getGlobalDispatcher().constructor.name).toEqual('ProxyAgent');
    expect(axios.defaults.proxy).toEqual(false);
    expect(axios.defaults.httpAgent).toBeDefined();
    expect(axios.defaults.httpsAgent).toBeDefined();
  });

  describe('for global requests', () => {
    let server: Server;
    let url: string;

    beforeAll(async () => {
      server = createServer((_, response) => {
        response.end();
      });
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
      );
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });

    afterAll(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    });

    it('should connect directly to a NO_PROXY host', async () => {
      // Nothing listens on the discard port.
      process.env.HTTPS_PROXY = 'http://127.0.0.1:9';
      setupProxy();
      await expect(request(url)).rejects.toThrow('ECONNREFUSED');

      process.env.no_proxy = '127.0.0.1';
      setupProxy();
      await expect(request(url)).resolves.toMatchObject({ statusCode: 200 });
    });

    it('should send fetch requests through the proxy', async () => {
      // Nothing listens on the discard port.
      setupProxy('http://127.0.0.1:9');
      await expect(fetch(url)).rejects.toThrow('fetch failed');

      setupProxy(null);
      await expect(fetch(url)).resolves.toMatchObject({ status: 200 });
    });

    it('should block requests when OCO_PROXY is not supported', async () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

      try {
        setupProxy('socks5://127.0.0.1:9');

        expect(warn).toHaveBeenCalledWith(expect.stringContaining('OCO_PROXY'));
        await expect(request(url)).rejects.toThrow('OCO_PROXY');
      } finally {
        warn.mockRestore();
      }
    });
  });
});

describe('engine proxy handling', () => {
  const originalEnv = { ...process.env };
  const baseConfig = {
    apiKey: 'test-key',
    model: 'gpt-4o-mini',
    maxTokensInput: 4096,
    maxTokensOutput: 256
  };

  function resetEnv(env: NodeJS.ProcessEnv) {
    Object.keys(process.env).forEach((key) => {
      if (!(key in env)) {
        delete process.env[key];
      } else {
        process.env[key] = env[key];
      }
    });
  }

  beforeEach(() => {
    resetEnv(originalEnv);
  });

  afterEach(() => {
    resetEnv(originalEnv);
  });

  it('should not let OpenAI engine re-read proxy env vars when proxy is unset', () => {
    process.env.HTTPS_PROXY = 'http://ambient-proxy:8080';

    const engine = new OpenAiEngine({
      ...baseConfig,
      proxy: undefined
    });

    expect(engine.client.httpAgent).toBeUndefined();
  });

  it('should not let Anthropic engine re-read proxy env vars when proxy is unset', () => {
    process.env.HTTPS_PROXY = 'http://ambient-proxy:8080';

    const engine = new AnthropicEngine({
      ...baseConfig,
      model: 'claude-sonnet-4-20250514',
      proxy: undefined
    });

    expect(engine.client.httpAgent).toBeUndefined();
  });
});
