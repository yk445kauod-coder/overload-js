'use strict';

/**
 * Deterministic provider for tests and CI.
 *
 * It answers with the next action from a plan, or walks the paths it was given.
 * Because the whole agent loop (prompt, validation, execution, budget) runs
 * unchanged, a mock run exercises the real code path without a token bill.
 */
class MockProvider {
  constructor(options = {}) {
    this.name = 'mock';
    this.model = 'mock-1';
    this.plan = [...(options.plan || [])];
    this.paths = options.paths || ['/'];
    this.calls = [];
    this.index = 0;
    this.doneAfter = options.doneAfter ?? this.paths.length;
  }

  async complete({ messages = [] }) {
    this.calls.push(messages);
    const step = this.index;
    this.index += 1;
    let text;
    if (this.plan.length > 0) {
      const next = this.plan.shift();
      text = JSON.stringify(next);
    } else if (step >= this.doneAfter) {
      text = JSON.stringify({ done: true, reason: 'nothing else to do' });
    } else {
      const path = this.paths[step % this.paths.length];
      text = JSON.stringify({
        method: 'GET',
        url: path,
        reason: `walking the declared path ${path}`
      });
    }
    return {
      text,
      model: this.model,
      provider: this.name,
      usage: { promptTokens: 12, completionTokens: 8 }
    };
  }
}

module.exports = MockProvider;
