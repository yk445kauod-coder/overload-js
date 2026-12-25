// Hand-written types for the public API in src/index.js.
// They describe what the code does today; there is no build step behind them.

export type Tone = string;

export interface LatencyStats {
  avg: number;
  p50?: number;
  p95: number;
  p99: number;
  max: number;
  min?: number;
}

export interface StepSummary {
  name: string;
  count: number;
  errors: number;
  rps: number;
  latency: LatencyStats;
  [extra: string]: unknown;
}

export interface SloCheck {
  name: string;
  limit: number;
  actual: number;
  mode: 'max' | 'min';
  pass: boolean;
}

export interface SloResult {
  configured: boolean;
  pass: boolean;
  checks: SloCheck[];
}

export interface SurvivalResult {
  verdict: string;
  sustainableRps: number;
  breakingPointRps?: number;
}

export interface ReportSummary {
  name?: string;
  durationSeconds: number;
  totalRequests: number;
  rps: number;
  steps?: StepSummary[];
  slo?: SloResult;
  survival?: SurvivalResult;
  agent?: {
    provider: string;
    model: string;
    modelCalls: number;
    promptTokens: number;
    completionTokens: number;
    rejections: number;
  };
  version?: string;
  generatedAt?: string;
  [extra: string]: unknown;
}

export interface EngineOptions {
  scenario?: unknown;
  users?: number;
  rate?: number;
  durationMs?: number;
  graceMs?: number;
  retry?: { attempts: number; delay: number };
  maxConcurrency?: number;
  adapter?: unknown;
  adapterFactory?: (user: unknown) => unknown;
  statsIntervalMs?: number;
  [extra: string]: unknown;
}

export class SimulationEngine {
  constructor(options?: EngineOptions);
  run(): Promise<ReportSummary>;
  stop(): void;
  getAdapter(): unknown;
}

export class ScenarioCompiler {
  compile(scenario: unknown): unknown;
  compileStep(step: unknown, index?: number): unknown;
  weightedSelect(steps: unknown[], random?: number): unknown;
}

export class MetricsAggregator {
  constructor(options?: unknown);
  [extra: string]: unknown;
}

export class StagePlan {
  constructor(options?: unknown);
  [extra: string]: unknown;
}

export class RateLimiter {
  constructor(options: { rate: number });
  [extra: string]: unknown;
}

export class Histogram {
  constructor(options?: unknown);
  record(value: number): void;
  [extra: string]: unknown;
}

export class Coordinator {
  constructor(options?: unknown);
  [extra: string]: unknown;
}

export function evaluateSlo(summary: unknown, thresholds: unknown): SloResult;
export function analyseSurvival(timeline: unknown, options?: unknown): SurvivalResult;
export function percentiles(values: number[], points?: number[]): Record<string, number>;
export function parseDuration(value: string | number): number;
export function formatSummary(summary: ReportSummary): string;
export function finalise(report: Record<string, unknown>): ReportSummary;
export function writeReports(
  report: Record<string, unknown>,
  options?: { json?: string; csv?: string; junit?: string; html?: string; outDir?: string; name?: string },
): { report: ReportSummary; files: string[] };
export function writeJsonReport(report: unknown, file: string): string;
export function writeCsvReport(report: unknown, file: string): string;
export function writeJunitReport(report: unknown, file: string, options?: { name?: string }): string;
export function writeHtmlReport(report: unknown, file: string): string;
export function renderHtml(report: unknown): string;

export interface ScanOptions {
  target: string;
  authorize: boolean;
  maxRequests?: number;
  timeoutMs?: number;
  [extra: string]: unknown;
}

export interface Finding {
  id: string;
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  evidence?: string;
  remediation?: string;
  [extra: string]: unknown;
}

export interface ScanResult {
  kind: 'security-scan';
  target: string;
  startedAt: string;
  durationMs: number;
  requests: number;
  requestBudget: number;
  stoppedEarly: boolean;
  notes: string[];
  findings: Finding[];
  summary: Record<string, number>;
  limitations: string[];
}

export function scan(options: ScanOptions): Promise<ScanResult>;
export function createAdapter(type: string, options?: unknown): unknown;
