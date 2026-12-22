import axios, { AxiosInstance } from 'axios';
import { OpenAI } from 'openai';
import { normalizeEngineError } from '../utils/engineErrorHandler';
import { getAxiosProxyOptions } from '../utils/proxy';
import { removeContentTags } from '../utils/removeContentTags';
import { AiEngine, AiEngineConfig } from './Engine';

interface OllamaConfig extends AiEngineConfig {
  ollamaThink?: boolean;
}

const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
const OLLAMA_CHAT_PATH = '/api/chat';

// Some models wrap the whole reply in fenced JSON, such as
// {"response": "<message>"}. Any other reply stays as it is.
const unwrapJsonReply = (reply: string): string => {
  const json = reply.match(/^```(?:json)?\s*(\{[\s\S]*\})\s*```$/i)?.[1];
  if (!json) return reply;

  try {
    const { response, content } = JSON.parse(json);
    const message = [response, content].find(
      (value) => typeof value === 'string'
    );
    return message?.trim() ?? reply;
  } catch {
    return reply;
  }
};

export class OllamaEngine implements AiEngine {
  config: OllamaConfig;
  client: AxiosInstance;
  private chatUrl: string;

  constructor(config) {
    this.config = config;

    const baseUrl = config.baseURL || DEFAULT_OLLAMA_URL;
    this.chatUrl = `${baseUrl}${OLLAMA_CHAT_PATH}`;

    // Custom headers take precedence over the base headers and the API key.
    const headers = {
      'Content-Type': 'application/json',
      ...(config.apiKey && { Authorization: `Bearer ${config.apiKey}` }),
      ...config.customHeaders
    };

    this.client = axios.create({
      headers,
      ...getAxiosProxyOptions(config.proxy)
    });
  }

  async generateCommitMessage(
    messages: Array<OpenAI.Chat.Completions.ChatCompletionMessageParam>
  ): Promise<string | undefined> {
    const params: Record<string, any> = {
      model: this.config.model ?? 'mistral',
      messages,
      options: { temperature: 0, top_p: 0.1 },
      stream: false
    };
    if (typeof this.config.ollamaThink === 'boolean') {
      params.think = this.config.ollamaThink;
    }
    try {
      const response = await this.client.post(this.chatUrl, params);

      const { message } = response.data;
      const content = removeContentTags(message?.content, 'think');
      return content && unwrapJsonReply(content);
    } catch (error) {
      throw normalizeEngineError(error, 'ollama', this.config.model);
    }
  }
}
