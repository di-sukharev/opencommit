import axios, { AxiosRequestConfig } from 'axios';
import http from 'http';
import https from 'https';
import { HttpsProxyAgent } from 'https-proxy-agent';
import {
  Agent,
  Dispatcher,
  fetch as undiciFetch,
  ProxyAgent,
  setGlobalDispatcher
} from 'undici';

/** The value of OCO_PROXY. */
export type ProxySetting = string | null | undefined;

/**
 * The proxy for requests. Null disables every proxy. Undefined means that no
 * proxy is configured.
 */
export type ResolvedProxy =
  | {
      url: string;
      /** The hosts that get direct requests, in the NO_PROXY format. */
      noProxy?: string;
    }
  | null
  | undefined;

const isSupportedProxyUrl = (proxyUrl: string): boolean => {
  try {
    const { protocol, username, password } = new URL(proxyUrl);
    // The proxy clients decode the credentials, which fails on a plain "%".
    decodeURIComponent(username + password);
    return /^https?:$/.test(protocol);
  } catch {
    return false;
  }
};

let isEnvProxyWarningShown = false;

/**
 * Returns the proxy of OCO_PROXY, or else of HTTPS_PROXY or HTTP_PROXY.
 * NO_PROXY applies only to HTTPS_PROXY and HTTP_PROXY.
 */
export function resolveProxy(proxySetting?: ProxySetting): ResolvedProxy {
  if (proxySetting === null) {
    return null;
  }

  // The messages leave out the URLs, which can contain credentials.
  if (typeof proxySetting === 'string' && proxySetting.trim().length > 0) {
    if (!isSupportedProxyUrl(proxySetting)) {
      throw new Error(
        'OCO_PROXY must be a valid http:// or https:// URL, or null.'
      );
    }
    return { url: proxySetting };
  }

  const url = process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
  if (!url) {
    return undefined;
  }

  if (!isSupportedProxyUrl(url)) {
    if (!isEnvProxyWarningShown) {
      isEnvProxyWarningShown = true;
      console.warn(
        '[Proxy Error] HTTPS_PROXY or HTTP_PROXY is not a valid http:// or https:// URL. OpenCommit connects directly.'
      );
    }
    return null;
  }

  return { url, noProxy: process.env.no_proxy || process.env.NO_PROXY };
}

/**
 * Returns whether NO_PROXY contains the target. An entry is a host name, a
 * suffix that starts with "." or "*", or "*" for every host. It can end with
 * a port.
 */
export function isNoProxyTarget(
  noProxy: string | undefined,
  host: string,
  port: number
): boolean {
  const normalize = (name: string) =>
    name.toLowerCase().replace(/^\[|\]$/g, '');
  const targetHost = normalize(host);

  return (noProxy ?? '')
    .split(/[\s,]+/)
    .filter(Boolean)
    .some((entry) => {
      // An IPv6 address needs brackets before a port.
      const [, name = entry, entryPort] =
        /^(\[.+\]|[^:]+)(?::(\d+))?$/.exec(entry) ?? [];
      const entryHost = normalize(name);
      const matchesHost = /^[.*]/.test(entryHost)
        ? targetHost.endsWith(entryHost.replace(/^\*/, ''))
        : targetHost === entryHost;

      return matchesHost && (!entryPort || Number(entryPort) === port);
    });
}

// Engines apply the proxy to their own clients, so a library call does not
// change the global state of the host process. The CLI also calls
// `setupProxy` for the requests outside the engines.

type ConnectParameters = Parameters<HttpsProxyAgent<string>['connect']>;

class NoProxyAwareAgent extends HttpsProxyAgent<string> {
  constructor(
    url: string,
    private readonly noProxy: string | undefined
  ) {
    super(url);
  }

  // The agent-base package also accepts an agent as the result, but the type
  // of HttpsProxyAgent allows only a socket.
  async connect(...[request, options]: ConnectParameters): Promise<any> {
    const { host, port, secureEndpoint } = options;
    if (isNoProxyTarget(this.noProxy, host ?? '', Number(port))) {
      return secureEndpoint ? https.globalAgent : http.globalAgent;
    }
    return super.connect(request, options);
  }
}

/** Returns the agent that sends the requests of Node.js clients. */
export function createProxyAgent(proxy: ResolvedProxy): http.Agent | undefined {
  return proxy ? new NoProxyAwareAgent(proxy.url, proxy.noProxy) : undefined;
}

function createProxyDispatcher({
  url,
  noProxy
}: NonNullable<ResolvedProxy>): Dispatcher {
  const proxyAgent = new ProxyAgent(url);
  if (!noProxy) {
    return proxyAgent;
  }

  const directAgent = new Agent();
  return proxyAgent.compose((dispatch) => (options, handler) => {
    const { hostname, port, protocol } = new URL(String(options.origin));
    const targetPort = Number(port) || (protocol === 'https:' ? 443 : 80);

    return isNoProxyTarget(noProxy, hostname, targetPort)
      ? directAgent.dispatch(options, handler)
      : dispatch(options, handler);
  });
}

/**
 * Returns a fetch that sends requests through the proxy. Without a proxy, it
 * uses globalThis.fetch, resolved at call time.
 *
 * With a proxy, it uses the fetch of the undici package, the same version as
 * the dispatcher. The fetch built into Node.js can reject a dispatcher of
 * another undici version. That fetch does not accept a Request of the
 * built-in fetch, so the request goes to it in parts. The body is read in
 * full to keep its content length.
 */
export function createProxyFetch(proxy: ResolvedProxy): typeof fetch {
  if (!proxy) {
    return (input, init) => globalThis.fetch(input, init);
  }

  const dispatcher = createProxyDispatcher(proxy);
  return async (input, init) => {
    const request = new Request(input, init);
    const response = await undiciFetch(request.url, {
      method: request.method,
      headers: [...request.headers],
      body: request.body ? await request.arrayBuffer() : undefined,
      signal: request.signal,
      dispatcher
    });
    return response as unknown as Response;
  };
}

/**
 * Returns the axios options that send requests through the proxy. A null
 * proxy also stops axios from reading HTTP_PROXY and HTTPS_PROXY.
 */
export function getAxiosProxyOptions(proxy: ResolvedProxy): AxiosRequestConfig {
  if (proxy === undefined) {
    return {};
  }

  const agent = createProxyAgent(proxy);
  return {
    ...(agent && { httpAgent: agent, httpsAgent: agent }),
    proxy: false
  };
}

export function setupProxy(proxySetting?: ProxySetting) {
  // The fetch built into Node.js can reject a dispatcher of another undici
  // version, so the CLI uses the fetch of the undici package.
  globalThis.fetch = undiciFetch as unknown as typeof fetch;

  try {
    const proxy = resolveProxy(proxySetting);

    setGlobalDispatcher(proxy ? createProxyDispatcher(proxy) : new Agent());

    Object.assign(
      axios.defaults,
      { httpAgent: undefined, httpsAgent: undefined, proxy: undefined },
      getAxiosProxyOptions(proxy)
    );
  } catch (error) {
    // Block the requests, because direct ones would bypass OCO_PROXY. Do not
    // exit: `oco config` can correct the value, and a failed hook stops a commit.
    const proxyError =
      error instanceof Error ? error : new Error(String(error));
    setGlobalDispatcher(
      new Agent({ connect: (_, callback) => callback(proxyError, null) })
    );
    console.warn(`[Proxy Error] Failed to set proxy: ${proxyError.message}`);
  }
}
