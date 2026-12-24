'use strict';

/**
 * Any OpenAI-compatible endpoint: OpenAI, DeepSeek, Groq, vLLM, LM Studio,
 * OpenRouter, Ollama's /v1 shim. One adapter covers them all.
 */
class OpenAIProvider {
  constructor(options = {}) {
    this.name = 'openai';
    this.baseUrl = (options.baseUrl || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
    this.apiKey = options.apiKey || process.env.OPENAI_API_KEY || '';
    this.model = options.model || process.env.OPENAI_MODEL || 'gpt-4o-mini';
    this.timeoutMs = options.timeoutMs || 60000;
  }

  async complete({ system, messages = [], maxTokens = 400, temperature = 0, json = false }) {
    const payload = {
      model: this.model,
      messages: system ? [{ role: 'system', content: system }, ...messages] : messages,
      max_tokens: maxTokens,
      temperature
    };
    if (json) payload.response_format = { type: 'json_object' };

    const response = await requestJson(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.apiKey}`
      },
      body: JSON.stringify(payload),
      timeoutMs: this.timeoutMs
    });
    const choice = (response.choices && response.choices[0]) || {};
    return {
      text: (choice.message && choice.message.content) || '',
      model: response.model || this.model,
      provider: this.name,
      usage: {
        promptTokens: response.usage ? response.usage.prompt_tokens : 0,
        completionTokens: response.usage ? response.usage.completion_tokens : 0
      }
    };
  }
}

function requestJson(url, options) {
  const http = require(url.startsWith('https:') ? 'https' : 'http');
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const request = http.request(
      {
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        path: target.pathname + target.search,
        method: options.method || 'GET',
        headers: options.headers
      },
      response => {
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (response.statusCode >= 400) {
            const error = new Error(`provider HTTP ${response.statusCode}: ${text.slice(0, 300)}`);
            error.status = response.statusCode;
            return reject(error);
          }
          try {
            resolve(JSON.parse(text));
          } catch {
            reject(new Error(`provider returned non-JSON: ${text.slice(0, 200)}`));
          }
        });
      }
    );
    request.setTimeout(options.timeoutMs || 60000, () => request.destroy(new Error('provider timeout')));
    request.on('error', reject);
    if (options.body) request.write(options.body);
    request.end();
  });
}

module.exports = OpenAIProvider;
module.exports.requestJson = requestJson;
