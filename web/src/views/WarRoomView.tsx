import React from 'react';
import type { AppState } from '../types';
import { ArcGauge, DonutStatus, GroupedResourceBar, HistogramBar, Sparkline, TimeSeriesChart, formatLat } from '../components/Charts';

interface Props {
  state: AppState;
  onStop: () => void;
  onClear: () => void;
  onOpenBuilder: () => void;
  onOpenTopology: () => void;
  onOpenSpikes: () => void;
}

export const WarRoomView: React.FC<Props> = ({ state, onStop, onClear, onOpenBuilder, onOpenTopology, onOpenSpikes }) => {
  const hasRun = state.run_id > 0 && state.metrics.length > 0;
  const latest = hasRun ? state.metrics[state.metrics.length - 1] : undefined;
  const all = latest?.all;

  // When NOT actively running, live Throughput & live p95 drop cleanly to 0!
  const liveTPS = state.running ? (all?.achieved_tps ?? 0) : 0;
  const liveTarget = state.running ? (all?.target_tps ?? 0) : 0;
  const liveP95 = state.running ? (all?.p95_ms ?? 0) : 0;
  const liveP90 = state.running ? (all?.p90_ms ?? 0) : 0;
  const maxGaugeTPS = Math.max(1200, (state.scenario.hard_cap_tps || 1600) * 0.85, liveTarget * 1.15);
  const p95Breach = state.running && liveP95 >= state.scenario.stop_rules.p95_max_ms;

  const hmClass = (val: number, warn = 65, bad = 85) => {
    if (!hasRun) return 'c-m';
    return val >= bad ? 'c-r' : val >= warn ? 'c-a' : val > 40 ? 'c-b' : 'c-g';
  };

  return (
    <>
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 11, flexWrap: 'wrap' }}>
          <span className={`pill ${state.running ? 'pill-green' : hasRun ? 'pill-amber' : 'pill-blue'}`}>
            {state.running && <span className="pulse-dot" />}
            {state.running ? `LIVE · #${state.run_id}` : hasRun ? `${state.status.replace('_', ' ').toUpperCase()} · #${state.run_id}` : 'IDLE'}
          </span>
          <div>
            <div className="tb-title">{state.scenario.name}</div>
            <div className="tb-sub mono">
              {state.running
                ? `${state.scenario.namespace} · Stop p95 > ${state.scenario.stop_rules.p95_max_ms}ms`
                : state.stop_reason || 'No active test — configure & start in Builder'}
            </div>
          </div>
        </div>
        <div className="tb-actions">
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, padding: '6px 11px', fontSize: 11.5 }} className="mono">
            CPU <strong style={{ color: 'var(--green-text)' }}>{state.running ? Math.round(latest?.self_cpu_pct ?? 0) : 0}%</strong> · RAM <strong>{state.running ? `${Math.round(latest?.self_mem_mb ?? 0)}M` : '0M'}</strong> · Drop <strong>{state.running ? Math.round(all?.dropped_tps ?? 0) : 0}</strong>
          </div>
          {!hasRun && <button className="btn btn-primary" onClick={onOpenBuilder}>⚡ Open Builder</button>}
          {hasRun && !state.running && <button className="btn" onClick={onClear}>Clear</button>}
          <button className="btn" onClick={onOpenTopology}>☍ Topology</button>
          <button className="btn btn-kill" onClick={onStop} disabled={!state.running}>⏹ Stop</button>
        </div>
      </header>

      <div className="warroom-grid">
        {/* Row 1 */}
        <div className="wr-row1">
          <div className="card anim-card delay-1">
            <div className="card-head">
              <div className="card-title">Live Throughput</div>
              <span className="mono" style={{ fontSize: 11.5, color: 'var(--blue-text)' }}>Target {Math.round(liveTarget)}</span>
            </div>
            <div className="card-body-fill">
              <ArcGauge
                value={liveTPS}
                max={maxGaugeTPS}
                label={state.running ? `TPS (${liveTarget ? Math.round((liveTPS / liveTarget) * 100) : 0}%)` : 'Idle (0 TPS)'}
                markerValue={state.healthy_max_tps > 0 ? state.healthy_max_tps : undefined}
                markerLabel={state.healthy_max_tps > 0 ? `Knee ${Math.round(state.healthy_max_tps)}` : '—'}
              />
            </div>
          </div>

          <div className={`card anim-card delay-2 ${p95Breach ? 'breach-glow' : ''}`} style={{ borderColor: p95Breach ? 'var(--rose)' : undefined }}>
            <div className="card-head">
              <div className="card-title">Live p95 Latency</div>
              <span className={`pill ${p95Breach ? 'pill-rose' : state.running ? 'pill-green' : 'pill-blue'}`}>
                {p95Breach ? 'BREACH' : state.running ? 'OK' : 'IDLE'}
              </span>
            </div>
            <div className="card-body-fill">
              <ArcGauge
                value={liveP95}
                max={Math.max(3000, state.scenario.stop_rules.p95_max_ms * 1.5)}
                label={state.running ? `ms · cap ${state.scenario.stop_rules.p95_max_ms}` : 'Idle'}
                danger={p95Breach}
                markerLabel={state.running ? `p90 ${Math.round(liveP90)}ms` : hasRun ? `Last ${Math.round(all?.p95_ms ?? 0)}ms` : '—'}
              />
            </div>
          </div>

          <div className="card anim-card delay-3">
            <div className="card-head">
              <div className="card-title">HTTP Status</div>
              <span className="mono" style={{ fontSize: 11.5, color: (all?.error_rate_pct ?? 0) > 1 ? 'var(--rose-text)' : 'var(--text-muted)' }}>
                Err {(all?.error_rate_pct ?? 0).toFixed(2)}%
              </span>
            </div>
            <DonutStatus counts={all?.status_counts ?? {}} />
          </div>

          <div className="card anim-card delay-4">
            <div className="card-head">
              <div className="card-title">Latency Distribution</div>
              <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                p99 {hasRun ? formatLat(all?.p99_ms ?? 0) : '0ms'}
              </span>
            </div>
            <div className="card-body-fill">
              <HistogramBar buckets={all?.hist_buckets ?? []} />
            </div>
          </div>
        </div>

        {/* Row 2 */}
        <div className="wr-row2">
          <div className="card anim-card delay-2">
            <div className="card-head">
              <div className="card-title">
                TPS &amp; Percentiles
                {state.anomalies.length > 0 && <span className="pill pill-rose">{state.anomalies.length} Spikes</span>}
              </div>
              <div style={{ display: 'flex', gap: 12, fontSize: 11.5, color: 'var(--text-sub)', flexWrap: 'wrap' }}>
                <span><strong style={{ color: 'var(--blue)' }}>━</strong> TPS</span>
                <span><strong style={{ color: 'var(--rose)' }}>━</strong> p99</span>
                <span><strong style={{ color: 'var(--amber)' }}>━</strong> p95</span>
                <span><strong style={{ color: '#60a5fa' }}>━</strong> p90</span>
                <span><strong style={{ color: 'var(--cyan)' }}>━</strong> p50</span>
              </div>
            </div>
            <div className="card-body-fill">
              <TimeSeriesChart metrics={state.metrics} stopP95MS={state.scenario.stop_rules.p95_max_ms} anomalies={state.anomalies} />
            </div>
          </div>

          <div className="card anim-card delay-3">
            <div className="card-head">
              <div className="card-title">K8s Resources</div>
              <div style={{ display: 'flex', gap: 10, fontSize: 11, color: 'var(--text-sub)' }}>
                <span><strong style={{ color: 'var(--amber)' }}>■</strong> CPU</span>
                <span><strong style={{ color: 'var(--blue)' }}>■</strong> RAM</span>
                <span><strong style={{ color: 'var(--rose)' }}>■</strong> Throttle/Pool</span>
              </div>
            </div>
            <div className="card-body-fill">
              <GroupedResourceBar services={state.services} />
            </div>
          </div>
        </div>

        {/* Row 3 */}
        <div className="wr-row3">
          <div className="card anim-card delay-4">
            <div className="card-head">
              <div className="card-title">Traffic Mix</div>
              <button className="btn" style={{ padding: '5px 11px', fontSize: 12 }} onClick={onOpenSpikes} disabled={!hasRun}>Inspect Errors →</button>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>Flow</th><th className="r">Mix</th><th className="r">TPS</th><th>Trend</th><th className="r">p90 / p95 / p99</th><th className="r">Err</th><th className="r">SLA</th></tr>
                </thead>
                <tbody>
                  {state.scenario.flows.map((fl) => {
                    const bm = hasRun ? latest?.by_flow?.[fl.name] : undefined;
                    const trend = hasRun ? state.metrics.slice(-12).map((m) => m.by_flow?.[fl.name]?.p95_ms ?? 0) : [0, 0];
                    const bad = hasRun && ((bm?.p95_ms ?? 0) > 1500 || (bm?.error_rate_pct ?? 0) > 5);
                    const warn = hasRun && !bad && ((bm?.p95_ms ?? 0) > 500 || (bm?.error_rate_pct ?? 0) > 1);
                    return (
                      <tr key={fl.name} className={`${bad ? 'row-bad' : ''} ${hasRun ? 'clickable' : ''}`} onClick={hasRun ? onOpenSpikes : undefined}>
                        <td><strong style={{ color: fl.color }}>●</strong> <strong>{fl.name}</strong></td>
                        <td className="r mono">{fl.weight_pct}%</td>
                        <td className="r mono">{state.running ? `${Math.round(bm?.achieved_tps ?? 0)}/${Math.round(bm?.target_tps ?? 0)}` : '0'}</td>
                        <td><Sparkline values={trend} color={!hasRun ? 'var(--text-muted)' : bad ? 'var(--rose)' : warn ? 'var(--amber)' : 'var(--green)'} /></td>
                        <td className="r mono">{hasRun ? `${formatLat(bm?.p90_ms ?? 0)} / ${formatLat(bm?.p95_ms ?? 0)} / ${formatLat(bm?.p99_ms ?? 0)}` : '0ms / 0ms / 0ms'}</td>
                        <td className="r mono" style={{ color: !hasRun ? 'var(--text-muted)' : bad ? 'var(--rose-text)' : warn ? 'var(--amber-text)' : 'var(--green-text)', fontWeight: 700 }}>{(bm?.error_rate_pct ?? 0).toFixed(2)}%</td>
                        <td className="r"><span className={`pill ${!hasRun ? 'pill-blue' : bad ? 'pill-rose' : warn ? 'pill-amber' : 'pill-green'}`}>{!hasRun ? 'IDLE' : bad ? 'FAIL' : warn ? 'WARN' : 'PASS'}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border)', display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
              <div style={{ background: 'var(--surface)', borderRadius: 8, padding: '8px 12px', border: '1px solid var(--border)' }}>
                <div className="field-label" style={{ marginBottom: 2 }}>Healthy Max</div>
                <div className="mono" style={{ fontSize: 17, fontWeight: 800, color: state.healthy_max_tps > 0 ? 'var(--green-text)' : 'var(--text-muted)' }}>{Math.round(state.healthy_max_tps)} TPS</div>
              </div>
              <div style={{ background: 'var(--surface)', borderRadius: 8, padding: '8px 12px', border: '1px solid var(--border)' }}>
                <div className="field-label" style={{ marginBottom: 2 }}>Degraded Max</div>
                <div className="mono" style={{ fontSize: 17, fontWeight: 800, color: state.degraded_max_tps > 0 ? 'var(--amber-text)' : 'var(--text-muted)' }}>{Math.round(state.degraded_max_tps)} TPS</div>
              </div>
              <div style={{ background: 'var(--surface)', borderRadius: 8, padding: '8px 12px', border: '1px solid var(--border)' }}>
                <div className="field-label" style={{ marginBottom: 2 }}>Breaking Point</div>
                <div className="mono" style={{ fontSize: 17, fontWeight: 800, color: state.breaking_point_tps > 0 ? 'var(--rose-text)' : 'var(--text-muted)' }}>{Math.round(state.breaking_point_tps)} TPS</div>
              </div>
            </div>
          </div>

          <div className="card anim-card delay-5">
            <div className="card-head">
              <div className="card-title">Service Heatmap</div>
              <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{state.scenario.namespace}</span>
            </div>
            <div className="hm-grid">
              <div /><div className="hm-hdr">CPU</div><div className="hm-hdr">RAM</div><div className="hm-hdr">Throt/Pool</div><div className="hm-hdr">Avg</div><div className="hm-hdr">Pods</div>
              {state.services.map((sv) => {
                const extra = sv.service === 'postgres-core' ? sv.db_conns_pct : sv.cpu_throttle_pct;
                return (
                  <React.Fragment key={sv.service}>
                    <div className="hm-lbl" style={{ color: hasRun && (extra >= 85 || sv.cpu_pct >= 85) ? 'var(--rose-text)' : undefined }}>{sv.service}</div>
                    <div className={`hm-cell ${hmClass(sv.cpu_pct)}`}>{Math.round(sv.cpu_pct)}%</div>
                    <div className={`hm-cell ${hmClass(sv.mem_pct, 65, 85)}`}>{Math.round(sv.mem_pct)}%</div>
                    <div className={`hm-cell ${hmClass(extra, 15, 35)}`}>{Math.round(extra)}%</div>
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
