# Audit completo piattaforma WES — Analisi di vendibilità

Data: 2026-07-26 · Base: repo `walterzannoni90-netizen/piattaformaipersonale`

---

## 1. Cos'è davvero la piattaforma (verificato nel codice)

**Non è "una piattaforma di agenti AI generica"** come dice il README. Il prodotto reale, guardando rotte, viste e database, è:

> **Un SaaS multi-cliente per piccole aziende: CRM + assistente AI che risponde ai lead,
> qualifica i contatti, gestisce preventivi, appuntamenti, follow-up e automazioni,
> con abbonamenti Stripe.**

### Componenti esistenti e funzionanti

| Area | Stato | Dettagli |
|---|---|---|
| Sito pubblico | ✅ | landing, servizi, casi d'uso, prezzi, contatti, prenota-call, privacy/cookie/termini |
| Autenticazione | ✅ | registrazione, login JWT, reset password via email, ruoli admin/client |
| CRM lead | ✅ | lead con stato, punteggio, sorgente; dettaglio lead; conversazioni |
| Agente AI conversazionale | ✅ | prompt per azienda/tono/servizi, domande di qualificazione, anti prompt-injection |
| Preventivi | ✅ | pagina dedicata `preventivi.ejs` |
| Appuntamenti | ✅ | `appointments.ejs` + servizio calendario |
| Follow-up e automazioni | ✅ | pagine e scheduler dedicati |
| Pagamenti | ✅ | Stripe con webhook e verifica firma |
| Pannello admin | ✅ | utenti, API key, config, log |
| Workspace AI avanzato | ✅ | task autonomi OpenManus, skills studio, progetti, schedulazioni |
| Sicurezza | ✅ buona | helmet/CSP, rate limit, secret vault cifrato, gate di produzione su env, webhook firmati |
| AI | ✅ **Gemma 4 locale di default** | `modelProvider.js` aggiunto: Ollama/Gemma 4 primario, OpenRouter solo fallback — nessuna API key chiesta al cliente |
| Deploy | ✅ | Dockerfile, docker-compose, render.yaml, CI con test |

## 2. Perché avevo detto "non vendibile" — e cosa è cambiato

I 4 blocchi reali erano:

1. **WhatsApp/Meta obbligatorio percepito** → in realtà nel codice è GIÀ opzionale (il server parte senza; i controlli scattano solo se configuri le variabili WhatsApp). Va solo nascosto dalla UI ai clienti normali.
2. **API key AI chiesta all'utente** → **RISOLTO**: con `modelProvider.js` il motore è il tuo Gemma 4 sul server, il cliente non vede chiavi.
3. **Complessità esposta** (70 agenti, OpenManus, skills studio) → va spostata in area admin/avanzata.
4. **Gergo tecnico nel marketing** → da riscrivere in linguaggio da PMI.

**Verdetto corretto: la piattaforma È vendibile. Serve una fase di "confezionamento", non una riscrittura.**

## 3. Cosa manca davvero prima della vendita (gap list)

### Bloccanti
- [ ] **Canale di ingresso lead senza WhatsApp**: esiste il form contatti del sito, ma va verificato/creato il **widget di chat pubblico installabile sul sito del cliente** (è il vero sostituto di WhatsApp: copia-incolla una riga di codice sul sito e l'AI risponde ai visitatori). DA VERIFICARE se esiste già una chat pubblica per-tenant.
- [ ] **Onboarding guidato**: primo accesso → wizard in 3 passi (nome azienda, servizi, tono) e l'assistente è pronto.
- [ ] **Limiti per piano** enforcement: Stripe c'è, ma va verificato che i piani limitino davvero (n. lead, n. messaggi AI, n. automazioni).
- [ ] **Costi AI sotto controllo**: con Gemma 4 locale il costo è hardware, non per-token: va deciso il dimensionamento GPU e un limite messaggi/piano.

### Importanti
- [ ] UI semplificata: dashboard con 4 voci (Lead, Conversazioni, Preventivi, Agenda); tutto il resto in "Avanzate".
- [ ] WhatsApp spostato in area admin come integrazione opzionale.
- [ ] Backup automatici SQLite + prova di ripristino (la tua LAUNCH_CHECKLIST lo richiede già).
- [ ] Email transazionali con SPF/DKIM/DMARC sul dominio definitivo.
- [ ] SQLite = una sola istanza: va bene per i primi 50–100 clienti; oltre serve migrazione a Postgres.
- [ ] OpenManus/Python: renderlo opzionale (task avanzati solo per piano top), così il deploy base è solo Node + Ollama.

### Marketing/legale
- [ ] Termini/privacy già presenti ma da validare con un legale (la checklist lo dice).
- [ ] Landing: togliere claim tipo "70 agenti"; mettere "risponde ai clienti in 30 secondi, anche di notte".
- [ ] Definire chi paga i consumi (con Gemma 4: inclusi nel piano, con fair-use).

## 4. Architettura di vendita consigliata

```
Cliente → fa login → wizard 3 passi → assistente attivo
              ↓
Widget chat sul SUO sito (una riga JS) + form email
              ↓
Gemma 4 (sul tuo server) risponde, qualifica, crea lead
              ↓
Cliente vede: Lead | Conversazioni | Preventivi | Agenda
              ↓
Stripe: Base 29€ (widget+lead) · Pro 69€ (+preventivi, automazioni) · Setup 149€ una tantum
```

Server: VPS con GPU (Gemma 4 12B, ~16GB VRAM) ≈ 100–150 €/mese → pareggio con 3–5 clienti Pro.

## 5. Piano di lavoro in 5 fasi

1. **Semplificazione UI** — nascondere tecnico, 4 voci in dashboard, WhatsApp in admin
2. **Widget chat pubblico** — il sostituto definitivo di WhatsApp (nessuna API Meta)
3. **Onboarding wizard + limiti piano**
4. **Landing + prezzi + dominio** (es. nome.it, ~12 €/anno)
5. **Deploy produzione** — Docker su VPS GPU, HTTPS, backup, poi checklist di lancio (già pronta nel repo)
