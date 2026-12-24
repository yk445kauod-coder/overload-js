/**
 * Overload.js - Virtual User Engine
 */
class VirtualUser {
    constructor(id, scenario, adapter, metrics, eventEmitter, retryPolicy) {
        this.id = id;
        this.retryPolicy = retryPolicy || { attempts: 1, delay: 0 };
        this.scenario = scenario;
        this.adapter = adapter;
        this.metrics = metrics;
        this.eventEmitter = eventEmitter;
        this.isRunning = false;
        this.context = {};
    }

    async run() {
        this.isRunning = true;
        this.eventEmitter.emit('user:start', { id: this.id });

        try {
            for (const step of this.scenario.steps) {
                if (!this.isRunning) break;
                await this.executeStep(step);
            }
        } catch (error) {
            this.eventEmitter.emit('user:error', { id: this.id, error: error.message });
        } finally {
            this.isRunning = false;
            this.eventEmitter.emit('user:end', { id: this.id });
        }
    }

    async executeStep(step) {
        const attempts = Math.max(1, (this.retryPolicy && this.retryPolicy.attempts) || 1);
        const delay = (this.retryPolicy && this.retryPolicy.delay) || 0;

        for (let attempt = 1; attempt <= attempts; attempt++) {
            const startTime = Date.now();
            this.eventEmitter.emit('step:start', { id: this.id, step: step.name, attempt });

            try {
                const result = await this.adapter.execute(step, this.context);
                const latency = Date.now() - startTime;

                this.metrics.record({
                    userId: this.id,
                    stepName: step.name,
                    success: true,
                    latency: latency,
                    attempts: attempt,
                    result: result
                });

                this.eventEmitter.emit('step:success', { id: this.id, step: step.name, latency, attempt });

                if (step.thinkTime) {
                    await new Promise(resolve => setTimeout(resolve, step.thinkTime));
                }
                return;
            } catch (error) {
                const latency = Date.now() - startTime;
                const lastAttempt = attempt === attempts;

                if (!lastAttempt) {
                    this.eventEmitter.emit('step:retry', { id: this.id, step: step.name, attempt, error: error.message });
                    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
                    continue;
                }

                this.metrics.record({
                    userId: this.id,
                    stepName: step.name,
                    success: false,
                    latency: latency,
                    attempts: attempt,
                    error: error.message
                });
                this.eventEmitter.emit('step:error', { id: this.id, step: step.name, error: error.message });

                if (step.onFailure === 'stop') {
                    this.isRunning = false;
                }
                return;
            }
        }
    }

    stop() {
        this.isRunning = false;
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = VirtualUser;
} else {
    window.OverloadVirtualUser = VirtualUser;
}
