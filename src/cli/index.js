#!/usr/bin/env node
/**
 * Overload.js - CLI Interface
 */
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const SimulationEngine = require('../core/SimulationEngine');
const ScenarioCompiler = require('../core/ScenarioCompiler');
const FetchAdapter = require('../adapters/FetchAdapter');
const PlaywrightAdapter = require('../adapters/PlaywrightAdapter');

async function run() {
    const args = process.argv.slice(2);
    const useDashboard = args.includes('--dashboard');
    const positional = args.filter(arg => !arg.startsWith('--'));
    const scenarioPath = positional[0];
    const options = {
        concurrency: parseInt(positional[1]) || 10,
        adapter: positional[2] || 'fetch'
    };

    if (!scenarioPath) {
        console.log('Usage: overload <scenario.yaml|js> [concurrency] [adapter] [--dashboard]');
        process.exit(1);
    }

    const fullPath = path.resolve(process.cwd(), scenarioPath);
    let scenarioData;

    if (fullPath.endsWith('.yaml') || fullPath.endsWith('.yml')) {
        scenarioData = yaml.load(fs.readFileSync(fullPath, 'utf8'));
    } else {
        scenarioData = require(fullPath);
    }

    const compiler = new ScenarioCompiler();
    const scenario = compiler.compile(scenarioData);

    let adapter;
    if (options.adapter === 'fetch') {
        adapter = new FetchAdapter(scenario.config);
    } else if (options.adapter === 'playwright') {
        adapter = new PlaywrightAdapter(scenario.config);
    }

    const engine = new SimulationEngine({
        maxConcurrency: options.concurrency,
        rampUpTime: scenario.config.rampUpTime || 0
    });

    engine.eventEmitter.on('simulation:start', (data) => {
        console.log(`🚀 Starting simulation: ${data.scenario}`);
    });

    engine.eventEmitter.on('step:success', (data) => {
        console.log(`✅ User ${data.id}: ${data.step} (${data.latency}ms)`);
    });

    engine.eventEmitter.on('step:error', (data) => {
        console.error(`❌ User ${data.id}: ${data.step} - Error: ${data.error}`);
    });

    engine.eventEmitter.on('simulation:end', (summary) => {
        console.log('\n📊 Simulation Summary:');
        console.table(summary);
    });

    let dashboard = null;
    if (useDashboard) {
        const DashboardServer = require('../dashboard/server');
        dashboard = new DashboardServer(parseInt(process.env.OVERLOAD_DASHBOARD_PORT || '3000', 10));
        await dashboard.start();
        const ticker = setInterval(() => engine.metrics.totalRequests && dashboard.broadcast(engine.metrics.getSummary()), 500);
        if (ticker.unref) ticker.unref();
        dashboard.onRunEnd = () => clearInterval(ticker);
    }

    const results = await engine.start(scenario, adapter);
    if (dashboard) {
        if (dashboard.onRunEnd) dashboard.onRunEnd();
        dashboard.broadcast(results);
        dashboard.stop();
    }
    
    // Export results
    const jsonResults = await engine.export('json');
    fs.writeFileSync('overload-results.json', jsonResults);
    const csvResults = await engine.export('csv');
    fs.writeFileSync('overload-results.csv', csvResults);
    console.log('💾 Results saved to overload-results.json and overload-results.csv');
}

run().catch(err => {
    console.error('Fatal Error:', err.message);
    process.exit(1);
});
