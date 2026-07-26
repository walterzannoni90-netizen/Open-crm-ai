/* WES Widget — chat AI per il sito del cliente. Zero configurazione. */
(function () {
  'use strict';
  var script = document.currentScript || document.querySelector('script[data-agent]');
  if (!script) return;
  var agentId = script.getAttribute('data-agent');
  if (!agentId) return;
  var apiBase = new URL(script.src).origin;

  var sessionId = localStorage.getItem('wes_session');
  if (!sessionId) {
    sessionId = 's_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem('wes_session', sessionId);
  }

  var css = document.createElement('style');
  css.textContent =
    '#wes-btn{position:fixed;bottom:20px;right:20px;width:56px;height:56px;border-radius:50%;background:linear-gradient(135deg,#7c3aed,#d946ef);color:#fff;border:none;cursor:pointer;font-size:22px;box-shadow:0 8px 24px rgba(124,58,237,.4);z-index:99999;display:flex;align-items:center;justify-content:center}' +
    '#wes-panel{position:fixed;bottom:88px;right:20px;width:340px;max-width:calc(100vw - 40px);height:460px;max-height:calc(100vh - 120px);background:#fff;border-radius:16px;box-shadow:0 16px 48px rgba(0,0,0,.18);display:none;flex-direction:column;overflow:hidden;z-index:99999;font-family:system-ui,-apple-system,sans-serif}' +
    '#wes-panel.open{display:flex}' +
    '#wes-head{background:linear-gradient(135deg,#7c3aed,#d946ef);color:#fff;padding:14px 16px}' +
    '#wes-head b{display:block;font-size:14px}#wes-head span{font-size:11px;opacity:.85}' +
    '#wes-msgs{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:#f8f7fb}' +
    '.wes-m{max-width:80%;padding:9px 12px;border-radius:14px;font-size:13px;line-height:1.45;white-space:pre-wrap}' +
    '.wes-m.bot{background:#fff;border:1px solid #eceaf3;align-self:flex-start;border-bottom-left-radius:4px}' +
    '.wes-m.me{background:#7c3aed;color:#fff;align-self:flex-end;border-bottom-right-radius:4px}' +
    '#wes-form{display:flex;gap:8px;padding:10px;border-top:1px solid #eceaf3;background:#fff}' +
    '#wes-input{flex:1;border:1px solid #ddd;border-radius:10px;padding:9px 12px;font-size:13px;outline:none}' +
    '#wes-send{background:#7c3aed;color:#fff;border:none;border-radius:10px;padding:0 16px;cursor:pointer;font-size:14px}' +
    '.wes-typing{font-size:12px;color:#999;font-style:italic}';
  document.head.appendChild(css);

  var btn = document.createElement('button');
  btn.id = 'wes-btn';
  btn.setAttribute('aria-label', 'Apri chat');
  btn.textContent = '💬';

  var panel = document.createElement('div');
  panel.id = 'wes-panel';
  panel.innerHTML =
    '<div id="wes-head"><b>Assistente virtuale</b><span>Risponde subito, anche di notte</span></div>' +
    '<div id="wes-msgs"></div>' +
    '<form id="wes-form"><input id="wes-input" placeholder="Scrivi un messaggio…" autocomplete="off" required>' +
    '<button id="wes-send" type="submit">➤</button></form>';

  document.body.appendChild(btn);
  document.body.appendChild(panel);

  var msgs = panel.querySelector('#wes-msgs');
  var form = panel.querySelector('#wes-form');
  var input = panel.querySelector('#wes-input');

  function add(text, who) {
    var d = document.createElement('div');
    d.className = 'wes-m ' + who;
    d.textContent = text;
    msgs.appendChild(d);
    msgs.scrollTop = msgs.scrollHeight;
    return d;
  }

  btn.addEventListener('click', function () { panel.classList.toggle('open'); if (panel.classList.contains('open')) input.focus(); });

  fetch(apiBase + '/widget/' + encodeURIComponent(agentId) + '/config')
    .then(function (r) { return r.json(); })
    .then(function (cfg) {
      if (cfg.name) panel.querySelector('#wes-head b').textContent = cfg.name;
      if (cfg.company) panel.querySelector('#wes-head span').textContent = cfg.company;
      add(cfg.welcome || 'Ciao! Come posso aiutarti?', 'bot');
    })
    .catch(function () { add('Ciao! Come posso aiutarti?', 'bot'); });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = input.value.trim();
    if (!text) return;
    input.value = '';
    add(text, 'me');
    var typing = add('sta scrivendo…', 'bot wes-typing');
    fetch(apiBase + '/widget/' + encodeURIComponent(agentId) + '/message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sessionId, content: text })
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        typing.remove();
        add(data.reply || data.error || 'Errore, riprova.', 'bot');
      })
      .catch(function () {
        typing.remove();
        add('Connessione assente. Riprova tra poco.', 'bot');
      });
  });
})();
