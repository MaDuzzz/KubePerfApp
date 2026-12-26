import type { AIReport, AppState, DatasetInfo, HealthInfo, ScenarioConfig } from '../types';

export async function fetchHealth(): Promise<HealthInfo> {
  const res = await fetch('/api/health');
  return res.json();
}

export async function fetchState(): Promise<AppState> {
  const res = await fetch('/api/state');
  return res.json();
}

export async function saveScenario(sc: ScenarioConfig): Promise<ScenarioConfig> {
  const res = await fetch('/api/scenario', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sc),
  });
  return res.json();
}

export async function startRun(sc: ScenarioConfig): Promise<{ run_id?: number; error?: string }> {
  const res = await fetch('/api/runs/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sc),
  });
  return res.json();
}

export async function stopRun(): Promise<void> {
  await fetch('/api/runs/stop', { method: 'POST' });
}

export async function clearRun(): Promise<void> {
  await fetch('/api/runs/clear', { method: 'POST' });
}

export async function getTopologyLayout(key: string): Promise<{ nodes: Record<string, { x: number; y: number }>; zoom: number }> {
  const res = await fetch(`/api/topology/layout?key=${encodeURIComponent(key)}`);
  return res.json();
}

export async function saveTopologyLayout(key: string, nodes: Record<string, { x: number; y: number }>, zoom: number): Promise<void> {
  await fetch('/api/topology/layout', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ layout_key: key, nodes, zoom }),
  });
}

export async function runAIAnalysis(): Promise<{ report: AIReport; markdown: string }> {
  const res = await fetch('/api/ai/analyze', { method: 'POST' });
  return res.json();
}

export async function connectK8s(kubeconfig: string, inCluster: boolean): Promise<{ connected?: boolean; namespaces?: string[]; error?: string }> {
  const res = await fetch('/api/k8s/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kubeconfig, in_cluster: inCluster }),
  });
  return res.json();
}

export async function discoverPrometheus(url: string, namespace: string, token: string) {
  const res = await fetch('/api/prometheus/discover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, namespace, token }),
  });
  return res.json();
}

export async function saveDatasource(payload: { kind: string; name: string; url: string; model?: string; token?: string }) {
  const res = await fetch('/api/datasources', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function uploadDataset(payload: { name: string; mode: 'random' | 'round_robin'; csv: string }): Promise<DatasetInfo & { error?: string }> {
  const res = await fetch('/api/datasets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function deleteDataset(name: string): Promise<void> {
  await fetch(`/api/datasets/${encodeURIComponent(name)}`, { method: 'DELETE' });
}
