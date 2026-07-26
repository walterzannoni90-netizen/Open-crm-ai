# Open CRM AI

> **Open-source CRM with a built-in AI assistant that answers your website visitors, qualifies leads and fills your calendar — powered by local AI (Gemma 4 via Ollama), no API keys required for end users.**

<p align="center">
  <a href="https://github.com/walterzannoni90-netizen/open-crm-ai/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/walterzannoni90-netizen/open-crm-ai/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Node 22+" src="https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white">
  <img alt="Python 3.12+" src="https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white">
  <img alt="License MIT" src="https://img.shields.io/badge/License-MIT-blue.svg">
  <img alt="Tests 177 passing" src="https://img.shields.io/badge/tests-177%20passing-brightgreen">
</p>

## Why Open CRM AI

Small businesses lose customers because they reply too late. Open CRM AI gives every business an AI employee that answers in seconds, 24/7 — and every conversation becomes a lead in a real CRM with quotes, appointments and follow-ups.

- 💬 **One-line website chat widget** — paste one `<script>` tag on any site; visitors chat with the AI and become CRM leads automatically. No WhatsApp Business, no Meta configuration, no API keys.
- 🧠 **Runs on local AI by default** — Gemma 4 via [Ollama](https://ollama.com) (`ollama pull gemma4`). Zero token costs, full privacy. Automatic fallback to OpenRouter cloud models if configured.
- 📋 **Full CRM included** — leads with scoring, conversations, quotes (preventivi), appointments, follow-ups, automations and stats.
- 👥 **Multi-tenant SaaS-ready** — auth, roles, Stripe subscriptions, admin panel, encrypted secret vault, rate limiting, signed webhooks.
- 🤖 **Autonomous task engine** — optional OpenManus-powered workspace for complex multi-step AI tasks (70-agent runtime, checkpoints, recovery).
- ✅ **177 automated tests**, Docker and Render deploy files included.

## Quick start

```bash
git clone https://github.com/walterzannoni90-netizen/open-crm-ai.git
cd open-crm-ai
npm install
ollama pull gemma4          # the AI engine — free, local, private
cp .env.example .env        # set JWT_SECRET and APP_ENCRYPTION_KEY
npm run setup-db && npm run create-admin
npm start
```

Then open `http://localhost:3000`, complete the 3-step onboarding, and paste the chat widget snippet on any website. Italian UI out of the box.

**Topics:** `ai` `crm` `ollama` `gemma` `chatbot` `lead-generation` `saas` `nodejs` `self-hosted` `italian`

---

# WES Autonomous Intelligence (documentazione tecnica italiana)

<p align="center">
  <img src="docs/wes-project-overview.svg" alt="Architettura WES Autonomous Intelligence" width="100%" />
</p>

<p align="center">
  <strong>Piattaforma operativa per agenti AI con orchestrazione Node.js, motore OpenManus, runtime multi-agente, memoria, browser protetto, sandbox e controlli fail-closed.</strong>
</p>

WES riceve un obiettivo, costruisce un piano eseguibile, seleziona strumenti autorizzati, salva checkpoint, recupera esecuzioni interrotte e verifica il risultato prima della consegna. La piattaforma Node.js gestisce utenti, workspace, policy, memoria, audit e approvazioni; il servizio Python OpenManus esegue i task autonomi più complessi tramite API interna autenticata.

## Stato verificato

Il repository include e testa:

- planner deterministico e planner AI;
- executor resiliente con retry, timeout, checkpoint, cancellazione e recovery;
- runtime multi-agente obbligatorio con 70 agenti e verifica su 1.000 casi;
- memoria operativa, memoria per progetto e checkpoint persistenti;
- valutazione del risultato, replanning e supervisione del recovery;
- browser protetto da allowlist, policy, budget di azioni e approvazione del payload esatto;
- sandbox per processi e operazioni controllate sul repository;
- client e gateway OpenManus con autenticazione, polling, canary, circuit breaker, fallback e idempotenza;
- servizio FastAPI OpenManus con SQLite, WAL, cancellazione reale e recovery dopo riavvio;
- hub di integrazione di produzione che richiede sei aree operative prima di eseguire un task;
- telemetria del ciclo di vita e verifica end-to-end obbligatoria;
- CI per sintassi, test Node.js, dipendenze Python e build Docker.

> Un test verde dimostra il comportamento coperto dal test. Non dimostra, da solo, superiorità assoluta rispetto a prodotti esterni né sostituisce una validazione con infrastruttura e credenziali reali.

## Sei integrazioni di produzione

`ProductionIntegrationHub` applica una politica fail-closed: l'esecuzione non parte finché tutte le aree richieste non risultano pronte.

| Area | Contratto minimo | Scopo |
|---|---|---|
| `agents` | `execute`, `health` | esecuzione multi-agente |
| `browser` | `execute`, `health` | sessioni browser reali |
| `models` | `complete`, `embed`, `health` | modelli generativi ed embedding |
| `persistence` | `load`, `save`, `health` | checkpoint e stato durevole |
| `sandboxRepository` | `execute`, `read`, `write`, `test`, `health` | codice, file, repository e test |
| `endToEnd` | `run`, `health` | verifica finale del risultato |

Il flusso:

1. valida i contratti dei servizi;
2. esegue gli health check in parallelo;
3. blocca il task se una sola area non è pronta;
4. carica il checkpoint;
5. inietta browser, modelli, persistenza e sandbox nel contesto degli agenti;
6. salva risultato o errore;
7. richiede una verifica end-to-end positiva;
8. emette telemetria di avvio, completamento o fallimento.

## Architettura

```mermaid
flowchart LR
    U[Utente] --> UI[WES Workspace]
    UI --> N[Node.js Platform]
    N --> P[Planner e Policy]
    N --> H[Production Integration Hub]
    H --> A[70 Agent Runtime]
    H --> B[Browser]
    H --> M[Model Providers]
    H --> D[Persistence]
    H --> S[Sandbox e Repository]
    H --> E[E2E Verification]
    N --> G[OpenManus Gateway]
    G -->|Bearer token| F[FastAPI Engine]
    F --> OM[OpenManus]
    OM --> R[Result]
    R --> E
    E --> Q[Quality Gate]
    Q --> OUT[Deliverable]
```

## Componenti principali

| Componente | Responsabilità |
|---|---|
| `productionIntegrationHub` | readiness fail-closed delle sei integrazioni e verifica finale |
| `unifiedTaskRuntime` | selezione prioritaria del runtime di produzione e compatibilità con i runtime precedenti |
| `mandatorySeventyAgents` | coordinamento obbligatorio dei 70 agenti |
| `productionAutonomyRuntime` | esecuzione autonoma con strumenti, memoria e supervisione |
| `resilientExecutor` | retry, timeout, checkpoint, cancellazione e replanning |
| `runtimePersistenceAdapter` | persistenza di stato, eventi, errori e completamento |
| `browserRuntime` | sessioni browser autorizzate e tracciate |
| `productionCapabilitySuite` | memoria semantica, sandbox, plugin, osservabilità e ottimizzazione |
| `openManusGateway` | rollout, canary, circuit breaker, fallback, idempotenza e metriche |
| `openManusClient` | comunicazione autenticata Node.js/Python |
| `services/openmanus/app.py` | API FastAPI, persistenza e cancellazione reale |

## Requisiti

- Node.js 22+
- Python 3.12+
- Docker e Docker Compose consigliati
- credenziali reali per i provider e i connettori usati in produzione

## Avvio locale

```bash
cp .env.example .env
npm ci
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
npm run build
npm test
npm start
```

## Avvio con OpenManus

```bash
export OPENMANUS_SERVICE_TOKEN="$(openssl rand -hex 32)"
docker compose -f docker-compose.openmanus.yml up --build
```

## Configurazione essenziale

| Variabile | Uso |
|---|---|
| `OPENMANUS_ENGINE_URL` | URL interno del servizio FastAPI |
| `OPENMANUS_SERVICE_TOKEN` | autenticazione Node.js/Python; obbligatoria in produzione |
| `OPENMANUS_REQUEST_TIMEOUT_MS` | timeout delle chiamate HTTP |
| `OPENMANUS_STATE_DB` | database persistente del motore |
| `OPENMANUS_RUNTIME_MODE` | `disabled`, `shadow`, `canary` o `primary` |
| `OPENMANUS_CANARY_PERCENT` | percentuale deterministica di task delegati |
| `APP_URL` | URL HTTPS canonico |
| `JWT_SECRET` | firma delle sessioni |
| `APP_ENCRYPTION_KEY` | cifratura dei segreti |
| `OPENROUTER_API_KEY` | modelli AI |
| `TAVILY_API_KEY` | ricerca web verificabile |

## Test e verifica

Eseguire la sequenza completa:

```bash
npm ci
npm run check
npm test
npm run build
npm audit --omit=dev
```

Controlli specifici del runtime di produzione:

```bash
node --test --test-concurrency=1 test/productionIntegrationHub.test.js
node scripts/run-runtime-benchmarks.js
```

I test dell'hub verificano:

- presenza di tutte e sei le aree;
- rifiuto dei contratti incompleti;
- health check positivo e gestione delle eccezioni;
- blocco fail-closed di integrazioni non pronte;
- caricamento checkpoint e iniezione dei servizi;
- persistenza del successo e degli errori;
- fallimento quando la verifica E2E non passa;
- telemetria di successo e fallimento;
- priorità dell'hub nel runtime unificato.

## Cosa significa “completo”

### Completato nel repository

- architettura e contratti delle sei integrazioni;
- runtime fail-closed;
- test automatici e controlli di sintassi;
- persistenza, recovery, telemetria e quality gate;
- documentazione tecnica e procedure di verifica.

### Da validare nell'ambiente reale

- credenziali dei provider AI;
- browser driver e sessioni persistenti;
- database e storage di produzione;
- sandbox isolata e permessi repository;
- endpoint, rete, segreti e osservabilità del deployment;
- test E2E con servizi reali e carico rappresentativo.

Il codice non considera un servizio “attivo” soltanto perché esiste un adapter: ogni integrazione deve superare il proprio health check.

## Sicurezza operativa

- cookie `HttpOnly`, `SameSite=Lax` e `Secure` in produzione;
- JWT con rilettura dell'account dal database;
- segreti cifrati AES-256-GCM;
- fetch web protetto da SSRF, redirect e DNS rebinding;
- browser limitato da allowlist e budget di azioni;
- azioni esterne subordinate ad approvazione esatta;
- token OpenManus obbligatorio in produzione;
- gateway disattivato per default e attivabile solo esplicitamente;
- circuit breaker e fallback solo per guasti recuperabili;
- persistenza SQLite con WAL per il motore locale;
- cancellazione reale tramite `asyncio.Task.cancel()`;
- nessun completamento simulato dopo un riavvio.

## Limiti dichiarati

- SQLite locale richiede una singola istanza per database; un deployment distribuito richiede persistenza condivisa;
- connettori e provider funzionano solo con configurazione e credenziali valide;
- i test con mock verificano i contratti, non la disponibilità dei servizi esterni;
- benchmark comparativi con altri prodotti devono essere riproducibili, equivalenti e misurati su infrastruttura reale;
- il concept grafico nei documenti è una specifica visiva, non uno screenshot della produzione.

## Segnalazioni di sicurezza

Usa una [GitHub private security advisory](https://github.com/walterzannoni90-netizen/piattaformaipersonale/security/advisories/new). Non pubblicare segreti o vulnerabilità sfruttabili in issue pubbliche.

## Licenza

MIT.
