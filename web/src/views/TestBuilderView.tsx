import React, { useState } from 'react';
import type { DatasetInfo, FlowDefinition, FlowStep, ScenarioConfig } from '../types';
import { parseCurl, parseSpecJSON } from '../utils/importers';

interface Props {
  scenario: ScenarioConfig;
  datasets: DatasetInfo[];
  onChange: (sc: ScenarioConfig) => void;
  onSave: () => void;
  onStart: () => void;
  onUploadDataset: (payload: { name: string; mode: 'random' | 'round_robin'; csv: string }) => Promise<DatasetInfo & { error?: string }>;
  onDeleteDataset: (name: string) => Promise<void>;
  running: boolean;
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

function headersToText(h?: Record<string, string>): string {
  if (!h) return '';
  return Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\n');
}

function textToHeaders(txt: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of txt.split('\n')) {
    const idx = line.indexOf(':');
    if (idx > 0) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return out;
}

export const TestBuilderView: React.FC<Props> = ({
  scenario, datasets, onChange, onSave, onStart, onUploadDataset, onDeleteDataset, running,
}) => {
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [importModal, setImportModal] = useState<null | 'curl' | 'spec' | 'csv'>(null);
  const [curlInput, setCurlInput] = useState('');
  const [specInput, setSpecInput] = useState('');
  const [specPreview, setSpecPreview] = useState<{ baseUrl?: string; flows: FlowDefinition[] } | null>(null);
  const [selectedSpecIdx, setSelectedSpecIdx] = useState<Record<number, boolean>>({});
  const [csvName, setCsvName] = useState('test_data.csv');
  const [csvMode, setCsvMode] = useState<'random' | 'round_robin'>('random');
  const [csvText, setCsvText] = useState('acc_no,amount\n10001001,50000\n10001002,120000\n10001003,75000');
  const [modalErr, setModalErr] = useState('');
  const [copiedChip, setCopiedChip] = useState('');

  const totalWeight = scenario.flows.reduce((s, f) => s + f.weight_pct, 0);

  const updateFlow = (idx: number, patch: Partial<FlowDefinition>) => {
    const flows = scenario.flows.map((f, i) => (i === idx ? { ...f, ...patch } : f));
    onChange({ ...scenario, flows });
  };

  const updateStep = (flowIdx: number, stepIdx: number, patch: Partial<FlowStep>) => {
    const fl = scenario.flows[flowIdx];
    const steps = fl.steps.map((s, i) => (i === stepIdx ? { ...s, ...patch } : s));
    updateFlow(flowIdx, { steps });
  };

  const addFlow = () => {
    const newFlow: FlowDefinition = {
      name: `Flow ${scenario.flows.length + 1}`,
      service: 'api-svc',
      weight_pct: 0,
      is_write: false,
      color: '#a78bfa',
      steps: [{ name: 'Step 1', method: 'GET', path: '/v1/resource', headers: {}, body: '', assert: ['status == 200'] }],
    };
    const next = [...scenario.flows, newFlow];
    onChange({ ...scenario, flows: next });
    setEditingIdx(next.length - 1);
  };

  const removeFlow = (idx: number) => {
    onChange({ ...scenario, flows: scenario.flows.filter((_, i) => i !== idx) });
    setEditingIdx(null);
  };

  const normalizeWeights = (flows: FlowDefinition[]) => {
    if (flows.length === 0) return flows;
    const sum = flows.reduce((a, b) => a + b.weight_pct, 0);
    if (sum > 0) return flows;
    const each = Math.floor(100 / flows.length);
    return flows.map((f, i) => ({ ...f, weight_pct: i === 0 ? 100 - each * (flows.length - 1) : each }));
  };

  const handleImportCurl = () => {
    setModalErr('');
    try {
      const parsed = parseCurl(curlInput, scenario.flows.length);
      const nextFlows = normalizeWeights([...scenario.flows, parsed.flow]);
      onChange({
        ...scenario,
        base_url: parsed.baseUrl || scenario.base_url,
        flows: nextFlows,
      });
      setCurlInput('');
      setImportModal(null);
      setEditingIdx(nextFlows.length - 1);
    } catch (e) {
      setModalErr((e as Error).message);
    }
  };

  const handleParseSpec = (raw: string) => {
    setSpecInput(raw);
    setModalErr('');
    try {
      const parsed = parseSpecJSON(raw);
      setSpecPreview(parsed);
      const sel: Record<number, boolean> = {};
      parsed.flows.slice(0, 6).forEach((_, i) => { sel[i] = true; });
      setSelectedSpecIdx(sel);
    } catch (e) {
      setSpecPreview(null);
      if (raw.trim()) setModalErr((e as Error).message);
    }
  };

  const handleApplySpec = () => {
    if (!specPreview) return;
    const picked = specPreview.flows.filter((_, i) => selectedSpecIdx[i]);
    if (picked.length === 0) {
      setModalErr('Select at least one endpoint');
      return;
    }
    const nextFlows = normalizeWeights([...scenario.flows, ...picked]);
    onChange({
      ...scenario,
      base_url: specPreview.baseUrl || scenario.base_url,
      flows: nextFlows,
    });
    setSpecInput('');
    setSpecPreview(null);
    setImportModal(null);
  };

  const handleFileCSV = (file: File) => {
    setCsvName(file.name);
    file.text().then((t) => setCsvText(t));
  };

  const handleSubmitCSV = async () => {
    setModalErr('');
    const res = await onUploadDataset({ name: csvName, mode: csvMode, csv: csvText });
    if (res.error) {
      setModalErr(res.error);
      return;
    }
    setImportModal(null);
  };

  const previewSteps = scenario.mode === 'breakpoint'
    ? Array.from({ length: 8 }, (_, i) => Math.min(scenario.hard_cap_tps, scenario.start_tps + i * scenario.step_tps))
    : Array.from({ length: 8 }, () => scenario.fixed_tps);
  const maxStep = Math.max(100, scenario.hard_cap_tps, ...previewSteps);

  const editingFlow = editingIdx !== null ? scenario.flows[editingIdx] : null;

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
            {/* 1. Target */}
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
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.5fr', gap: 10 }}>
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

            {/* 2. Load Profile */}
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

            {/* 3. Traffic Mix + Import API Paths */}
            <div className="card anim-card delay-3" style={{ flex: 1 }}>
              <div className="card-head">
                <div className="card-title">
                  Traffic Mix &amp; Endpoints
                  <span className={`pill ${Math.abs(totalWeight - 100) < 0.1 ? 'pill-green' : 'pill-amber'}`}>
                    {Math.round(totalWeight)}%
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button className="btn" style={{ padding: '5px 10px', fontSize: 11.8 }} onClick={() => { setModalErr(''); setImportModal('curl'); }}>+ cURL</button>
                  <button className="btn" style={{ padding: '5px 10px', fontSize: 11.8 }} onClick={() => { setModalErr(''); setImportModal('spec'); }}>+ OpenAPI / Postman</button>
                  <button className="btn" style={{ padding: '5px 10px', fontSize: 11.8 }} onClick={addFlow}>+ Manual Flow</button>
                </div>
              </div>

              <div style={{ height: 11, borderRadius: 6, overflow: 'hidden', display: 'flex', gap: 2, background: 'var(--surface)', marginBottom: 12 }}>
                {scenario.flows.map((f) => (
                  <div key={f.name} style={{ width: `${(f.weight_pct / Math.max(100, totalWeight)) * 100}%`, background: f.color, transition: 'width 260ms ease' }} />
                ))}
              </div>

              {scenario.flows.map((f, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1.5fr 0.9fr 0.55fr auto',
                    gap: 10,
                    alignItems: 'center',
                    padding: '10px 12px',
                    background: 'var(--surface)',
                    border: `1px solid ${f.is_write ? 'rgba(245,158,11,0.35)' : 'var(--border)'}`,
                    borderRadius: 9,
                    marginBottom: 8,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                      <span style={{ width: 9, height: 9, borderRadius: 3, background: f.color, flexShrink: 0 }} />
                      <span>{f.name}</span>
                      <span className={`pill ${f.is_write ? 'pill-amber' : 'pill-green'}`} style={{ fontSize: 9.8, padding: '1px 6px' }}>
                        {f.is_write ? 'WRITE' : 'READ'}
                      </span>
                      {f.dataset && <span className="pill pill-blue" style={{ fontSize: 9.8, padding: '1px 6px' }}>CSV: {f.dataset}</span>}
                    </div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {f.steps.map((s) => `${s.method} ${s.path}`).join(' → ')}
                    </div>
                  </div>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginBottom: 3 }}>
                      <span style={{ color: 'var(--text-sub)' }}>Weight</span>
                      <strong className="mono">{f.weight_pct}%</strong>
                    </div>
                    <input type="range" min={0} max={100} value={f.weight_pct} onChange={(e) => updateFlow(idx, { weight_pct: Number(e.target.value) })} style={{ width: '100%' }} />
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="mono" style={{ fontSize: 15.5, fontWeight: 800, color: f.color }}>
                      {Math.round((scenario.mode === 'fixed' ? scenario.fixed_tps : 1000) * (f.weight_pct / 100))}
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                      TPS @ {scenario.mode === 'fixed' ? scenario.fixed_tps : '1k'}
                    </div>
                  </div>
                  <button className="btn" style={{ padding: '5px 10px', fontSize: 11.8 }} onClick={() => setEditingIdx(idx)}>Edit</button>
                </div>
              ))}
            </div>
          </div>

          {/* Right column: Load Preview + CSV Test Data */}
          <div className="stack-col">
            <div className="card anim-card delay-2" style={{ flex: 0.95 }}>
              <div className="card-head">
                <div className="card-title">Load Preview</div>
              </div>
              <div className="card-body-fill">
                <svg viewBox="0 0 460 220" style={{ width: '100%', height: '100%', display: 'block' }} preserveAspectRatio="xMidYMid meet">
                  {[0, 0.25, 0.5, 0.75, 1].map((t) => (
                    <g key={t}>
                      <line x1="46" y1={20 + t * 164} x2="444" y2={20 + t * 164} stroke="var(--border)" />
                      <text x="38" y={24 + t * 164} fill="var(--text-muted)" fontSize="10.8" textAnchor="end" className="mono">{Math.round(maxStep * (1 - t))}</text>
                    </g>
                  ))}
                  <line x1="46" y1={20 + (1 - scenario.hard_cap_tps / maxStep) * 164} x2="444" y2={20 + (1 - scenario.hard_cap_tps / maxStep) * 164} stroke="var(--rose)" strokeDasharray="5 4" />
                  {previewSteps.map((val, i) => {
                    const h = (val / maxStep) * 164;
                    const x = 54 + i * 48;
                    return (
                      <g key={i}>
                        <rect className="svg-smooth-bar" x={x} y={184 - h} width="40" height={h} rx="4" fill="var(--blue)" opacity="0.82" />
                        <text x={x + 20} y={204} fill="var(--text-muted)" fontSize="10.2" textAnchor="middle" className="mono">{i * scenario.step_seconds}s</text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>

            {/* Test Data (CSV Feeder) */}
            <div className="card anim-card delay-3" style={{ flex: 1.15 }}>
              <div className="card-head">
                <div className="card-title">Test Data (CSV Feeder)</div>
                <button className="btn btn-primary" style={{ padding: '5px 11px', fontSize: 12 }} onClick={() => { setModalErr(''); setImportModal('csv'); }}>
                  ⇪ Import CSV
                </button>
              </div>
              {datasets.length === 0 ? (
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, textAlign: 'center', color: 'var(--text-sub)', fontSize: 13 }}>
                  <div>No CSV datasets uploaded</div>
                  <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                    Upload CSV to inject {'{{csv.column}}'} into paths, headers &amp; JSON bodies
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 9, overflow: 'auto', flex: 1 }}>
                  {datasets.map((ds) => (
                    <div key={ds.name} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, padding: 11 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                        <div>
                          <strong className="mono" style={{ fontSize: 13 }}>{ds.name}</strong>
                          <span className="pill pill-blue" style={{ marginLeft: 8, fontSize: 10 }}>{ds.row_count.toLocaleString()} rows · {ds.mode}</span>
                        </div>
                        <button className="btn" style={{ padding: '3px 8px', fontSize: 11, color: 'var(--rose-text)' }} onClick={() => onDeleteDataset(ds.name)}>Delete</button>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {ds.columns.map((col) => {
                          const token = `{{csv.${col}}}`;
                          return (
                            <button
                              key={col}
                              className="btn mono"
                              style={{ padding: '3px 8px', fontSize: 11, color: 'var(--cyan-text)' }}
                              onClick={() => { navigator.clipboard.writeText(token); setCopiedChip(token); setTimeout(() => setCopiedChip(''), 1200); }}
                              title="Click to copy placeholder"
                            >
                              {copiedChip === token ? '✓ Copied' : token}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="mono" style={{ marginTop: 10, paddingTop: 9, borderTop: '1px solid var(--border)', fontSize: 11, color: 'var(--text-muted)' }}>
                Built-in vars: {'{{uuid}}'} · {'{{randomInt 1 1000}}'} · {'{{timestamp}}'} · {'{{seq}}'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* FLOW EDITOR MODAL */}
      {editingFlow && editingIdx !== null && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.58)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 40, padding: 20 }}>
          <div className="card" style={{ width: 'min(780px, 95vw)', maxHeight: '88vh', overflow: 'auto', gap: 12 }}>
            <div className="card-head">
              <div className="card-title">Edit Flow — {editingFlow.name}</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn" style={{ color: 'var(--rose-text)' }} onClick={() => removeFlow(editingIdx)}>Delete Flow</button>
                <button className="btn btn-primary" onClick={() => setEditingIdx(null)}>Done</button>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 1fr 0.7fr 1fr', gap: 10 }}>
              <div><div className="field-label">Name</div><input className="input" value={editingFlow.name} onChange={(e) => updateFlow(editingIdx, { name: e.target.value })} /></div>
              <div><div className="field-label">Service</div><input className="input mono" value={editingFlow.service} onChange={(e) => updateFlow(editingIdx, { service: e.target.value })} /></div>
              <div>
                <div className="field-label">Type</div>
                <select className="select" value={editingFlow.is_write ? 'write' : 'read'} onChange={(e) => updateFlow(editingIdx, { is_write: e.target.value === 'write' })}>
                  <option value="read">READ</option>
                  <option value="write">WRITE</option>
                </select>
              </div>
              <div>
                <div className="field-label">CSV Dataset</div>
                <select className="select mono" value={editingFlow.dataset || ''} onChange={(e) => updateFlow(editingIdx, { dataset: e.target.value })}>
                  <option value="">None</option>
                  {datasets.map((d) => <option key={d.name} value={d.name}>{d.name}</option>)}
                </select>
              </div>
            </div>

            {editingFlow.steps.map((st, sIdx) => (
              <div key={sIdx} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 9 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: 12.5 }}>Step {sIdx + 1}</strong>
                  {editingFlow.steps.length > 1 && (
                    <button className="btn" style={{ padding: '3px 8px', fontSize: 11, color: 'var(--rose-text)' }} onClick={() => updateFlow(editingIdx, { steps: editingFlow.steps.filter((_, i) => i !== sIdx) })}>Remove Step</button>
                  )}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '110px 1fr', gap: 8 }}>
                  <select className="select mono" value={st.method} onChange={(e) => updateStep(editingIdx, sIdx, { method: e.target.value })}>
                    {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                  <input className="input mono" value={st.path} placeholder="/v1/accounts/{{csv.acc_no}}/balance" onChange={(e) => updateStep(editingIdx, sIdx, { path: e.target.value })} />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <div className="field-label">Headers (Key: Value per line)</div>
                    <textarea className="textarea" rows={3} placeholder="Authorization: Bearer {{token}}" value={headersToText(st.headers)} onChange={(e) => updateStep(editingIdx, sIdx, { headers: textToHeaders(e.target.value) })} />
                  </div>
                  <div>
                    <div className="field-label">JSON Body</div>
                    <textarea className="textarea" rows={3} placeholder='{"amount": {{csv.amount}}}' value={st.body || ''} onChange={(e) => updateStep(editingIdx, sIdx, { body: e.target.value })} />
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <div className="field-label">Extract (var=$.path, comma-sep)</div>
                    <input
                      className="input mono"
                      placeholder="token=$.data.access_token"
                      value={Object.entries(st.extract || {}).map(([k, v]) => `${k}=${v}`).join(', ')}
                      onChange={(e) => {
                        const ex: Record<string, string> = {};
                        for (const p of e.target.value.split(',')) {
                          const [k, v] = p.split('=');
                          if (k?.trim() && v?.trim()) ex[k.trim()] = v.trim();
                        }
                        updateStep(editingIdx, sIdx, { extract: ex });
                      }}
                    />
                  </div>
                  <div>
                    <div className="field-label">Assertions (comma-sep)</div>
                    <input
                      className="input mono"
                      placeholder="status == 200, $.code == 0"
                      value={(st.assert || []).join(', ')}
                      onChange={(e) => updateStep(editingIdx, sIdx, { assert: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })}
                    />
                  </div>
                </div>
              </div>
            ))}

            <div>
              <button
                className="btn"
                onClick={() => updateFlow(editingIdx, { steps: [...editingFlow.steps, { name: `Step ${editingFlow.steps.length + 1}`, method: 'GET', path: '/', headers: {}, body: '', assert: ['status == 200'] }] })}
              >
                + Add Step (Chain Flow)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IMPORT CURL MODAL */}
      {importModal === 'curl' && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.58)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 40, padding: 20 }}>
          <div className="card" style={{ width: 'min(640px, 94vw)', gap: 12 }}>
            <div className="card-head">
              <div className="card-title">Import from cURL</div>
              <button className="btn" onClick={() => setImportModal(null)}>Close</button>
            </div>
            <textarea
              className="textarea"
              rows={6}
              placeholder={`curl -X POST 'https://api.staging.internal/v1/transfers' \\\n  -H 'Authorization: Bearer xxx' \\\n  -d '{"amount": 100000}'`}
              value={curlInput}
              onChange={(e) => setCurlInput(e.target.value)}
            />
            {modalErr && <div style={{ color: 'var(--rose-text)', fontSize: 12.5 }}>{modalErr}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn" onClick={() => setImportModal(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleImportCurl}>Import Flow</button>
            </div>
          </div>
        </div>
      )}

      {/* IMPORT OPENAPI / POSTMAN MODAL */}
      {importModal === 'spec' && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.58)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 40, padding: 20 }}>
          <div className="card" style={{ width: 'min(700px, 94vw)', maxHeight: '86vh', overflow: 'auto', gap: 12 }}>
            <div className="card-head">
              <div className="card-title">Import OpenAPI / Swagger / Postman JSON</div>
              <button className="btn" onClick={() => setImportModal(null)}>Close</button>
            </div>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <input
                type="file"
                accept=".json"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) f.text().then(handleParseSpec);
                }}
              />
            </div>
            <textarea
              className="textarea"
              rows={5}
              placeholder="Or paste OpenAPI 3 / Swagger 2 / Postman Collection v2.1 JSON..."
              value={specInput}
              onChange={(e) => handleParseSpec(e.target.value)}
            />
            {specPreview && (
              <div style={{ maxHeight: 220, overflow: 'auto', border: '1px solid var(--border)', borderRadius: 8, padding: 8, background: 'var(--surface)' }}>
                <div className="field-label" style={{ marginBottom: 6 }}>Discovered Endpoints ({specPreview.flows.length})</div>
                {specPreview.flows.map((fl, i) => (
                  <label key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 4px', fontSize: 12.5, cursor: 'pointer' }}>
                    <input type="checkbox" checked={Boolean(selectedSpecIdx[i])} onChange={(e) => setSelectedSpecIdx({ ...selectedSpecIdx, [i]: e.target.checked })} />
                    <span className="mono" style={{ fontWeight: 700, color: fl.is_write ? 'var(--amber-text)' : 'var(--blue-text)' }}>{fl.steps[0]?.method}</span>
                    <span className="mono">{fl.steps[0]?.path}</span>
                    <span style={{ color: 'var(--text-muted)', marginLeft: 'auto' }}>{fl.name}</span>
                  </label>
                ))}
              </div>
            )}
            {modalErr && <div style={{ color: 'var(--rose-text)', fontSize: 12.5 }}>{modalErr}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn" onClick={() => setImportModal(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleApplySpec} disabled={!specPreview}>Import Selected</button>
            </div>
          </div>
        </div>
      )}

      {/* IMPORT CSV MODAL */}
      {importModal === 'csv' && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.58)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 40, padding: 20 }}>
          <div className="card" style={{ width: 'min(640px, 94vw)', gap: 12 }}>
            <div className="card-head">
              <div className="card-title">Import CSV Test Data</div>
              <button className="btn" onClick={() => setImportModal(null)}>Close</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: 10 }}>
              <div><div className="field-label">Dataset Name</div><input className="input mono" value={csvName} onChange={(e) => setCsvName(e.target.value)} /></div>
              <div>
                <div className="field-label">Feed Mode</div>
                <select className="select" value={csvMode} onChange={(e) => setCsvMode(e.target.value as 'random' | 'round_robin')}>
                  <option value="random">Random (avoid DB cache)</option>
                  <option value="round_robin">Round-robin (sequential)</option>
                </select>
              </div>
            </div>
            <div>
              <input type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFileCSV(f); }} />
            </div>
            <textarea className="textarea" rows={6} value={csvText} onChange={(e) => setCsvText(e.target.value)} />
            {modalErr && <div style={{ color: 'var(--rose-text)', fontSize: 12.5 }}>{modalErr}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn" onClick={() => setImportModal(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleSubmitCSV}>Save Dataset</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
