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
      name: `Custom Flow ${scenario.flows.length + 1}`,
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
          <div className="tb-title">Kịch bản: {scenario.name}</div>
          <div className="tb-sub mono">Cluster: {scenario.cluster_name} · Namespace: {scenario.namespace} · {scenario.simulate_mode ? 'Simulation Mode (No external target needed)' : 'Real HTTP Open-Model'}</div>
        </div>
        <div className="tb-actions">
          <span className={`pill ${scenario.simulate_mode ? 'pill-blue' : 'pill-green'}`}>
            {scenario.simulate_mode ? '● DEMO / SIMULATE' : '● LIVE TARGET'}
          </span>
          <button className="btn" onClick={onSave}>Lưu kịch bản</button>
          <button className="btn btn-primary" onClick={onStart} disabled={running}>
            {running ? 'Đang chạy...' : '▶ Bắt đầu đổ tải'}
          </button>
        </div>
      </header>

      <div className="view-scroll">
        <div className="grid-2col">
          <div className="stack-col">
            {/* 1. Target */}
            <div className="card">
              <div className="card-head">
                <div className="card-title">1. Mục tiêu Kubernetes &amp; Chế độ chạy</div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-sub)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={scenario.simulate_mode}
                    onChange={(e) => onChange({ ...scenario, simulate_mode: e.target.checked })}
                  />
                  Chế độ mô phỏng Core Banking (chạy thử ngay)
                </label>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.3fr', gap: 10 }}>
                <div>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4, fontWeight: 700 }}>NAMESPACE</div>
                  <input className="input mono" value={scenario.namespace} onChange={(e) => onChange({ ...scenario, namespace: e.target.value })} />
                </div>
                <div>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4, fontWeight: 700 }}>CLUSTER</div>
                  <input className="input mono" value={scenario.cluster_name} onChange={(e) => onChange({ ...scenario, cluster_name: e.target.value })} />
                </div>
                <div>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4, fontWeight: 700 }}>BASE URL (INGRESS / SERVICE)</div>
                  <input className="input mono" value={scenario.base_url} onChange={(e) => onChange({ ...scenario, base_url: e.target.value })} />
                </div>
              </div>
            </div>

            {/* 2. Load Mode */}
            <div className="card">
              <div className="card-head">
                <div className="card-title">2. Chế độ đẩy tải (Open-Model Arrival Rate)</div>
                <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>Tránh lỗi Coordinated Omission</span>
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
                  TPS Cố định (Constant Arrival Rate)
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
                  ∞ Tự dò giới hạn (Adaptive Breakpoint)
                </button>
              </div>

              {scenario.mode === 'breakpoint' ? (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 9, marginBottom: 12 }}>
                  <div><div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>START TPS</div><input className="input mono" type="number" value={scenario.start_tps} onChange={(e) => onChange({ ...scenario, start_tps: Number(e.target.value) })} /></div>
                  <div><div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>STEP TPS</div><input className="input mono" type="number" value={scenario.step_tps} onChange={(e) => onChange({ ...scenario, step_tps: Number(e.target.value) })} /></div>
                  <div><div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>STEP (GIÂY)</div><input className="input mono" type="number" value={scenario.step_seconds} onChange={(e) => onChange({ ...scenario, step_seconds: Number(e.target.value) })} /></div>
                  <div><div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>HARD CAP TPS</div><input className="input mono" type="number" value={scenario.hard_cap_tps} onChange={(e) => onChange({ ...scenario, hard_cap_tps: Number(e.target.value) })} /></div>
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 9, marginBottom: 12 }}>
                  <div><div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>TARGET TPS</div><input className="input mono" type="number" value={scenario.fixed_tps} onChange={(e) => onChange({ ...scenario, fixed_tps: Number(e.target.value) })} /></div>
                  <div><div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4 }}>DURATION (GIÂY)</div><input className="input mono" type="number" value={scenario.duration_sec} onChange={(e) => onChange({ ...scenario, duration_sec: Number(e.target.value) })} /></div>
                </div>
              )}

              <div style={{ background: 'rgba(244,63,94,0.08)', border: '1px solid rgba(244,63,94,0.32)', borderRadius: 9, padding: 10 }}>
                <div style={{ fontSize: 10.8, fontWeight: 700, color: 'var(--rose-text)', marginBottom: 8 }}>⏹ Điều kiện tự dừng khi hệ thống chậm / lỗi (Stop Guardrails)</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                  <div><div style={{ fontSize: 9.5, color: 'var(--text-muted)', marginBottom: 3 }}>p95 Max (ms)</div><input className="input mono" type="number" value={scenario.stop_rules.p95_max_ms} onChange={(e) => onChange({ ...scenario, stop_rules: { ...scenario.stop_rules, p95_max_ms: Number(e.target.value) } })} /></div>
                  <div><div style={{ fontSize: 9.5, color: 'var(--text-muted)', marginBottom: 3 }}>p99 Max (ms)</div><input className="input mono" type="number" value={scenario.stop_rules.p99_max_ms} onChange={(e) => onChange({ ...scenario, stop_rules: { ...scenario.stop_rules, p99_max_ms: Number(e.target.value) } })} /></div>
                  <div><div style={{ fontSize: 9.5, color: 'var(--text-muted)', marginBottom: 3 }}>Error Max (%)</div><input className="input mono" type="number" value={scenario.stop_rules.error_rate_max} onChange={(e) => onChange({ ...scenario, stop_rules: { ...scenario.stop_rules, error_rate_max: Number(e.target.value) } })} /></div>
                  <div><div style={{ fontSize: 9.5, color: 'var(--text-muted)', marginBottom: 3 }}>Debounce (giây)</div><input className="input mono" type="number" value={scenario.debounce_sec} onChange={(e) => onChange({ ...scenario, debounce_sec: Number(e.target.value) })} /></div>
                </div>
              </div>
            </div>

            {/* 3. Traffic Mix */}
            <div className="card anim-card delay-3" style={{ flex: 1 }}>
              <div className="card-head">
                <div className="card-title">3. Traffic Mix theo tỷ trọng thực tế (Weighted Flows)</div>
                <span className={`pill ${Math.abs(totalWeight - 100) < 0.1 ? 'pill-green' : 'pill-amber'}`}>
                  Tổng: {Math.round(totalWeight)}%
                </span>
              </div>
              <div style={{ height: 12, borderRadius: 6, overflow: 'hidden', display: 'flex', gap: 2, background: 'var(--surface)', marginBottom: 12 }}>
                {scenario.flows.map((f) => (
                  <div key={f.name} style={{ width: `${(f.weight_pct / Math.max(100, totalWeight)) * 100}%`, background: f.color }} />
                ))}
              </div>
              {scenario.flows.map((f, idx) => (
                <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1.45fr 1fr 0.6fr', gap: 12, alignItems: 'center', padding: '10px 12px', background: 'var(--surface)', border: `1px solid ${f.is_write ? 'rgba(245,158,11,0.35)' : 'var(--border)'}`, borderRadius: 9, marginBottom: 8 }}>
                  <div>
                    <div style={{ fontSize: 12.2, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ width: 9, height: 9, borderRadius: 3, background: f.color }} />
                      {f.name}
                      <span className={`pill ${f.is_write ? 'pill-amber' : 'pill-green'}`} style={{ fontSize: 9, padding: '1px 6px' }}>
                        {f.is_write ? 'WRITE · X-Perf-Test' : 'READ'}
                      </span>
                    </div>
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 3 }}>
                      {f.steps.map((s) => `${s.method} ${s.path}`).join(' → ')}
                    </div>
                  </div>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, marginBottom: 3 }}>
                      <span style={{ color: 'var(--text-sub)' }}>Tỷ trọng</span>
                      <strong className="mono">{f.weight_pct}%</strong>
                    </div>
                    <input type="range" min={0} max={100} value={f.weight_pct} onChange={(e) => updateFlowWeight(idx, Number(e.target.value))} style={{ width: '100%' }} />
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="mono" style={{ fontSize: 14, fontWeight: 800, color: f.color }}>
                      {Math.round((scenario.mode === 'fixed' ? scenario.fixed_tps : 1000) * (f.weight_pct / 100))}
                    </div>
                    <div style={{ fontSize: 9.8, color: 'var(--text-muted)' }}>
                      TPS @ {scenario.mode === 'fixed' ? scenario.fixed_tps : '1k'}
                    </div>
                  </div>
                </div>
              ))}
              <button className="btn" onClick={addFlow}>+ Thêm Flow / Endpoint</button>
            </div>
          </div>

          {/* Right column */}
          <div className="stack-col">
            <div className="card anim-card delay-2" style={{ flex: 1.05 }}>
              <div className="card-head">
                <div className="card-title">Dự báo Step-Ramp Load Shape <span className="tag-type">Preview</span></div>
              </div>
              <div className="card-body-fill">
              <svg viewBox="0 0 440 230" style={{ width: '100%', height: '100%', display: 'block' }} preserveAspectRatio="xMidYMid meet">
                {[0, 0.25, 0.5, 0.75, 1].map((t) => (
                  <g key={t}>
                    <line x1="42" y1={24 + t * 172} x2="424" y2={24 + t * 172} stroke="var(--border)" />
                    <text x="36" y={28 + t * 172} fill="var(--text-muted)" fontSize="9.5" textAnchor="end" className="mono">{Math.round(maxStep * (1 - t))}</text>
                  </g>
                ))}
                <line x1="42" y1={24 + (1 - scenario.hard_cap_tps / maxStep) * 172} x2="424" y2={24 + (1 - scenario.hard_cap_tps / maxStep) * 172} stroke="var(--rose)" strokeDasharray="5 4" />
                {previewSteps.map((val, i) => {
                  const h = (val / maxStep) * 172;
                  const x = 48 + i * 46;
                  return (
                    <g key={i}>
                      <rect className="svg-smooth-bar" x={x} y={196 - h} width="40" height={h} rx="3" fill="var(--blue)" opacity="0.78" />
                      <text x={x + 20} y={214} fill="var(--text-muted)" fontSize="9" textAnchor="middle" className="mono">{i * scenario.step_seconds}s</text>
                    </g>
                  );
                })}
              </svg>
              </div>
            </div>

            <div className="card" style={{ flex: 1 }}>
              <div className="card-head">
                <div className="card-title">Kiểm tra an toàn trước khi chạy (Pre-flight)</div>
                <span className="pill pill-green">Sẵn sàng</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
                <div style={{ padding: 9, background: 'var(--surface)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  <strong style={{ color: 'var(--green-text)' }}>✓ Namespace Guard:</strong> Chặn tự động môi trường ngoài allowlist.
                </div>
                <div style={{ padding: 9, background: 'var(--surface)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  <strong style={{ color: 'var(--amber-text)' }}>! Write API Protection:</strong> Các request ghi tự gắn header <code className="mono">X-Perf-Test: true</code> và <code className="mono">X-Idempotency-Key</code>.
                </div>
                <div style={{ padding: 9, background: 'var(--surface)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  <strong style={{ color: 'var(--blue-text)' }}>✓ Error Deduplication:</strong> Tự băm chữ ký lỗi &amp; che token/secret trước khi ghi DB.
                </div>
                <div style={{ padding: 9, background: 'var(--surface)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  <strong style={{ color: 'var(--violet-text)' }}>✓ Local LLM Evidence Pack:</strong> Tự gom Spike Snapshot khi chạm ngưỡng dừng.
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
