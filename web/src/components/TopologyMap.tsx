import React, { useEffect, useRef, useState } from 'react';
import type { EdgeHopMetric, ServiceHopMetric } from '../types';
import { formatLat } from './Charts';

export interface NodeDef {
  id: string;
  badge: string;
  title: string;
  width: number;
  height: number;
  defaultX: number;
  defaultY: number;
}

// Spacious 5-column layout (120px+ gaps between every connected node so badges never overlap)
export const DEFAULT_NODES: NodeDef[] = [
  { id: 'perf-app', badge: 'LOAD', title: 'perf-app', width: 164, height: 94, defaultX: 34, defaultY: 252 },
  { id: 'api-gateway', badge: 'GATEWAY', title: 'api-gateway', width: 164, height: 94, defaultX: 320, defaultY: 252 },
  { id: 'inquiry-svc', badge: 'READ', title: 'inquiry-svc', width: 174, height: 92, defaultX: 620, defaultY: 50 },
  { id: 'history-svc', badge: 'READ', title: 'history-svc', width: 174, height: 92, defaultX: 620, defaultY: 253 },
  { id: 'transfer-svc', badge: 'WRITE', title: 'transfer-svc', width: 174, height: 92, defaultX: 620, defaultY: 422 },
  { id: 'account-svc', badge: 'SERVICE', title: 'account-svc', width: 164, height: 90, defaultX: 912, defaultY: 388 },
  { id: 'kafka-events', badge: 'ASYNC', title: 'kafka-events', width: 164, height: 68, defaultX: 912, defaultY: 522 },
  { id: 'redis-balance', badge: 'CACHE', title: 'redis-balance', width: 166, height: 82, defaultX: 1196, defaultY: 46 },
  { id: 'postgres-ro', badge: 'DB RO', title: 'postgres-ro', width: 166, height: 86, defaultX: 1196, defaultY: 218 },
  { id: 'postgres-core', badge: 'DB PRIMARY', title: 'postgres-core', width: 166, height: 90, defaultX: 1196, defaultY: 388 },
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
  return Math.max(1, Math.min(7, Math.round(Math.log10(tps + 1) * 2.2)));
}

function speedForTPS(tps: number): number {
  if (tps <= 0) return 0;
  return Math.max(0.16, Math.min(1.3, 0.12 + Math.log10(tps + 1) * 0.3));
}

