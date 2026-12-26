import React, { useState } from 'react';
import type { AnomalySnapshot, MetricSnapshot, ServiceHopMetric } from '../types';

export function formatLat(ms: number): string {
  if (!Number.isFinite(ms)) return '0ms';
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

export const ArcGauge: React.FC<{
  value: number;
  max: number;
  label: string;
  subLabel?: string;
  unit?: string;
  danger?: boolean;
  markerValue?: number;
  markerLabel?: string;
}> = ({ value, max, label, subLabel, unit = '', danger, markerValue, markerLabel }) => {
  const ratio = Math.max(0, Math.min(1, value / Math.max(1, max)));
  const r = 82;
  const cx = 125;
  const cy = 108;
  const arcLen = Math.PI * r;
  const dashOffset = arcLen * (1 - ratio);
  const stroke = danger ? 'var(--rose)' : ratio > 0.72 ? 'var(--amber)' : 'var(--green)';

  let mx = 0;
  let my = 0;
  if (markerValue !== undefined) {
    const mr = Math.max(0, Math.min(1, markerValue / Math.max(1, max)));
    const ma = Math.PI + mr * Math.PI;
    mx = cx + r * Math.cos(ma);
    my = cy + r * Math.sin(ma);
  }

  return (
    <svg viewBox="0 0 250 146" style={{ width: '100%', height: '100%', maxHeight: 196, display: 'block' }} preserveAspectRatio="xMidYMid meet">
      <path d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`} fill="none" stroke="var(--track)" strokeWidth="14" strokeLinecap="round" />
      <path
        className="svg-smooth-arc"
        d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
        fill="none"
        stroke={stroke}
        strokeWidth="14"
        strokeLinecap="round"
        strokeDasharray={arcLen}
        strokeDashoffset={dashOffset}
      />
      {markerValue !== undefined && (
        <circle cx={mx} cy={my} r="4.5" fill="var(--green)" stroke="var(--card)" strokeWidth="2" />
      )}
      <text x={cx} y={cy - 18} fill={danger ? 'var(--rose-text)' : 'var(--text-strong)'} fontSize="30" fontWeight="800" textAnchor="middle" className="mono">
        {value >= 1000 ? value.toLocaleString('en-US', { maximumFractionDigits: 0 }) : Math.round(value)}
        {unit}
      </text>
      <text x={cx} y={cy + 1} fill="var(--text-sub)" fontSize="11.5" textAnchor="middle">{label}</text>
      <text x={cx - r} y={cy + 25} fill="var(--text-muted)" fontSize="10.8" textAnchor="middle" className="mono">0</text>
      <text x={cx} y={cy + 25} fill={danger ? 'var(--amber-text)' : 'var(--green-text)'} fontSize="11" fontWeight="700" textAnchor="middle" className="mono">
        {markerLabel ?? subLabel ?? ''}
      </text>
      <text x={cx + r} y={cy + 25} fill="var(--text-muted)" fontSize="10.8" textAnchor="middle" className="mono">{Math.round(max)}</text>
    </svg>
  );
};

export const DonutStatus: React.FC<{ counts: Record<string, number> }> = ({ counts }) => {
  const ok = counts['2xx'] ?? 0;
  const s504 = counts['504'] ?? 0;
  const s500 = counts['500'] ?? 0;
  const to = (counts['timeout'] ?? 0) + (counts['4xx'] ?? 0) + (counts['5xx'] ?? 0);
  const rawTotal = ok + s504 + s500 + to;
  const total = Math.max(1, rawTotal);
  const circ = 2 * Math.PI * 44;
  const segs = [
    { key: '2xx OK', val: ok, color: 'var(--green)' },
    { key: '504', val: s504, color: 'var(--rose)' },
    { key: '500', val: s500, color: 'var(--amber)' },
    { key: 'Timeout', val: to, color: 'var(--violet)' },
  ];
  let offset = 0;

  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-around', gap: 16, flex: 1, minHeight: 0 }}>
      <svg viewBox="0 0 124 124" style={{ width: '46%', maxWidth: 148, height: 'auto', flexShrink: 0 }}>
        <circle cx="62" cy="62" r="44" fill="none" stroke="var(--track)" strokeWidth="16" />
        {rawTotal > 0 && segs.map((seg) => {
          const len = (seg.val / total) * circ;
          const el = (
            <circle
              key={seg.key}
              className="svg-smooth-donut"
              cx="62"
              cy="62"
              r="44"
              fill="none"
              stroke={seg.color}
              strokeWidth="16"
              strokeDasharray={`${Math.max(0, len).toFixed(2)} ${circ.toFixed(2)}`}
              strokeDashoffset={(-offset).toFixed(2)}
              transform="rotate(-90 62 62)"
            />
          );
          offset += len;
          return el;
        })}
        <text x="62" y="59" fill="var(--text-strong)" fontSize="16" fontWeight="800" textAnchor="middle" className="mono">
          {rawTotal >= 1000 ? `${(rawTotal / 1000).toFixed(1)}k` : rawTotal}
        </text>
        <text x="62" y="74" fill="var(--text-muted)" fontSize="10.5" textAnchor="middle">reqs</text>
      </svg>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 9, flex: 1, fontSize: 12.5 }} className="mono">
        {segs.map((s) => (
          <div key={s.key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 7, color: 'var(--text-sub)' }}>
              <span style={{ width: 9, height: 9, borderRadius: 2.5, background: s.color }} />
              {s.key}
            </span>
            <strong style={{ color: 'var(--text-strong)' }}>
              {s.key === '2xx OK' ? `${rawTotal === 0 ? '0.0' : ((s.val / total) * 100).toFixed(1)}%` : s.val.toLocaleString()}
            </strong>
          </div>
        ))}
      </div>
    </div>
  );
};

export const HistogramBar: React.FC<{ buckets: number[] }> = ({ buckets }) => {
  const labels = ['<100m', '100-300', '300-500', '0.5-1s', '1-2s', '2-5s', '>5s'];
  const colors = ['var(--green)', 'var(--blue)', 'var(--cyan)', '#eab308', 'var(--amber)', 'var(--rose)', '#e11d48'];
  const data = buckets.length === 7 ? buckets : [0, 0, 0, 0, 0, 0, 0];
  const rawTotal = data.reduce((a, b) => a + b, 0);
  const total = Math.max(1, rawTotal);
  const maxPct = Math.max(20, ...data.map((d) => (d * 100) / total));

  return (
    <svg viewBox="0 0 410 156" style={{ width: '100%', height: '100%', maxHeight: 196, display: 'block' }} preserveAspectRatio="xMidYMid meet">
      {[0.25, 0.5, 0.75].map((t) => (
        <line key={t} x1="14" y1={124 - t * 94} x2="396" y2={124 - t * 94} stroke="var(--border)" strokeDasharray="3 4" />
      ))}
      <line x1="14" y1="124" x2="396" y2="124" stroke="var(--border-strong)" strokeWidth="1" />
      {data.map((val, i) => {
        const pct = rawTotal === 0 ? 0 : (val * 100) / total;
        const h = rawTotal === 0 ? 2 : Math.max(4, (pct / maxPct) * 94);
        const x = 20 + i * 54;
        return (
          <g key={labels[i]}>
            <rect className="svg-smooth-bar" x={x} y={124 - h} width="40" height={h} rx="5" fill={rawTotal === 0 ? 'var(--track)' : colors[i]} opacity="0.92" />
            <text className="svg-smooth-text mono" x={x + 20} y={116 - h} fill="var(--text-sub)" fontSize="11" fontWeight="700" textAnchor="middle">{Math.round(pct)}%</text>
            <text x={x + 20} y={142} fill={i >= 5 && pct > 0 ? 'var(--rose-text)' : 'var(--text-muted)'} fontSize="10.2" textAnchor="middle" className="mono">{labels[i]}</text>
          </g>
        );
      })}
    </svg>
  );
};

export const TimeSeriesChart: React.FC<{
  metrics: MetricSnapshot[];
  stopP95MS: number;
  anomalies: AnomalySnapshot[];
}> = ({ metrics, stopP95MS }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const data = metrics.slice(-45);
  if (data.length < 2) {
    return <div style={{ color: 'var(--text-muted)', fontSize: 13.5, padding: 24, textAlign: 'center', flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>No active run — start a scenario in Builder</div>;
  }
  const w = 920;
  const h = 260;
  const padL = 56;
  const padR = 54;
  const padT = 22;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const maxLat = Math.max(stopP95MS * 1.35, ...data.map((d) => d.all.p99_ms), 1000);
  const maxTPS = Math.max(1000, ...data.map((d) => Math.max(d.all.target_tps, d.all.achieved_tps) * 1.15));

  const xOf = (i: number) => padL + (i / Math.max(1, data.length - 1)) * plotW;
  const yLat = (v: number) => padT + plotH - (Math.min(maxLat, v) / maxLat) * plotH;
  const yTps = (v: number) => padT + plotH - (Math.min(maxTPS, v) / maxTPS) * plotH;
  const poly = (fn: (d: MetricSnapshot) => number) => data.map((d, i) => `${xOf(i).toFixed(1)},${fn(d).toFixed(1)}`).join(' ');

  const stopY = yLat(stopP95MS);
  const tpsPoints = poly((d) => yTps(d.all.achieved_tps));
  const areaPoints = `${padL},${padT + plotH} ${tpsPoints} ${xOf(data.length - 1)},${padT + plotH}`;

  const onMove = (ev: React.MouseEvent<SVGSVGElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    const relX = ((ev.clientX - rect.left) / rect.width) * w;
    if (relX < padL || relX > w - padR) {
      setHoverIdx(null);
      return;
    }
    const idx = Math.round(((relX - padL) / plotW) * (data.length - 1));
    setHoverIdx(Math.max(0, Math.min(data.length - 1, idx)));
  };

  const hovered = hoverIdx !== null ? data[hoverIdx] : null;
  const hx = hoverIdx !== null ? xOf(hoverIdx) : 0;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      style={{ width: '100%', height: '100%', display: 'block', cursor: 'crosshair' }}
      preserveAspectRatio="none"
      onMouseMove={onMove}
      onMouseLeave={() => setHoverIdx(null)}
    >
      <defs>
        <linearGradient id="tsTpsArea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--blue)" stopOpacity="0.25" />
          <stop offset="100%" stopColor="var(--blue)" stopOpacity="0.01" />
        </linearGradient>
      </defs>
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const y = padT + plotH * t;
        return (
          <g key={t}>
            <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="var(--border)" strokeWidth="1" />
            <text x={padL - 8} y={y + 4} fill="var(--text-muted)" fontSize="11" textAnchor="end" className="mono">{formatLat(maxLat * (1 - t))}</text>
            <text x={w - padR + 8} y={y + 4} fill="var(--blue-text)" fontSize="11" className="mono">{Math.round(maxTPS * (1 - t))}</text>
          </g>
        );
      })}
      {data.map((d, i) =>
        d.all.p95_ms >= stopP95MS ? (
          <rect
            key={d.ts + i}
            x={xOf(i) - plotW / data.length / 2}
            y={padT}
            width={Math.max(5, plotW / data.length)}
            height={plotH}
            fill="rgba(244,63,94,0.16)"
          />
        ) : null
      )}
      <line x1={padL} y1={stopY} x2={w - padR} y2={stopY} stroke="var(--rose)" strokeDasharray="6 4" strokeWidth="1.4" opacity="0.88" />
      <text x={padL + 8} y={stopY - 7} fill="var(--rose-text)" fontSize="10.8" fontWeight="700">Stop &gt; {formatLat(stopP95MS)}</text>

      <polygon points={areaPoints} fill="url(#tsTpsArea)" />
      <polyline points={poly((d) => yTps(d.all.target_tps))} fill="none" stroke="var(--text-muted)" strokeDasharray="4 4" strokeWidth="1.4" opacity="0.7" />
      <polyline points={tpsPoints} fill="none" stroke="var(--blue)" strokeWidth="2.4" strokeLinejoin="round" />
      <polyline points={poly((d) => yLat(d.all.p50_ms))} fill="none" stroke="var(--cyan)" strokeWidth="1.6" strokeLinejoin="round" />
      <polyline points={poly((d) => yLat(d.all.p90_ms))} fill="none" stroke="#60a5fa" strokeWidth="1.8" strokeLinejoin="round" />
      <polyline points={poly((d) => yLat(d.all.p95_ms))} fill="none" stroke="var(--amber)" strokeWidth="2.6" strokeLinejoin="round" />
      <polyline points={poly((d) => yLat(d.all.p99_ms))} fill="none" stroke="var(--rose)" strokeWidth="2.2" strokeLinejoin="round" />

      {data.map((d, i) => {
        const stride = Math.max(1, Math.floor(data.length / 5));
        if (i !== 0 && i !== data.length - 1 && i % stride !== 0) return null;
        return (
          <text key={i} x={xOf(i)} y={h - 7} fill="var(--text-muted)" fontSize="11" textAnchor="middle" className="mono">
            {String(Math.floor(d.elapsed_sec / 60)).padStart(2, '0')}:{String(d.elapsed_sec % 60).padStart(2, '0')}
          </text>
        );
      })}

      {hovered && hoverIdx !== null && (
        <g style={{ pointerEvents: 'none' }}>
          <line x1={hx} y1={padT} x2={hx} y2={padT + plotH} stroke="var(--crosshair)" strokeWidth="1.2" strokeDasharray="3 3" />
          <circle cx={hx} cy={yTps(hovered.all.achieved_tps)} r="4.2" fill="var(--blue)" stroke="var(--card)" strokeWidth="1.6" />
          <circle cx={hx} cy={yLat(hovered.all.p95_ms)} r="4.6" fill="var(--amber)" stroke="var(--card)" strokeWidth="1.6" />
          <circle cx={hx} cy={yLat(hovered.all.p99_ms)} r="4.2" fill="var(--rose)" stroke="var(--card)" strokeWidth="1.6" />
          <g transform={`translate(${hx > w * 0.68 ? hx - 216 : hx + 12}, ${padT + 8})`}>
            <rect width="204" height="90" rx="8" fill="var(--card)" stroke="var(--border-strong)" strokeWidth="1.2" />
            <text x="11" y="19" fill="var(--text-strong)" fontSize="11" fontWeight="700" className="mono">
              {String(Math.floor(hovered.elapsed_sec / 60)).padStart(2, '0')}:{String(hovered.elapsed_sec % 60).padStart(2, '0')} · {Math.round(hovered.all.achieved_tps)}/{Math.round(hovered.all.target_tps)} TPS
            </text>
            <text x="11" y="38" fill="var(--cyan-text)" fontSize="10.8" className="mono">p50: {formatLat(hovered.all.p50_ms)}   p90: {formatLat(hovered.all.p90_ms)}</text>
            <text x="11" y="56" fill="var(--amber-text)" fontSize="10.8" fontWeight="700" className="mono">p95: {formatLat(hovered.all.p95_ms)}   p99: {formatLat(hovered.all.p99_ms)}</text>
            <text x="11" y="75" fill={hovered.all.error_rate_pct > 2 ? 'var(--rose-text)' : 'var(--green-text)'} fontSize="10.8" fontWeight="700" className="mono">
              Err: {hovered.all.error_rate_pct.toFixed(2)}% · Drop: {Math.round(hovered.all.dropped_tps)}
            </text>
          </g>
        </g>
      )}
    </svg>
  );
};

export const GroupedResourceBar: React.FC<{ services: ServiceHopMetric[] }> = ({ services }) => {
  const shown = services.filter((s) => ['api-gateway', 'inquiry-svc', 'history-svc', 'transfer-svc', 'postgres-core'].includes(s.service)).slice(0, 5);
  const w = 500;
  const step = (w - 64) / Math.max(1, shown.length);

  return (
    <svg viewBox={`0 0 ${w} 256`} style={{ width: '100%', height: '100%', display: 'block' }} preserveAspectRatio="xMidYMid meet">
      {[0, 25, 50, 75, 100].map((v) => {
        const y = 216 - v * 1.84;
        return (
          <g key={v}>
            <line x1="42" y1={y} x2={w - 14} y2={y} stroke="var(--border)" strokeWidth="1" />
            <text x="36" y={y + 4} fill="var(--text-muted)" fontSize="10.8" textAnchor="end" className="mono">{v}%</text>
          </g>
        );
      })}
      <line x1="42" y1={216 - 85 * 1.84} x2={w - 14} y2={216 - 85 * 1.84} stroke="var(--rose)" strokeDasharray="4 3" strokeWidth="1.2" opacity="0.78" />
      <text x="48" y={216 - 85 * 1.84 - 6} fill="var(--rose-text)" fontSize="10.2" fontWeight="700">85% Alert</text>
      {shown.map((sv, idx) => {
        const cx = 48 + idx * step + step / 2;
        const extra = sv.service === 'postgres-core' ? sv.db_conns_pct : sv.cpu_throttle_pct;
        const hCPU = Math.max(4, sv.cpu_pct * 1.84);
        const hRAM = Math.max(4, sv.mem_pct * 1.84);
        const hExt = Math.max(4, extra * 1.84);
        const hot = sv.cpu_pct >= 85 || extra >= 85;
        return (
          <g key={sv.service}>
            <rect className="svg-smooth-bar" x={cx - 27} y={216 - hCPU} width="17" height={hCPU} rx="3.5" fill={sv.cpu_pct >= 85 ? 'var(--rose)' : 'var(--amber)'} />
            <rect className="svg-smooth-bar" x={cx - 8} y={216 - hRAM} width="17" height={hRAM} rx="3.5" fill="var(--blue)" />
            <rect className="svg-smooth-bar" x={cx + 11} y={216 - hExt} width="17" height={hExt} rx="3.5" fill={extra >= 85 ? '#e11d48' : 'var(--cyan)'} />
            <text x={cx} y="238" fill={hot ? 'var(--rose-text)' : 'var(--text-sub)'} fontSize="11.5" fontWeight={hot ? '700' : '600'} textAnchor="middle">
              {sv.service.replace('-svc', '').replace('-core', '')}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

export const Sparkline: React.FC<{ values: number[]; color: string }> = ({ values, color }) => {
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const span = Math.max(1, max - min);
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * 86 + 2},${22 - ((v - min) / span) * 18}`).join(' ');
  return (
    <svg width="90" height="24" style={{ display: 'block' }}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};

export const WaterfallMini: React.FC<{ edges: { label: string; ms: number; color: string }[] }> = ({ edges }) => {
  const maxMS = Math.max(100, ...edges.map((e) => e.ms));
  let offset = 0;
  return (
    <svg viewBox="0 0 420 124" style={{ width: '100%', height: '100%', display: 'block' }} preserveAspectRatio="xMidYMid meet">
      {edges.map((e, i) => {
        const w = Math.max(8, (e.ms / maxMS) * 190);
        const x = 112 + Math.min(68, offset * 0.22);
        offset += e.ms * 0.2;
        return (
          <g key={e.label} fontSize="11.2" className="mono">
            <text x="2" y={21 + i * 25} fill="var(--text-sub)">{e.label}</text>
            <rect className="svg-smooth-bar" x={x} y={9 + i * 25} width={w} height="15" rx="4" fill={e.color} />
            <text className="svg-smooth-text" x={x + w + 8} y={21 + i * 25} fill="var(--text-strong)" fontWeight="700">{formatLat(e.ms)}</text>
          </g>
        );
      })}
    </svg>
  );
};
