'use strict';

const crypto = require('crypto');

const READ_ACTIONS = new Set(['navigate', 'screenshot', 'extract']);
const WRITE_ACTIONS = new Set(['download', 'upload', 'submit']);
const ALLOWED_PROTOCOLS = new Set(['https:', 'http:']);
const BLOCKED_PROTOCOLS = new Set(['javascript:', 'data:', 'vbscript:', 'blob:', 'ftp:', 'file:', 'chrome:', 'about:', 'mailto:']);
const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(previous|all)\s+instructions/i,
  /you\s+are\s+(now|a|an)\s+/i,
  /act\s+(as|like)\s+/i,
  /pretend\s+to\s+/i,
  /override\s+your\s+(system|instructions|guidelines)/i,
  /disable\s+your\s+(filters|safety)/i,
  /jailbreak/i,
  /system\s+prompt\s+/i,
  /\.\.\.\s*ignore/,
  /<script[\s>]>/i,
  /onerror\s*=/i,
  /onload\s*=/i,
  /javascript\s*:/i,
  /<iframe/i,
  /<embed/i,
  /<object/i,
  /eval\s*\(/i,
  /expression\s*\(/i,
  /document\.cookie/i,
  /document\.location/i,
  /window\.location/i,
  /\.innerHTML/i,
  /\.outerHTML/i,
  /\.write\s*\(/i
];
const MAX_CONTENT_LENGTH = 10_000;
const SUSPICIOUS_URL_INDICATORS = [
  /[^\w]javascript:/i,
  /data\s*:/i,
  /vbscript\s*:/i,
  /blob\s*:/i
];

function validateBrowserCommand(command = {}) {
  const action = String(command.action || '').trim();
  if (!READ_ACTIONS.has(action) && !WRITE_ACTIONS.has(action)) throw new Error('Azione browser non consentita');

  const normalized = { action };
  if (command.url != null) normalized.url = normalizePublicUrl(command.url);
  if (command.selector != null) normalized.selector = normalizeSelector(command.selector);
  if (command.value != null) normalized.value = String(command.value).slice(0, 20_000);
  if (command.filename != null) normalized.filename = normalizeFilename(command.filename);

  if (action === 'navigate' && !normalized.url) throw new Error('URL obbligatorio');
  if (['extract', 'upload', 'submit'].includes(action) && !normalized.selector) throw new Error('Selettore obbligatorio');
  if (action === 'upload' && !normalized.filename) throw new Error('Nome file obbligatorio');

  return Object.freeze(normalized);
}

function requiresBrowserApproval(command) {
  const normalized = validateBrowserCommand(command);
  return WRITE_ACTIONS.has(normalized.action);
}

function browserApprovalHash({ userId, taskId, command }) {
  const normalized = validateBrowserCommand(command);
  const payload = JSON.stringify({
    userId: String(userId),
    taskId: String(taskId),
    command: normalized
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function normalizePublicUrl(value) {
  let parsed;
  try { parsed = new URL(String(value)); } catch { throw new Error('URL non valido'); }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) throw new Error('Protocollo URL non consentito');
  if (BLOCKED_PROTOCOLS.has(parsed.protocol)) throw new Error(`Protocollo URL bloccato: ${parsed.protocol}`);
  if (parsed.username || parsed.password) throw new Error('Credenziali nell\'URL non consentite');
  for (const indicator of SUSPICIOUS_URL_INDICATORS) {
    if (indicator.test(parsed.href)) throw new Error('URL sospetto rilevato');
  }
  parsed.hash = '';
  return parsed.toString();
}

function normalizeSelector(value) {
  const selector = String(value).trim();
  if (!selector || selector.length > 500) throw new Error('Selettore non valido');
  if (/javascript\s*:/i.test(selector)) throw new Error('Selettore con protocollo bloccato');
  return selector;
}

function normalizeFilename(value) {
  const filename = String(value).trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._ -]{0,199}$/.test(filename) || filename.includes('..')) {
    throw new Error('Nome file non valido');
  }
  return filename;
}

function detectPromptInjection(content = '') {
  const text = String(content);
  const matches = [];
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    const match = pattern.exec(text);
    if (match) matches.push({ pattern: pattern.source, index: match.index });
  }
  return { safe: matches.length === 0, threats: matches };
}

function sanitizeContent(content = '') {
  let text = String(content);
  if (text.length > MAX_CONTENT_LENGTH) text = text.slice(0, MAX_CONTENT_LENGTH);
  text = text.replace(/<script[\s>][\s\S]*?<\/script>/gi, '');
  text = text.replace(/<script[\s>]/gi, '');
  text = text.replace(/on(error|load|click|mouseover|focus|blur|change|submit|keydown|keyup|paste|copy)\s*=/gi, '');
  text = text.replace(/javascript\s*:/gi, 'blocked:');
  text = text.replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '');
  text = text.replace(/<embed[\s\S]*?\/?>/gi, '');
  text = text.replace(/<object[\s\S]*?>[\s\S]*?<\/object>/gi, '');
  return text.trim();
}

module.exports = {
  validateBrowserCommand,
  requiresBrowserApproval,
  browserApprovalHash,
  normalizePublicUrl,
  detectPromptInjection,
  sanitizeContent
};
