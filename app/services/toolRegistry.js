'use strict';

const VALID_RISK = new Set(['read', 'write', 'external_side_effect', 'privileged']);

class ToolRegistry {
  constructor() {
    this.tools = new Map();
  }

  register(definition) {
    const normalized = normalizeDefinition(definition);
    if (this.tools.has(normalized.id)) throw new Error(`Strumento già registrato: ${normalized.id}`);
    this.tools.set(normalized.id, Object.freeze(normalized));
    return normalized;
  }

  get(id) {
    return this.tools.get(String(id || '').trim()) || null;
  }

  list({ plan, agentRole } = {}) {
    return [...this.tools.values()].filter((tool) => {
      if (plan && !tool.plans.includes(plan)) return false;
      if (agentRole && !tool.agentRoles.includes(agentRole)) return false;
      return true;
    });
  }

  authorize({ toolId, action, plan, agentRole, approvedPayloadHash = null }) {
    const tool = this.get(toolId);
    if (!tool) return denied('tool_not_registered');
    if (!tool.enabled) return denied('tool_disabled');
    if (!tool.actions.includes(action)) return denied('action_not_allowed');
    if (!tool.plans.includes(plan)) return denied('plan_not_allowed');
    if (!tool.agentRoles.includes(agentRole)) return denied('agent_not_allowed');
    if (tool.expiresAt && Date.now() > tool.expiresAt) return denied('tool_expired');
    const actionRequiresApproval = tool.requiresApproval || tool.approvalActions.includes(action);
    if (actionRequiresApproval && !approvedPayloadHash) return denied('approval_required');
    return { allowed: true, reason: null, tool };
  }
}

function normalizeDefinition(definition = {}) {
  const id = String(definition.id || '').trim();
  if (!/^[a-z][a-z0-9_.-]{2,63}$/.test(id)) throw new Error('ID strumento non valido');
  const risk = definition.risk || 'read';
  if (!VALID_RISK.has(risk)) throw new Error('Livello di rischio non valido');
  const actions = uniqueStrings(definition.actions);
  const plans = uniqueStrings(definition.plans);
  const agentRoles = uniqueStrings(definition.agentRoles);
  const approvalActions = uniqueStrings(definition.approvalActions);
  if (!actions.length || !plans.length || !agentRoles.length) throw new Error('Azioni, piani e ruoli sono obbligatori');
  if (approvalActions.some((action) => !actions.includes(action))) throw new Error('Azione di approvazione non registrata');
  const hasPerActionPolicy = Object.prototype.hasOwnProperty.call(definition, 'approvalActions');
  const schema = definition.schema ? Object.freeze({
    input: Object.freeze(definition.schema.input || {}),
    output: Object.freeze(definition.schema.output || {})
  }) : null;
  const retryPolicy = definition.retryPolicy || definition.retry || null;
  const timeoutMs = definition.timeoutMs != null ? Math.max(1000, Math.min(Number(definition.timeoutMs), 300_000)) : null;
  const cost = definition.cost != null ? {
    perCall: Number(definition.cost.perCall || 0),
    perToken: Number(definition.cost.perToken || 0),
    currency: String(definition.cost.currency || 'EUR')
  } : null;
  const compensation = definition.compensation || null;
  return {
    id,
    title: String(definition.title || id).trim().slice(0, 120),
    risk,
    actions,
    plans,
    agentRoles,
    enabled: definition.enabled !== false,
    requiresApproval: definition.requiresApproval === true || (!hasPerActionPolicy && ['external_side_effect', 'privileged'].includes(risk)),
    approvalActions,
    expiresAt: definition.expiresAt ? Number(definition.expiresAt) : null,
    schema,
    retryPolicy,
    timeoutMs,
    cost,
    compensation,
    metadata: Object.freeze({ ...(definition.metadata || {}) })
  };
}

function uniqueStrings(values) {
  return [...new Set((Array.isArray(values) ? values : []).map((value) => String(value).trim()).filter(Boolean))];
}

function denied(reason) {
  return { allowed: false, reason, tool: null };
}

