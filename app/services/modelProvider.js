/**
 * WES Model Provider — Gemma 4 (Ollama) di default, OpenRouter come fallback.
 *
 * Il cliente non configura NULLA: niente API key, niente modelli da scegliere.
 * L'amministratore imposta solo variabili d'ambiente sul server:
 *
 *   AI_PROVIDER        = ollama (default) | openrouter
 *   OLLAMA_BASE_URL    = http://localhost:11434/v1   (default)
 *   OLLAMA_MODEL       = gemma4:12b                  (default)
 *   OPENROUTER_API_KEY = chiave fallback (opzionale)
 *   OPENROUTER_MODEL   = modello fallback (opzionale)
 *
 * Logica: prova il provider primario (Ollama/Gemma 4, costo zero, privacy totale).
 * Se non risponde o fallisce il tool-call/JSON, riprova con OpenRouter.
 */
const axios = require('axios');

const DEFAULTS = {
  provider: process.env.AI_PROVIDER || 'ollama',
  ollamaBaseUrl: (process.env.OLLAMA_BASE_URL || 'http://localhost:11434/v1').replace(/\/$/, ''),
  ollamaModel: process.env.OLLAMA_MODEL || 'gemma4:latest',
  openrouterModel: process.env.OPENROUTER_MODEL || 'google/gemma-4-12b-it',
  appUrl: process.env.APP_URL || 'http://localhost:3000'
};

function providerOrder() {
  const order = [DEFAULTS.provider === 'openrouter' ? 'openrouter' : 'ollama'];
  order.push(order[0] === 'ollama' ? 'openrouter' : 'ollama');
  return order;
}

async function callOllama(payload, timeout) {
  const response = await axios.post(`${DEFAULTS.ollamaBaseUrl}/chat/completions`, payload, {
    headers: { 'Content-Type': 'application/json' },
    timeout
  });
  return {
    success: true,
    provider: 'ollama',
    content: response.data.choices?.[0]?.message?.content || '',
    model: response.data.model || payload.model,
    usage: response.data.usage || {}
  };
}

async function callOpenRouter(payload, timeout) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return { success: false, code: 'AI_NOT_CONFIGURED', error: 'Fallback OpenRouter non configurato (OPENROUTER_API_KEY mancante).' };
  }
  const response = await axios.post('https://openrouter.ai/api/v1/chat/completions', payload, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': DEFAULTS.appUrl,
      'X-Title': 'WES Autonomous Intelligence'
    },
    timeout
  });
  return {
    success: true,
    provider: 'openrouter',
    content: response.data.choices?.[0]?.message?.content || '',
    model: response.data.model,
    usage: response.data.usage || {}
  };
}

function buildPayload(provider, { model, messages, temperature, maxTokens, json }) {
  const payload = {
    model: model || (provider === 'ollama' ? DEFAULTS.ollamaModel : DEFAULTS.openrouterModel),
    messages,
    temperature,
    max_tokens: maxTokens
  };
  if (json) payload.response_format = { type: 'json_object' };
  return payload;
}

/**
 * Completion unificata: stessa firma di openrouter.complete().
 * Nessuna API key richiesta all'utente: la configurazione è solo lato server.
 */
async function complete(messages, options = {}) {
  const timeout = Math.min(options.timeout || 60_000, 120_000);
  const errors = [];

  for (const provider of providerOrder()) {
    try {
      const payload = buildPayload(provider, {
        model: options.model,
        messages,
        temperature: options.temperature ?? 0.2,
        maxTokens: Math.min(options.maxTokens || 2400, 8000),
        json: options.json
      });
      const result = provider === 'ollama'
        ? await callOllama(payload, timeout)
        : await callOpenRouter(payload, timeout);
      if (result.success) return result;
      errors.push(`${provider}: ${result.error}`);
    } catch (error) {
      errors.push(`${provider}: ${error.response?.data?.error?.message || error.message}`);
      console.error(`[modelProvider] ${provider} fallito, provo il prossimo:`, error.message);
    }
  }

  return {
    success: false,
    code: 'AI_NOT_CONFIGURED',
    error: `Nessun modello disponibile. ${errors.join(' | ')}`
  };
}

/** Health check: il server Gemma 4 è raggiungibile? */
async function health() {
  try {
    await axios.get(`${DEFAULTS.ollamaBaseUrl}/models`, { timeout: 5000 });
    return { provider: 'ollama', model: DEFAULTS.ollamaModel, healthy: true };
  } catch {
    return { provider: 'ollama', model: DEFAULTS.ollamaModel, healthy: false };
  }
}

module.exports = { complete, health, DEFAULTS };