function cubicPoint(t: number, p0: number, p1: number, p2: number, p3: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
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
  edges, services, flowFilter, selectedEdgeId, onSelectEdge, savedPositions, initialZoom = 1, onSaveLayout, running,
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

  // Animate packet dots ONLY while load test is actively running!
  useEffect(() => {
    if (!running) return;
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
  }, [running]);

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
      setTimeout(() => setSavedToast(false), 1400);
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

  const nodeColors = (id: string): { bg: string; stroke: string; text: string } => {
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
        minHeight: 0,
        background: 'var(--canvas)',
        backgroundImage: 'radial-gradient(var(--canvas-dot) 1px, transparent 1px)',
        backgroundSize: '24px 24px',
        border: '1px solid var(--border-strong)',
        borderRadius: 12,
        overflow: 'hidden',
        cursor: dragNode || panning ? 'grabbing' : 'grab',
        userSelect: 'none',
      }}
      onWheel={handleWheel}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
    >
      {/* Clean top HUD */}
      <div style={{ position: 'absolute', top: 12, left: 14, right: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', pointerEvents: 'none', zIndex: 5 }}>
        <div style={{ display: 'flex', gap: 14, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 8, padding: '6px 13px', fontSize: 11.5, color: 'var(--text-sub)', alignItems: 'center' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 12, height: 2.5, background: 'var(--green)', borderRadius: 2 }} />&lt;100ms</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 12, height: 2.5, background: 'var(--amber)', borderRadius: 2 }} />150ms–1s</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 12, height: 2.5, background: 'var(--rose)', borderRadius: 2 }} />&gt;1s</span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: running ? '#fff' : 'var(--text-muted)', border: '1.5px solid #334155' }} />
            {running ? 'Live Packets (TPS)' : 'Idle — No Traffic'}
          </span>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {savedToast && (
            <span className="pill pill-green" style={{ fontSize: 10.8 }}>Layout Saved</span>
          )}
          <span className="pill pill-amber" style={{ fontSize: 10.8 }}>Edges Locked · Drag Nodes</span>
        </div>
      </div>

      {/* Floating Zoom / Layout Toolbar */}
      <div style={{ position: 'absolute', bottom: 14, right: 14, zIndex: 6, background: 'var(--card)', border: '1px solid var(--border-strong)', borderRadius: 10, padding: 4, display: 'flex', alignItems: 'center', gap: 4, boxShadow: '0 6px 18px rgba(0,0,0,0.22)' }}>
        <button className="btn" style={{ padding: '5px 10px' }} onClick={() => setZoom((z) => Math.max(0.55, Number((z - 0.15).toFixed(2))))} title="Zoom Out">−</button>
        <span className="mono" style={{ fontSize: 11.5, minWidth: 44, textAlign: 'center', color: 'var(--cyan-text)', fontWeight: 700 }}>{Math.round(zoom * 100)}%</span>
        <button className="btn" style={{ padding: '5px 10px' }} onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))} title="Zoom In">+</button>
        <button className="btn" style={{ padding: '5px 10px', fontSize: 11.5 }} onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }} title="Fit">Fit</button>
        <button className="btn" style={{ padding: '5px 10px', fontSize: 11.5 }} onClick={resetLayout} title="Reset Layout">Reset</button>
      </div>

      <svg
        ref={svgRef}
        viewBox="0 0 1394 615"
        width="100%"
        height="100%"
        preserveAspectRatio="xMidYMid meet"
        onPointerDown={(ev) => {
          if (ev.target === svgRef.current) {
            setPanning({ startX: ev.clientX, startY: ev.clientY, origX: pan.x, origY: pan.y });
          }
        }}
      >
        <defs>
          {/* Delicate open chevron arrowheads (clean, never chunky) */}
          {[
            { id: 'ch-b', color: 'var(--blue)' },
            { id: 'ch-g', color: 'var(--green)' },
            { id: 'ch-a', color: 'var(--amber)' },
            { id: 'ch-r', color: 'var(--rose)' },
            { id: 'ch-m', color: 'var(--text-muted)' },
          ].map((m) => (
            <marker key={m.id} id={m.id} viewBox="0 0 10 10" refX="7.5" refY="5" markerWidth="8" markerHeight="8" orient="auto">
              <path d="M 2 1.8 L 7.8 5 L 2 8.2" fill="none" stroke={m.color} strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
            </marker>
          ))}
        </defs>

        <g
          transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}
          style={{ transition: dragNode || panning ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        >
          {/* Read-only auto-routed smooth Bezier edges */}
          {visibleEdges.map((e) => {
            const sDef = nodeMap.get(e.source);
            const tDef = nodeMap.get(e.target);
            const sPos = positions[e.source];
            const tPos = positions[e.target];
            if (!sDef || !tDef || !sPos || !tPos) return null;

            // Slight vertical port spread when multiple edges leave or enter the same card
            let syOff = 0;
            let tyOff = 0;
            if (e.id === 'inq-redis') syOff = -12;
            if (e.id === 'inq-pgro') { syOff = 14; tyOff = -12; }
            if (e.id === 'his-pgro') tyOff = 14;
            if (e.id === 'trf-acct') syOff = -12;
            if (e.id === 'trf-kafka') syOff = 20;

            const sx = sPos.x + sDef.width + 2;
            const sy = sPos.y + sDef.height / 2 + syOff;
            const tx = tPos.x - 5;
            const ty = tPos.y + tDef.height / 2 + tyOff;
            const dx = Math.max(48, Math.abs(tx - sx) * 0.44);
            const c1x = sx + dx;
            const c1y = sy;
            const c2x = tx - dx;
            const c2y = ty;
            const d = `M ${sx} ${sy} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${tx} ${ty}`;

            const stroke = e.id === 'load-gw' ? 'var(--blue)' : edgeColor(e.status);
            const marker = e.id === 'load-gw'
              ? 'url(#ch-b)'
              : e.status === 'critical'
                ? 'url(#ch-r)'
                : e.status === 'warning'
                  ? 'url(#ch-a)'
                  : e.status === 'mocked'
                    ? 'url(#ch-m)'
                    : 'url(#ch-g)';

            const isSel = selectedEdgeId === e.id;
            const baseW = running ? Math.max(1.6, Math.min(3.2, 1.3 + Math.log10(e.tps + 1) * 0.65)) : 1.6;
            const lineOpacity = isSel ? 1 : running ? 0.86 : 0.52;

            // Exact midpoint on cubic Bezier curve
            const midX = cubicPoint(0.5, sx, c1x, c2x, tx);
            const midY = cubicPoint(0.5, sy, c1y, c2y, ty);

            const pCount = running ? particleCountForTPS(e.tps) : 0;
            const speed = running ? speedForTPS(e.tps) : 0;
            const pathEl = pathRefs.current[e.id];
            const pathLen = pathEl ? pathEl.getTotalLength() : 0;

            return (
              <g key={e.id} style={{ cursor: 'pointer' }} onClick={() => onSelectEdge(e)}>
                <path d={d} fill="none" stroke="transparent" strokeWidth={20} />
                {/* Subtle soft glow halo only while running or selected */}
                {(running || isSel) && (
                  <path d={d} fill="none" stroke={stroke} strokeWidth={baseW + 5} opacity={isSel ? 0.16 : 0.08} strokeLinecap="round" />
                )}
                <path
                  ref={(el) => { pathRefs.current[e.id] = el; }}
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={isSel ? baseW + 0.9 : baseW}
                  strokeDasharray={e.status === 'mocked' ? '5 5' : undefined}
                  markerEnd={marker}
                  opacity={lineOpacity}
                  strokeLinecap="round"
                  style={{ transition: 'stroke 260ms ease, opacity 240ms ease' }}
                />
                {/* Subtle source port dot */}
                <circle cx={sx - 2} cy={sy} r="2.6" fill={stroke} opacity={lineOpacity} />

                {/* White packet dots ONLY while running === true */}
                {running && pathEl && pathLen > 0 && Array.from({ length: pCount }).map((_, idx) => {
                  const prog = ((tickPhase * speed + idx / pCount) % 1 + 1) % 1;
                  const pt = pathEl.getPointAtLength(prog * pathLen);
                  return (
                    <circle
                      key={idx}
                      cx={pt.x}
                      cy={pt.y}
                      r={e.tps > 300 ? 3.0 : 2.4}
                      fill="var(--packet-fill)"
                      stroke="var(--packet-stroke)"
                      strokeWidth="0.6"
                    />
                  );
                })}

                {/* Compact crisp latency badge centered cleanly on the curve */}
                <g transform={`translate(${midX - 48}, ${midY - 19})`}>
                  <rect
                    width="96"
                    height="36"
                    rx="8"
                    fill="var(--card)"
                    stroke={isSel ? stroke : 'var(--border-strong)'}
                    strokeWidth={isSel ? 1.6 : 1}
                    opacity={running || isSel ? 0.96 : 0.84}
                  />
                  <text
                    x="48"
                    y="15"
                    fill={e.avg_ms === 0 ? 'var(--text-muted)' : e.status === 'critical' ? 'var(--rose-text)' : e.status === 'warning' ? 'var(--amber-text)' : 'var(--text-strong)'}
                    fontSize="11.2"
                    fontWeight="700"
                    textAnchor="middle"
                    className="mono"
                  >
                    {e.avg_ms > 0 ? formatLat(e.avg_ms) : '—'}
                  </text>
                  <text x="48" y="29" fill="var(--text-muted)" fontSize="9.5" textAnchor="middle" className="mono">
                    {running ? `${Math.round(e.tps)}/s` : e.label === 'idle' ? 'idle' : e.label}
                  </text>
                </g>
              </g>
            );
          })}

          {/* Draggable Nodes */}
          {DEFAULT_NODES.map((n) => {
            const pos = positions[n.id];
            if (!pos) return null;
            const st = nodeColors(n.id);
            const sv = svcMap.get(n.id);
            const line1 = n.id === 'perf-app'
              ? running ? `${Math.round(loadEdge?.tps ?? 0)} / ${Math.round(loadEdge?.target_tps ?? 0)} TPS` : 'Idle · 0 TPS'
              : sv
                ? `${sv.ready_replicas}/${sv.desired_replicas || sv.ready_replicas} pods · ${running ? Math.round(sv.tps) : 0}/s`
                : n.id === 'redis-balance'
                  ? running ? 'Hit 88%' : 'Idle · 0/s'
                  : n.id === 'postgres-ro'
                    ? running ? 'RO Replica' : 'Idle · 0/s'
                    : 'Async';
            const line2 = n.id === 'perf-app'
              ? 'Load Engine'
              : sv
                ? n.id === 'postgres-core'
                  ? `Pool ${Math.round(sv.db_conns_pct)}% · Q ${sv.db_wait_queue}`
                  : `CPU ${Math.round(sv.cpu_pct)}% · Err ${sv.error_rate_pct.toFixed(1)}%`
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
                <rect
                  width={n.width}
                  height={n.height}
                  rx="12"
                  fill={st.bg}
                  stroke={st.stroke}
                  strokeWidth={dragNode?.id === n.id ? 2.2 : 1.4}
                  style={{ transition: 'fill 260ms ease, stroke 260ms ease' }}
                />
                <text x="13" y="21" fill={st.text} fontSize="10" fontWeight="800" letterSpacing="0.5">{n.badge}</text>
                {/* Drag grip */}
                <g fill="var(--text-muted)" opacity="0.75">
                  <circle cx={n.width - 18} cy="13" r="1.25" /><circle cx={n.width - 13} cy="13" r="1.25" />
                  <circle cx={n.width - 18} cy="18" r="1.25" /><circle cx={n.width - 13} cy="18" r="1.25" />
                  <circle cx={n.width - 18} cy="23" r="1.25" /><circle cx={n.width - 13} cy="23" r="1.25" />
                </g>
                <text x="13" y="43" fill="var(--text-strong)" fontSize="14.5" fontWeight="800">{n.title}</text>
                <text x="13" y="61" fill="var(--text-sub)" fontSize="11.2" className="mono">{line1}</text>
                {line2 && <text x="13" y="78" fill={st.text} fontSize="11" fontWeight="700" className="mono">{line2}</text>}
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
};