function createDefaultRegistry() {
  const registry = new ToolRegistry();
  registry.register({
    id: 'python.analysis', title: 'Python protetto', risk: 'write',
    actions: ['analyze_file', 'create_report', 'transform_data'],
    plans: ['starter', 'pro', 'enterprise'],
    agentRoles: ['orchestrator', 'analyst', 'auditor'],
    schema: { input: { file: { type: 'string', maxBytes: 50_000_000 }, operation: { type: 'string', enum: ['analyze', 'transform', 'visualize'] } }, output: { type: 'object', properties: { result: { type: 'string' }, metrics: { type: 'object' } } } },
    timeoutMs: 60_000,
    retryPolicy: 'exponential',
    cost: { perCall: 0.001, perToken: 0.0001, currency: 'EUR' }
  });
  registry.register({
    id: 'browser.session', title: 'Browser Agent', risk: 'external_side_effect',
    actions: ['navigate', 'screenshot', 'extract', 'download', 'upload', 'submit'],
    approvalActions: ['download', 'upload', 'submit'],
    plans: ['pro', 'enterprise'],
    agentRoles: ['orchestrator', 'scout', 'operator'],
    schema: { input: { action: { type: 'string', enum: ['navigate', 'screenshot', 'extract', 'download', 'upload', 'submit'] }, url: { type: 'string', format: 'uri' }, selector: { type: 'string' }, command: { type: 'object' } }, output: { type: 'object', properties: { artifactId: { type: 'string' }, result: { type: 'object' } } } },
    timeoutMs: 30_000,
    retryPolicy: 'fixed',
    cost: { perCall: 0.005, perToken: 0.0002, currency: 'EUR' }
  });
  registry.register({
    id: 'github.flow', title: 'GitHub Flow', risk: 'external_side_effect',
    actions: ['create_branch', 'commit_changes', 'run_tests', 'create_pr', 'review_pr', 'merge_pr'],
    approvalActions: ['create_branch', 'commit_changes', 'create_pr', 'merge_pr'],
    plans: ['pro', 'enterprise'],
    agentRoles: ['orchestrator', 'operator', 'reviewer'],
    schema: { input: { repository: { type: 'string' }, branch: { type: 'string' }, changes: { type: 'array', items: { type: 'object' } } }, output: { type: 'object', properties: { prUrl: { type: 'string' }, branch: { type: 'string' }, status: { type: 'string' } } } },
    timeoutMs: 120_000,
    retryPolicy: 'exponential',
    cost: { perCall: 0.01, perToken: 0.0005, currency: 'EUR' },
    compensation: { strategy: 'rollback', maxRetries: 3 }
  });
  registry.register({
    id: 'email.connector', title: 'Email Connector', risk: 'external_side_effect',
    actions: ['send', 'read', 'list', 'draft'],
    approvalActions: ['send'],
    plans: ['pro', 'enterprise'],
    agentRoles: ['orchestrator', 'operator'],
    schema: { input: { action: { type: 'string', enum: ['send', 'read', 'list', 'draft'] }, to: { type: 'array', items: { type: 'string', format: 'email' } }, subject: { type: 'string' }, body: { type: 'string' } }, output: { type: 'object', properties: { messageId: { type: 'string' }, status: { type: 'string' } } } },
    timeoutMs: 30_000,
    retryPolicy: 'fixed'
  });
  registry.register({
    id: 'calendar.connector', title: 'Calendar Connector', risk: 'external_side_effect',
    actions: ['list_events', 'create_event', 'update_event', 'delete_event'],
    approvalActions: ['create_event', 'update_event', 'delete_event'],
    plans: ['pro', 'enterprise'],
    agentRoles: ['orchestrator', 'operator'],
    schema: { input: { action: { type: 'string', enum: ['list_events', 'create_event', 'update_event', 'delete_event'] }, eventId: { type: 'string' }, title: { type: 'string' }, start: { type: 'string', format: 'date-time' }, end: { type: 'string', format: 'date-time' } }, output: { type: 'object', properties: { eventId: { type: 'string' }, status: { type: 'string' } } } },
    timeoutMs: 15_000,
    retryPolicy: 'fixed'
  });
  return registry;
}

module.exports = { ToolRegistry, createDefaultRegistry };
