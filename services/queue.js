'use strict';

class Queue {
  constructor({ name = 'default', maxRetries = 3, heartbeatMs = 30_000, deadLetterEnabled = true } = {}) {
    this.name = name;
    this.maxRetries = Math.max(1, Math.min(Number(maxRetries) || 3, 20));
    this.heartbeatMs = Math.max(1_000, Math.min(Number(heartbeatMs) || 30_000, 300_000));
    this.deadLetterEnabled = deadLetterEnabled !== false;
    this._jobs = new Map();
    this._processing = new Map();
    this._deadLetter = [];
    this._leases = new Map();
  }

  async enqueue(job) {
    const id = job.id || job.jobId || `${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
    const priority = Math.max(0, Math.min(Number(job.priority) || 0, 10));
    const entry = {
      id,
      jobId: id,
      type: String(job.type || 'unknown'),
      payload: job.payload || {},
      priority,
      attempts: 0,
      maxAttempts: Math.max(1, Number(job.maxAttempts) || this.maxRetries),
      status: 'queued',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      scheduledAt: job.scheduledAt ? new Date(job.scheduledAt).toISOString() : new Date().toISOString(),
      leaseId: null,
      lastHeartbeat: null,
      error: null,
      result: null
    };
    this._jobs.set(id, entry);
    return { jobId: id, status: 'queued', attempts: 0 };
  }

  async dequeue(workerId, { ttlMs = 60_000 } = {}) {
    const queued = [...this._jobs.values()]
      .filter((j) => j.status === 'queued' || (j.status === 'retrying' && j.scheduledAt <= new Date().toISOString()))
      .sort((a, b) => b.priority - a.priority);

    if (!queued.length) return null;

    const job = queued[0];
    const leaseId = `${workerId}:${Date.now()}`;
    job.status = 'processing';
    job.leaseId = leaseId;
    job.lastHeartbeat = new Date().toISOString();
    job.attempts += 1;
    job.updatedAt = new Date().toISOString();
    this._processing.set(leaseId, job.jobId);
    return { ...job, leaseId };
  }

  async heartbeat(leaseId) {
    const jobId = this._processing.get(leaseId);
    if (!jobId) throw new Error('Lease non valida');
    const job = this._jobs.get(jobId);
    if (!job) throw new Error('Job non trovato');
    job.lastHeartbeat = new Date().toISOString();
    return { jobId, status: job.status };
  }

  async complete(leaseId, result = null) {
    const jobId = this._processing.get(leaseId);
    if (!jobId) throw new Error('Lease non valida');
    const job = this._jobs.get(jobId);
    if (!job) throw new Error('Job non trovato');
    job.status = 'completed';
    job.result = result;
    job.updatedAt = new Date().toISOString();
    this._processing.delete(leaseId);
    return { jobId, status: 'completed' };
  }

  async fail(leaseId, error) {
    const jobId = this._processing.get(leaseId);
    if (!jobId) throw new Error('Lease non valida');
    const job = this._jobs.get(jobId);
    if (!job) throw new Error('Job non trovato');
    job.error = String(error?.message || error);
    job.updatedAt = new Date().toISOString();
    this._processing.delete(leaseId);

    if (job.attempts >= job.maxAttempts) {
      job.status = 'failed';
      if (this.deadLetterEnabled) {
        this._deadLetter.push({ ...job, failedAt: new Date().toISOString() });
      }
    } else {
      job.status = 'retrying';
      const delayMs = Math.min(60_000, 1000 * Math.pow(2, job.attempts - 1));
      job.scheduledAt = new Date(Date.now() + delayMs).toISOString();
    }
    return { jobId, status: job.status };
  }

  getJob(jobId) {
    return this._jobs.get(String(jobId)) || null;
  }

  getDeadLetter() {
    return [...this._deadLetter];
  }

  getStats() {
    const statuses = {};
    for (const job of this._jobs.values()) {
      statuses[job.status] = (statuses[job.status] || 0) + 1;
    }
    return { name: this.name, total: this._jobs.size, ...statuses, deadLetter: this._deadLetter.length };
  }
}

class QueueManager {
  constructor() {
    this.queues = new Map();
  }

  getQueue(name, options = {}) {
    if (!this.queues.has(name)) {
      this.queues.set(name, new Queue({ name, ...options }));
    }
    return this.queues.get(name);
  }

  getStats() {
    const stats = {};
    for (const [name, queue] of this.queues) {
      stats[name] = queue.getStats();
    }
    return stats;
  }
}

module.exports = { Queue, QueueManager };