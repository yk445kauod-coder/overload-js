/**
 * Overload.js - Simulation Engine
 */
class SimulationEngine {
    constructor(config = {}) {
        this.config = {
            maxConcurrency: config.maxConcurrency || 10,
            minConcurrency: config.minConcurrency || 1,
            rampUpTime: config.rampUpTime || 0,
            retryPolicy: config.retryPolicy || { attempts: 3, delay: 1000 },
            ...config
        };
        this.metrics = new (typeof OverloadMetrics !== 'undefined' ? OverloadMetrics : require('./Metrics'))();
        this.eventEmitter = new (typeof OverloadEventEmitter !== 'undefined' ? OverloadEventEmitter : require('./EventEmitter'))();
        this.users = [];
        this.isStopping = false;
    }

    async start(scenario, adapter) {
        this.isStopping = false;
        this.startTime = Date.now();
        this.monitorTimer = setInterval(() => this.monitorResources(), 1000);
        if (this.monitorTimer.unref) this.monitorTimer.unref();
        this.eventEmitter.emit('simulation:start', { scenario: scenario.name });
        
        const concurrency = this.config.maxConcurrency;
        const promises = [];

        for (let i = 0; i < concurrency; i++) {
            if (this.isStopping) break;
            
            const user = new (typeof OverloadVirtualUser !== 'undefined' ? OverloadVirtualUser : require('./VirtualUser'))(
                i + 1, scenario, adapter, this.metrics, this.eventEmitter, this.config.retryPolicy
            );
            this.users.push(user);
            
            // Adaptive concurrency / Ramp-up
            if (this.config.rampUpTime > 0) {
                const delay = (this.config.rampUpTime / concurrency) * i;
                promises.push(new Promise(resolve => setTimeout(() => resolve(user.run()), delay)));
            } else {
                promises.push(user.run());
            }
        }

        await Promise.all(promises);
        this.stopMonitor();
        this.eventEmitter.emit('simulation:end', this.metrics.getSummary());
        return this.metrics.getSummary();
    }

    stop() {
        this.isStopping = true;
        this.stopMonitor();
        this.users.forEach(user => user.stop());
    }

    stopMonitor() {
        if (this.monitorTimer) {
            clearInterval(this.monitorTimer);
            this.monitorTimer = null;
        }
    }

    // Process resources, Node.js only: memory in MB and CPU as a share of the run so far
    monitorResources() {
        if (typeof process === 'undefined' || !process.memoryUsage) return null;
        const usage = process.memoryUsage();
        const cpu = process.cpuUsage();
        const elapsedMs = Math.max(Date.now() - (this.startTime || Date.now()), 1);
        const sample = {
            timestamp: Date.now(),
            heapUsedMb: +(usage.heapUsed / 1048576).toFixed(2),
            heapTotalMb: +(usage.heapTotal / 1048576).toFixed(2),
            rssMb: +(usage.rss / 1048576).toFixed(2),
            cpuPercent: +(((cpu.user + cpu.system) / 1000 / elapsedMs) * 100).toFixed(1)
        };
        this.eventEmitter.emit('monitor:resources', sample);
        return sample;
    }

    // Export Data
    async export(format = 'json', filename = 'results') {
        const data = this.metrics.results;
        if (format === 'json') {
            return JSON.stringify(data, null, 2);
        } else if (format === 'csv') {
            const keys = Object.keys(data[0] || {});
            const csv = [
                keys.join(','),
                ...data.map(row => keys.map(key => JSON.stringify(row[key])).join(','))
            ].join('\n');
            return csv;
        }
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = SimulationEngine;
} else {
    window.OverloadSimulationEngine = SimulationEngine;
}
