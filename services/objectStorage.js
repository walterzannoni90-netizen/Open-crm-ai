'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

class ObjectStorage {
  constructor({ provider = 'local', bucket = 'wes-storage', region = 'auto', encryptionKey = null, retentionDays = 30 } = {}) {
    this.provider = provider;
    this.bucket = bucket;
    this.region = region;
    this.encryptionKey = encryptionKey || process.env.OBJECT_STORAGE_KEY || '';
    this.retentionDays = Math.max(1, Number(retentionDays) || 30);
    this.localRoot = process.env.OBJECT_STORAGE_LOCAL_ROOT || path.join(__dirname, '..', 'storage');
    this._initialized = false;
  }

  async init() {
    if (this.provider === 'local') {
      fs.mkdirSync(this.localRoot, { recursive: true });
      fs.mkdirSync(path.join(this.localRoot, this.bucket), { recursive: true });
    }
    this._initialized = true;
    return this;
  }

  _signUrl(key, expirationMs = 3_600_000) {
    const expires = Math.floor(Date.now() + expirationMs);
    const payload = `${this.bucket}:${key}:${expires}`;
    const signature = crypto.createHmac('sha256', this.encryptionKey || 'fallback-secret').update(payload).digest('hex');
    return { url: `/${this.bucket}/${encodeURIComponent(key)}`, expiresAt: new Date(expires).toISOString(), signature };
  }

  _encrypt(data) {
    if (!this.encryptionKey) return data;
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.from(this.encryptionKey, 'utf8').slice(0, 32), iv);
    const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
    return Buffer.concat([iv, encrypted]);
  }

  _decrypt(buffer) {
    if (!this.encryptionKey) return buffer;
    const iv = buffer.subarray(0, 16);
    const encrypted = buffer.subarray(16);
    const decipher = crypto.createDecipheriv('aes-256-cbc', Buffer.from(this.encryptionKey, 'utf8').slice(0, 32), iv);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]);
  }

  async put(key, buffer, { contentType = 'application/octet-stream', retentionDays = null, antivirusScan = true } = {}) {
    await this.init();
    const retention = retentionDays != null ? Math.max(1, Number(retentionDays)) : this.retentionDays;
    const expiresAt = new Date(Date.now() + retention * 24 * 60 * 60 * 1000).toISOString();
    const stored = this._encrypt(buffer);

    if (this.provider === 'local') {
      const filePath = path.join(this.localRoot, this.bucket, key);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, stored, { mode: 0o600 });
    }

    return {
      key, bucket: this.bucket, size: stored.length, contentType,
      expiresAt, quarantine: antivirusScan, signedUrl: this._signUrl(key)
    };
  }

  async get(key) {
    await this.init();
    let buffer;
    if (this.provider === 'local') {
      const filePath = path.join(this.localRoot, this.bucket, key);
      buffer = fs.readFileSync(filePath);
    } else {
      throw new Error(`Provider ${this.provider} non ancora implementato`);
    }
    return { key, buffer: this._decrypt(buffer), signedUrl: this._signUrl(key) };
  }

  async delete(key) {
    if (this.provider === 'local') {
      const filePath = path.join(this.localRoot, this.bucket, key);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
    return { key, deleted: true };
  }

  async list(prefix = '', { limit = 100 } = {}) {
    await this.init();
    const results = [];
    if (this.provider === 'local') {
      const dir = path.join(this.localRoot, this.bucket, prefix);
      if (fs.existsSync(dir)) {
        const walk = (dirPath) => {
          for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
            const fullPath = path.join(dirPath, entry.name);
            if (entry.isDirectory()) {
              walk(fullPath);
            } else {
              results.push({
                key: path.relative(path.join(this.localRoot, this.bucket), fullPath),
                size: fs.statSync(fullPath).size,
                modifiedAt: fs.statSync(fullPath).mtime.toISOString()
              });
            }
          }
        };
        walk(dir);
      }
    }
    return results.slice(0, Math.max(1, Math.min(limit, 1000)));
  }

  async scan(key) {
    const { buffer } = await this.get(key);
    const suspicious = [];
    const text = buffer.toString('utf8', 0, Math.min(buffer.length, 1_000_000));
    const signatures = ['<script', 'javascript:', 'onerror=', 'onload=', 'eval(', 'expression('];
    for (const sig of signatures) {
      if (text.includes(sig)) suspicious.push({ type: 'suspicious_content', signature: sig });
    }
    return { key, clean: suspicious.length === 0, threats: suspicious };
  }
}

module.exports = { ObjectStorage };