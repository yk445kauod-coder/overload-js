'use strict';

const fs = require('fs');
const path = require('path');

const ENGINES = ['playwright', 'puppeteer'];

/**
 * Real-browser adapter.
 *
 * HTTP numbers say nothing about a page that takes 4 s to become interactive
 * because of a 900 kB bundle. This adapter drives Chromium through Playwright
 * (default) or Puppeteer, one page per simulated user, and reports both the
 * step result and the navigation timing the browser measured.
 */
class BrowserAdapter {
  constructor(config = {}) {
    this.baseUrl = config.baseUrl || '';
    this.engine = config.engine || config.browser || 'playwright';
    if (!ENGINES.includes(this.engine)) {
      throw new Error(`unknown browser engine "${this.engine}"; use ${ENGINES.join(' or ')}`);
    }
    this.headless = config.headless !== false;
    this.executablePath = config.executablePath || process.env.CHROME_PATH || '';
    this.channel = config.channel || '';
    this.viewport = config.viewport || { width: 1280, height: 720 };
    this.timeoutMs = config.timeoutMs || 30000;
    this.maxPages = config.maxPages || 50;
    this.browser = null;
    this.pages = new Map();
    this.started = null;
  }

  async ensureBrowser() {
    if (this.browser) return this.browser;
    if (this.started) return this.started;
    this.started = (async () => {
      if (this.engine === 'puppeteer') {
        let puppeteer;
        try {
          puppeteer = require('puppeteer');
        } catch {
          throw new Error('puppeteer is not installed: npm install --save-dev puppeteer');
        }
        this.browser = await puppeteer.launch({
          headless: this.headless,
          executablePath: this.executablePath || undefined,
          args: ['--no-sandbox', '--disable-dev-shm-usage']
        });
        this.engineApi = 'puppeteer';
      } else {
        let playwright;
        try {
          playwright = require('playwright');
        } catch {
          throw new Error('playwright is not installed: npm install playwright');
        }
        // Playwright ships its own Chromium, but CI images and containers often
        // only have a system one. Prefer whatever exists instead of failing.
        const executablePath = this.executablePath || detectChromium() || undefined;
        this.browser = await playwright.chromium.launch({
          headless: this.headless,
          executablePath,
          channel: executablePath ? undefined : (this.channel || undefined),
          args: ['--no-sandbox', '--disable-dev-shm-usage']
        });
        this.engineApi = 'playwright';
      }
      return this.browser;
    })();
    return this.started;
  }

  async pageFor(context) {
    const id = context.user ? context.user.id : 'default';
    if (this.pages.has(id)) return this.pages.get(id);
    if (this.pages.size >= this.maxPages) {
      throw new Error(`browser adapter is limited to ${this.maxPages} concurrent pages`);
    }
    const browser = await this.ensureBrowser();
    let page;
    if (this.engineApi === 'puppeteer') {
      page = await browser.newPage();
      await page.setViewport(this.viewport);
    } else {
      const browserContext = await browser.newContext({ viewport: this.viewport });
      page = await browserContext.newPage();
      page.__context = browserContext;
    }
    page.setDefaultTimeout(this.timeoutMs);
    this.pages.set(id, page);
    return page;
  }

  resolve(raw) {
    if (!raw) return this.baseUrl;
    return new URL(raw, this.baseUrl || undefined).toString();
  }

  async execute(step, context = {}) {
    const params = step.params || {};
    const action = params.op || params.action || 'goto';
    const page = await this.pageFor(context);

    switch (action) {
      case 'goto': {
        const started = Date.now();
        const response = await page.goto(this.resolve(params.url), {
          waitUntil: params.waitUntil || 'load',
          timeout: params.timeoutMs || this.timeoutMs
        });
        const status = response ? response.status() : 0;
        const timing = await this.navigationTiming(page);
        if (params.screenshot) await page.screenshot({ path: params.screenshot });
        return { status, data: await this.textContent(page), bytes: 0, url: page.url(), latencyMs: Date.now() - started, timing };
      }
      case 'click':
        await page.click(params.selector);
        return { status: 0, data: 'clicked', bytes: 0, url: page.url() };
      case 'fill':
        await page.fill(params.selector, String(params.value ?? ''));
        return { status: 0, data: 'filled', bytes: 0, url: page.url() };
      case 'type':
        await page.type(params.selector, String(params.text ?? ''), { delay: params.delay || 0 });
        return { status: 0, data: 'typed', bytes: 0, url: page.url() };
      case 'press':
        await page.keyboard.press(params.key || 'Enter');
        return { status: 0, data: 'pressed', bytes: 0, url: page.url() };
      case 'waitFor':
        await page.waitForSelector(params.selector, { timeout: params.timeoutMs || this.timeoutMs });
        return { status: 0, data: 'found', bytes: 0, url: page.url() };
      case 'waitForUrl':
        await page.waitForURL(params.pattern, { timeout: params.timeoutMs || this.timeoutMs });
        return { status: 0, data: page.url(), bytes: 0, url: page.url() };
      case 'evaluate': {
        const value = await page.evaluate(params.script || 'document.title');
        return { status: 0, data: value, bytes: 0, url: page.url() };
      }
      case 'reload':
        await page.reload({ waitUntil: params.waitUntil || 'load' });
        return { status: 0, data: 'reloaded', bytes: 0, url: page.url(), timing: await this.navigationTiming(page) };
      default:
        throw new Error(`unknown browser action: ${action}`);
    }
  }

  async textContent(page) {
    try {
      return await page.evaluate('document.body ? document.body.innerText.slice(0, 20000) : ""');
    } catch {
      return '';
    }
  }

  async navigationTiming(page) {
    try {
      return await page.evaluate(`(() => {
        const nav = performance.getEntriesByType('navigation')[0];
        if (!nav) return null;
        return {
          ttfb: Math.round(nav.responseStart),
          domContentLoaded: Math.round(nav.domContentLoadedEventEnd),
          load: Math.round(nav.loadEventEnd),
          transferSize: nav.transferSize || 0
        };
      })()`);
    } catch {
      return null;
    }
  }

  async close() {
    for (const page of this.pages.values()) {
      try {
        if (page.__context) await page.__context.close();
        else await page.close();
      } catch {
        // Closing a crashed page is not an error worth reporting.
      }
    }
    this.pages.clear();
    if (this.browser) await this.browser.close();
    this.browser = null;
    this.started = null;
  }
}

/** Looks for a Chromium that is already installed, for `overload doctor`. */
function detectChromium() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  try {
    const playwright = require('playwright');
    const executable = playwright.chromium.executablePath();
    if (executable && fs.existsSync(executable)) return executable;
  } catch {
    // playwright missing means no managed Chromium either
  }
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(process.env.HOME || '', '.cache/ms-playwright');
  if (fs.existsSync(cache)) {
    for (const entry of fs.readdirSync(cache)) {
      if (!entry.startsWith('chromium')) continue;
      for (const sub of ['chrome-linux/chrome', 'chrome-linux/headless_shell', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
        const candidate = path.join(cache, entry, sub);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

module.exports = BrowserAdapter;
module.exports.detectChromium = detectChromium;
