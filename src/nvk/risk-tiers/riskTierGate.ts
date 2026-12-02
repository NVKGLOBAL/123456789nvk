/**
 * NVK OS — Risk-Tiered Approval Engine: the gate (runtime side).
 *
 * The classifier (riskTiers.ts) decides the tier; this module owns the
 * runtime behaviour:
 *   Tier 0 — publishRiskTierTrace: a `risk-tier.trace` event on the orb
 *     event bus (nvkEventBus, the bus the orb subscribes to per
 *     AGENTS.md §6) carrying intent + action + state, alongside the
 *     existing ACTION_STARTED / ACTION_COMPLETED events. No parallel
 *     surface is invented.
 *   Tier 1 — notifyRiskTierToast: the same trace, plus a dismissible
 *     toast record for the observer HUD. Execution is NOT paused.
 *   Tier 2 — recordOsTier2Pending: a pending-diff record carrying the
 *     exact before/after diff. The HUD shows the diff; Approve records
 *     the approval (approvedAt) — it never executes anything. The
 *     blocked caller re-issues with confirmedByUser.
 *
 * No import from the capability registry here (it imports this module) —
 * no import cycle. Listeners never break the gate.
 */
import { nvkEventBus } from '../events/NVKEventBus';
import type { RiskTier, PendingDiffLine } from './riskTiers';

export interface RiskTierTrace {
  id: string;
  at: number;
  capabilityId: string;
  tier: RiskTier;
  /** What goal is active. */
  intent: string;
  /** What the agent did / is about to do. */
  action: string;
  /** What artifacts/state resulted (or 'held for sign-off' for Tier 2). */
  state: string;
}

export interface RiskTierToast extends RiskTierTrace {
  dismissed: boolean;
}

export interface OsTier2Pending {
  id: string;
  at: number;
  capabilityId: string;
  name: string;
  tier: 2;
  diff: PendingDiffLine[];
  rationale: string;
  status: 'pending' | 'approved' | 'denied';
  approvedAt?: number;
}

const MAX_TRACE = 50;

const traces: RiskTierTrace[] = [];
const toasts: RiskTierToast[] = [];
const pending = new Map<string, OsTier2Pending>();

type Listener = () => void;
const listeners = new Set<Listener>();

function notify() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      /* listeners never break the gate */
    }
  });
}

export function subscribeRiskTier(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

let counter = 0;
function nextId(prefix: string): string {
  return `${prefix}-${Date.now()}-${++counter}`;
}

export function publishRiskTierTrace(trace: Omit<RiskTierTrace, 'id' | 'at'>): RiskTierTrace {
  const record: RiskTierTrace = { ...trace, id: nextId('rt'), at: Date.now() };
  traces.unshift(record);
  if (traces.length > MAX_TRACE) traces.length = MAX_TRACE;
  try {
    nvkEventBus.publish({
      type: 'risk-tier.trace',
      capabilityId: record.capabilityId,
      tier: record.tier,
      intent: record.intent,
      action: record.action,
      state: record.state,
      at: record.at,
    });
  } catch {
    /* the bus must never break execution */
  }
  notify();
  return record;
}

export function notifyRiskTierToast(input: {
  capabilityId: string;
  message: string;
}): RiskTierToast {
  const record: RiskTierToast = {
    id: nextId('rt-toast'),
    at: Date.now(),
    capabilityId: input.capabilityId,
    tier: 1,
    intent: 'soft-flag',
    action: input.message,
    state: 'executed; surfaced as a dismissible toast',
    dismissed: false,
  };
  toasts.unshift(record);
  if (toasts.length > 10) toasts.length = 10;
  traces.unshift(record);
  if (traces.length > MAX_TRACE) traces.length = MAX_TRACE;
  try {
    nvkEventBus.publish({ type: 'risk-tier.toast', capabilityId: input.capabilityId, message: input.message, at: record.at });
  } catch {
    /* the bus must never break execution */
  }
  notify();
  return record;
}

export function dismissRiskTierToast(id: string): boolean {
  const toast = toasts.find((t) => t.id === id);
  if (!toast) return false;
  toast.dismissed = true;
  notify();
  return true;
}

export function recordOsTier2Pending(input: {
  capabilityId: string;
  name: string;
  diff: PendingDiffLine[];
  rationale: string;
}): OsTier2Pending {
  const record: OsTier2Pending = {
    id: nextId('rt-pending'),
    at: Date.now(),
    capabilityId: input.capabilityId,
    name: input.name,
    tier: 2,
    diff: input.diff,
    rationale: input.rationale,
    status: 'pending',
  };
  pending.set(record.id, record);
  try {
    nvkEventBus.publish({
      type: 'risk-tier.pending',
      capabilityId: input.capabilityId,
      pendingId: record.id,
      at: record.at,
    });
  } catch {
    /* the bus must never break execution */
  }
  notify();
  return record;
}

/**
 * Resolve a pending Tier 2 request. Approving records the approval
 * (approvedAt); it NEVER executes the action — the blocked caller
 * re-issues with confirmedByUser. Denying closes the request.
 */
export function resolveOsTier2Pending(id: string, decision: 'approved' | 'denied'): boolean {
  const record = pending.get(id);
  if (!record || record.status !== 'pending') return false;
  record.status = decision;
  if (decision === 'approved') record.approvedAt = Date.now();
  notify();
  return true;
}

export function listRiskTierTraces(): RiskTierTrace[] {
  return [...traces];
}

export function listRiskTierToasts(): RiskTierToast[] {
  return toasts.filter((t) => !t.dismissed);
}

export function listOsTier2Pending(): OsTier2Pending[] {
  return Array.from(pending.values())
    .filter((p) => p.status === 'pending')
    .sort((a, b) => b.at - a.at);
}

export function listOsTier2History(): OsTier2Pending[] {
  return Array.from(pending.values()).sort((a, b) => b.at - a.at);
}

/** Test helper: clear all gate state. */
export function __resetOsRiskTierGateForTests(): void {
  traces.length = 0;
  toasts.length = 0;
  pending.clear();
}
