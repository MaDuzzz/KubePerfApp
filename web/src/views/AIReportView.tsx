import React, { useState } from 'react';
import type { AIReport, AppState } from '../types';

interface Props {
  state: AppState;
  onAnalyze: () => Promise<{ report: AIReport; markdown: string }>;
  onReTest: () => void;
}

export const AIReportView: React.FC<Props> = ({ state, onAnalyze, onReTest }) => {
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const report = state.ai_report;

  const trigger = async () => {
    setLoading(true);
    try {
      await onAnalyze();
    } finally {
      setLoading(false);
    }
  };

  const copyYAML = () => {
    if (!report?.yaml_diff) return;
    navigator.clipboard.writeText(report.yaml_diff);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const downloadMD = () => {
    const md = state.ai_markdown || '# KubePulse Report';
    const blob = new Blob([md], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `kubepulse-report-run-${state.run_id}.md`;
    a.click();
  };

  return (
    <>
      <header className="topbar">
        <div>
          <div className="tb-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            ✦ Báo cáo AI &amp; Đề xuất Tối ưu — Run #{state.run_id}
            <span className="pill pill-violet">{report?.provider ?? 'Ollama Local'} · {report?.model ?? '—'}</span>
          </div>
          <div className="tb-sub">Air-gapped Evidence Pack → Root Cause, Sizing, HPA Tuning &amp; YAML Diff (không gửi dữ liệu ra ngoài)</div>
        </div>
        <div className="tb-actions">
          <button className="btn" onClick={downloadMD}>⤓ Xuất Markdown</button>
          <button className="btn" onClick={copyYAML}>{copied ? '✓ Đã copy YAML' : '📋 Copy YAML Patch'}</button>
          <button className="btn btn-ai" onClick={trigger} disabled={loading}>{loading ? 'Đang phân tích...' : '↻ Chạy lại AI'}</button>
          <button className="btn btn-primary" onClick={onReTest}>▶ Chạy Re-test</button>
        </div>
      </header>

      <div className="view-scroll">
        {/* Executive Verdict */}
        <div className="card" style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr', gap: 16, alignItems: 'center', borderColor: 'rgba(139,92,246,0.38)' }}>
          <div>
            <div style={{ fontSize: 10.2, fontWeight: 800, color: 'var(--violet-text)', textTransform: 'uppercase', marginBottom: 4 }}>✦ Kết luận tổng quan (Executive Summary)</div>
            <div style={{ fontSize: 13, lineHeight: 1.55 }}>{report?.executive_summary ?? 'Nhấn "Chạy lại AI" để tạo báo cáo phân tích từ kết quả test.'}</div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, padding: 10, textAlign: 'center' }}>
              <div style={{ fontSize: 9.5, color: 'var(--text-muted)', fontWeight: 700 }}>HEALTHY MAX</div>
              <div className="mono" style={{ fontSize: 19, fontWeight: 800, color: 'var(--green-text)' }}>{Math.round(state.healthy_max_tps || 720)}</div>
            </div>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, padding: 10, textAlign: 'center' }}>
              <div style={{ fontSize: 9.5, color: 'var(--text-muted)', fontWeight: 700 }}>DEGRADED MAX</div>
              <div className="mono" style={{ fontSize: 19, fontWeight: 800, color: 'var(--amber-text)' }}>{Math.round(state.degraded_max_tps || 868)}</div>
            </div>
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 9, padding: 10, textAlign: 'center' }}>
              <div style={{ fontSize: 9.5, color: 'var(--text-muted)', fontWeight: 700 }}>BREAKING PT</div>
              <div className="mono" style={{ fontSize: 19, fontWeight: 800, color: 'var(--rose-text)' }}>{Math.round(state.breaking_point_tps || 950)}</div>
            </div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.15fr', gap: 12 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="card">
              <div className="card-head"><div className="card-title">1. Giả thuyết nguyên nhân gốc (Root Causes)</div></div>
              {report?.root_causes.map((rc, i) => (
                <div key={i} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderLeft: `3px solid ${rc.severity === 'high' ? 'var(--rose)' : 'var(--amber)'}`, borderRadius: 8, padding: 10, marginBottom: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <strong style={{ fontSize: 12.2 }}>#{i + 1} · {rc.title}</strong>
                    <span className={`pill ${rc.severity === 'high' ? 'pill-rose' : 'pill-amber'}`} style={{ fontSize: 9.5 }}>Tin cậy {rc.confidence}%</span>
                  </div>
                  <div style={{ fontSize: 11.4, color: 'var(--text-sub)', lineHeight: 1.45, marginBottom: 6 }}>{rc.detail}</div>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {rc.evidence.map((ev) => (
                      <span key={ev} className="mono" style={{ fontSize: 9.8, padding: '2px 7px', borderRadius: 4, background: 'var(--card)', border: '1px solid var(--border)', color: 'var(--blue-text)' }}>{ev}</span>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="card">
              <div className="card-head"><div className="card-title">2. Khuyến nghị Ứng dụng &amp; Kiến trúc</div></div>
              {report?.app_tips.map((tip, i) => (
                <div key={i} style={{ display: 'flex', gap: 9, padding: 9, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, marginBottom: 7, fontSize: 11.5, lineHeight: 1.45 }}>
                  <span className={`pill ${tip.priority === 'P0' ? 'pill-rose' : 'pill-amber'}`} style={{ height: 'fit-content', fontSize: 9.5 }}>{tip.priority}</span>
                  <div><strong>{tip.title}:</strong> {tip.detail}</div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="card">
              <div className="card-head"><div className="card-title">3. Đề xuất Sizing &amp; HPA Tuning</div><span className="pill pill-green">Ước tính +65% Capacity</span></div>
              <table>
                <thead><tr><th>Resource</th><th>Hiện tại</th><th>Đề xuất</th><th>Tác động</th></tr></thead>
                <tbody>
                  {report?.sizing.map((s) => (
                    <tr key={s.resource}>
                      <td><strong>{s.resource}</strong></td>
                      <td className="mono" style={{ color: 'var(--text-muted)', textDecoration: s.proposed === 'Giữ nguyên' ? 'none' : 'line-through' }}>{s.current}</td>
                      <td className="mono" style={{ color: 'var(--green-text)', fontWeight: 700 }}>{s.proposed}</td>
                      <td style={{ fontSize: 11 }}>{s.impact}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="card" style={{ flex: 1 }}>
              <div className="card-head"><div className="card-title">4. GitOps YAML Diff (Helm / Manifest)</div></div>
              <div className="diff-box mono">
                {(report?.yaml_diff ?? '').split('\n').map((line, i) => (
                  <span key={i} className={line.startsWith('+') ? 'd-add' : line.startsWith('-') ? 'd-del' : ''} style={{ display: 'block' }}>
                    {line}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div style={{ background: 'rgba(245,158,11,0.1)', border: '1px solid rgba(245,158,11,0.3)', borderRadius: 8, padding: '8px 12px', fontSize: 11.2, color: 'var(--amber-text)' }}>
          ⚠ <strong>Human-in-the-loop:</strong> App không tự động <code>kubectl apply</code> lên cụm. Review YAML Diff và nhấn <strong>Chạy Re-test</strong> sau khi cập nhật để xác minh hiệu quả.
        </div>
      </div>
    </>
  );
};
