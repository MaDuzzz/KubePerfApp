import React from 'react';
import type { AppState } from '../types';
import { ArcGauge, DonutStatus, GroupedResourceBar, HistogramBar, Sparkline, TimeSeriesChart, formatLat } from '../components/Charts';

interface Props {
  state: AppState;
  onStop: () => void;
  onOpenTopology: () => void;
  onOpenSpikes: () => void;
}

export const WarRoomView: React.FC<Props> = ({ state, onStop, onOpenTopology, onOpenSpikes }) => {
  const latest = state.metrics[state.metrics.length - 1];
  const all = latest?.all;
  const maxGaugeTPS = Math.max(1200, (state.scenario.hard_cap_tps || 1600) * 0.85, (all?.target_tps ?? 0) * 1.15);
  const p95Breach = (all?.p95_ms ?? 0) >= state.scenario.stop_rules.p95_max_ms;

  const hmClass = (val: number, warn = 65, bad = 85) => (val >= bad ? 'c-r' : val >= warn ? 'c-a' : val > 40 ? 'c-b' : 'c-g');

  return (
    <>
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className={`pill ${state.running ? 'pill-green' : 'pill-rose'}`}>
            {state.running && <span className="pulse-dot" />}
            {state.running ? `LIVE · #${state.run_id}` : `${state.status.toUpperCase()} · #${state.run_id}`}
          </span>
          <div>
            <div className="tb-title">{state.scenario.name}</div>
            <div className="tb-sub mono">{state.stop_reason || `ns: ${state.scenario.namespace} · Stop: p95 > ${state.scenario.stop_rules.p95_max_ms}ms`}</div>
          </div>
        </div>
        <div className="tb-actions">
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, padding: '5px 10px', fontSize: 10.5 }} className="mono">
            Load App: CPU <strong style={{ color: 'var(--green-text)' }}>{Math.round(latest?.self_cpu_pct ?? 0)}%</strong> · RAM <strong>{Math.round(latest?.self_mem_mb ?? 0)}M</strong> · Drop <strong>{Math.round(all?.dropped_tps ?? 0)}</strong>
          </div>
          <button className="btn" onClick={onOpenTopology}>☍ Topology Map</button>
          <button className="btn btn-kill" onClick={onStop} disabled={!state.running}>⏹ Kill Switch</button>
        </div>
      </header>

      <div className="view-scroll">
        {/* Row 1: Diverse charts — Gauge, Gauge, Donut, Histogram Bar */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1.08fr 1.4fr', gap: 10 }}>
          <div className="card">
            <div className="card-head">
              <div className="card-title">Throughput (TPS) <span className="tag-type">Gauge</span></div>
              <span className="mono" style={{ fontSize: 10, color: 'var(--blue-text)' }}>Target {Math.round(all?.target_tps ?? 0)}</span>
            </div>
            <ArcGauge
              value={all?.achieved_tps ?? 0}
              max={maxGaugeTPS}
              label={`Achieved (${all?.target_tps ? Math.round(((all.achieved_tps ?? 0) / all.target_tps) * 100) : 0}%)`}
              markerValue={state.healthy_max_tps || 720}
              markerLabel={`Knee: ${Math.round(state.healthy_max_tps || 720)}`}
            />
          </div>

          <div className="card" style={{ borderColor: p95Breach ? 'var(--rose)' : undefined }}>
            <div className="card-head">
              <div className="card-title">p95 Latency vs SLA <span className="tag-type">Gauge</span></div>
              <span className={`pill ${p95Breach ? 'pill-rose' : 'pill-green'}`} style={{ fontSize: 9 }}>{p95Breach ? 'BREACH' : 'OK'}</span>
            </div>
            <ArcGauge
              value={all?.p95_ms ?? 0}
              max={Math.max(3000, state.scenario.stop_rules.p95_max_ms * 1.5)}
              label={`ms (trần ${state.scenario.stop_rules.p95_max_ms}ms)`}
              danger={p95Breach}
              markerLabel={`p90: ${Math.round(all?.p90_ms ?? 0)}ms`}
            />
          </div>

          <div className="card">
            <div className="card-head">
              <div className="card-title">HTTP Status <span className="tag-type">Donut</span></div>
              <span className="mono" style={{ fontSize: 10, color: (all?.error_rate_pct ?? 0) > 1 ? 'var(--rose-text)' : 'var(--green-text)' }}>
                Err {(all?.error_rate_pct ?? 0).toFixed(2)}%
              </span>
            </div>
            <DonutStatus counts={all?.status_counts ?? { '2xx': 100 }} />
          </div>

          <div className="card">
            <div className="card-head">
              <div className="card-title">Response Histogram <span className="tag-type">Bar</span></div>
              <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>p99: {formatLat(all?.p99_ms ?? 0)}</span>
            </div>
            <HistogramBar buckets={all?.hist_buckets ?? []} />
          </div>
        </div>

        {/* Row 2: Synchronized Line/Area + Grouped Resource Bar */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.9fr 1fr', gap: 10 }}>
          <div className="card">
            <div className="card-head">
              <div className="card-title">
                TPS &amp; Latency Percentiles <span className="tag-type">Line + Area</span>
                {state.anomalies.length > 0 && (
                  <span className="pill pill-rose" style={{ fontSize: 9.2 }}>{state.anomalies.length} Spikes Highlighted</span>
                )}
              </div>
              <div style={{ display: 'flex', gap: 10, fontSize: 10, color: 'var(--text-sub)' }}>
                <span><strong style={{ color: 'var(--blue)' }}>━</strong> TPS</span>
                <span><strong style={{ color: 'var(--rose)' }}>━</strong> p99</span>
                <span><strong style={{ color: 'var(--amber)' }}>━</strong> p95</span>
                <span><strong style={{ color: '#60a5fa' }}>━</strong> p90</span>
                <span><strong style={{ color: 'var(--cyan)' }}>━</strong> p50</span>
              </div>
            </div>
            <TimeSeriesChart metrics={state.metrics} stopP95MS={state.scenario.stop_rules.p95_max_ms} anomalies={state.anomalies} />
          </div>

          <div className="card">
            <div className="card-head">
              <div className="card-title">K8s Resource vs Limit <span className="tag-type">Grouped Bar</span></div>
              <div style={{ display: 'flex', gap: 8, fontSize: 9.8, color: 'var(--text-sub)' }}>
                <span><strong style={{ color: 'var(--amber)' }}>■</strong> CPU</span>
                <span><strong style={{ color: 'var(--blue)' }}>■</strong> RAM</span>
                <span><strong style={{ color: 'var(--rose)' }}>■</strong> Throttle/Pool</span>
              </div>
            </div>
            <GroupedResourceBar services={state.services} />
          </div>
        </div>

        {/* Row 3: Traffic Mix Sparkline Table + Namespace Heatmap */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: 10 }}>
          <div className="card">
            <div className="card-head">
              <div className="card-title">Traffic Mix Breakdown <span className="tag-type">Sparkline Table</span></div>
              <button className="btn" style={{ padding: '4px 9px', fontSize: 10.5 }} onClick={onOpenSpikes}>Soi Error Response →</button>
            </div>
            <table>
              <thead>
                <tr><th>Flow</th><th className="r">Mix</th><th className="r">TPS</th><th>Trend</th><th className="r">p90 / p95 / p99</th><th className="r">Err %</th><th className="r">SLA</th></tr>
              </thead>
              <tbody>
                {state.scenario.flows.map((fl) => {
                  const bm = latest?.by_flow?.[fl.name];
                  const trend = state.metrics.slice(-10).map((m) => m.by_flow?.[fl.name]?.p95_ms ?? 0);
                  const bad = (bm?.p95_ms ?? 0) > 1500 || (bm?.error_rate_pct ?? 0) > 5;
                  const warn = !bad && ((bm?.p95_ms ?? 0) > 500 || (bm?.error_rate_pct ?? 0) > 1);
                  return (
                    <tr key={fl.name} className={`${bad ? 'row-bad' : ''} clickable`} onClick={onOpenSpikes}>
                      <td><strong style={{ color: fl.color }}>●</strong> <strong>{fl.name}</strong></td>
                      <td className="r mono">{fl.weight_pct}%</td>
                      <td className="r mono">{Math.round(bm?.achieved_tps ?? 0)}/{Math.round(bm?.target_tps ?? 0)}</td>
                      <td><Sparkline values={trend} color={bad ? 'var(--rose)' : warn ? 'var(--amber)' : 'var(--green)'} /></td>
                      <td className="r mono">{formatLat(bm?.p90_ms ?? 0)} / <strong>{formatLat(bm?.p95_ms ?? 0)}</strong> / {formatLat(bm?.p99_ms ?? 0)}</td>
                      <td className="r mono" style={{ color: bad ? 'var(--rose-text)' : warn ? 'var(--amber-text)' : 'var(--green-text)' }}>{(bm?.error_rate_pct ?? 0).toFixed(2)}%</td>
                      <td className="r"><span className={`pill ${bad ? 'pill-rose' : warn ? 'pill-amber' : 'pill-green'}`} style={{ fontSize: 9.2 }}>{bad ? 'FAIL' : warn ? 'WARN' : 'PASS'}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="card">
            <div className="card-head">
              <div className="card-title">Ma trận điểm nóng <span className="tag-type">Heatmap</span></div>
              <span className="mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>ns: {state.scenario.namespace}</span>
            </div>
            <div className="hm-grid">
              <div /><div className="hm-hdr">CPU</div><div className="hm-hdr">RAM</div><div className="hm-hdr">Throt/Pool</div><div className="hm-hdr">Avg ms</div><div className="hm-hdr">Pods</div>
              {state.services.slice(0, 5).map((sv) => {
                const extra = sv.service === 'postgres-core' ? sv.db_conns_pct : sv.cpu_throttle_pct;
                return (
                  <React.Fragment key={sv.service}>
                    <div className="hm-lbl" style={{ color: extra >= 85 || sv.cpu_pct >= 85 ? 'var(--rose-text)' : undefined }}>{sv.service}</div>
                    <div className={`hm-cell ${hmClass(sv.cpu_pct)}`}>{Math.round(sv.cpu_pct)}%</div>
                    <div className={`hm-cell ${hmClass(sv.mem_pct, 65, 85)}`}>{Math.round(sv.mem_pct)}%</div>
                    <div className={`hm-cell ${hmClass(extra, 15, 35)}`}>{sv.service === 'postgres-core' ? `${Math.round(extra)}/100` : `${Math.round(extra)}%`}</div>
                    <div className={`hm-cell ${hmClass(sv.avg_hop_ms, 150, 1000)}`}>{formatLat(sv.avg_hop_ms)}</div>
                    <div className="hm-cell c-m">{sv.ready_replicas}/{sv.desired_replicas || sv.ready_replicas}</div>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
