import React, { useState } from 'react';
import type { AppState } from '../types';

interface Props {
  state: AppState;
  onOpenAI: () => void;
}

export const SpikesView: React.FC<Props> = ({ state, onOpenAI }) => {
  const [selectedSigIdx, setSelectedSigIdx] = useState(0);
  const [selectedAnomIdx, setSelectedAnomIdx] = useState(Math.max(0, state.anomalies.length - 1));

  const hasRun = state.run_id > 0 && state.metrics.length > 0;
  const sig = state.errors[selectedSigIdx] ?? state.errors[0];
  const sample = sig?.samples?.[0];
  const anom = state.anomalies[selectedAnomIdx] ?? state.anomalies[state.anomalies.length - 1];

  const exportSnapshot = () => {
    if (!hasRun) return;
    const blob = new Blob([JSON.stringify({ run_id: state.run_id, anomaly: anom, errors: state.errors }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `run-${state.run_id}-${anom?.anomaly_code ?? 'snapshot'}.json`;
    a.click();
  };

  return (
    <>
      <header className="topbar">
        <div>
          <div className="tb-title">{hasRun ? `Spikes & Errors — Run #${state.run_id}` : 'Spikes & Errors'}</div>
          <div className="tb-sub">Deduplicated error signatures &amp; frozen anomaly snapshots</div>
        </div>
        <div className="tb-actions">
          <button className="btn" onClick={exportSnapshot} disabled={!hasRun}>⤓ Export JSON</button>
          <button className="btn btn-ai" onClick={onOpenAI} disabled={!hasRun}>✦ Analyze with AI</button>
        </div>
      </header>

      <div className="view-scroll">
        <div className="card" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 10, padding: '10px 15px', flexWrap: 'wrap' }}>
          <span className="field-label" style={{ marginBottom: 0 }}>Detected Spikes</span>
          {state.anomalies.length === 0 ? (
            <span style={{ fontSize: 13, color: 'var(--green-text)' }}>No anomalies detected</span>
          ) : (
            state.anomalies.map((a, i) => (
              <button
                key={a.anomaly_code + i}
                className="btn"
                style={{
                  borderColor: selectedAnomIdx === i ? (a.severity === 'critical' ? 'var(--rose)' : 'var(--amber)') : 'var(--border)',
                  background: selectedAnomIdx === i ? (a.severity === 'critical' ? 'rgba(244,63,94,0.16)' : 'rgba(245,158,11,0.16)') : 'var(--surface)',
                }}
                onClick={() => setSelectedAnomIdx(i)}
              >
                <span className="mono">{a.anomaly_code} · {a.severity.toUpperCase()}</span>
                <span style={{ fontSize: 11.5, color: 'var(--text-sub)' }}>{a.trigger_msg}</span>
              </button>
            ))
          )}
        </div>

        <div className="grid-2col">
          <div className="stack-col">
            <div className="card anim-card delay-1">
              <div className="card-head">
                <div className="card-title">Error Signatures</div>
                <span className="pill pill-rose">{state.errors.reduce((s, e) => s + e.hit_count, 0).toLocaleString()} hits</span>
              </div>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Status</th><th>Endpoint</th><th className="r">Hits</th></tr></thead>
                  <tbody>
                    {state.errors.length === 0 ? (
                      <tr><td colSpan={3} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 24 }}>No errors recorded</td></tr>
                    ) : state.errors.map((e, i) => (
                      <tr key={e.signature_hash} className={`clickable ${selectedSigIdx === i ? 'row-bad' : ''}`} onClick={() => setSelectedSigIdx(i)}>
                        <td><span className={`pill ${e.status_code >= 504 ? 'pill-rose' : e.status_code >= 500 ? 'pill-amber' : 'pill-violet'}`}>{e.status_code ? `HTTP ${e.status_code}` : e.error_type}</span></td>
                        <td>
                          <div className="mono" style={{ fontWeight: 700 }}>{e.method} {e.endpoint}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-sub)', marginTop: 2 }}>{e.summary_msg}</div>
                        </td>
                        <td className="r mono" style={{ fontWeight: 800, color: 'var(--rose-text)' }}>{e.hit_count.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {sample && (
              <div className="card anim-card delay-2" style={{ flex: 1 }}>
                <div className="card-head">
                  <div className="card-title">Sample Response — <span className="mono">{sig.method} {sig.endpoint}</span></div>
                  <span className="pill pill-green">Redacted</span>
                </div>
                <div className="diff-box mono" style={{ flex: 1 }}>
                  <div style={{ color: 'var(--rose-text)', fontWeight: 700, marginBottom: 6 }}>
                    HTTP {sample.status_code || 'TIMEOUT'} · {Math.round(sample.timing.total_ms)}ms · trace {sample.trace_id || '—'}
                  </div>
                  {sample.response_body || '(empty body)'}
                </div>
                <div style={{ marginTop: 12 }}>
                  <div className="field-label">Timing Breakdown</div>
                  <div style={{ display: 'flex', height: 10, borderRadius: 5, overflow: 'hidden', gap: 1 }}>
                    <div style={{ width: '2%', background: 'var(--blue)' }} />
                    <div style={{ width: '2%', background: 'var(--cyan)' }} />
                    <div style={{ width: '3%', background: 'var(--violet)' }} />
                    <div style={{ width: '91%', background: 'linear-gradient(90deg, var(--amber), var(--rose))' }} />
                    <div style={{ width: '2%', background: 'var(--text-muted)' }} />
                  </div>
                  <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-sub)', marginTop: 6, display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                    <span>DNS {sample.timing.dns_ms}ms</span>
                    <span>TCP {sample.timing.tcp_ms}ms</span>
                    <span>TLS {sample.timing.tls_ms}ms</span>
                    <span style={{ color: 'var(--rose-text)', fontWeight: 700 }}>TTFB {Math.round(sample.timing.ttfb_ms)}ms</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="card anim-card delay-2" style={{ gap: 12 }}>
            <div className="card-head">
              <div className="card-title">Snapshot · {anom?.anomaly_code ?? '—'}</div>
            </div>
            {anom ? (
              <>
                <div className="diff-box mono" style={{ flex: 1 }}>
                  {JSON.stringify({ code: anom.anomaly_code, severity: anom.severity, trigger: anom.trigger_msg, load: anom.load_metrics, k8s: anom.k8s_metrics_delta }, null, 2)}
                </div>
                <div>
                  <div className="field-label" style={{ color: 'var(--violet-text)' }}>K8s Events</div>
                  {(anom.k8s_events ?? state.k8s_events).map((ev, i) => (
                    <div key={i} className="mono" style={{ fontSize: 12, padding: '7px 10px', background: 'var(--surface)', borderRadius: 7, marginBottom: 6, border: '1px solid var(--border)' }}>{ev}</div>
                  ))}
                </div>
              </>
            ) : (
              <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No snapshot recorded.</div>
            )}
          </div>
        </div>
      </div>
    </>
  );
};
