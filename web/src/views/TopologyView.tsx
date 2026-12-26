import React, { useEffect, useState } from 'react';
import { getTopologyLayout, saveTopologyLayout } from '../api/client';
import { ArcGauge, WaterfallMini, formatLat } from '../components/Charts';
import { TopologyMap } from '../components/TopologyMap';
import type { AppState, EdgeHopMetric } from '../types';

interface Props {
  state: AppState;
  onStop: () => void;
  onOpenBuilder: () => void;
  onOpenSpikes: () => void;
  onOpenAI: () => void;
}

export const TopologyView: React.FC<Props> = ({ state, onStop, onOpenBuilder, onOpenSpikes, onOpenAI }) => {
  const [filter, setFilter] = useState<'all' | 'inquiry' | 'history' | 'transfer'>('all');
  const [selectedId, setSelectedId] = useState<string>('acct-pgc');
  const [savedPos, setSavedPos] = useState<Record<string, { x: number; y: number }>>({});
  const [zoom, setZoom] = useState<number>(1);

  const layoutKey = `${state.scenario.namespace}-v2`;

  useEffect(() => {
    getTopologyLayout(layoutKey)
      .then((l) => {
        if (l?.nodes) setSavedPos(l.nodes);
        if (l?.zoom) setZoom(l.zoom);
      })
      .catch(() => {});
  }, [layoutKey]);

  const hasRun = state.run_id > 0 && state.metrics.length > 0;
  const selected: EdgeHopMetric | undefined =
    state.edges.find((e) => e.id === selectedId) ?? state.edges[state.edges.length - 1];
  const pgSvc = state.services.find((s) => s.service === 'postgres-core');
  const latest = hasRun ? state.metrics[state.metrics.length - 1] : undefined;

  const weightOf = (svc: string) => state.scenario.flows.find((f) => f.service === svc)?.weight_pct ?? 0;

  const handleSave = (nodes: Record<string, { x: number; y: number }>, z: number) => {
    setSavedPos(nodes);
    setZoom(z);
    saveTopologyLayout(layoutKey, nodes, z).catch(() => {});
  };

  return (
    <>
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
          <span className={`pill ${state.running ? 'pill-green' : 'pill-blue'}`}>
            {state.running && <span className="pulse-dot" />}
            {state.running ? `LIVE · ${Math.round(latest?.all.achieved_tps ?? 0)} TPS` : 'IDLE · 0 TPS'}
          </span>
          <div>
            <div className="tb-title">Service Topology</div>
            <div className="tb-sub">{state.running ? 'Streaming live packet flow' : 'No active load — start a run in Builder'}</div>
          </div>
        </div>
        <div className="tb-actions">
          <div style={{ display: 'flex', gap: 4, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, padding: 3 }}>
            {(['all', 'inquiry', 'history', 'transfer'] as const).map((tab) => (
              <button
                key={tab}
                className="btn"
                style={{
                  padding: '5px 11px',
                  fontSize: 12,
                  background: filter === tab ? 'var(--surface-2)' : 'transparent',
                  borderColor: filter === tab ? 'var(--cyan)' : 'transparent',
                }}
                onClick={() => setFilter(tab)}
              >
                {tab === 'all'
                  ? 'All'
                  : tab === 'inquiry'
                    ? `Inquiry ${weightOf('inquiry-svc')}%`
                    : tab === 'history'
                      ? `History ${weightOf('history-svc')}%`
                      : `Transfer ${weightOf('transfer-svc')}%`}
              </button>
            ))}
          </div>
          {!state.running && <button className="btn btn-primary" onClick={onOpenBuilder}>⚡ Builder</button>}
          {state.running && <button className="btn btn-kill" onClick={onStop}>⏹ Stop</button>}
        </div>
      </header>

      <div className="topo-layout">
        <div className="topo-left">
          <TopologyMap
            edges={state.edges}
            services={state.services}
            flowFilter={filter}
            selectedEdgeId={selected?.id ?? ''}
            onSelectEdge={(e) => setSelectedId(e.id)}
            savedPositions={savedPos}
            initialZoom={zoom}
            onSaveLayout={handleSave}
            running={state.running}
          />
          <div className="topo-bottom-strip">
            <div className="card anim-card delay-1">
              <div className="card-head">
                <div className="card-title">Transfer Path</div>
              </div>
              <div className="card-body-fill">
                <WaterfallMini
                  edges={[
                    { label: 'perf → gw', ms: state.services.find((s) => s.service === 'api-gateway')?.avg_hop_ms ?? 0, color: 'var(--blue)' },
                    { label: 'gw → transfer', ms: (state.services.find((s) => s.service === 'transfer-svc')?.avg_hop_ms ?? 0) * 0.35, color: 'var(--amber)' },
                    { label: 'transfer → acct', ms: state.services.find((s) => s.service === 'account-svc')?.avg_hop_ms ?? 0, color: 'var(--amber)' },
                    { label: 'acct → pg-core', ms: pgSvc?.avg_hop_ms ?? 0, color: 'var(--rose)' },
                  ]}
                />
              </div>
            </div>

            <div className="card anim-card delay-2">
              <div className="card-head">
                <div className="card-title">Hop Latency</div>
              </div>
              <div className="card-body-fill">
                <svg viewBox="0 0 260 116" style={{ width: '100%', height: '100%', display: 'block' }} preserveAspectRatio="xMidYMid meet">
                  {(() => {
                    const items = [
                      { k: 'Redis', ms: state.edges.find((e) => e.id === 'inq-redis')?.avg_ms ?? 0, c: 'var(--green)' },
                      { k: 'Inq', ms: state.edges.find((e) => e.id === 'gw-inq')?.avg_ms ?? 0, c: 'var(--green)' },
                      { k: 'Hist', ms: state.edges.find((e) => e.id === 'gw-his')?.avg_ms ?? 0, c: 'var(--amber)' },
                      { k: 'Acct', ms: state.edges.find((e) => e.id === 'trf-acct')?.avg_ms ?? 0, c: 'var(--amber)' },
                      { k: 'PG-C', ms: pgSvc?.avg_hop_ms ?? 0, c: 'var(--rose)' },
                    ];
                    const max = Math.max(200, ...items.map((x) => x.ms));
                    return items.map((it, idx) => {
                      const h = it.ms === 0 ? 3 : Math.max(5, (it.ms / max) * 74);
                      const x = 18 + idx * 48;
                      return (
                        <g key={it.k}>
                          <rect className="svg-smooth-bar" x={x} y={90 - h} width="32" height={h} rx="4" fill={it.ms === 0 ? 'var(--track)' : it.c} />
                          <text className="svg-smooth-text mono" x={x + 16} y={84 - h} fontSize="10" fontWeight="700" textAnchor="middle" fill="var(--text-sub)">{formatLat(it.ms)}</text>
                          <text x={x + 16} y={107} fontSize="10" textAnchor="middle" fill="var(--text-muted)">{it.k}</text>
                        </g>
                      );
                    });
                  })()}
                </svg>
              </div>
            </div>

            <div className="card anim-card delay-3">
              <div className="card-head">
                <div className="card-title">DB Pool</div>
              </div>
              <div className="card-body-fill">
                <ArcGauge
                  value={pgSvc?.db_conns_pct ?? 0}
                  max={100}
                  unit="%"
                  label={`Queue ${pgSvc?.db_wait_queue ?? 0}`}
                  danger={(pgSvc?.db_conns_pct ?? 0) >= 85}
                />
              </div>
            </div>
          </div>
        </div>

        <aside className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12, borderColor: selected?.status === 'critical' && hasRun ? 'var(--rose)' : undefined }}>
          <div>
            <div className="field-label" style={{ color: selected?.status === 'critical' && hasRun ? 'var(--rose-text)' : 'var(--blue-text)' }}>Selected Hop</div>
            <div style={{ fontSize: 15.5, fontWeight: 800, marginTop: 2 }}>
              {selected ? `${selected.source} → ${selected.target}` : '—'}
            </div>
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 6, background: 'var(--surface)', padding: '6px 9px', borderRadius: 7 }}>
              {selected?.data_source ?? 'idle'} · {selected?.label ?? 'idle'}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 9 }}>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, padding: 11 }}>
              <div className="field-label">Avg Hop</div>
              <div className="mono" style={{ fontSize: 20, fontWeight: 800, color: selected?.status === 'critical' && hasRun ? 'var(--rose-text)' : 'var(--text-strong)' }}>
                {formatLat(selected?.avg_ms ?? 0)}
              </div>
            </div>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, padding: 11 }}>
              <div className="field-label">p95 / p99</div>
              <div className="mono" style={{ fontSize: 15, fontWeight: 700 }}>
                {formatLat(selected?.p95_ms ?? 0)} / {formatLat(selected?.p99_ms ?? 0)}
              </div>
            </div>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, padding: 11 }}>
              <div className="field-label">Throughput</div>
              <div className="mono" style={{ fontSize: 18, fontWeight: 800, color: state.running ? 'var(--blue-text)' : 'var(--text-muted)' }}>
                {state.running ? `${Math.round(selected?.tps ?? 0)}/s` : '0/s'}
              </div>
            </div>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, padding: 11 }}>
              <div className="field-label">Error Rate</div>
              <div className="mono" style={{ fontSize: 18, fontWeight: 800, color: (selected?.error_rate_pct ?? 0) > 2 ? 'var(--rose-text)' : 'var(--text-strong)' }}>
                {(selected?.error_rate_pct ?? 0).toFixed(2)}%
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 9, marginTop: 'auto' }}>
            <button className="btn" style={{ flex: 1, justifyContent: 'center' }} onClick={onOpenSpikes} disabled={!hasRun}>Errors</button>
            <button className="btn btn-ai" style={{ flex: 1, justifyContent: 'center' }} onClick={onOpenAI} disabled={!hasRun}>✦ AI Report</button>
          </div>
        </aside>
      </div>
    </>
  );
};
