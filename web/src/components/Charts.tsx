import React from 'react';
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
  const cx = 115;
  const cy = 102;
  const endAngle = Math.PI + ratio * Math.PI;
  const x2 = cx + r * Math.cos(endAngle);
  const y2 = cy + r * Math.sin(endAngle);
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
    <svg viewBox="0 0 230 132" width="100%" height="130">
      <path d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`} fill="none" stroke="var(--track)" strokeWidth="14" strokeLinecap="round" />
      {ratio > 0.01 && (
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`}
          fill="none"
          stroke={stroke}
          strokeWidth="14"
          strokeLinecap="round"
        />
      )}
      {markerValue !== undefined && (
        <circle cx={mx} cy={my} r="4" fill="var(--green)" stroke="var(--card)" strokeWidth="2" />
      )}
      <text x={cx} y={cy - 18} fill={danger ? 'var(--rose-text)' : 'var(--text-strong)'} fontSize="26" fontWeight="800" textAnchor="middle" className="mono">
        {value >= 1000 ? value.toLocaleString('en-US', { maximumFractionDigits: 0 }) : Math.round(value)}
        {unit}
      </text>
      <text x={cx} y={cy - 2} fill="var(--text-sub)" fontSize="10" textAnchor="middle">{label}</text>
      <text x={cx - r} y={cy + 20} fill="var(--text-muted)" fontSize="9.2" textAnchor="middle" className="mono">0</text>
      <text x={cx} y={cy + 20} fill={danger ? 'var(--amber-text)' : 'var(--green-text)'} fontSize="9.3" fontWeight="700" textAnchor="middle" className="mono">
        {markerLabel ?? subLabel ?? ''}
      </text>
      <text x={cx + r} y={cy + 20} fill="var(--text-muted)" fontSize="9.2" textAnchor="middle" className="mono">{Math.round(max)}</text>
    </svg>
  );
};

