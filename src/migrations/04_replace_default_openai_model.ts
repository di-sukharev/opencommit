import { getGlobalConfig, setGlobalConfig } from '../commands/config';
import { OCO_AI_PROVIDER_ENUM } from '../utils/provider';

// OpenCommit up to 3.2 saved its default model in every new config. OpenAI
// shuts that model down on 2027-01-14. Other endpoints may still serve it.
export default function () {
  const config = getGlobalConfig();
  const { OCO_AI_PROVIDER, OCO_API_URL, OCO_MODEL } = config;
  const usesOpenAI =
    (!OCO_AI_PROVIDER || OCO_AI_PROVIDER === OCO_AI_PROVIDER_ENUM.OPENAI) &&
    !/^https?:\/\/(?!api\.openai\.com(?:[:/]|$))/.test(String(OCO_API_URL));

  if (usesOpenAI && OCO_MODEL === 'gpt-4o-mini') {
    setGlobalConfig({ ...config, OCO_MODEL: 'gpt-6-luna' });
  }
}
