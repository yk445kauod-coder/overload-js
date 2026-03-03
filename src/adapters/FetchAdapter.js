/**
 * Overload.js - Fetch Adapter for HTTP Stress Testing
 */
class FetchAdapter {
    constructor(config = {}) {
        this.config = config;
        this.baseUrl = config.baseUrl || '';
        this.headers = config.headers || {};
    }

    async execute(step, context) {
        const { action, params = {} } = step;
        const url = this.baseUrl + (params.url || '');
        const method = params.method || 'GET';
        const body = params.body ? JSON.stringify(params.body) : undefined;
        const headers = { ...this.headers, ...(params.headers || {}) };

        if (method !== 'GET' && method !== 'HEAD' && body) {
            headers['Content-Type'] = headers['Content-Type'] || 'application/json';
        }

        const response = await fetch(url, {
            method,
            headers,
            body,
            ...params.options
        });

        const data = await this.parseResponse(response);
        
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        return {
            status: response.status,
            statusText: response.statusText,
            data,
            headers: Object.fromEntries(response.headers.entries())
        };
    }

    async parseResponse(response) {
        const contentType = response.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
            return await response.json();
        }
        return await response.text();
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = FetchAdapter;
} else {
    window.OverloadFetchAdapter = FetchAdapter;
}
