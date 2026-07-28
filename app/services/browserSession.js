'use strict';

const crypto = require('crypto');
const { validateBrowserCommand, requiresBrowserApproval, browserApprovalHash } = require('./browserPolicy');

class BrowserSessionManager {
  constructor({ maxSessionsPerUser = 2, sessionTtlMs = 15 * 60 * 1000, clock = Date.now, db = null } = {}) {
    this.maxSessionsPerUser = Math.max(1, Math.min(Number(maxSessionsPerUser) || 2, 5));
    this.sessionTtlMs = Math.max(60_000, Math.min(Number(sessionTtlMs) || 900_000, 3_600_000));
    if (typeof clock !== 'function') throw new Error('Clock non valido');
    this.clock = clock;
    this.db = db;
    this.sessions = new Map();
    if (db) this._load();
  }

  now() {
    return Number(this.clock());
  }

  _load() {
    try {
      const rows = this.db.prepare("SELECT * FROM browser_sessions WHERE closed_at IS NULL AND expires_at > datetime('now')").all();
      for (const row of rows) {
        const commands = this.db.prepare("SELECT * FROM browser_commands WHERE session_id = ? ORDER BY created_at ASC").all(row.id);
        const session = {
          id: row.id,
          userId: row.user_id,
          taskId: row.task_id,
          createdAt: new Date(row.created_at).getTime(),
          expiresAt: new Date(row.expires_at).getTime(),
          closedAt: row.closed_at ? new Date(row.closed_at).getTime() : null,
          commands: commands.map((c) => ({ at: new Date(c.created_at).getTime(), action: c.action, status: c.status, artifactId: c.artifact_id }))
        };
        this.sessions.set(row.id, snapshot(session));
      }
    } catch { /* database not ready yet */ }
  }

  _persist(session) {
    if (!this.db) return;
    try {
      this.db.prepare(`
        INSERT INTO browser_sessions (id, user_id, task_id, command_count, created_at, expires_at, closed_at, metadata)
        VALUES (?, ?, ?, ?, datetime('now'), datetime(?, 'unixepoch'), ?, '{}')
        ON CONFLICT(id) DO UPDATE SET command_count = excluded.command_count, expires_at = excluded.expires_at, closed_at = excluded.closed_at
      `).run(session.id, session.userId, session.taskId, session.commands.length, Math.floor(session.expiresAt / 1000), session.closedAt ? new Date(session.closedAt).toISOString() : null);
      this.db.prepare('DELETE FROM browser_commands WHERE session_id = ?').run(session.id);
      for (const cmd of session.commands) {
        this.db.prepare("INSERT INTO browser_commands (id, session_id, user_id, action, status, artifact_id, created_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))")
          .run(crypto.randomUUID(), session.id, session.userId, cmd.action, cmd.status, cmd.artifactId || null);
      }
    } catch { /* ignore persistence errors */ }
  }

  create({ userId, taskId }) {
    const normalizedUserId = String(userId);
    const now = this.now();
    const active = [...this.sessions.values()].filter((session) => {
      if (session.userId !== normalizedUserId || session.closedAt) return false;
      if (session.expiresAt <= now) {
        session.closedAt = now;
        return false;
      }
      return true;
    });
    if (active.length >= this.maxSessionsPerUser) throw new Error('Limite sessioni browser raggiunto');

    const session = {
      id: crypto.randomUUID(),
      userId: normalizedUserId,
      taskId: String(taskId),
      createdAt: now,
      expiresAt: now + this.sessionTtlMs,
      closedAt: null,
      commands: []
    };
    this.sessions.set(session.id, snapshot(session));
    this._persist(session);
    return snapshot(session);
  }

  get({ sessionId, userId }) {
    const session = this.sessions.get(String(sessionId));
    if (!session || session.userId !== String(userId)) return null;
    const now = this.now();
    if (!session.closedAt && session.expiresAt <= now) session.closedAt = now;
    return snapshot(session);
  }

  prepareCommand({ sessionId, userId, taskId, command }) {
    const session = this.sessions.get(String(sessionId));
    if (!session || session.userId !== String(userId) || session.taskId !== String(taskId)) {
      throw new Error('Sessione browser non disponibile');
    }
    if (session.closedAt || session.expiresAt <= this.now()) throw new Error('Sessione browser scaduta');

    const normalized = validateBrowserCommand(command);
    const approvalRequired = requiresBrowserApproval(normalized);
    const approvalHash = browserApprovalHash({ userId, taskId, command: normalized });
    return Object.freeze({ command: normalized, approvalRequired, approvalHash });
  }

  recordCommand({ sessionId, userId, command, status, artifactId = null }) {
    const session = this.sessions.get(String(sessionId));
    if (!session || session.userId !== String(userId)) throw new Error('Sessione browser non disponibile');
    const now = this.now();
    if (session.closedAt || session.expiresAt <= now) throw new Error('Sessione browser scaduta');
    session.commands.push(Object.freeze({
      at: now,
      action: String(command.action),
      status: String(status),
      artifactId: artifactId == null ? null : String(artifactId)
    }));
    if (session.commands.length > 200) session.commands.splice(0, session.commands.length - 200);
    this._persist(session);
    return snapshot(session);
  }

  close({ sessionId, userId }) {
    const session = this.sessions.get(String(sessionId));
    if (!session || session.userId !== String(userId)) return false;
    const updated = { ...session, closedAt: session.closedAt || this.now() };
    this._persist(updated);
    this.sessions.set(String(sessionId), snapshot(updated));
    return true;
  }

  cleanup(now = this.now()) {
    let removed = 0;
    for (const [id, session] of this.sessions) {
      if ((session.closedAt || session.expiresAt) + this.sessionTtlMs <= now) {
        this.sessions.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
}

function snapshot(session) {
  return Object.freeze({
    id: session.id,
    userId: session.userId,
    taskId: session.taskId,
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
    closedAt: session.closedAt,
    commands: session.commands.map((entry) => ({ ...entry }))
  });
}

module.exports = { BrowserSessionManager };
