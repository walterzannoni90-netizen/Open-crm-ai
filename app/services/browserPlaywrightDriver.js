'use strict';

const { chromium } = require('playwright');

const DEFAULT_VIEWPORT = { width: 1280, height: 800 };
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_EXTRACT_LENGTH = 50_000;

class BrowserPlaywrightDriver {
  constructor({ headless = true, viewport = DEFAULT_VIEWPORT, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    this.headless = headless;
    this.viewport = { ...DEFAULT_VIEWPORT, ...viewport };
    this.timeoutMs = Math.max(1_000, Math.min(Number(timeoutMs) || DEFAULT_TIMEOUT_MS, 120_000));
    this._browser = null;
    this._sessions = new Map();
  }

  async _ensureBrowser() {
    if (this._browser) return;
    this._browser = await chromium.launch({ headless: this.headless });
  }

  _getPage(sessionId) {
    const entry = this._sessions.get(String(sessionId));
    if (!entry) return null;
    if (entry.page.isClosed()) {
      this._sessions.delete(String(sessionId));
      return null;
    }
    return entry.page;
  }

  async _createPage(sessionId) {
    const context = await this._browser.newContext({ viewport: this.viewport });
    const page = await context.newPage();
    page.setDefaultTimeout(this.timeoutMs);
    this._sessions.set(String(sessionId), { page, context });
    return page;
  }

  async _getOrCreatePage(sessionId) {
    let page = this._getPage(sessionId);
    if (!page) page = await this._createPage(sessionId);
    return page;
  }

  async closeSession(sessionId) {
    const key = String(sessionId);
    const entry = this._sessions.get(key);
    if (!entry) return;
    try {
      if (!entry.page.isClosed()) await entry.page.close();
    } catch { /* ignore */ }
    try { await entry.context.close(); } catch { /* ignore */ }
    this._sessions.delete(key);
  }

  async close() {
    const keys = [...this._sessions.keys()];
    for (const key of keys) await this.closeSession(key);
    if (this._browser) {
      try { await this._browser.close(); } catch { /* ignore */ }
      this._browser = null;
    }
  }

  async _screenshot(page, fullPage = false) {
    const shot = await page.screenshot({ type: 'png', fullPage });
    return shot.toString('base64');
  }

  async _compareScreenshots(beforeBase64, afterBase64) {
    if (!beforeBase64 || !afterBase64) return { changed: true, diffBase64: null };
    const before = Buffer.from(beforeBase64, 'base64');
    const after = Buffer.from(afterBase64, 'base64');
    if (before.equals(after)) return { changed: false, diffBase64: null };
    const hash = require('crypto').createHash('sha256').update(Buffer.concat([before, after])).digest('hex').slice(0, 16);
    return { changed: true, diffHash: hash };
  }

  async execute({ sessionId, userId, taskId, command }) {
    const action = String(command?.action || '').trim();
    if (!action) throw new Error('Azione browser mancante');

    await this._ensureBrowser();
    const page = await this._getOrCreatePage(String(sessionId));
    const captureVisual = Boolean(command.visual);
    const before = captureVisual ? await this._screenshot(page, false) : null;

    try {
      let result;
      switch (action) {
        case 'navigate': {
          const url = String(command.url || '');
          if (!url) throw new Error('URL obbligatorio per navigate');
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: this.timeoutMs });
          const title = await page.title().catch(() => '');
          result = { artifactId: `nav:${Date.now()}`, url: page.url(), title };
          break;
        }
        case 'screenshot': {
          const dataBase64 = await this._screenshot(page, false);
          result = { artifactId: `scr:${Date.now()}`, dataBase64, mimeType: 'image/png' };
          break;
        }
        case 'extract': {
          const selector = String(command.selector || '');
          if (!selector) throw new Error('Selettore obbligatorio per extract');
          const content = await page.textContent(selector).catch(() => null);
          if (content === null) throw new Error(`Elemento "${selector}" non trovato`);
          result = { artifactId: `ext:${Date.now()}`, content: content.slice(0, MAX_EXTRACT_LENGTH) };
          break;
        }
        case 'download': {
          const selector = String(command.selector || '');
          if (!selector) throw new Error('Selettore obbligatorio per download');
          const element = await page.$(selector);
          if (!element) throw new Error(`Elemento "${selector}" non trovato`);
          const href = await element.getAttribute('href').catch(() => null);
          if (!href) throw new Error('Link href non trovato per download');
          const response = await page.goto(href, { waitUntil: 'domcontentloaded' });
          const buffer = await response?.body().catch(() => null);
          if (!buffer) throw new Error('Download non riuscito');
          result = { artifactId: `dl:${Date.now()}`, filename: command.filename || 'download', dataBase64: buffer.toString('base64'), mimeType: response?.headers()['content-type'] || 'application/octet-stream' };
          break;
        }
        case 'upload': {
          const selector = String(command.selector || '');
          const filename = String(command.filename || '');
          if (!selector) throw new Error('Selettore obbligatorio per upload');
          if (!filename) throw new Error('Nome file obbligatorio per upload');
          const input = await page.$(selector);
          if (!input) throw new Error(`Elemento "${selector}" non trovato per upload`);
          if (command.filePath) {
            await input.setInputFiles(command.filePath);
          } else {
            await input.setInputFiles({
              name: filename,
              mimeType: command.mimeType || 'application/octet-stream',
              buffer: Buffer.from(command.data || '', 'base64')
            });
          }
          result = { artifactId: `up:${Date.now()}`, filename, status: 'uploaded' };
          break;
        }
        case 'submit': {
          const selector = String(command.selector || '');
          if (!selector) throw new Error('Selettore obbligatorio per submit');
          const element = await page.$(selector);
          if (!element) throw new Error(`Elemento "${selector}" non trovato`);
          await element.click();
          await page.waitForLoadState('domcontentloaded').catch(() => {});
          result = { artifactId: `sub:${Date.now()}`, status: 'submitted' };
          break;
        }
        case 'verify': {
          const selector = String(command.selector || '');
          const expectedText = String(command.expectedText || '');
          if (selector) {
            const content = await page.textContent(selector).catch(() => null);
            result = { artifactId: `ver:${Date.now()}`, selector, found: content, expected: expectedText, match: content ? content.includes(expectedText) : false };
          } else {
            const title = await page.title().catch(() => '');
            result = { artifactId: `ver:${Date.now()}`, title, expected: expectedText, match: title.includes(expectedText) };
          }
          break;
        }
        default:
          throw new Error(`Azione browser sconosciuta: ${action}`);
      }
      const after = captureVisual ? await this._screenshot(page, false) : null;
      let visual = null;
      if (captureVisual && before && after) {
        visual = await this._compareScreenshots(before, after);
        visual.beforeBase64 = before;
        visual.afterBase64 = after;
      }
      return { artifactId: result.artifactId, ...result, visual };
    } catch (error) {
      if (captureVisual) {
        const after = await this._screenshot(page, false).catch(() => null);
        return { artifactId: `err:${Date.now()}`, error: error.message, code: 'browser_driver_execution_failed', visual: { beforeBase64: before, afterBase64: after, changed: null, diffHash: null, error: error.message } };
      }
      throw error;
    }
  }
}

module.exports = { BrowserPlaywrightDriver };