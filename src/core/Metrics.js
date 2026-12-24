/**
 * Overload.js - Metrics Aggregator
 */
class MetricsAggregator {
    constructor() {
        this.reset();
    }

    reset() {
        this.startTime = Date.now();
        this.results = [];
        this.errors = [];
        this.activeUsers = 0;
        this.totalRequests = 0;
        this.successCount = 0;
        this.errorCount = 0;
        this.latencies = [];
    }

    record(result) {
        this.totalRequests++;
        if (result.success) {
            this.successCount++;
            this.latencies.push(result.latency);
        } else {
            this.errorCount++;
            this.errors.push(result.error);
        }
        this.results.push({
            timestamp: Date.now(),
            ...result
        });
    }

    getSummary() {
        const duration = (Date.now() - this.startTime) / 1000;
        const avgLatency = this.latencies.length > 0 
            ? this.latencies.reduce((a, b) => a + b, 0) / this.latencies.length 
            : 0;
        
        const sortedLatencies = [...this.latencies].sort((a, b) => a - b);
        const p95 = sortedLatencies[Math.floor(sortedLatencies.length * 0.95)] || 0;
        const p99 = sortedLatencies[Math.floor(sortedLatencies.length * 0.99)] || 0;

        return {
            durationSeconds: duration.toFixed(2),
            totalRequests: this.totalRequests,
            successCount: this.successCount,
            errorCount: this.errorCount,
            requestsPerSecond: (this.totalRequests / duration).toFixed(2),
            avgLatencyMs: avgLatency.toFixed(2),
            p95LatencyMs: p95.toFixed(2),
            p99LatencyMs: p99.toFixed(2),
            successRate: ((this.successCount / this.totalRequests) * 100 || 0).toFixed(2) + '%',
            errorRate: ((this.errorCount / this.totalRequests) * 100 || 0).toFixed(2) + '%'
        };
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = MetricsAggregator;
} else {
    window.OverloadMetrics = MetricsAggregator;
}
