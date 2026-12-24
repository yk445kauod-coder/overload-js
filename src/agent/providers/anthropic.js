'use strict';

const { requestJson } = require('./openai');

class AnthropicProvider {
  constructor(options = {}) {
    this.name = 'anthropic';
    this.baseUrl = (options.baseUrl || process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com/v1').replace(/\/$/, '');
    this.apiKey = options.apiKey || process.env.ANTHROPIC_API_KEY || '';
    this.model = options.model || process.env.ANTHROPIC_MODEL || 'claude-3-5-haiku-latest';
    this.timeoutMs = options.timeoutMs || 60000;
  }

  async complete({ system, messages = [], maxTokens = 400, temperature = 0 }) {
    const response = await requestJson(`${this.baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: maxTokens,
        temperature,
        system,
        messages: messages.map(message => ({ role: message.role === 'assistant' ? 'assistant' : 'user', content: message.content }))
      }),
      timeoutMs: this.timeoutMs
    });
    const block = (response.content || []).find(entry => entry.type === 'text');
    return {
      text: block ? block.text : '',
      model: response.model || this.model,
      provider: this.name,
      usage: {
        promptTokens: response.usage ? response.usage.input_tokens : 0,
        completionTokens: response.usage ? response.usage.output_tokens : 0
      }
    };
  }
}

module.exports = AnthropicProvider;
