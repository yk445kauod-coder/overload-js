'use strict';

const { requestJson } = require('./openai');

/** Local models through Ollama: no API key, no bill, slower but private. */
class OllamaProvider {
  constructor(options = {}) {
    this.name = 'ollama';
    this.baseUrl = (options.baseUrl || process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/$/, '');
    this.model = options.model || process.env.OLLAMA_MODEL || 'llama3.1';
    this.timeoutMs = options.timeoutMs || 120000;
  }

  async complete({ system, messages = [], maxTokens = 400, temperature = 0, json = false }) {
    const response = await requestJson(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        stream: false,
        format: json ? 'json' : undefined,
        options: { temperature, num_predict: maxTokens },
        messages: system ? [{ role: 'system', content: system }, ...messages] : messages
      }),
      timeoutMs: this.timeoutMs
    });
    return {
      text: (response.message && response.message.content) || '',
      model: response.model || this.model,
      provider: this.name,
      usage: {
        promptTokens: response.prompt_eval_count || 0,
        completionTokens: response.eval_count || 0
      }
    };
  }
}

module.exports = OllamaProvider;
