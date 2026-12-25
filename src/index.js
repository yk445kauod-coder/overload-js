'use strict';

// The public surface of overload. Everything here is supported; anything else
// under src/ is internal and may move between minor versions.
const SimulationEngine = require('./core/SimulationEngine');
const ScenarioCompiler = require('./core/ScenarioCompiler');
const MetricsAggregator = require('./core/Metrics');
const { evaluateSlo, analyseSurvival } = require('./core/Metrics');
const { StagePlan, RateLimiter } = require('./core/Scheduler');
const { Histogram, percentiles, parseDuration } = require('./core/stats');
const { writeReports, finalise, formatSummary } = require('./report');
const { writeJsonReport } = require('./report/json');
const { writeCsvReport } = require('./report/csv');
const { writeJunitReport } = require('./report/junit');
const { writeHtmlReport, renderHtml } = require('./report/html');
const { scan } = require('./pentest/scanner');
const { createAdapter } = require('./adapters');
const Coordinator = require('./cluster/Coordinator');

module.exports = {
  SimulationEngine,
  ScenarioCompiler,
  MetricsAggregator,
  evaluateSlo,
  analyseSurvival,
  StagePlan,
  RateLimiter,
  Histogram,
  percentiles,
  parseDuration,
  writeReports,
  finalise,
  formatSummary,
  writeJsonReport,
  writeCsvReport,
  writeJunitReport,
  writeHtmlReport,
  renderHtml,
  scan,
  createAdapter,
  Coordinator,
};
