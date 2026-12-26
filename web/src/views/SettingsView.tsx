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
    setK8sMsg('Connecting...');
    const res = await connectK8s(kubeconfig, inCluster);
    setK8sMsg(res.connected ? `Connected · ${res.namespaces?.length ?? 0} namespaces` : `Error: ${res.error}`);
  };

  const handleProm = async () => {
    setPromMsg('Discovering metrics...');
    try {
      const res = await discoverPrometheus(promURL, namespace, promToken);
      await saveDatasource({ kind: 'prometheus', name: 'Prometheus', url: promURL, token: promToken });
      setPromMsg(res.discovery ? `OK · ${res.discovery.metric_count} metrics` : `Error: ${res.error}`);
    } catch {
      setPromMsg('Failed to reach Prometheus URL');
    }
  };

  const handleLLM = async () => {
    await saveDatasource({ kind: 'ollama', name: 'Local LLM', url: ollamaURL, model: ollamaModel });
    setLLMMsg(`Saved · ${ollamaURL} (${ollamaModel})`);
  };

  return (
    <>
      <header className="topbar">
        <div>
          <div className="tb-title">Settings</div>
          <div className="tb-sub">Credentials encrypted with AES-256-GCM</div>
        </div>
      </header>
      <div className="view-scroll">
        <div className="grid-2col-eq">
          <div className="card anim-card delay-1">
            <div className="card-head">
              <div className="card-title">Kubernetes Cluster</div>
              <span className="pill pill-blue">Optional · Read-only</span>
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-sub)', marginBottom: 10 }}>
              Not required for HTTP load testing. Connect only if you want K8s Events and Deployment/HPA specs for AI sizing diffs.
            </div>
            <div className="field-label">Kubeconfig YAML</div>
            <textarea className="textarea" style={{ flex: 1, minHeight: 220 }} placeholder="apiVersion: v1&#10;kind: Config&#10;clusters: ..." value={kubeconfig} onChange={(e) => setKubeconfig(e.target.value)} />
            <div style={{ display: 'flex', gap: 9, marginTop: 12 }}>
              <button className="btn btn-primary" onClick={() => handleK8s(false)}>Connect Kubeconfig</button>
              <button className="btn" onClick={() => handleK8s(true)}>Use In-Cluster SA</button>
            </div>
            {k8sMsg && <div className="mono" style={{ marginTop: 9, fontSize: 12, color: 'var(--cyan-text)' }}>{k8sMsg}</div>}
          </div>

          <div className="stack-col">
            <div className="card anim-card delay-2" style={{ flex: 1 }}>
              <div className="card-head">
                <div className="card-title">Prometheus</div>
                <span className="pill pill-green">Optional</span>
              </div>
              <div className="field-label">URL</div>
              <input className="input mono" value={promURL} onChange={(e) => setPromURL(e.target.value)} style={{ marginBottom: 10 }} />
              <div className="field-label">Bearer Token</div>
              <input className="input mono" type="password" value={promToken} onChange={(e) => setPromToken(e.target.value)} placeholder="Optional" style={{ marginBottom: 12 }} />
              <div><button className="btn btn-primary" onClick={handleProm}>Save &amp; Discover ({namespace})</button></div>
              {promMsg && <div className="mono" style={{ marginTop: 9, fontSize: 12, color: 'var(--green-text)' }}>{promMsg}</div>}
            </div>

            <div className="card anim-card delay-3" style={{ flex: 1 }}>
              <div className="card-head">
                <div className="card-title">Local LLM (Ollama / vLLM)</div>
                <span className="pill pill-violet">Optional · Air-gapped</span>
              </div>
              <div className="field-label">Endpoint</div>
              <input className="input mono" value={ollamaURL} onChange={(e) => setOllamaURL(e.target.value)} style={{ marginBottom: 10 }} />
              <div className="field-label">Model</div>
              <input className="input mono" value={ollamaModel} onChange={(e) => setOllamaModel(e.target.value)} style={{ marginBottom: 12 }} />
              <div><button className="btn btn-ai" onClick={handleLLM}>Save LLM</button></div>
              {llmMsg && <div className="mono" style={{ marginTop: 9, fontSize: 12, color: 'var(--violet-text)' }}>{llmMsg}</div>}
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
