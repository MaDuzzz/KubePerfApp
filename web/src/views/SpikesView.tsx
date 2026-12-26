import React, { useState } from 'react';
import type { AppState } from '../types';

interface Props {
  state: AppState;
  onOpenAI: () => void;
}

export const SpikesView: React.FC<Props> = ({ state, onOpenAI }) => {
  const [selectedSigIdx, setSelectedSigIdx] = useState(0);
  const [selectedAnomIdx, setSelectedAnomIdx] = useState(Math.max(0, state.anomalies.length - 1));

  const sig = state.errors[selectedSigIdx] ?? state.errors[0];
  const sample = sig?.samples?.[0];
  const anom = state.anomalies[selectedAnomIdx] ?? state.anomalies[state.anomalies.length - 1];

  const exportSnapshot = () => {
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
          <div className="tb-title">Spike Anomaly Snapshot &amp; Error Response Inspector — Run #{state.run_id}</div>
          <div className="tb-sub">Tự động deduplicate chữ ký lỗi, che Token/PII và đóng băng toàn bộ metrics tại thời điểm spike</div>
        </div>
        <div className="tb-actions">
          <button className="btn" onClick={exportSnapshot}>⤓ Xuất Snapshot JSON</button>
          <button className="btn btn-ai" onClick={onOpenAI}>✦ Gửi vào Local LLM</button>
        </div>
      </header>

      <div className="view-scroll">
        <div className="card" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px' }}>
          <span style={{ fontSize: 10.5, color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase' }}>Spikes (MAD + SLO):</span>
          {state.anomalies.length === 0 ? (
            <span style={{ fontSize: 12, color: 'var(--green-text)' }}>Chưa ghi nhận điểm spike bất thường</span>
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
                <span style={{ fontSize: 10.5, color: 'var(--text-sub)' }}>{a.trigger_msg}</span>
              </button>
            ))
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1.22fr 0.98fr', gap: 12, flex: 1 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="card">
              <div className="card-head">
                <div className="card-title">Top Error Signatures (Deduplicated)</div>
                <span className="pill pill-rose">{state.errors.reduce((s, e) => s + e.hit_count, 0).toLocaleString()} lỗi / {state.errors.length} sigs</span>
              </div>
              <table>
                <thead><tr><th>Loại</th><th>Endpoint &amp; Signature</th><th className="r">Hits</th></tr></thead>
                <tbody>
                  {state.errors.map((e, i) => (
                    <tr key={e.signature_hash} className={`clickable ${selectedSigIdx === i ? 'row-bad' : ''}`} onClick={() => setSelectedSigIdx(i)}>
                      <td><span className={`pill ${e.status_code >= 504 ? 'pill-rose' : e.status_code >= 500 ? 'pill-amber' : 'pill-violet'}`} style={{ fontSize: 9.5 }}>{e.status_code ? `HTTP ${e.status_code}` : e.error_type}</span></td>
                      <td>
                        <div className="mono" style={{ fontWeight: 700 }}>{e.method} {e.endpoint}</div>
                        <div style={{ fontSize: 10.8, color: 'var(--text-sub)' }}>{e.summary_msg}</div>
                      </td>
                      <td className="r mono" style={{ fontWeight: 800, color: 'var(--rose-text)' }}>{e.hit_count.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {sample && (
              <div className="card" style={{ flex: 1 }}>
                <div className="card-head">
                  <div className="card-title">Response Mẫu Bị Lỗi — <span className="mono">{sig.method} {sig.endpoint}</span></div>
                  <span className="pill pill-green">🔒 Token &amp; PII Redacted</span>
                </div>
                <div className="diff-box mono">
                  <div style={{ color: 'var(--rose-text)', fontWeight: 700, marginBottom: 6 }}>
                    HTTP {sample.status_code || 'TIMEOUT'} · Total: {Math.round(sample.timing.total_ms)}ms · trace_id: {sample.trace_id || '—'}
                  </div>
                  {sample.response_body || '(empty body)'}
                </div>
                <div style={{ marginTop: 10 }}>
                  <div style={{ fontSize: 10.8, fontWeight: 700, marginBottom: 4 }}>Latency Breakdown (DNS / TCP / TLS / TTFB / Download)</div>
                  <div style={{ display: 'flex', height: 10, borderRadius: 5, overflow: 'hidden', gap: 1 }}>
                    <div style={{ width: '2%', background: 'var(--blue)' }} />
                    <div style={{ width: '2%', background: 'var(--cyan)' }} />
                    <div style={{ width: '3%', background: 'var(--violet)' }} />
                    <div style={{ width: '91%', background: 'linear-gradient(90deg, var(--amber), var(--rose))' }} />
                    <div style={{ width: '2%', background: 'var(--text-muted)' }} />
                  </div>
                  <div className="mono" style={{ fontSize: 10.2, color: 'var(--text-sub)', marginTop: 5, display: 'flex', gap: 12 }}>
                    <span>DNS: {sample.timing.dns_ms}ms</span>
                    <span>TCP: {sample.timing.tcp_ms}ms</span>
                    <span>TLS: {sample.timing.tls_ms}ms</span>
                    <span style={{ color: 'var(--rose-text)', fontWeight: 700 }}>TTFB: {Math.round(sample.timing.ttfb_ms)}ms</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="card-head">
              <div className="card-title">Snapshot hợp nhất tại {anom?.anomaly_code ?? '—'}</div>
              <span className="pill pill-violet">JSONB / TimescaleDB</span>
            </div>
            {anom ? (
              <>
                <div className="diff-box mono" style={{ flex: 1, maxHeight: 340 }}>
                  {JSON.stringify({ code: anom.anomaly_code, severity: anom.severity, trigger: anom.trigger_msg, load_metrics: anom.load_metrics, k8s_delta: anom.k8s_metrics_delta }, null, 2)}
                </div>
                <div>
                  <div style={{ fontSize: 10.8, fontWeight: 700, color: 'var(--violet-text)', marginBottom: 5, textTransform: 'uppercase' }}>K8s Events liên quan</div>
                  {(anom.k8s_events ?? state.k8s_events).map((ev, i) => (
                    <div key={i} className="mono" style={{ fontSize: 10.8, padding: '6px 8px', background: 'var(--surface)', borderRadius: 6, marginBottom: 5, border: '1px solid var(--border)' }}>{ev}</div>
                  ))}
                </div>
              </>
            ) : (
              <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>Không có snapshot nào được ghi nhận.</div>
            )}
          </div>
        </div>
      </div>
    </>
  );
};
