// These models reason by default, but they can answer without reasoning.
const OPTIONAL_REASONING_MODELS = ['gpt-6-luna', 'gpt-6.1-terra'];

export const canDisableReasoning = (model: string): boolean =>
  OPTIONAL_REASONING_MODELS.some((name) => model.startsWith(name));

/** Returns whether an OpenAI model spends output tokens on hidden reasoning. */
export const isReasoningModel = (model: string, override?: boolean): boolean =>
  typeof override === 'boolean'
    ? override
    : /^(o[1-9]|gpt-[5-9])/.test(model) && !canDisableReasoning(model);

// These models reject instructions in the system and developer roles.
const NO_SYSTEM_ROLE_MODELS = ['o1-mini', 'o1-preview'];

/** Returns whether an OpenAI model accepts messages with the system role. */
export const supportsSystemRole = (model: string): boolean =>
  !NO_SYSTEM_ROLE_MODELS.some((name) => model.startsWith(name));