export const DonutStatus: React.FC<{ counts: Record<string, number> }> = ({ counts }) => {
  const ok = counts['2xx'] ?? 0;
  const s504 = counts['504'] ?? 0;
  const s500 = counts['500'] ?? 0;
  const to = (counts['timeout'] ?? 0) + (counts['4xx'] ?? 0) + (counts['5xx'] ?? 0);
  const total = Math.max(1, ok + s504 + s500 + to);
  const circ = 2 * Math.PI * 42;
  const segs = [
    { key: '2xx OK', val: ok, color: 'var(--green)' },
    { key: 'HTTP 504', val: s504, color: 'var(--rose)' },
    { key: 'HTTP 500', val: s500, color: 'var(--amber)' },
    { key: 'Timeout/Other', val: to, color: 'var(--violet)' },
  ];
  let offset = 0;

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 4 }}>
      <svg viewBox="0 0 118 118" width="112" height="112" style={{ flexShrink: 0 }}>
        <circle cx="59" cy="59" r="42" fill="none" stroke="var(--track)" strokeWidth="15" />
        {segs.map((seg) => {
          const len = (seg.val / total) * circ;
          const el = len > 0.3 ? (
            <circle
              key={seg.key}
              cx="59"
              cy="59"
              r="42"
              fill="none"
              stroke={seg.color}
              strokeWidth="15"
              strokeDasharray={`${len.toFixed(2)} ${circ.toFixed(2)}`}
              strokeDashoffset={(-offset).toFixed(2)}
              transform="rotate(-90 59 59)"
            />
          ) : null;
          offset += len;
          return el;
        })}
        <text x="59" y="57" fill="var(--text-strong)" fontSize="13.5" fontWeight="800" textAnchor="middle" className="mono">
          {total >= 1000 ? `${(total / 1000).toFixed(1)}k` : total}
        </text>
        <text x="59" y="70" fill="var(--text-muted)" fontSize="8.8" textAnchor="middle">reqs</text>
      </svg>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 1, fontSize: 10.8 }} className="mono">
        {segs.map((s) => (
          <div key={s.key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-sub)' }}>
              <span style={{ width: 8, height: 8, borderRadius: 2, background: s.color }} />
              {s.key}
            </span>
            <strong style={{ color: 'var(--text-strong)' }}>
              {s.key === '2xx OK' ? `${((s.val / total) * 100).toFixed(1)}%` : s.val.toLocaleString()}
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
  const data = buckets.length === 7 ? buckets : [54, 22, 9, 5, 4, 4, 2];
  const total = Math.max(1, data.reduce((a, b) => a + b, 0));
  const maxPct = Math.max(20, ...data.map((d) => (d * 100) / total));

  return (
    <svg viewBox="0 0 360 132" width="100%" height="128">
      <line x1="20" y1="108" x2="348" y2="108" stroke="var(--border-strong)" strokeWidth="1" />
      {data.map((val, i) => {
        const pct = (val * 100) / total;
        const h = Math.max(3, (pct / maxPct) * 84);
        const x = 24 + i * 46;
        return (
          <g key={labels[i]}>
            <rect x={x} y={108 - h} width="34" height={h} rx="4" fill={colors[i]} opacity="0.9" />
            <text x={x + 17} y={102 - h} fill="var(--text-sub)" fontSize="9.2" textAnchor="middle" className="mono">{Math.round(pct)}%</text>
            <text x={x + 17} y={122} fill={i >= 5 ? 'var(--rose-text)' : 'var(--text-muted)'} fontSize="8.8" textAnchor="middle" className="mono">{labels[i]}</text>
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
  const data = metrics.slice(-40);
  if (data.length < 2) {
    return <div style={{ color: 'var(--text-muted)', fontSize: 12, padding: 24, textAlign: 'center' }}>Chưa có đủ dữ liệu time-series...</div>;
  }
  const w = 800;
  const h = 210;
  const padL = 44;
  const padR = 44;
  const padT = 18;
  const padB = 22;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const maxLat = Math.max(stopP95MS * 1.4, ...data.map((d) => d.all.p99_ms), 1000);
  const maxTPS = Math.max(1000, ...data.map((d) => Math.max(d.all.target_tps, d.all.achieved_tps) * 1.15));

  const xOf = (i: number) => padL + (i / Math.max(1, data.length - 1)) * plotW;
  const yLat = (v: number) => padT + plotH - (Math.min(maxLat, v) / maxLat) * plotH;
  const yTps = (v: number) => padT + plotH - (Math.min(maxTPS, v) / maxTPS) * plotH;
  const poly = (fn: (d: MetricSnapshot) => number) => data.map((d, i) => `${xOf(i).toFixed(1)},${fn(d).toFixed(1)}`).join(' ');

  const stopY = yLat(stopP95MS);
  const tpsPoints = poly((d) => yTps(d.all.achieved_tps));
  const areaPoints = `${padL},${padT + plotH} ${tpsPoints} ${xOf(data.length - 1)},${padT + plotH}`;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="212">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const y = padT + plotH * t;
        return (
          <g key={t}>
            <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="var(--border)" strokeWidth="1" />
            <text x={padL - 6} y={y + 3} fill="var(--text-muted)" fontSize="9.2" textAnchor="end" className="mono">{formatLat(maxLat * (1 - t))}</text>
            <text x={w - padR + 6} y={y + 3} fill="var(--blue-text)" fontSize="9.2" className="mono">{Math.round(maxTPS * (1 - t))}</text>
          </g>
        );
      })}
      {/* Highlight any spike seconds exceeding stop guardrail */}
      {data.map((d, i) =>
        d.all.p95_ms >= stopP95MS ? (
          <rect
            key={d.ts + i}
            x={xOf(i) - plotW / data.length / 2}
            y={padT}
            width={Math.max(4, plotW / data.length)}
            height={plotH}
            fill="rgba(244,63,94,0.16)"
          />
        ) : null
      )}
      <line x1={padL} y1={stopY} x2={w - padR} y2={stopY} stroke="var(--rose)" strokeDasharray="6 4" strokeWidth="1.2" opacity="0.85" />
      <text x={padL + 6} y={stopY - 5} fill="var(--rose-text)" fontSize="8.8" fontWeight="700">Stop: p95 &gt; {formatLat(stopP95MS)}</text>

      <polygon points={areaPoints} fill="var(--blue)" opacity="0.14" />
      <polyline points={poly((d) => yTps(d.all.target_tps))} fill="none" stroke="var(--text-muted)" strokeDasharray="4 4" strokeWidth="1.3" opacity="0.7" />
      <polyline points={tpsPoints} fill="none" stroke="var(--blue)" strokeWidth="2.1" />
      <polyline points={poly((d) => yLat(d.all.p50_ms))} fill="none" stroke="var(--cyan)" strokeWidth="1.4" />
      <polyline points={poly((d) => yLat(d.all.p90_ms))} fill="none" stroke="#60a5fa" strokeWidth="1.5" />
      <polyline points={poly((d) => yLat(d.all.p95_ms))} fill="none" stroke="var(--amber)" strokeWidth="2.4" />
      <polyline points={poly((d) => yLat(d.all.p99_ms))} fill="none" stroke="var(--rose)" strokeWidth="2" />

      {data.map((d, i) =>
        i === 0 || i === Math.floor(data.length / 2) || i === data.length - 1 ? (
          <text key={i} x={xOf(i)} y={h - 5} fill="var(--text-muted)" fontSize="9.2" textAnchor="middle" className="mono">
            {String(Math.floor(d.elapsed_sec / 60)).padStart(2, '0')}:{String(d.elapsed_sec % 60).padStart(2, '0')}
          </text>
        ) : null
      )}
    </svg>
  );
};

export const GroupedResourceBar: React.FC<{ services: ServiceHopMetric[] }> = ({ services }) => {
  const shown = services.filter((s) => ['api-gateway', 'inquiry-svc', 'transfer-svc', 'postgres-core'].includes(s.service)).slice(0, 4);
  return (
    <svg viewBox="0 0 360 210" width="100%" height="212">
      {[0, 25, 50, 75, 100].map((v) => {
        const y = 178 - v * 1.54;
        return (
          <g key={v}>
            <line x1="34" y1={y} x2="352" y2={y} stroke="var(--border)" strokeWidth="1" />
            <text x="28" y={y + 3} fill="var(--text-muted)" fontSize="9" textAnchor="end" className="mono">{v}%</text>
          </g>
        );
      })}
      <line x1="34" y1={178 - 85 * 1.54} x2="352" y2={178 - 85 * 1.54} stroke="var(--rose)" strokeDasharray="4 3" strokeWidth="1" opacity="0.7" />
      <text x="40" y={178 - 85 * 1.54 - 4} fill="var(--rose-text)" fontSize="8.5" fontWeight="700">85% cảnh báo</text>
      {shown.map((sv, idx) => {
        const baseX = 52 + idx * 78;
        const extra = sv.service === 'postgres-core' ? sv.db_conns_pct : sv.cpu_throttle_pct;
        const hCPU = Math.max(3, sv.cpu_pct * 1.54);
        const hRAM = Math.max(3, sv.mem_pct * 1.54);
        const hExt = Math.max(3, extra * 1.54);
        const hot = sv.cpu_pct >= 85 || extra >= 85;
        return (
          <g key={sv.service}>
            <rect x={baseX} y={178 - hCPU} width="15" height={hCPU} rx="3" fill={sv.cpu_pct >= 85 ? 'var(--rose)' : 'var(--amber)'} />
            <rect x={baseX + 17} y={178 - hRAM} width="15" height={hRAM} rx="3" fill="var(--blue)" />
            <rect x={baseX + 34} y={178 - hExt} width="15" height={hExt} rx="3" fill={extra >= 85 ? '#e11d48' : 'var(--cyan)'} />
            <text x={baseX + 25} y="196" fill={hot ? 'var(--rose-text)' : 'var(--text-sub)'} fontSize="9.4" fontWeight={hot ? '700' : '600'} textAnchor="middle">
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
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * 76 + 2},${20 - ((v - min) / span) * 16}`).join(' ');
  return (
    <svg width="80" height="22">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  );
};

export const WaterfallMini: React.FC<{ edges: { label: string; ms: number; color: string }[] }> = ({ edges }) => {
  const maxMS = Math.max(100, ...edges.map((e) => e.ms));
  let offset = 0;
  return (
    <svg viewBox="0 0 380 110" width="100%" height="106">
      {edges.map((e, i) => {
        const w = Math.max(6, (e.ms / maxMS) * 180);
        const x = 96 + Math.min(80, offset * 0.25);
        offset += e.ms * 0.2;
        return (
          <g key={e.label} fontSize="9.5" className="mono">
            <text x="2" y={18 + i * 21} fill="var(--text-sub)">{e.label}</text>
            <rect x={x} y={8 + i * 21} width={w} height="13" rx="3" fill={e.color} />
            <text x={x + w + 6} y={18 + i * 21} fill="var(--text-strong)" fontWeight="700">{formatLat(e.ms)}</text>
          </g>
        );
      })}
    </svg>
  );
};
