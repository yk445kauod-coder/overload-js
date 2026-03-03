/**
 * Overload.js - Dashboard Server
 */
const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

class DashboardServer {
    constructor(port = 3000) {
        this.port = port;
        this.app = express();
        this.server = http.createServer(this.app);
        this.wss = new WebSocket.Server({ server: this.server });
        this.clients = new Set();

        this.setupRoutes();
        this.setupWebSocket();
    }

    setupRoutes() {
        this.app.get('/', (req, res) => {
            res.sendFile(path.join(__dirname, 'index.html'));
        });
    }

    setupWebSocket() {
        this.wss.on('connection', (ws) => {
            this.clients.add(ws);
            ws.on('close', () => this.clients.delete(ws));
        });
    }

    broadcast(data) {
        const message = JSON.stringify(data);
        this.clients.forEach(client => {
            if (client.readyState === WebSocket.OPEN) {
                client.send(message);
            }
        });
    }

    start() {
        return new Promise((resolve) => {
            this.server.listen(this.port, () => {
                console.log(`📊 Dashboard available at http://localhost:${this.port}`);
                resolve();
            });
        });
    }

    stop() {
        this.server.close();
        this.wss.close();
    }
}

module.exports = DashboardServer;
