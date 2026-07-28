'use strict';

const crypto = require('crypto');
const { execSync } = require('child_process');

class SafeSandbox {
  constructor({
    cpuLimit = 1,
    memoryLimitMB = 128,
    timeoutMs = 30_000,
    filesystemAccess = false,
    networkAccess = false,
    allowedModules = null
  } = {}) {
    this.cpuLimit = Math.max(0.1, Number(cpuLimit) || 1);
    this.memoryLimitMB = Math.max(16, Math.min(Number(memoryLimitMB) || 128, 512));
    this.timeoutMs = Math.max(100, Math.min(Number(timeoutMs) || 30_000, 120_000));
    this.filesystemAccess = filesystemAccess;
    this.networkAccess = networkAccess;
    this.allowedModules = allowedModules || [];
    this._instances = new Map();
  }

  async execute(code, { taskId = null, userId = null, timeoutOverride = null } = {}) {
    const id = crypto.randomUUID();
    const timeout = Math.min(Number(timeoutOverride) || this.timeoutMs, 120_000);
    const entry = { id, taskId, userId, status: 'running', startedAt: new Date().toISOString(), completedAt: null };
    this._instances.set(id, entry);

    try {
      const result = await this._run(code, { timeout, taskId: id });
      entry.status = 'completed';
      entry.completedAt = new Date().toISOString();
      entry.result = result;
      return { id, status: 'completed', result };
    } catch (error) {
      entry.status = 'failed';
      entry.completedAt = new Date().toISOString();
      entry.error = error.message;
      return { id, status: 'failed', error: error.message };
    }
  }

  _run(code, { timeout }) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          reject(new Error(`Sandbox execution timed out after ${timeout}ms`));
        }
      }, timeout);
      timer.unref?.();

      let resolved = false;
      try {
        const fn = new Function(
          `'use strict'; ${this._sanitizeCode(code)}`
        );
        const result = fn();
        resolved = true;
        clearTimeout(timer);
        resolve(result);
      } catch (error) {
        resolved = true;
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  _sanitizeCode(code) {
    if (code.includes('require(') && !this.allowedModules.some((mod) => code.includes(`require('${mod}')`))) {
      throw new Error('Module imports non consentiti nel sandbox');
    }
    const dangerousPatterns = [
      /process\.exit/, /child_process/, /require\('child_process'\)/,
      /__proto__/, /constructor/, /process\.env/, /global/, /Buffer\.from/
    ];
    for (const pattern of dangerousPatterns) {
      if (pattern.test(code)) throw new Error('Operazione non consentita nel sandbox');
    }
    return code;
  }

  getStatus(id) {
    return this._instances.get(id) || null;
  }

  async listExecutions({ taskId = null, userId = null, limit = 50 } = {}) {
    let executions = [...this._instances.values()];
    if (taskId) executions = executions.filter((e) => e.taskId === taskId);
    if (userId) executions = executions.filter((e) => e.userId === userId);
    return executions.slice(-Math.max(1, Math.min(Number(limit) || 50, 500)));
  }
}

class TenantIsolation {
  constructor() {
    this._separation = new Map();
  }

  verifyIsolation({ userId, tenantId, resource }) {
    const key = `${userId}:${tenantId}`;
    if (!this._separation.has(key)) {
      this._separation.set(key, { resources: new Set(), createdAt: new Date().toISOString() });
    }
    const entry = this._separation.get(key);
    if (resource && !entry.resources.has(resource)) {
      entry.resources.add(resource);
    }
    return { isolated: true, key, resources: [...entry.resources] };
  }

  verifyCrossTenant({ userId, sourceTenant, targetTenant }) {
    if (sourceTenant && targetTenant && sourceTenant !== targetTenant) {
      return { isolated: true, reason: 'cross_tenant_blocked' };
    }
    return { isolated: false, reason: null };
  }
}

class AuditTrail {
  constructor({ maxEntries = 100_000 } = {}) {
    this.entries = [];
    this.maxEntries = Math.max(100, Number(maxEntries) || 100_000);
    this.model = null;
    this.cost = null;
    this.action = null;
  }

  append({ userId, action, resource, result, metadata = {}, model = null, cost = null } = {}) {
    const entry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      userId: String(userId || 'system'),
      action: String(action || 'unknown'),
      resource: String(resource || ''),
      result: result === undefined ? null : result,
      metadata: { ...metadata },
      model: model || null,
      cost: cost != null ? Number(cost) : null,
      hash: ''
    };
    entry.hash = crypto.createHash('sha256').update(JSON.stringify(entry)).digest('hex');
    this.entries.push(Object.freeze(entry));
    if (this.entries.length > this.maxEntries) {
      this.entries = this.entries.slice(-this.maxEntries);
    }
    return entry;
  }

  query({ userId = null, action = null, since = null, until = null, limit = 100 } = {}) {
    let results = [...this.entries];
    if (userId) results = results.filter((e) => e.userId === String(userId));
    if (action) results = results.filter((e) => e.action === String(action));
    if (since) results = results.filter((e) => new Date(e.timestamp) >= new Date(since));
    if (until) results = results.filter((e) => new Date(e.timestamp) <= new Date(until));
    results.reverse();
    return results.slice(0, Math.max(1, Math.min(Number(limit) || 100, 10_000)));
  }
}

module.exports = { SafeSandbox, TenantIsolation, AuditTrail };