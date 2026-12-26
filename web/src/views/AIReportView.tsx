import React, { useState } from 'react';
import type { AIReport, AppState } from '../types';

interface Props {
  state: AppState;
  onAnalyze: () => Promise<{ report: AIReport; markdown: string }>;
  onReTest: () => void;
  onOpenBuilder: () => void;
}

export const AIReportView: React.FC<Props> = ({ state, onAnalyze, onReTest, onOpenBuilder }) => {
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const hasRun = state.run_id > 0 && state.metrics.length > 0;
  const report = state.ai_report;

  const trigger = async () => {
    setLoading(true);
    try {
      await onAnalyze();
    } finally {
      setLoading(false);
    }
  };

  const copyYAML = () => {
    if (!report?.yaml_diff) return;
    navigator.clipboard.writeText(report.yaml_diff);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const downloadMD = () => {
    if (!state.ai_markdown) return;
    const blob = new Blob([state.ai_markdown], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `kubepulse-run-${state.run_id}.md`;
    a.click();
  };

  return (
    <>
      <header className="topbar">
        <div>
          <div className="tb-title" style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            {hasRun ? `AI Report — Run #${state.run_id}` : 'AI Report'}
            {report && <span className="pill pill-violet">{report.model}</span>}
          </div>
          <div className="tb-sub">Air-gapped root cause, sizing &amp; HPA recommendations</div>
        </div>
        <div className="tb-actions">
          <button className="btn" onClick={downloadMD} disabled={!report}>⤓ Markdown</button>
          <button className="btn" onClick={copyYAML} disabled={!report}>{copied ? '✓ Copied' : 'Copy YAML'}</button>
          <button className="btn btn-ai" onClick={trigger} disabled={loading || !hasRun || state.running}>
            {loading ? 'Analyzing...' : report ? '↻ Re-run AI' : '✦ Generate AI Report'}
          </button>
          {hasRun ? (
            <button className="btn btn-primary" onClick={onReTest} disabled={state.running}>▶ Re-test</button>
          ) : (
            <button className="btn btn-primary" onClick={onOpenBuilder}>⚡ Open Builder</button>
          )}
        </div>
      </header>

      <div className="view-scroll">
        {!hasRun ? (
          <div className="card" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, textAlign: 'center' }}>
            <div style={{ fontSize: 16, fontWeight: 700 }}>No test run data yet</div>
            <div style={{ fontSize: 13.5, color: 'var(--text-sub)', maxWidth: 420 }}>
              Run a load test from Builder first. Once metrics and spikes are collected, generate an evidence-grounded AI report here.
            </div>
            <button className="btn btn-primary" onClick={onOpenBuilder}>⚡ Go to Builder</button>
          </div>
        ) : (
          <>
            <div className="card" style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr', gap: 18, alignItems: 'center', borderColor: 'rgba(139,92,246,0.38)' }}>
              <div>
                <div className="field-label" style={{ color: 'var(--violet-text)' }}>Executive Summary</div>
                <div style={{ fontSize: 13.8, lineHeight: 1.6 }}>
                  {report?.executive_summary ?? 'Run finished. Click "Generate AI Report" to analyze recorded metrics, spikes, and errors.'}
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, padding: 12, textAlign: 'center' }}>
                  <div className="field-label">Healthy</div>
                  <div className="mono" style={{ fontSize: 21, fontWeight: 800, color: 'var(--green-text)' }}>{Math.round(state.healthy_max_tps)}</div>
                </div>
                <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, padding: 12, textAlign: 'center' }}>
                  <div className="field-label">Degraded</div>
                  <div className="mono" style={{ fontSize: 21, fontWeight: 800, color: 'var(--amber-text)' }}>{Math.round(state.degraded_max_tps)}</div>
                </div>
                <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, padding: 12, textAlign: 'center' }}>
                  <div className="field-label">Breaking</div>
                  <div className="mono" style={{ fontSize: 21, fontWeight: 800, color: 'var(--rose-text)' }}>{Math.round(state.breaking_point_tps)}</div>
                </div>
              </div>
            </div>

            {report && (
              <div className="grid-2col-eq">
                <div className="stack-col">
                  <div className="card anim-card delay-1">
                    <div className="card-head"><div className="card-title">Root Causes</div></div>
                    {report.root_causes.map((rc, i) => (
                      <div key={i} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderLeft: `3px solid ${rc.severity === 'high' ? 'var(--rose)' : 'var(--amber)'}`, borderRadius: 9, padding: 12, marginBottom: 10 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                          <strong style={{ fontSize: 13.5 }}>#{i + 1} · {rc.title}</strong>
                          <span className={`pill ${rc.severity === 'high' ? 'pill-rose' : 'pill-amber'}`}>{rc.confidence}%</span>
                        </div>
                        <div style={{ fontSize: 12.8, color: 'var(--text-sub)', lineHeight: 1.5, marginBottom: 8 }}>{rc.detail}</div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {rc.evidence.map((ev) => (
                            <span key={ev} className="mono" style={{ fontSize: 11, padding: '2.5px 8px', borderRadius: 5, background: 'var(--card)', border: '1px solid var(--border)', color: 'var(--blue-text)' }}>{ev}</span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="card anim-card delay-2" style={{ flex: 1 }}>
                    <div className="card-head"><div className="card-title">Application Tuning</div></div>
                    {report.app_tips.map((tip, i) => (
                      <div key={i} style={{ display: 'flex', gap: 10, padding: 10, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, marginBottom: 8, fontSize: 13, lineHeight: 1.5 }}>
                        <span className={`pill ${tip.priority === 'P0' ? 'pill-rose' : 'pill-amber'}`} style={{ height: 'fit-content' }}>{tip.priority}</span>
                        <div><strong>{tip.title}:</strong> {tip.detail}</div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="stack-col">
                  <div className="card anim-card delay-2">
                    <div className="card-head"><div className="card-title">Sizing &amp; HPA</div></div>
                    <div className="table-wrap">
                      <table>
                        <thead><tr><th>Resource</th><th>Current</th><th>Proposed</th><th>Impact</th></tr></thead>
                        <tbody>
                          {report.sizing.map((s) => (
                            <tr key={s.resource}>
                              <td><strong>{s.resource}</strong></td>
                              <td className="mono" style={{ color: 'var(--text-muted)', textDecoration: s.proposed === 'Keep' ? 'none' : 'line-through' }}>{s.current}</td>
                              <td className="mono" style={{ color: 'var(--green-text)', fontWeight: 700 }}>{s.proposed}</td>
                              <td style={{ fontSize: 12.2 }}>{s.impact}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="card anim-card delay-3" style={{ flex: 1 }}>
                    <div className="card-head"><div className="card-title">YAML Patch</div></div>
                    <div className="diff-box mono" style={{ flex: 1 }}>
                      {report.yaml_diff.split('\n').map((line, i) => (
                        <span key={i} className={line.startsWith('+') ? 'd-add' : line.startsWith('-') ? 'd-del' : ''} style={{ display: 'block' }}>
                          {line}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
};
