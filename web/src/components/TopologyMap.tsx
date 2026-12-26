import React, { useEffect, useRef, useState } from 'react';
import type { EdgeHopMetric, ServiceHopMetric } from '../types';
import { formatLat } from './Charts';

export interface NodeDef {
  id: string;
  role: string;
  title: string;
  subtitle?: string;
  width: number;
  height: number;
  defaultX: number;
  defaultY: number;
}

export const DEFAULT_NODES: NodeDef[] = [
  { id: 'perf-app', role: '⚡ LOAD GENERATOR', title: 'perf-app', width: 146, height: 86, defaultX: 28, defaultY: 235 },
  { id: 'api-gateway', role: 'INGRESS / ENVOY', title: 'api-gateway', width: 142, height: 84, defaultX: 256, defaultY: 236 },
  { id: 'inquiry-svc', role: '● SERVICE 1 · READ', title: 'inquiry-svc', width: 158, height: 80, defaultX: 500, defaultY: 108 },
  { id: 'history-svc', role: '▲ SERVICE 2 · READ', title: 'history-svc', width: 158, height: 80, defaultX: 500, defaultY: 238 },
  { id: 'transfer-svc', role: '✖ SERVICE 3 · WRITE', title: 'transfer-svc', width: 158, height: 82, defaultX: 500, defaultY: 368 },
  { id: 'account-svc', role: 'SERVICE 4', title: 'account-svc', width: 130, height: 74, defaultX: 702, defaultY: 372 },
  { id: 'redis-balance', role: 'CACHE', title: 'redis-balance', width: 146, height: 64, defaultX: 848, defaultY: 96 },
  { id: 'postgres-ro', role: 'DB REPLICA (RO)', title: 'postgres-ro', width: 146, height: 68, defaultX: 848, defaultY: 214 },
  { id: 'postgres-core', role: 'DB PRIMARY', title: 'postgres-core', width: 146, height: 78, defaultX: 848, defaultY: 370 },
  { id: 'kafka-events', role: 'ASYNC / MOCK', title: 'kafka-events', width: 146, height: 64, defaultX: 848, defaultY: 468 },
];

function edgeColor(status: EdgeHopMetric['status']): string {
  switch (status) {
    case 'critical': return 'var(--rose)';
    case 'warning': return 'var(--amber)';
    case 'mocked': return 'var(--text-muted)';
    default: return 'var(--green)';
  }
}

function particleCountForTPS(tps: number): number {
  if (tps <= 0) return 0;
  // Log-scaled & capped at 8 particles/edge so 10,000+ TPS stays silky smooth 60 FPS!
  return Math.max(1, Math.min(8, Math.round(Math.log10(tps + 1) * 2.5)));
}

function speedForTPS(tps: number): number {
  if (tps <= 0) return 0;
  // Cycles per second along edge: higher TPS flows noticeably faster
  return Math.max(0.18, Math.min(1.45, 0.14 + Math.log10(tps + 1) * 0.34));
}

interface Props {
  edges: EdgeHopMetric[];
  services: ServiceHopMetric[];
  flowFilter: 'all' | 'inquiry' | 'history' | 'transfer';
  selectedEdgeId: string;
  onSelectEdge: (edge: EdgeHopMetric) => void;
  savedPositions: Record<string, { x: number; y: number }>;
  initialZoom?: number;
  onSaveLayout: (nodes: Record<string, { x: number; y: number }>, zoom: number) => void;
  running: boolean;
}

