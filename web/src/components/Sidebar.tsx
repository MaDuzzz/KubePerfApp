import React from 'react';
import type { HealthInfo, NavPage, ThemeMode } from '../types';

interface Props {
  active: NavPage;
  onSelect: (p: NavPage) => void;
  theme: ThemeMode;
  onTheme: (t: ThemeMode) => void;
  health: HealthInfo | null;
  running: boolean;
  spikeCount: number;
}

export const Sidebar: React.FC<Props> = ({ active, onSelect, theme, onTheme, health, running, spikeCount }) => {
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="logo-box">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 12h4l3-7 4 14 3-7h4" />
          </svg>
        </div>
        <div>
          <div className="brand-title">KubePulse Perf</div>
          <div className="brand-sub">K8s Load &amp; AI Studio</div>
        </div>
      </div>

      <div className="nav-group">Kiểm thử hiệu năng</div>
      <button className={`nav-item ${active === 'builder' ? 'active' : ''}`} onClick={() => onSelect('builder')}>
        <span>⚡</span> Test Builder &amp; Traffic Mix
      </button>
      <button className={`nav-item ${active === 'warroom' ? 'active live' : ''}`} onClick={() => onSelect('warroom')}>
        <span>◉</span> Live War Room
        {running && <span className="nav-badge badge-rose">LIVE</span>}
      </button>
      <button className={`nav-item ${active === 'topology' ? 'active map' : ''}`} onClick={() => onSelect('topology')}>
        <span>☍</span> Live Packet Topology
        <span className="nav-badge badge-cyan">MAP</span>
      </button>
      <button className={`nav-item ${active === 'spikes' ? 'active' : ''}`} onClick={() => onSelect('spikes')}>
        <span>⚠</span> Spikes &amp; Error Inspector
        {spikeCount > 0 && <span className="nav-badge badge-rose">{spikeCount}</span>}
      </button>

      <div className="nav-group">Phân tích &amp; Cấu hình</div>
      <button className={`nav-item ${active === 'ai' ? 'active ai' : ''}`} onClick={() => onSelect('ai')}>
        <span>✦</span> AI Optimization Report
        <span className="nav-badge badge-violet">LLM</span>
      </button>
      <button className={`nav-item ${active === 'settings' ? 'active' : ''}`} onClick={() => onSelect('settings')}>
        <span>⚙</span> K8s / Datasource / API
      </button>

      <div className="theme-switch">
        <button className={`ts-btn ${theme === 'light' ? 'active' : ''}`} onClick={() => onTheme('light')}>
          ☀ Soft Light
        </button>
        <button className={`ts-btn ${theme === 'dark' ? 'active' : ''}`} onClick={() => onTheme('dark')}>
          ☾ Dark
        </button>
      </div>

      <div className="status-box">
        <div className="status-box-title">Triển khai 2 Containers</div>
        <div className="status-row">
          <span><span className="dot dot-ok" />perf-app (Go+React)</span>
          <span className="mono" style={{ color: 'var(--green-text)' }}>OK</span>
        </div>
        <div className="status-row">
          <span><span className={`dot ${health?.timescaledb ? 'dot-ok' : 'dot-warn'}`} />timescaledb (pg16)</span>
          <span className="mono" style={{ color: health?.timescaledb ? 'var(--green-text)' : 'var(--amber-text)' }}>
            {health?.timescaledb ? 'OK' : 'MEM'}
          </span>
        </div>
        <div className="status-row" style={{ marginTop: 5, paddingTop: 5, borderTop: '1px solid var(--border)' }}>
          <span><span className={`dot ${health?.k8s_connected ? 'dot-ok' : 'dot-warn'}`} />K8s Read-only</span>
          <span className="mono">{health?.k8s_connected ? 'ON' : 'DEMO'}</span>
        </div>
        <div className="status-row">
          <span><span className={`dot ${health?.prometheus ? 'dot-ok' : 'dot-warn'}`} />Prometheus</span>
          <span className="mono">{health?.prometheus ? 'ON' : 'OFF'}</span>
        </div>
      </div>
    </aside>
  );
};
