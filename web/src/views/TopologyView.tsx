import React, { useEffect, useState } from 'react';
import { getTopologyLayout, saveTopologyLayout } from '../api/client';
import { ArcGauge, WaterfallMini, formatLat } from '../components/Charts';
import { TopologyMap } from '../components/TopologyMap';
import type { AppState, EdgeHopMetric } from '../types';

interface Props {
  state: AppState;
  onStop: () => void;
  onOpenSpikes: () => void;
  onOpenAI: () => void;
}

export const TopologyView: React.FC<Props> = ({ state, onStop, onOpenSpikes, onOpenAI }) => {
  const [filter, setFilter] = useState<'all' | 'inquiry' | 'history' | 'transfer'>('all');
  const [selectedId, setSelectedId] = useState<string>('acct-pgc');
  const [savedPos, setSavedPos] = useState<Record<string, { x: number; y: number }>>({});
  const [zoom, setZoom] = useState<number>(1);

  useEffect(() => {
    getTopologyLayout(state.scenario.namespace)
      .then((l) => {
        if (l?.nodes) setSavedPos(l.nodes);
        if (l?.zoom) setZoom(l.zoom);
      })
      .catch(() => {});
  }, [state.scenario.namespace]);

  const selected: EdgeHopMetric | undefined =
    state.edges.find((e) => e.id === selectedId) ?? state.edges[state.edges.length - 1];
  const pgSvc = state.services.find((s) => s.service === 'postgres-core');
  const latest = state.metrics[state.metrics.length - 1];

  const handleSave = (nodes: Record<string, { x: number; y: number }>, z: number) => {
    setSavedPos(nodes);
    setZoom(z);
    saveTopologyLayout(state.scenario.namespace, nodes, z).catch(() => {});
  };

  return (
    <>
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className={`pill ${state.running ? 'pill-green' : 'pill-blue'}`}>
            {state.running && <span className="pulse-dot" />}
            {state.running ? 'LIVE' : 'SNAPSHOT'} · {Math.round(latest?.all.achieved_tps ?? 0)} TPS
          </span>
          <div>
            <div className="tb-title">Đường đi gói tin &amp; Độ trễ từng Hop (Live Packet Topology)</div>
            <div className="tb-sub">Tần suất &amp; tốc độ chấm trắng tỉ lệ trực tiếp theo TPS · Click đường nối để xem chi tiết</div>
          </div>
        </div>
        <div className="tb-actions">
          <div style={{ display: 'flex', gap: 4, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, padding: 3 }}>
            {(['all', 'inquiry', 'history', 'transfer'] as const).map((tab) => (
              <button
                key={tab}
                className="btn"
                style={{
                  padding: '4px 9px',
                  fontSize: 11,
                  background: filter === tab ? 'var(--surface-2)' : 'transparent',
                  borderColor: filter === tab ? 'var(--cyan)' : 'transparent',
                }}
                onClick={() => setFilter(tab)}
              >
                {tab === 'all' ? 'Tất cả (70/20/10)' : tab === 'inquiry' ? 'Inquiry 70%' : tab === 'history' ? 'History 20%' : 'Transfer 10% ⚠'}
              </button>
            ))}
          </div>
          {state.running && <button className="btn btn-kill" onClick={onStop}>⏹ Kill Switch</button>}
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
                <div className="card-title">Waterfall đường đi Transfer <span className="tag-type">Waterfall</span></div>
              </div>
              <div className="card-body-fill">
                <WaterfallMini
                edges={[
                  { label: 'perf→gw', ms: state.services.find((s) => s.service === 'api-gateway')?.avg_hop_ms ?? 11, color: 'var(--blue)' },
                  { label: 'gw→transfer', ms: Math.min(400, state.services.find((s) => s.service === 'transfer-svc')?.avg_hop_ms ?? 137) * 0.4, color: 'var(--amber)' },
                  { label: 'transfer→acct', ms: state.services.find((s) => s.service === 'account-svc')?.avg_hop_ms ?? 412, color: 'var(--amber)' },
                  { label: 'acct→pg-core', ms: pgSvc?.avg_hop_ms ?? 1280, color: 'var(--rose)' },
                ]}
              />
              </div>
            </div>

            <div className="card anim-card delay-2">
              <div className="card-head">
                <div className="card-title">So sánh Avg Hop <span className="tag-type">Bar</span></div>
              </div>
              <div className="card-body-fill">
              <svg viewBox="0 0 240 108" style={{ width: '100%', height: '100%', display: 'block' }} preserveAspectRatio="xMidYMid meet">
                {(() => {
                  const items = [
                    { k: 'Redis', ms: state.edges.find((e) => e.id === 'inq-redis')?.avg_ms ?? 6, c: 'var(--green)' },
                    { k: 'Inq', ms: state.edges.find((e) => e.id === 'gw-inq')?.avg_ms ?? 48, c: 'var(--green)' },
                    { k: 'Hist', ms: state.edges.find((e) => e.id === 'gw-his')?.avg_ms ?? 184, c: 'var(--amber)' },
                    { k: 'Acct', ms: state.edges.find((e) => e.id === 'trf-acct')?.avg_ms ?? 412, c: 'var(--amber)' },
                    { k: 'PG-C', ms: pgSvc?.avg_hop_ms ?? 1280, c: 'var(--rose)' },
                  ];
                  const max = Math.max(200, ...items.map((x) => x.ms));
                  return items.map((it, idx) => {
                    const h = Math.max(4, (it.ms / max) * 72);
                    const x = 16 + idx * 44;
                    return (
                      <g key={it.k}>
                        <rect className="svg-smooth-bar" x={x} y={86 - h} width="28" height={h} rx="3" fill={it.c} />
                        <text className="svg-smooth-text mono" x={x + 14} y={81 - h} fontSize="8.5" textAnchor="middle" fill="var(--text-sub)">{formatLat(it.ms)}</text>
                        <text x={x + 14} y={100} fontSize="8.6" textAnchor="middle" fill="var(--text-muted)">{it.k}</text>
                      </g>
                    );
                  });
                })()}
              </svg>
              </div>
            </div>

            <div className="card anim-card delay-3">
              <div className="card-head">
                <div className="card-title">DB Pool <span className="tag-type">Gauge</span></div>
              </div>
              <div className="card-body-fill">
              <ArcGauge
                value={pgSvc?.db_conns_pct ?? 98}
                max={100}
                unit="%"
                label={`Queue: ${pgSvc?.db_wait_queue ?? 44}`}
                danger={(pgSvc?.db_conns_pct ?? 0) >= 85}
              />
              </div>
            </div>
          </div>
        </div>

        {/* Right drawer: Selected Hop Inspector */}
        <aside className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10, borderColor: selected?.status === 'critical' ? 'var(--rose)' : undefined }}>
          <div>
            <div style={{ fontSize: 10, fontWeight: 800, color: selected?.status === 'critical' ? 'var(--rose-text)' : 'var(--blue-text)', textTransform: 'uppercase' }}>
              ★ Hop đang chọn
            </div>
            <div style={{ fontSize: 14, fontWeight: 800, marginTop: 3 }}>
              {selected ? `${selected.source} → ${selected.target}` : '—'}
            </div>
            <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)', marginTop: 4, background: 'var(--surface)', padding: '5px 8px', borderRadius: 6 }}>
              Nguồn: {selected?.data_source ?? '—'} · {selected?.label ?? ''}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, padding: 9 }}>
              <div style={{ fontSize: 9.5, color: 'var(--text-muted)', fontWeight: 700 }}>AVG HOP</div>
              <div className="mono" style={{ fontSize: 18, fontWeight: 800, color: selected?.status === 'critical' ? 'var(--rose-text)' : 'var(--text-strong)' }}>
                {formatLat(selected?.avg_ms ?? 0)}
              </div>
            </div>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, padding: 9 }}>
              <div style={{ fontSize: 9.5, color: 'var(--text-muted)', fontWeight: 700 }}>P95 / P99</div>
              <div className="mono" style={{ fontSize: 14, fontWeight: 700 }}>
                {formatLat(selected?.p95_ms ?? 0)} / {formatLat(selected?.p99_ms ?? 0)}
              </div>
            </div>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, padding: 9 }}>
              <div style={{ fontSize: 9.5, color: 'var(--text-muted)', fontWeight: 700 }}>THROUGHPUT</div>
              <div className="mono" style={{ fontSize: 16, fontWeight: 800, color: 'var(--blue-text)' }}>{Math.round(selected?.tps ?? 0)} TPS</div>
            </div>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, padding: 9 }}>
              <div style={{ fontSize: 9.5, color: 'var(--text-muted)', fontWeight: 700 }}>ERROR RATE</div>
              <div className="mono" style={{ fontSize: 16, fontWeight: 800, color: (selected?.error_rate_pct ?? 0) > 2 ? 'var(--rose-text)' : 'var(--green-text)' }}>
                {(selected?.error_rate_pct ?? 0).toFixed(2)}%
              </div>
            </div>
          </div>

          <div style={{ fontSize: 11, color: 'var(--text-sub)', lineHeight: 1.5, background: 'var(--surface)', padding: 10, borderRadius: 8, border: '1px solid var(--border)' }}>
            <strong style={{ color: 'var(--text-strong)' }}>Cơ chế hiển thị:</strong>
            <br />• Số lượng &amp; tốc độ hạt trắng dùng hàm logarit có giới hạn trần để giữ mượt 60 FPS kể cả ở tải lớn.
            <br />• Đường nối giữa các service ở chế độ <strong>Read-only</strong> (tự động bám theo node khi kéo thả).
            <br />• Cụm có Istio/Envoy/OTel sẽ báo latency hop chính xác; nếu không sẽ ghi rõ <code>inferred</code>.
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
            <button className="btn" style={{ flex: 1, justifyContent: 'center' }} onClick={onOpenSpikes}>Soi lỗi</button>
            <button className="btn btn-ai" style={{ flex: 1, justifyContent: 'center' }} onClick={onOpenAI}>✦ Phân tích AI</button>
          </div>
        </aside>
      </div>
    </>
  );
};
