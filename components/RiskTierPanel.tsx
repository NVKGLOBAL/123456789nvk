/**
 * NVK OS — Risk-Tiered Approval Engine: observer panel.
 *
 * Mounted once in App.tsx (inside the root app-container div, above the
 * panels). Two surfaces, no new tabs:
 *   - Dismissible Tier 1 toasts (non-destructive external calls that
 *     already executed — informational, never blocking).
 *   - Tier 2 pending-diff cards: the exact before/after diff for each
 *     held action, with Approve / Deny. Approve records the approval —
 *     it never executes the action itself; the held action is re-issued
 *     with confirmation.
 *   - The observer trace list (Tier 0/1/2, newest first): intent +
 *     action + state, the same legibility the orb event bus carries.
 *
 * Fixed overlay with inline styles (no Tailwind dependency, no new deps).
 */
import { useEffect, useState } from 'react';
import {
  subscribeRiskTier,
  listRiskTierTraces,
  listRiskTierToasts,
  listOsTier2Pending,
  dismissRiskTierToast,
  resolveOsTier2Pending,
  type RiskTierTrace,
  type RiskTierToast,
  type OsTier2Pending,
} from '../src/nvk/risk-tiers/riskTierGate';

export function RiskTierPanel() {
  const [, setTick] = useState(0);
  useEffect(() => subscribeRiskTier(() => setTick((t) => t + 1)), []);

  const toasts: RiskTierToast[] = listRiskTierToasts();
  const pending: OsTier2Pending[] = listOsTier2Pending();
  const traces: RiskTierTrace[] = listRiskTierTraces().slice(0, 8);

  if (toasts.length === 0 && pending.length === 0 && traces.length === 0) return null;

  return (
    <section aria-label="Risk-tiered approvals" style={styles.wrap}>
      {pending.map((p) => (
        <div key={p.id} role="alert" style={{ ...styles.card, ...styles.tier2 }}>
          <strong style={styles.cardTitle}>Needs your sign-off — Tier 2</strong>
          <div style={styles.action}>
            {p.name} ({p.capabilityId})
          </div>
          <div style={styles.rationale}>{p.rationale}</div>
          <table style={styles.diffTable}>
            <thead>
              <tr>
                <th style={styles.th}>What changes</th>
                <th style={styles.th}>Before</th>
                <th style={styles.th}>After</th>
              </tr>
            </thead>
            <tbody>
              {p.diff.map((d, i) => (
                <tr key={i}>
                  <td style={styles.td}>{d.label}</td>
                  <td style={styles.td}>{d.before}</td>
                  <td style={styles.td}>{d.after}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p style={styles.fine}>
            Approving records a one-time approval — it does not run the action itself. Re-issue
            the action to execute it with the approval.
          </p>
          <div style={styles.row}>
            <button
              style={{ ...styles.button, ...styles.approve }}
              onClick={() => resolveOsTier2Pending(p.id, 'approved')}
            >
              Approve once
            </button>
            <button
              style={{ ...styles.button, ...styles.deny }}
              onClick={() => resolveOsTier2Pending(p.id, 'denied')}
            >
              Deny
            </button>
          </div>
        </div>
      ))}

      {toasts.map((t) => (
        <div key={t.id} style={{ ...styles.card, ...styles.tier1 }}>
          <span style={styles.toastText}>
            <strong>Tier 1 — ran now:</strong> {t.action}
          </span>
          <button
            style={styles.dismiss}
            aria-label="Dismiss notification"
            onClick={() => dismissRiskTierToast(t.id)}
          >
            Dismiss
          </button>
        </div>
      ))}

      {traces.length > 0 && (
        <details style={styles.trace}>
          <summary style={styles.traceSummary}>
            Observer trace — {traces.length} recent action{traces.length === 1 ? '' : 's'}
          </summary>
          <ul style={styles.traceList}>
            {traces.map((t) => (
              <li key={t.id} style={styles.traceItem}>
                <span style={styles.tierBadge}>T{t.tier}</span>
                <span>
                  <strong>{t.intent}</strong> — {t.action} — {t.state}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

const styles: Record<string, React.CSSProperties> = {
  wrap: {
    position: 'fixed',
    top: 76,
    right: 16,
    width: 'min(420px, calc(100vw - 32px))',
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    zIndex: 120,
    pointerEvents: 'auto',
  },
  card: {
    border: '1px solid #2a3b4d',
    borderRadius: 12,
    padding: '12px 14px',
    background: 'rgba(10, 18, 28, 0.96)',
    color: '#e8eef4',
  },
  tier2: { borderColor: '#ff5a5a', background: 'rgba(26, 13, 13, 0.97)' },
  tier1: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    borderColor: '#e5c100',
    background: 'rgba(23, 21, 3, 0.96)',
  },
  cardTitle: { fontSize: 15 },
  action: { marginTop: 4, fontSize: 14, color: '#00e5ff' },
  rationale: { marginTop: 4, fontSize: 13, color: '#8fa3b8' },
  diffTable: { width: '100%', marginTop: 10, borderCollapse: 'collapse', fontSize: 13 },
  th: { textAlign: 'left', borderBottom: '1px solid #2a3b4d', padding: '4px 8px 4px 0', color: '#8fa3b8' },
  td: { verticalAlign: 'top', borderBottom: '1px solid #1d2b3a', padding: '6px 8px 6px 0', wordBreak: 'break-word' },
  fine: { margin: '8px 0 0', fontSize: 12, color: '#8fa3b8' },
  row: { display: 'flex', gap: 8, marginTop: 10 },
  button: { borderRadius: 999, padding: '8px 16px', cursor: 'pointer', fontSize: 14, border: '1px solid #2a3b4d', background: '#0a121c', color: '#e8eef4' },
  approve: { background: '#00e5ff', color: '#04121a', borderColor: '#00e5ff' },
  deny: { background: 'transparent', color: '#ff8a8a', borderColor: '#ff5a5a' },
  toastText: { fontSize: 14 },
  dismiss: { background: 'transparent', color: '#8fa3b8', border: '1px solid #2a3b4d', borderRadius: 999, padding: '6px 12px', cursor: 'pointer', whiteSpace: 'nowrap' },
  trace: { border: '1px solid #1d2b3a', borderRadius: 12, padding: '10px 14px', background: 'rgba(5, 6, 8, 0.96)' },
  traceSummary: { cursor: 'pointer', fontSize: 13, color: '#8fa3b8' },
  traceList: { listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 },
  traceItem: { display: 'flex', gap: 8, alignItems: 'flex-start' },
  tierBadge: { flexShrink: 0, background: '#0a121c', border: '1px solid #2a3b4d', borderRadius: 6, padding: '0 6px', fontSize: 12, color: '#00e5ff' },
};
