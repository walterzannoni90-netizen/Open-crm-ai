/**
 * Widget chat pubblico — il sostituto di WhatsApp.
 *
 * Il cliente incolla UNA riga di codice sul proprio sito:
 *   <script src="https://TUODOMINIO/widget/wes-widget.js" data-agent="ID_AGENTE" defer></script>
 *
 * I visitatori chattano con l'assistente AI (Gemma 4) e diventano lead nel CRM.
 * Nessuna API key, nessuna configurazione Meta, nessuna registrazione richiesta al visitatore.
 */
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDatabase } = require('../config/database');
const ai = require('../services/openrouter');

const router = express.Router();
const clean = (value, max = 500) => String(value ?? '').replace(/[<>`\\]/g, '').trim().slice(0, max);

// Il widget gira sul sito del cliente: serve CORS aperto solo su queste rotte pubbliche.
router.use('/widget', (req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

function loadAgent(agentId) {
  const db = getDatabase();
  const agent = db.prepare('SELECT * FROM agents WHERE id = ? AND is_active = 1').get(clean(agentId, 64));
  if (!agent) return null;
  const user = db.prepare('SELECT id, company_name, sector, settings FROM users WHERE id = ?').get(agent.user_id);
  let services = '';
  try { services = JSON.parse(user?.settings || '{}').services || ''; } catch {}
  return { agent, user: user ? { ...user, services } : user };
}

// Config pubblica del widget (nome assistente, messaggio di benvenuto, azienda)
router.get('/widget/:agentId/config', (req, res) => {
  const found = loadAgent(req.params.agentId);
  if (!found) return res.status(404).json({ error: 'Assistente non trovato' });
  const { agent, user } = found;
  res.json({
    name: agent.name || 'Assistente virtuale',
    company: user?.company_name || '',
    welcome: (agent.welcome_message || 'Ciao! Come posso aiutarti?').replace(/\[azienda\]/gi, user?.company_name || '')
  });
});

// Messaggio dal visitatore del sito del cliente
router.post('/widget/:agentId/message', async (req, res) => {
  try {
    const found = loadAgent(req.params.agentId);
    if (!found) return res.status(404).json({ error: 'Assistente non trovato' });
    const { agent, user } = found;

    const content = clean(req.body?.content, 1000);
    const sessionId = clean(req.body?.sessionId, 64);
    if (!content || !sessionId) return res.status(422).json({ error: 'Messaggio o sessione mancanti' });

    const db = getDatabase();
    const now = new Date().toISOString();

    // Un lead per sessione widget; il visitatore puo lasciare nome/contatti dal widget.
    let lead = db.prepare(
      "SELECT * FROM leads WHERE user_id = ? AND source = 'widget' AND custom_fields LIKE ?"
    ).get(user.id, `%"session":"${sessionId}"%`);

    if (!lead) {
      const fields = JSON.stringify({ session: sessionId });
      db.prepare(`INSERT INTO leads (id, user_id, name, email, phone, source, status, score, custom_fields, first_contact, last_contact)
        VALUES (?, ?, ?, ?, ?, 'widget', 'new', 0, ?, ?, ?)`)
        .run(uuidv4(), user.id, clean(req.body?.name, 120) || 'Visitatore sito',
          clean(req.body?.email, 190) || null, clean(req.body?.phone, 40) || null, fields, now, now);
      lead = db.prepare(
        "SELECT * FROM leads WHERE user_id = ? AND source = 'widget' AND custom_fields LIKE ?"
      ).get(user.id, `%"session":"${sessionId}"%`);
    } else {
      db.prepare('UPDATE leads SET last_contact = ?, updated_at = ? WHERE id = ?').run(now, now, lead.id);
    }

    let conversation = db.prepare(
      "SELECT * FROM conversations WHERE lead_id = ? AND channel = 'website' AND status = 'active'"
    ).get(lead.id);
    if (!conversation) {
      db.prepare(`INSERT INTO conversations (id, user_id, lead_id, agent_id, channel, messages, status)
        VALUES (?, ?, ?, ?, 'website', '[]', 'active')`).run(uuidv4(), user.id, lead.id, agent.id);
      conversation = db.prepare(
        "SELECT * FROM conversations WHERE lead_id = ? AND channel = 'website' AND status = 'active'"
      ).get(lead.id);
    }

    const messages = JSON.parse(conversation.messages || '[]');
    messages.push({ role: 'lead', content, timestamp: now });

    const history = messages.slice(-12).map(m => ({
      role: m.role === 'agent' ? 'assistant' : 'user',
      content: m.content
    }));

    const reply = await ai.generateResponse(history, { ...agent, company_name: user.company_name, sector: user.sector, services: user.services });

    if (!reply.success) {
      db.prepare('UPDATE conversations SET messages = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(messages), now, conversation.id);
      return res.status(502).json({ error: 'Assistente momentaneamente non disponibile. Riprova tra poco.' });
    }

    messages.push({ role: 'agent', content: reply.content, timestamp: new Date().toISOString() });
    db.prepare('UPDATE conversations SET messages = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(messages), new Date().toISOString(), conversation.id);

    res.json({ reply: reply.content });
  } catch (error) {
    console.error('Widget message error:', error.message);
    res.status(500).json({ error: 'Errore interno. Riprova.' });
  }
});

module.exports = router;
