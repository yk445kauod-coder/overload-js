'use strict';

const PROVIDERS = {
  openai: () => require('./openai'),
  deepseek: () => require('./openai'),
  groq: () => require('./openai'),
  openrouter: () => require('./openai'),
  vllm: () => require('./openai'),
  lmstudio: () => require('./openai'),
  anthropic: () => require('./anthropic'),
  claude: () => require('./anthropic'),
  ollama: () => require('./ollama'),
  mock: () => require('./mock')
};

function createProvider(name = 'mock', options = {}) {
  const factory = PROVIDERS[String(name).toLowerCase()];
  if (!factory) {
    throw new Error(`unknown provider "${name}"; use ${Object.keys(PROVIDERS).join(', ')}`);
  }
  return new (factory())(options);
}

module.exports = { createProvider, PROVIDERS: Object.keys(PROVIDERS) };
