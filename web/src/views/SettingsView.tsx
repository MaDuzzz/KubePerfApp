import React, { useState } from 'react';
import { connectK8s, discoverPrometheus, saveDatasource } from '../api/client';

export const SettingsView: React.FC<{ namespace: string }> = ({ namespace }) => {
  const [kubeconfig, setKubeconfig] = useState('');
  const [k8sMsg, setK8sMsg] = useState('');
  const [promURL, setPromURL] = useState('http://prometheus.monitoring.svc.cluster.local:9090');
  const [promToken, setPromToken] = useState('');
  const [promMsg, setPromMsg] = useState('');
  const [ollamaURL, setOllamaURL] = useState('http://host.docker.internal:11434');
  const [ollamaModel, setOllamaModel] = useState('qwen2.5:32b-instruct');
  const [llmMsg, setLLMMsg] = useState('');

  const handleK8s = async (inCluster: boolean) => {
    setK8sMsg('Đang kiểm tra kết nối...');
    const res = await connectK8s(kubeconfig, inCluster);
    setK8sMsg(res.connected ? `✓ Đã kết nối! Tìm thấy ${res.namespaces?.length ?? 0} namespaces.` : `Lỗi: ${res.error}`);
  };

  const handleProm = async () => {
    setPromMsg('Đang quét metrics namespace...');
    try {
      const res = await discoverPrometheus(promURL, namespace, promToken);
      await saveDatasource({ kind: 'prometheus', name: 'Primary Prometheus', url: promURL, token: promToken });
      setPromMsg(res.discovery ? `✓ OK (${res.discovery.metric_count} metrics, panels: ${res.discovery.available_panels.join(', ')})` : `Lỗi: ${res.error}`);
    } catch {
      setPromMsg('Không kết nối được Prometheus URL này.');
    }
  };

  const handleLLM = async () => {
    await saveDatasource({ kind: 'ollama', name: 'Local Ollama', url: ollamaURL, model: ollamaModel });
    setLLMMsg(`✓ Đã lưu cấu hình ${ollamaURL} (${ollamaModel})`);
  };

  return (
    <>
      <header className="topbar">
        <div>
          <div className="tb-title">Kết nối Kubernetes, Datasource &amp; Local LLM</div>
          <div className="tb-sub">Tất cả credential / kubeconfig được mã hóa AES-256-GCM trong TimescaleDB</div>
        </div>
      </header>
      <div className="view-scroll">
        <div className="grid-2col-eq">
          <div className="card anim-card delay-1">
            <div className="card-head">
              <div className="card-title">⬡ Kubernetes Cluster (Read-only RBAC)</div>
              <span className="pill pill-blue">ServiceAccount / Kubeconfig</span>
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-sub)', marginBottom: 8 }}>
              Nếu deploy trong cụm K8s, nhấn <strong>Dùng In-Cluster SA</strong>; nếu chạy ngoài bằng Docker Compose, dán nội dung kubeconfig read-only vào ô dưới:
            </div>
            <textarea className="textarea" rows={7} placeholder="apiVersion: v1&#10;kind: Config&#10;clusters: ..." value={kubeconfig} onChange={(e) => setKubeconfig(e.target.value)} />
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button className="btn btn-primary" onClick={() => handleK8s(false)}>Kết nối Kubeconfig</button>
              <button className="btn" onClick={() => handleK8s(true)}>Dùng In-Cluster SA</button>
            </div>
            {k8sMsg && <div className="mono" style={{ marginTop: 8, fontSize: 11, color: 'var(--cyan-text)' }}>{k8sMsg}</div>}
          </div>

          <div className="stack-col">
            <div className="card anim-card delay-2" style={{ flex: 1 }}>
              <div className="card-head">
                <div className="card-title">📊 Prometheus Datasource (Auto-build Panel)</div>
                <span className="pill pill-green">Adapter Pattern</span>
              </div>
              <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4, fontWeight: 700 }}>PROMETHEUS URL</div>
              <input className="input mono" value={promURL} onChange={(e) => setPromURL(e.target.value)} style={{ marginBottom: 8 }} />
              <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4, fontWeight: 700 }}>BEARER TOKEN (TÙY CHỌN)</div>
              <input className="input mono" type="password" value={promToken} onChange={(e) => setPromToken(e.target.value)} placeholder="optional" style={{ marginBottom: 10 }} />
              <button className="btn btn-primary" onClick={handleProm}>Lưu &amp; Auto-discover `{namespace}`</button>
              {promMsg && <div className="mono" style={{ marginTop: 8, fontSize: 11, color: 'var(--green-text)' }}>{promMsg}</div>}
            </div>

            <div className="card anim-card delay-3" style={{ flex: 1 }}>
              <div className="card-head">
                <div className="card-title">✦ Local LLM (Ollama / vLLM OpenAI-compatible)</div>
                <span className="pill pill-violet">Air-gapped</span>
              </div>
              <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4, fontWeight: 700 }}>ENDPOINT URL</div>
              <input className="input mono" value={ollamaURL} onChange={(e) => setOllamaURL(e.target.value)} style={{ marginBottom: 8 }} />
              <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4, fontWeight: 700 }}>MODEL</div>
              <input className="input mono" value={ollamaModel} onChange={(e) => setOllamaModel(e.target.value)} style={{ marginBottom: 10 }} />
              <button className="btn btn-ai" onClick={handleLLM}>Lưu cấu hình LLM</button>
              {llmMsg && <div className="mono" style={{ marginTop: 8, fontSize: 11, color: 'var(--violet-text)' }}>{llmMsg}</div>}
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
