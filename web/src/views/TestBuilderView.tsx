import React from 'react';
import type { FlowDefinition, ScenarioConfig } from '../types';

interface Props {
  scenario: ScenarioConfig;
  onChange: (sc: ScenarioConfig) => void;
  onSave: () => void;
  onStart: () => void;
  running: boolean;
}

export const TestBuilderView: React.FC<Props> = ({ scenario, onChange, onSave, onStart, running }) => {
  const totalWeight = scenario.flows.reduce((s, f) => s + f.weight_pct, 0);

  const updateFlowWeight = (idx: number, val: number) => {
    const flows = scenario.flows.map((f, i) => (i === idx ? { ...f, weight_pct: val } : f));
    onChange({ ...scenario, flows });
  };

  const addFlow = () => {
    const newFlow: FlowDefinition = {
      name: `Flow ${scenario.flows.length + 1}`,
      service: 'custom-svc',
      weight_pct: 0,
      is_write: false,
      color: '#a78bfa',
      steps: [{ name: 'Request', method: 'GET', path: '/v1/health' }],
    };
    onChange({ ...scenario, flows: [...scenario.flows, newFlow] });
  };

  const previewSteps = scenario.mode === 'breakpoint'
    ? Array.from({ length: 8 }, (_, i) => Math.min(scenario.hard_cap_tps, scenario.start_tps + i * scenario.step_tps))
    : Array.from({ length: 8 }, () => scenario.fixed_tps);
  const maxStep = Math.max(100, scenario.hard_cap_tps, ...previewSteps);

  return (
    <>
      <header className="topbar">
        <div>
          <div className="tb-title">{scenario.name}</div>
          <div className="tb-sub mono">{scenario.cluster_name} / {scenario.namespace} · {scenario.simulate_mode ? 'Simulation' : 'Live Target'}</div>
        </div>
        <div className="tb-actions">
          <span className={`pill ${scenario.simulate_mode ? 'pill-blue' : 'pill-green'}`}>
            {scenario.simulate_mode ? 'SIMULATE' : 'LIVE'}
          </span>
          <button className="btn" onClick={onSave}>Save</button>
          <button className="btn btn-primary" onClick={onStart} disabled={running}>
            {running ? 'Running...' : '▶ Run Test'}
          </button>
        </div>
      </header>

      <div className="view-scroll">
        <div className="grid-2col">
          <div className="stack-col">
            <div className="card anim-card delay-1">
              <div className="card-head">
                <div className="card-title">Target</div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, color: 'var(--text-sub)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={scenario.simulate_mode}
                    onChange={(e) => onChange({ ...scenario, simulate_mode: e.target.checked })}
                  />
                  Simulate mode
                </label>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.4fr', gap: 10 }}>
                <div>
                  <div className="field-label">Namespace</div>
                  <input className="input mono" value={scenario.namespace} onChange={(e) => onChange({ ...scenario, namespace: e.target.value })} />
                </div>
                <div>
                  <div className="field-label">Cluster</div>
                  <input className="input mono" value={scenario.cluster_name} onChange={(e) => onChange({ ...scenario, cluster_name: e.target.value })} />
                </div>
                <div>
                  <div className="field-label">Base URL</div>
                  <input className="input mono" value={scenario.base_url} onChange={(e) => onChange({ ...scenario, base_url: e.target.value })} />
                </div>
              </div>
            </div>

            <div className="card anim-card delay-2">
              <div className="card-head">
                <div className="card-title">Load Profile</div>
                <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Open-model</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, background: 'var(--surface)', padding: 4, borderRadius: 9, border: '1px solid var(--border)', marginBottom: 12 }}>
                <button
                  className="btn"
                  style={{
                    justifyContent: 'center',
                    background: scenario.mode === 'fixed' ? 'rgba(59,130,246,0.18)' : 'transparent',
                    borderColor: scenario.mode === 'fixed' ? 'var(--blue)' : 'transparent',
                  }}
                  onClick={() => onChange({ ...scenario, mode: 'fixed' })}
                >
                  Fixed TPS
                </button>
                <button
                  className="btn"
                  style={{
                    justifyContent: 'center',
                    background: scenario.mode === 'breakpoint' ? 'rgba(245,158,11,0.18)' : 'transparent',
                    borderColor: scenario.mode === 'breakpoint' ? 'var(--amber)' : 'transparent',
                    color: scenario.mode === 'breakpoint' ? 'var(--amber-text)' : 'var(--text-sub)',
                  }}
                  onClick={() => onChange({ ...scenario, mode: 'breakpoint' })}
                >
                  ∞ Auto Breakpoint
                </button>
              </div>

              {scenario.mode === 'breakpoint' ? (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 12 }}>
                  <div><div className="field-label">Start TPS</div><input className="input mono" type="number" value={scenario.start_tps} onChange={(e) => onChange({ ...scenario, start_tps: Number(e.target.value) })} /></div>
                  <div><div className="field-label">Step TPS</div><input className="input mono" type="number" value={scenario.step_tps} onChange={(e) => onChange({ ...scenario, step_tps: Number(e.target.value) })} /></div>
                  <div><div className="field-label">Step (s)</div><input className="input mono" type="number" value={scenario.step_seconds} onChange={(e) => onChange({ ...scenario, step_seconds: Number(e.target.value) })} /></div>
                  <div><div className="field-label">Hard Cap</div><input className="input mono" type="number" value={scenario.hard_cap_tps} onChange={(e) => onChange({ ...scenario, hard_cap_tps: Number(e.target.value) })} /></div>
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
                  <div><div className="field-label">Target TPS</div><input className="input mono" type="number" value={scenario.fixed_tps} onChange={(e) => onChange({ ...scenario, fixed_tps: Number(e.target.value) })} /></div>
                  <div><div className="field-label">Duration (s)</div><input className="input mono" type="number" value={scenario.duration_sec} onChange={(e) => onChange({ ...scenario, duration_sec: Number(e.target.value) })} /></div>
                </div>
              )}

              <div style={{ background: 'rgba(244,63,94,0.08)', border: '1px solid rgba(244,63,94,0.32)', borderRadius: 9, padding: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--rose-text)', marginBottom: 8 }}>Stop Guardrails</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 9 }}>
                  <div><div className="field-label">p95 Max (ms)</div><input className="input mono" type="number" value={scenario.stop_rules.p95_max_ms} onChange={(e) => onChange({ ...scenario, stop_rules: { ...scenario.stop_rules, p95_max_ms: Number(e.target.value) } })} /></div>
                  <div><div className="field-label">p99 Max (ms)</div><input className="input mono" type="number" value={scenario.stop_rules.p99_max_ms} onChange={(e) => onChange({ ...scenario, stop_rules: { ...scenario.stop_rules, p99_max_ms: Number(e.target.value) } })} /></div>
                  <div><div className="field-label">Error (%)</div><input className="input mono" type="number" value={scenario.stop_rules.error_rate_max} onChange={(e) => onChange({ ...scenario, stop_rules: { ...scenario.stop_rules, error_rate_max: Number(e.target.value) } })} /></div>
                  <div><div className="field-label">Debounce (s)</div><input className="input mono" type="number" value={scenario.debounce_sec} onChange={(e) => onChange({ ...scenario, debounce_sec: Number(e.target.value) })} /></div>
                </div>
              </div>
            </div>

            <div className="card anim-card delay-3" style={{ flex: 1 }}>
              <div className="card-head">
                <div className="card-title">Traffic Mix</div>
                <span className={`pill ${Math.abs(totalWeight - 100) < 0.1 ? 'pill-green' : 'pill-amber'}`}>
                  {Math.round(totalWeight)}%
                </span>
              </div>
              <div style={{ height: 12, borderRadius: 6, overflow: 'hidden', display: 'flex', gap: 2, background: 'var(--surface)', marginBottom: 12 }}>
                {scenario.flows.map((f) => (
                  <div key={f.name} style={{ width: `${(f.weight_pct / Math.max(100, totalWeight)) * 100}%`, background: f.color, transition: 'width 260ms ease' }} />
                ))}
              </div>
              {scenario.flows.map((f, idx) => (
                <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr 0.6fr', gap: 12, alignItems: 'center', padding: '11px 13px', background: 'var(--surface)', border: `1px solid ${f.is_write ? 'rgba(245,158,11,0.35)' : 'var(--border)'}`, borderRadius: 9, marginBottom: 9 }}>
                  <div>
                    <div style={{ fontSize: 13.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 7 }}>
                      <span style={{ width: 9, height: 9, borderRadius: 3, background: f.color }} />
                      {f.name}
                      <span className={`pill ${f.is_write ? 'pill-amber' : 'pill-green'}`} style={{ fontSize: 10, padding: '1.5px 7px' }}>
                        {f.is_write ? 'WRITE' : 'READ'}
                      </span>
                    </div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 4 }}>
                      {f.steps.map((s) => `${s.method} ${s.path}`).join(' → ')}
                    </div>
                  </div>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 4 }}>
                      <span style={{ color: 'var(--text-sub)' }}>Weight</span>
                      <strong className="mono">{f.weight_pct}%</strong>
                    </div>
                    <input type="range" min={0} max={100} value={f.weight_pct} onChange={(e) => updateFlowWeight(idx, Number(e.target.value))} style={{ width: '100%' }} />
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="mono" style={{ fontSize: 16, fontWeight: 800, color: f.color }}>
                      {Math.round((scenario.mode === 'fixed' ? scenario.fixed_tps : 1000) * (f.weight_pct / 100))}
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                      TPS @ {scenario.mode === 'fixed' ? scenario.fixed_tps : '1k'}
                    </div>
                  </div>
                </div>
              ))}
              <div><button className="btn" onClick={addFlow}>+ Add Flow</button></div>
            </div>
          </div>

          <div className="stack-col">
            <div className="card anim-card delay-2" style={{ flex: 1.05 }}>
              <div className="card-head">
                <div className="card-title">Load Preview</div>
              </div>
              <div className="card-body-fill">
                <svg viewBox="0 0 460 240" style={{ width: '100%', height: '100%', display: 'block' }} preserveAspectRatio="xMidYMid meet">
                  {[0, 0.25, 0.5, 0.75, 1].map((t) => (
                    <g key={t}>
                      <line x1="46" y1={24 + t * 176} x2="444" y2={24 + t * 176} stroke="var(--border)" />
                      <text x="38" y={28 + t * 176} fill="var(--text-muted)" fontSize="10.8" textAnchor="end" className="mono">{Math.round(maxStep * (1 - t))}</text>
                    </g>
                  ))}
                  <line x1="46" y1={24 + (1 - scenario.hard_cap_tps / maxStep) * 176} x2="444" y2={24 + (1 - scenario.hard_cap_tps / maxStep) * 176} stroke="var(--rose)" strokeDasharray="5 4" />
                  {previewSteps.map((val, i) => {
                    const h = (val / maxStep) * 176;
                    const x = 54 + i * 48;
                    return (
                      <g key={i}>
                        <rect className="svg-smooth-bar" x={x} y={200 - h} width="40" height={h} rx="4" fill="var(--blue)" opacity="0.82" />
                        <text x={x + 20} y={220} fill="var(--text-muted)" fontSize="10.2" textAnchor="middle" className="mono">{i * scenario.step_seconds}s</text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>

            <div className="card anim-card delay-3" style={{ flex: 1 }}>
              <div className="card-head">
                <div className="card-title">Pre-flight Checks</div>
                <span className="pill pill-green">Ready</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 9, fontSize: 13 }}>
                <div style={{ padding: 10, background: 'var(--surface)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  <strong style={{ color: 'var(--green-text)' }}>✓ Namespace Guard</strong> — Production namespaces blocked
                </div>
                <div style={{ padding: 10, background: 'var(--surface)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  <strong style={{ color: 'var(--amber-text)' }}>! Write Safety</strong> — Auto injects <code className="mono">X-Perf-Test: true</code>
                </div>
                <div style={{ padding: 10, background: 'var(--surface)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  <strong style={{ color: 'var(--blue-text)' }}>✓ Error Dedup</strong> — Redacts tokens &amp; PII before storing
                </div>
                <div style={{ padding: 10, background: 'var(--surface)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  <strong style={{ color: 'var(--violet-text)' }}>✓ Spike Snapshots</strong> — Auto-captured for Local LLM
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
