/**
 * Overload.js - WebSocket Adapter for Live Testing
 */
class WebSocketAdapter {
    constructor(config = {}) {
        this.config = config;
        this.ws = null;
        this.messages = [];
    }

    async execute(step, context) {
        const { action, params = {} } = step;

        switch (action) {
            case 'connect':
                return await this.connect(params.url, params.protocols);
            case 'send':
                return await this.send(params.data);
            case 'receive':
                return await this.receive(params.timeout);
            case 'close':
                return await this.close();
            default:
                throw new Error(`Unknown WebSocket action: ${action}`);
        }
    }

    async connect(url, protocols) {
        return new Promise((resolve, reject) => {
            const WS = typeof window !== 'undefined' ? window.WebSocket : require('ws');
            this.ws = new WS(url, protocols);
            
            this.ws.onopen = () => resolve({ status: 'connected' });
            this.ws.onerror = (err) => reject(new Error(`WebSocket error: ${err.message}`));
            this.ws.onmessage = (msg) => this.messages.push(msg.data);
            this.ws.onclose = () => { this.ws = null; };
        });
    }

    async send(data) {
        if (!this.ws || this.ws.readyState !== 1) {
            throw new Error('WebSocket is not connected');
        }
        this.ws.send(typeof data === 'object' ? JSON.stringify(data) : data);
        return { status: 'sent' };
    }

    async receive(timeout = 5000) {
        if (this.messages.length > 0) {
            return { data: this.messages.shift() };
        }

        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.ws.onmessage = (msg) => this.messages.push(msg.data);
                reject(new Error('WebSocket receive timeout'));
            }, timeout);

            this.ws.onmessage = (msg) => {
                clearTimeout(timer);
                resolve({ data: msg.data });
            };
        });
    }

    async close() {
        if (this.ws) {
            this.ws.close();
            this.ws = null;
        }
        return { status: 'closed' };
    }
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = WebSocketAdapter;
} else {
    window.OverloadWebSocketAdapter = WebSocketAdapter;
}
