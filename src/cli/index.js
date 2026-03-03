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
    const scenarioPath = args[0];
    const options = {
        concurrency: parseInt(args[1]) || 10,
        adapter: args[2] || 'fetch'
    };

    if (!scenarioPath) {
        console.log('Usage: overload <scenario.yaml|js> [concurrency] [adapter]');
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

    const results = await engine.start(scenario, adapter);
    
    // Export results
    const jsonResults = await engine.export('json');
    fs.writeFileSync('overload-results.json', jsonResults);
    console.log('💾 Results saved to overload-results.json');
}

run().catch(err => {
    console.error('Fatal Error:', err.message);
    process.exit(1);
});