export const TopologyMap: React.FC<Props> = ({
  edges, services, flowFilter, selectedEdgeId, onSelectEdge, savedPositions, initialZoom = 1, onSaveLayout,
}) => {
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>(() => {
    const init: Record<string, { x: number; y: number }> = {};
    for (const n of DEFAULT_NODES) {
      init[n.id] = savedPositions[n.id] ?? { x: n.defaultX, y: n.defaultY };
    }
    return init;
  });
  const [zoom, setZoom] = useState<number>(initialZoom || 1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragNode, setDragNode] = useState<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [panning, setPanning] = useState<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [tickPhase, setTickPhase] = useState(0);
  const [savedToast, setSavedToast] = useState(false);

  const svgRef = useRef<SVGSVGElement>(null);
  const pathRefs = useRef<Record<string, SVGPathElement | null>>({});

  useEffect(() => {
    if (Object.keys(savedPositions).length > 0) {
      setPositions((prev) => ({ ...prev, ...savedPositions }));
    }
  }, [savedPositions]);

  // Smooth requestAnimationFrame clock for TPS-proportional white packet particles
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setTickPhase((p) => p + dt);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);

  const nodeMap = new Map(DEFAULT_NODES.map((n) => [n.id, n]));
  const svcMap = new Map(services.map((s) => [s.service, s]));

  const visibleEdges = edges.filter((e) => {
    if (flowFilter === 'all') return true;
    if (flowFilter === 'inquiry') return ['load-gw', 'gw-inq', 'inq-redis', 'inq-pgro'].includes(e.id);
    if (flowFilter === 'history') return ['load-gw', 'gw-his', 'his-pgro'].includes(e.id);
    return ['load-gw', 'gw-trf', 'trf-acct', 'acct-pgc', 'trf-kafka'].includes(e.id);
  });

  const handlePointerMove = (ev: React.PointerEvent) => {
    if (dragNode) {
      const dx = (ev.clientX - dragNode.startX) / zoom;
      const dy = (ev.clientY - dragNode.startY) / zoom;
      setPositions((prev) => ({
        ...prev,
        [dragNode.id]: { x: Math.round(dragNode.origX + dx), y: Math.round(dragNode.origY + dy) },
      }));
    } else if (panning) {
      setPan({ x: panning.origX + (ev.clientX - panning.startX), y: panning.origY + (ev.clientY - panning.startY) });
    }
  };

  const handlePointerUp = () => {
    if (dragNode) {
      setDragNode(null);
      onSaveLayout(positions, zoom);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 1600);
    }
    if (panning) setPanning(null);
  };

  const handleWheel = (ev: React.WheelEvent) => {
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.08 : 0.92;
    setZoom((z) => Math.max(0.55, Math.min(2.2, Number((z * factor).toFixed(2)))));
  };

  const resetLayout = () => {
    const def: Record<string, { x: number; y: number }> = {};
    for (const n of DEFAULT_NODES) def[n.id] = { x: n.defaultX, y: n.defaultY };
    setPositions(def);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    onSaveLayout(def, 1);
  };

  const nodeStatusColors = (id: string): { bg: string; stroke: string; text: string } => {
    const sv = svcMap.get(id);
    if (id === 'perf-app') return { bg: 'var(--node-blue-bg)', stroke: 'var(--blue)', text: 'var(--blue-text)' };
    if (id === 'kafka-events') return { bg: 'var(--node-muted-bg)', stroke: 'var(--text-muted)', text: 'var(--text-sub)' };
    if (sv && (sv.cpu_pct >= 88 || sv.db_conns_pct >= 88 || sv.error_rate_pct >= 5)) {
      return { bg: 'var(--node-rose-bg)', stroke: 'var(--rose)', text: 'var(--rose-text)' };
    }
    if (sv && (sv.cpu_pct >= 65 || sv.error_rate_pct >= 1 || sv.avg_hop_ms >= 150)) {
      return { bg: 'var(--node-amber-bg)', stroke: 'var(--amber)', text: 'var(--amber-text)' };
    }
    return { bg: 'var(--node-green-bg)', stroke: 'var(--green)', text: 'var(--green-text)' };
  };

  const loadEdge = edges.find((e) => e.id === 'load-gw');

  return (
    <div
      style={{
        position: 'relative',
        flex: 1,
        background: 'var(--canvas)',
        backgroundImage: 'radial-gradient(var(--canvas-dot) 1px, transparent 1px)',
        backgroundSize: '24px 24px',
        border: '1px solid var(--border-strong)',
        borderRadius: 12,
        overflow: 'hidden',
        cursor: dragNode ? 'grabbing' : panning ? 'grabbing' : 'grab',
        userSelect: 'none',
      }}
      onWheel={handleWheel}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
    >
      {/* Top HUD */}
      <div style={{ position: 'absolute', top: 10, left: 12, right: 12, display: 'flex', justifyContent: 'space-between', pointerEvents: 'none', zIndex: 5 }}>
        <div style={{ display: 'flex', gap: 12, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, padding: '5px 11px', fontSize: 10.5, color: 'var(--text-sub)', alignItems: 'center' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 12, height: 3, background: 'var(--green)', borderRadius: 2 }} />&lt;100ms</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 12, height: 3, background: 'var(--amber)', borderRadius: 2 }} />150ms–1s</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 12, height: 3, background: 'var(--rose)', borderRadius: 2 }} />&gt;1s (Nghẽn)</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><span style={{ width: 8, height: 8, borderRadius: '50%', background: '#fff', border: '1.5px solid #334155' }} />Chấm trắng = mật độ &amp; tốc độ theo TPS</span>
        </div>
        <div style={{ background: 'var(--card)', border: '1px solid rgba(245,158,11,0.38)', color: 'var(--amber-text)', borderRadius: 8, padding: '5px 10px', fontSize: 10.3, fontWeight: 700 }} className="mono">
          🔒 Đường nối Read-only · Kéo thả node tự do
        </div>
      </div>

      {/* Floating Zoom / Layout Toolbar */}
      <div style={{ position: 'absolute', top: 48, right: 12, zIndex: 6, background: 'var(--card)', border: '1px solid var(--border-strong)', borderRadius: 9, padding: 4, display: 'flex', flexDirection: 'column', gap: 3, boxShadow: '0 6px 18px rgba(0,0,0,0.2)' }}>
        <button className="btn" style={{ padding: '4px 8px', justifyContent: 'center' }} onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))} title="Zoom in">+</button>
        <div className="mono" style={{ fontSize: 9.2, textAlign: 'center', color: 'var(--cyan-text)', fontWeight: 700 }}>{Math.round(zoom * 100)}%</div>
        <button className="btn" style={{ padding: '4px 8px', justifyContent: 'center' }} onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.15).toFixed(2))))} title="Zoom out">−</button>
        <button className="btn" style={{ padding: '4px 8px', justifyContent: 'center', fontSize: 11 }} onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }} title="Fit screen">⊡</button>
        <button className="btn" style={{ padding: '4px 8px', justifyContent: 'center', fontSize: 11 }} onClick={resetLayout} title="Reset default layout">↺</button>
        <button className="btn" style={{ padding: '4px 8px', justifyContent: 'center', fontSize: 10.5, borderColor: 'rgba(16,185,129,0.4)', color: 'var(--green-text)' }} onClick={() => { onSaveLayout(positions, zoom); setSavedToast(true); setTimeout(() => setSavedToast(false), 1600); }} title="Lưu tọa độ">
          {savedToast ? '✓' : '💾'}
        </button>
      </div>

      <svg
        ref={svgRef}
        viewBox="0 0 1040 560"
        width="100%"
        height="100%"
        onPointerDown={(ev) => {
          if (ev.target === svgRef.current) {
            setPanning({ startX: ev.clientX, startY: ev.clientY, origX: pan.x, origY: pan.y });
          }
        }}
      >
        <defs>
          <marker id="mk-g" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 1 L10 5 L0 9 z" fill="var(--green)" /></marker>
          <marker id="mk-a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 1 L10 5 L0 9 z" fill="var(--amber)" /></marker>
          <marker id="mk-r" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M0 1 L10 5 L0 9 z" fill="var(--rose)" /></marker>
          <marker id="mk-m" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse"><path d="M0 1 L10 5 L0 9 z" fill="var(--text-muted)" /></marker>
        </defs>

        <g
          transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}
          style={{ transition: dragNode || panning ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        >
          {/* Read-only auto-routed Bezier edges */}
          {visibleEdges.map((e) => {
            const sDef = nodeMap.get(e.source);
            const tDef = nodeMap.get(e.target);
            const sPos = positions[e.source];
            const tPos = positions[e.target];
            if (!sDef || !tDef || !sPos || !tPos) return null;

            const sx = sPos.x + sDef.width;
            const sy = sPos.y + sDef.height / 2;
            const tx = tPos.x;
            const ty = tPos.y + tDef.height / 2;
            const dx = Math.max(36, Math.abs(tx - sx) * 0.45);
            const d = `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;

            const stroke = e.id === 'load-gw' ? 'var(--blue)' : edgeColor(e.status);
            const marker = e.status === 'critical' ? 'url(#mk-r)' : e.status === 'warning' ? 'url(#mk-a)' : e.status === 'mocked' ? 'url(#mk-m)' : 'url(#mk-g)';
            const isSel = selectedEdgeId === e.id;
            const thickness = Math.max(2.2, Math.min(5.6, 1.8 + Math.log10(e.tps + 1) * 1.25));
            const midX = (sx + tx) / 2;
            const midY = (sy + ty) / 2;

            // Compute live white packet dots along path proportional to TPS!
            const pCount = particleCountForTPS(e.tps);
            const speed = speedForTPS(e.tps);
            const pathEl = pathRefs.current[e.id];
            const pathLen = pathEl ? pathEl.getTotalLength() : 0;

            return (
              <g key={e.id} style={{ cursor: 'pointer' }} onClick={() => onSelectEdge(e)}>
                <path d={d} fill="none" stroke="transparent" strokeWidth={18} />
                <path
                  ref={(el) => { pathRefs.current[e.id] = el; }}
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={isSel ? thickness + 1.5 : thickness}
                  strokeDasharray={e.status === 'mocked' ? '5 4' : undefined}
                  markerEnd={marker}
                  opacity={isSel ? 1 : 0.88}
                  style={{ transition: 'stroke 320ms ease, stroke-width 300ms ease, opacity 220ms ease' }}
                />
                {/* Animated white packet particles proportional to TPS */}
                {pathEl && pathLen > 0 && Array.from({ length: pCount }).map((_, idx) => {
                  const prog = ((tickPhase * speed + idx / pCount) % 1 + 1) % 1;
                  const pt = pathEl.getPointAtLength(prog * pathLen);
                  return (
                    <circle
                      key={idx}
                      cx={pt.x}
                      cy={pt.y}
                      r={e.tps > 300 ? 3.0 : 2.5}
                      fill="var(--packet-fill)"
                      stroke="var(--packet-stroke)"
                      strokeWidth="0.6"
                    />
                  );
                })}
                {/* Connection avg latency pill badge */}
                <g transform={`translate(${midX - 46}, ${midY - 22})`}>
                  <rect width="92" height="30" rx="6" fill="var(--card)" stroke={stroke} strokeWidth={isSel ? 1.8 : 1.2} />
                  <text x="46" y="13" fill={e.status === 'critical' ? 'var(--rose-text)' : e.status === 'warning' ? 'var(--amber-text)' : 'var(--text-strong)'} fontSize="9.8" fontWeight="800" textAnchor="middle" className="mono">
                    avg {formatLat(e.avg_ms)}
                  </text>
                  <text x="46" y="24" fill="var(--text-muted)" fontSize="8.2" textAnchor="middle" className="mono">
                    {e.label}
                  </text>
                </g>
              </g>
            );
          })}

          {/* Draggable Component Nodes */}
          {DEFAULT_NODES.map((n) => {
            const pos = positions[n.id];
            if (!pos) return null;
            const st = nodeStatusColors(n.id);
            const sv = svcMap.get(n.id);
            const line1 = n.id === 'perf-app'
              ? `${Math.round(loadEdge?.tps ?? 0)} / ${Math.round(loadEdge?.target_tps ?? 0)} TPS`
              : sv
                ? `${sv.ready_replicas}/${sv.desired_replicas || sv.ready_replicas} pods · ${Math.round(sv.tps)} TPS`
                : n.id === 'redis-balance'
                  ? 'Hit 88% · 4.2k ops/s'
                  : n.id === 'postgres-ro'
                    ? 'Conns 42/100 · RO'
                    : 'Outbox async/mock';
            const line2 = n.id === 'perf-app'
              ? 'Built-in Load Engine'
              : sv
                ? n.id === 'postgres-core'
                  ? `Pool ${Math.round(sv.db_conns_pct)}/100 · Q ${sv.db_wait_queue}`
                  : `CPU ${Math.round(sv.cpu_pct)}%${sv.cpu_throttle_pct > 5 ? ` · Throt ${Math.round(sv.cpu_throttle_pct)}%` : ` · Err ${sv.error_rate_pct.toFixed(1)}%`}`
                : '';

            return (
              <g
                key={n.id}
                transform={`translate(${pos.x}, ${pos.y})`}
                style={{ cursor: 'move' }}
                onPointerDown={(ev) => {
                  ev.stopPropagation();
                  setDragNode({ id: n.id, startX: ev.clientX, startY: ev.clientY, origX: pos.x, origY: pos.y });
                }}
              >
                <rect width={n.width} height={n.height} rx="11" fill={st.bg} stroke={st.stroke} strokeWidth={dragNode?.id === n.id ? 2.4 : 1.7} style={{ transition: 'fill 300ms ease, stroke 300ms ease, stroke-width 150ms ease' }} />
                <text x="11" y="19" fill={st.text} fontSize="8.8" fontWeight="800">{n.role}</text>
                {/* 6-dot drag grip handle */}
                <g fill="var(--text-muted)">
                  <circle cx={n.width - 17} cy="12" r="1.2" /><circle cx={n.width - 12} cy="12" r="1.2" />
                  <circle cx={n.width - 17} cy="17" r="1.2" /><circle cx={n.width - 12} cy="17" r="1.2" />
                  <circle cx={n.width - 17} cy="22" r="1.2" /><circle cx={n.width - 12} cy="22" r="1.2" />
                </g>
                <text x="11" y="38" fill="var(--text-strong)" fontSize="12.5" fontWeight="800">{n.title}</text>
                <text x="11" y="54" fill="var(--text-sub)" fontSize="9.3" className="mono">{line1}</text>
                {line2 && <text x="11" y="69" fill={st.text} fontSize="9.1" fontWeight="700" className="mono">{line2}</text>}
              </g>
            );
          })}
        </g>
      </svg>

      <div style={{ position: 'absolute', bottom: 10, left: 12, right: 12, display: 'flex', justifyContent: 'space-between', pointerEvents: 'none' }}>
        <span style={{ fontSize: 10, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 6, padding: '4px 9px', color: 'var(--text-sub)' }}>
          ✥ Kéo thả từng component để sắp xếp · Scroll để Zoom · {savedToast ? 'Đã lưu tọa độ ✓' : 'Tự động lưu tọa độ vào TimescaleDB'}
        </span>
      </div>
    </div>
  );
};
