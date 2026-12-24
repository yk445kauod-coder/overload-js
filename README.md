# Overload.js - Lightweight Web Load Testing and Simulation Library

![Overload.js](docs/logo.svg)

## Table of Contents
- [Introduction](#introduction)
- [Features](#features)
- [Installation](#installation)
- [Usage](#usage)
  - [CLI](#cli)
  - [Browser (CDN)](#browser-cdn)
  - [Scenario Definition (YAML/JS)](#scenario-definition-yamlijs)
- [Core Components](#core-components)
- [Service Adapters](#service-adapters)
- [Simulation Capabilities](#simulation-capabilities)
- [Web Dashboard](#web-dashboard)
- [Contributing](#contributing)
- [License](#license)
- [Developer](#developer)

## Introduction
Overload.js is a powerful yet lightweight JavaScript library designed for web load testing and simulation. It provides a modular, production-ready solution for developers and QA engineers to simulate realistic user behavior and stress-test web applications. Built with a deterministic probabilistic behavior model, Overload.js ensures reliable and repeatable test results without relying on AI.

## Features
- **Modular Architecture**: Easily extendable and maintainable.
- **Production-Ready**: Designed for robust performance in demanding environments.
- **Easy CDN Integration**: Use directly in the browser via CDN for quick testing.
- **Core Engines**:
  - **VirtualUser Engine**: Simulates individual user behavior.
  - **Scenario Compiler**: Processes scenarios defined in JavaScript or YAML.
  - **Weighted steps**: `ScenarioCompiler.weightedSelect()` picks a step by weight for callers that want probabilistic routing. The default runner executes the steps in the order they are declared.
  - **Metrics Aggregator**: Collects and summarizes performance data.
  - **EventEmitter-based System**: For flexible event handling and reporting.
- **Service Adapters (Pluggable Interface)**:
  - `fetch`/`http`: For standard HTTP/HTTPS requests.
  - `WebSocket`: For real-time communication testing.
  - `Playwright` (Node.js only): For full browser automation and simulation.
- **Simulation Capabilities**:
  - Multiple concurrent users.
  - Browser navigation, click, type, scroll actions.
  - Process memory and CPU sampling, emitted as `monitor:resources` events once a second while a run is active (Node.js only).
- **Scenario Definition**: Flexible scenario creation using JavaScript or YAML.
- **The adapter defines the mode**: `fetch` for HTTP stress, `ws` for real-time checks, `playwright` for full browser simulation. Mix them by running different scenarios.
- **Advanced Features**:
  - **Ramp-up**: users start staggered across `rampUpTime` instead of all at once.
  - **Retry budget**: `retryPolicy: { attempts, delay }` re-runs a failed step before it counts as an error.
  - **Data Export**: the CLI writes `overload-results.json` and `overload-results.csv`; `engine.export('csv' | 'json')` returns the same data in memory.
  - **WebSocket Live Dashboard**: Real-time visualization of test metrics.
  - **Latency chart**: the dashboard plots latency over the life of the run.
- **CLI Interface**: Command-line tool for running tests.

## Installation

### Node.js

`overload` is not published to npm yet, so install it from the repository:

```bash
npm install github:yk445kauod-coder/overload-js
```

### Browser (CDN)
Include the script directly in your HTML:
```html
<script src="https://cdn.jsdelivr.net/gh/yk445kauod-coder/overload-js/dist/overload.browser.js"></script>
```
This exposes an `Overload` global with `Overload.Engine`, `Overload.VirtualUser`,
`Overload.FetchAdapter`, `Overload.WebSocketAdapter`, `Overload.Metrics` and
`Overload.EventEmitter`. The file is generated from `src/` by `npm run build:browser`.

### Tests

```bash
npm test    # core engine, adapters and the browser bundle
```

## Usage

### CLI
To run a scenario using the CLI:
```bash
# Make the CLI executable
chmod +x src/cli/index.js

# Run a YAML scenario with 50 concurrent users using the fetch adapter
./src/cli/index.js examples/http-stress.yaml 50 fetch

# Same run with the live dashboard on http://localhost:3000
./src/cli/index.js examples/http-stress.yaml 50 fetch --dashboard

# Or if installed globally (after npm link or npm install -g)
overload examples/http-stress.yaml 50 fetch
```

### Browser (CDN)
```html
<!DOCTYPE html>
<html>
<head>
    <title>Overload.js Browser Test</title>
    <script src="https://cdn.jsdelivr.net/gh/yk445kauod-coder/overload-js/dist/overload.browser.js"></script>
</head>
<body>
    <h1>Overload.js Browser Test</h1>
    <div id="results"></div>

    <script>
        async function runBrowserTest() {
            const scenario = {
                name: "Simple Browser Test",
                steps: [
                    { name: "Fetch Google", action: "get", params: { url: "https://www.google.com" }, thinkTime: 1000 },
                    { name: "Fetch Bing", action: "get", params: { url: "https://www.bing.com" }, thinkTime: 500 }
                ]
            };

            const engine = new Overload.Engine({ concurrency: 5 });
            const adapter = new Overload.FetchAdapter();

            engine.eventEmitter.on("simulation:start", () => console.log("Simulation Started!"));
            engine.eventEmitter.on("step:success", (data) => console.log(`Step Success: ${data.step} in ${data.latency}ms`));
            engine.eventEmitter.on("simulation:end", (summary) => {
                console.log("Simulation Ended!");
                document.getElementById("results").innerText = JSON.stringify(summary, null, 2);
            });

            const summary = await engine.start(scenario, adapter);
            console.log("Final Summary:", summary);
        }

        runBrowserTest();
    </script>
</body>
</html>
```

### Scenario Definition (YAML/JS)

**YAML Example (`examples/http-stress.yaml`):**
```yaml
name: "HTTP Stress Test - JSONPlaceholder"
description: "Simulating multiple users fetching posts and comments"
config:
  baseUrl: "https://jsonplaceholder.typicode.com"
  rampUpTime: 5000
  maxConcurrency: 20
steps:
  - name: "Get All Posts"
    action: "get"
    params:
      url: "/posts"
    thinkTime: 1000
    weight: 5
  - name: "Get Single Post"
    action: "get"
    params:
      url: "/posts/1"
    thinkTime: 500
    weight: 3
  - name: "Get Comments"
    action: "get"
    params:
      url: "/posts/1/comments"
    thinkTime: 2000
    weight: 2
  - name: "Create Post"
    action: "post"
    params:
      url: "/posts"
      method: "POST"
      body:
        title: "Overload.js Test"
        body: "This is a load test"
        userId: 1
    thinkTime: 3000
    weight: 1
```

**JavaScript Example:**
```javascript
module.exports = {
    name: "JS Scenario Example",
    description: "A simple JavaScript-defined scenario.",
    config: {
        baseUrl: "https://api.example.com",
        maxConcurrency: 10
    },
    steps: [
        { name: "Login", action: "post", params: { url: "/login", body: { username: "test", password: "pass" } }, thinkTime: 2000 },
        { name: "View Profile", action: "get", params: { url: "/profile" }, thinkTime: 1500 }
    ]
};
```

## Core Components
- `EventEmitter.js`: A custom event emitter for internal communication.
- `Metrics.js`: Aggregates and summarizes performance metrics.
- `VirtualUser.js`: Represents a single simulated user executing a scenario.
- `ScenarioCompiler.js`: Parses and compiles scenario definitions.
- `SimulationEngine.js`: Orchestrates the entire simulation, managing users, concurrency, and reporting.

## Service Adapters
- `FetchAdapter.js`: Handles `fetch` API requests for HTTP/HTTPS load testing.
- `WebSocketAdapter.js`: Manages WebSocket connections and message exchange.
- `PlaywrightAdapter.js`: Integrates with Playwright for advanced browser automation (Node.js only).

## Web Dashboard
The web dashboard provides a real-time view of your load test results. To start the dashboard server:

```bash
node src/dashboard/server.js
```
Then, open your browser to `http://localhost:3000`.

## What this does not do

Honest list, so nobody plans around a feature that is not there:

- No Puppeteer adapter. Only `fetch`, WebSocket and Playwright are implemented.
- No network throttling and no CPU profile capture. The monitor samples the load-generator
  process (heap, RSS, CPU share), not the machine under test.
- No heatmap view. The dashboard draws a latency chart and a success/error bar.
- Weights are available through `ScenarioCompiler.weightedSelect()`, but the default runner
  executes steps in declared order. If you want probabilistic routing, drive `VirtualUser`
  yourself.
- The dashboard is a local page served by the CLI during a run; it is not a hosted service.

## Contributing
Contributions are welcome! Please feel free to submit issues or pull requests.

## License
```
MIT License

Copyright (c) 2026 Yousef Khamis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.


    _   _ _   _ _____ ____  ____  _     _ ____  _   _
   / \ | | \ | | ____|  _ \|  _ \| |   | / ___|| | | |
  / _ \| |  \| |  _| | |_) | |_) | |   | \___ \| |_| |
 / ___ \ | |\  | |___|  _ <|  _ <| |___| |___) |  _  |
/_/   \_\_|_\_\_____|_| \_\_|_\_\_____/|____/|_| |_|

```

## Developer
Developed with passion by **Yousef Khamis**.

---

Built by [Egytronic](https://egytronic.pages.dev/) — Youssef Khamis Ibrahim
