'use strict';

const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

function checksum(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function safeKey(value) {
  const key = String(value || '').trim();
  if (!/^[a-zA-Z0-9._-]{1,120}$/.test(key)) throw new Error('Chiave memoria non valida');
  return key;
}

function tokenize(value) {
  return [...new Set(String(value || '').toLowerCase().split(/[^a-z0-9\u00e0-\u00ff]+/i).filter((word) => word.length > 2))];
}

class DurableAgentMemory {
  constructor({ directory, maxEvents = 5000, defaultTTLMs = 30 * 24 * 60 * 60 * 1000, enableEmbeddings = true } = {}) {
    if (!directory) throw new Error('Directory memoria obbligatoria');
    this.directory = path.resolve(directory);
    this.maxEvents = Math.max(100, Number(maxEvents) || 5000);
    this.defaultTTLMs = Math.max(60_000, Number(defaultTTLMs) || 30 * 24 * 60 * 60 * 1000);
    this.enableEmbeddings = enableEmbeddings !== false;
    this.locks = new Map();
    this._disabledNamespaces = new Set();
  }

  async init() {
    await fs.mkdir(this.directory, { recursive: true });
    return this;
  }

  fileFor(key) {
    return path.join(this.directory, `${safeKey(key)}.json`);
  }

  namespaceFile(namespace) {
    const normalized = String(namespace || 'default').replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(this.directory, '_ns', `${normalized}.json`);
  }

  async withLock(key, operation) {
    const normalized = safeKey(key);
    const previous = this.locks.get(normalized) || Promise.resolve();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const tail = previous.then(() => gate);
    this.locks.set(normalized, tail);
    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (this.locks.get(normalized) === tail) this.locks.delete(normalized);
    }
  }

  envelope(key, state, events = [], revision = 1, namespace = null) {
    const payload = {
      key: safeKey(key),
      namespace: namespace || null,
      revision,
      state: clone(state),
      events: clone(events).slice(-this.maxEvents),
      embeddings: this.enableEmbeddings ? { tokens: tokenize(JSON.stringify(state)), createdAt: new Date().toISOString() } : null,
      updatedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + this.defaultTTLMs).toISOString(),
      procedureId: null,
      provenance: null,
      disabled: false
    };
    return { ...payload, checksum: checksum(payload) };
  }

  verify(envelope) {
    if (!envelope || typeof envelope !== 'object') throw new Error('Memoria non valida');
    const { checksum: expected, ...payload } = envelope;
    if (!expected || checksum(payload) !== expected) throw new Error('Memoria corrotta');
    return envelope;
  }

  isExpired(envelope) {
    if (!envelope || envelope.disabled) return false;
    if (!envelope.expiresAt) return false;
    return new Date(envelope.expiresAt).getTime() < Date.now();
  }

  async save(key, state, events = [], { namespace = null, ttlMs = null, procedureId = null, provenance = null } = {}) {
    await this.init();
    return this.withLock(key, async () => {
      const existing = await this.load(key, { allowMissing: true });
       const ttl = ttlMs != null ? Math.max(60_000, Number(ttlMs)) : this.defaultTTLMs;
       const next = this.envelope(key, state, events, (existing?.revision || 0) + 1, namespace);
       next.expiresAt = new Date(Date.now() + ttl).toISOString();
       next.procedureId = procedureId || null;
       next.provenance = provenance ? clone(provenance) : null;
       const { checksum: _, ...payload } = next;
       next.checksum = checksum(payload);
       const target = this.fileFor(key);
       const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
       await fs.writeFile(temporary, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
       await fs.rename(temporary, target);
       return clone(next);
    });
  }

  async load(key, { allowMissing = false, ignoreExpiry = false } = {}) {
    await this.init();
    try {
      const raw = await fs.readFile(this.fileFor(key), 'utf8');
      const envelope = this.verify(JSON.parse(raw));
      if (!ignoreExpiry && this.isExpired(envelope)) return null;
      return clone(envelope);
    } catch (error) {
      if (allowMissing && error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async appendEvent(key, event, stateUpdater = null) {
    await this.init();
    return this.withLock(key, async () => {
      const current = await this.load(key, { allowMissing: true }) || this.envelope(key, {}, [], 0);
      if (this.isExpired(current)) throw new Error('Memoria scaduta');
      const nextState = typeof stateUpdater === 'function'
        ? await stateUpdater(clone(current.state), clone(event))
        : current.state;
      const events = [...current.events, {
        ...clone(event),
        timestamp: event?.timestamp || new Date().toISOString(),
        provenance: event?.provenance || null
      }].slice(-this.maxEvents);
      const next = this.envelope(key, nextState, events, current.revision + 1, current.namespace);
      next.procedureId = current.procedureId;
      next.provenance = current.provenance;
      next.expiresAt = current.expiresAt;
      next.disabled = current.disabled;
      const { checksum: _, ...payload2 } = next;
      next.checksum = checksum(payload2);
      const target = this.fileFor(key);
      const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(temporary, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 });
      await fs.rename(temporary, target);
      return clone(next);
    });
  }

  async checkpoint(key, execution) {
    return this.appendEvent(key, {
      type: 'checkpoint',
      status: execution?.status || 'running',
      progress: Number(execution?.progress) || 0
    }, () => ({ execution: clone(execution), resumable: true }));
  }

  async resume(key) {
    const memory = await this.load(key);
    if (!memory.state?.execution || memory.state.resumable !== true) throw new Error('Nessuna esecuzione ripristinabile');
    return clone(memory.state.execution);
  }

  async remove(key) {
    try {
      await fs.unlink(this.fileFor(key));
      return true;
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  }

  async list({ namespace = null, userId = null, limit = 50 } = {}) {
    await this.init();
    const files = await fs.readdir(this.directory).catch(() => []);
    const envelopes = [];
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      try {
        const envelope = await this.load(file.replace(/\.json$/, ''), { allowMissing: true, ignoreExpiry: true });
        if (!envelope) continue;
        if (namespace && envelope.namespace !== namespace) continue;
        envelopes.push(envelope);
      } catch { /* skip corrupt files */ }
    }
    envelopes.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    return envelopes.slice(0, Math.max(1, Math.min(Number(limit) || 50, 500)));
  }

  async export(key) {
    const envelope = await this.load(key);
    if (!envelope) throw new Error('Voce memoria non trovata');
    return {
      key: envelope.key,
      namespace: envelope.namespace,
      state: envelope.state,
      events: envelope.events,
      createdAt: envelope.updatedAt,
      expiresAt: envelope.expiresAt,
      provenance: envelope.provenance
    };
  }

  async disable(key) {
    const envelope = await this.load(key);
    if (!envelope) throw new Error('Voce memoria non trovata');
    envelope.disabled = true;
    return this.save(key, envelope.state, envelope.events, { ttlMs: 0 });
  }

  async update(key, statePatch) {
    const envelope = await this.load(key);
    if (!envelope) throw new Error('Voce memoria non trovata');
    const nextState = { ...clone(envelope.state), ...clone(statePatch) };
    return this.save(key, nextState, envelope.events, { namespace: envelope.namespace });
  }

  async storeProcedure(key, procedure, { namespace = null, ttlMs = null } = {}) {
    return this.save(key, { procedure: clone(procedure) }, [{ type: 'procedure_stored', status: 'stored' }], { namespace, ttlMs, procedureId: procedure.id || safeKey(key) });
  }

  async getProvenance(key) {
    const envelope = await this.load(key);
    if (!envelope) return null;
    return { provenance: envelope.provenance, namespace: envelope.namespace, updatedAt: envelope.updatedAt };
  }

  async semanticSearch(query, { namespace = null, limit = 10, minScore = 0.3 } = {}) {
    await this.init();
    const queryTokens = new Set(tokenize(query));
    if (!queryTokens.size) return [];
    const files = await fs.readdir(this.directory).catch(() => []);
    const scored = [];
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      try {
        const envelope = await this.load(file.replace(/\.json$/, ''), { allowMissing: true, ignoreExpiry: true });
        if (!envelope || this.isExpired(envelope)) continue;
        if (namespace && envelope.namespace !== namespace) continue;
        const tokens = new Set(envelope.embeddings?.tokens || []);
        let overlap = 0;
        for (const token of queryTokens) {
          if (tokens.has(token)) overlap++;
        }
        const score = overlap / Math.max(1, queryTokens.size);
        if (score > minScore) scored.push({ key: envelope.key, score, namespace: envelope.namespace, updatedAt: envelope.updatedAt });
      } catch { /* skip */ }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, Math.max(1, Math.min(Number(limit) || 10, 100)));
  }

  async deduplicate(namespace = null) {
    const envelopes = await this.list({ namespace, limit: 500 });
    const seen = new Map();
    const duplicates = [];
    for (const envelope of envelopes) {
      const contentHash = crypto.createHash('sha256').update(JSON.stringify(envelope.state)).digest('hex');
      if (seen.has(contentHash)) {
        duplicates.push({ key: envelope.key, duplicateOf: seen.get(contentHash) });
      } else {
        seen.set(contentHash, envelope.key);
      }
    }
    return { total: envelopes.length, duplicates, unique: seen.size };
  }
}

module.exports = { DurableAgentMemory, checksum, safeKey };
