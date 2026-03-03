/**
 * Overload.js - Lightweight Web Load Testing Library
 * Developer: Yousef Khamis
 * License: MIT
 */
(function (root, factory) {
    if (typeof define === 'function' && define.amd) {
        define([], factory);
    } else if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.Overload = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    // Core Components
    class EventEmitter {
        constructor() { this.events = {}; }
        on(event, listener) { if (!this.events[event]) this.events[event] = []; this.events[event].push(listener); return () => this.off(event, listener); }
        off(event, listener) { if (!this.events[event]) return; this.events[event] = this.events[event].filter(l => l !== listener); }
        emit(event, ...args) { if (!this.events[event]) return; this.events[event].forEach(listener => listener(...args)); }
        once(event, listener) { const remove = this.on(event, (...args) => { remove(); listener(...args); }); }
    }

    class MetricsAggregator {
        constructor() { this.reset(); }
        reset() { this.startTime = Date.now(); this.results = []; this.errors = []; this.activeUsers = 0; this.totalRequests = 0; this.successCount = 0; this.errorCount = 0; this.latencies = []; }
        record(result) {
            this.totalRequests++;
            if (result.success) { this.successCount++; this.latencies.push(result.latency); }
            else { this.errorCount++; this.errors.push(result.error); }
            this.results.push({ timestamp: Date.now(), ...result });
        }
        getSummary() {
            const duration = (Date.now() - this.startTime) / 1000;
            const avgLatency = this.latencies.length > 0 ? this.latencies.reduce((a, b) => a + b, 0) / this.latencies.length : 0;
            const sortedLatencies = [...this.latencies].sort((a, b) => a - b);
            const p95 = sortedLatencies[Math.floor(sortedLatencies.length * 0.95)] || 0;
            return {
                durationSeconds: duration.toFixed(2),
                totalRequests: this.totalRequests,
                successCount: this.successCount,
                errorCount: this.errorCount,
                avgLatencyMs: avgLatency.toFixed(2),
                p95LatencyMs: p95.toFixed(2),
                successRate: ((this.successCount / this.totalRequests) * 100 || 0).toFixed(2) + '%'
            };
        }
    }

    class VirtualUser {
        constructor(id, scenario, adapter, metrics, eventEmitter) {
            this.id = id; this.scenario = scenario; this.adapter = adapter; this.metrics = metrics; this.eventEmitter = eventEmitter; this.isRunning = false;
        }
        async run() {
            this.isRunning = true;
            this.eventEmitter.emit('user:start', { id: this.id });
            try {
                const steps = this.scenario.steps;
                for (let i = 0; i < steps.length; i++) {
                    if (!this.isRunning) break;
                    
                    // Weighted selection logic
                    const totalWeight = steps.reduce((sum, s) => sum + (s.weight || 1), 0);
                    let random = Math.random() * totalWeight;
                    let step = steps[0];
                    for (const s of steps) {
                        if (random < (s.weight || 1)) { step = s; break; }
                        random -= (s.weight || 1);
                    }

                    const startTime = Date.now();
                    try {
                        const result = await this.adapter.execute(step);
                        const latency = Date.now() - startTime;
                        this.metrics.record({ userId: this.id, stepName: step.name, success: true, latency });
                        this.eventEmitter.emit('step:success', { id: this.id, step: step.name, latency });
                    } catch (error) {
                        const latency = Date.now() - startTime;
                        this.metrics.record({ userId: this.id, stepName: step.name, success: false, latency, error: error.message });
                        this.eventEmitter.emit('step:error', { id: this.id, step: step.name, error: error.message });
                    }
                    if (step.thinkTime) await new Promise(r => setTimeout(r, step.thinkTime));
                }
            } finally {
                this.isRunning = false;
                this.eventEmitter.emit('user:end', { id: this.id });
            }
        }
    }

    class FetchAdapter {
        async execute(step) {
            const response = await fetch(step.params.url, { method: step.params.method || 'GET' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        }
    }

    return {
        EventEmitter,
        MetricsAggregator,
        VirtualUser,
        FetchAdapter,
        Engine: class {
            constructor(config = {}) {
                this.config = config;
                this.metrics = new MetricsAggregator();
                this.eventEmitter = new EventEmitter();
            }
            async start(scenario, adapter) {
                const users = [];
                for (let i = 0; i < (this.config.concurrency || 1); i++) {
                    const user = new VirtualUser(i + 1, scenario, adapter, this.metrics, this.eventEmitter);
                    users.push(user.run());
                }
                await Promise.all(users);
                return this.metrics.getSummary();
            }
        }
    };
}));
