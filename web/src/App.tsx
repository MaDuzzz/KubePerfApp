import React, { useEffect, useState } from 'react';
import { clearRun, deleteDataset, fetchHealth, fetchState, runAIAnalysis, saveScenario, startRun, stopRun, uploadDataset } from './api/client';
import { Sidebar } from './components/Sidebar';
import type { AppState, HealthInfo, NavPage, ScenarioConfig, ThemeMode } from './types';
import { AIReportView } from './views/AIReportView';
import { SettingsView } from './views/SettingsView';
import { SpikesView } from './views/SpikesView';
import { TestBuilderView } from './views/TestBuilderView';
import { TopologyView } from './views/TopologyView';
import { WarRoomView } from './views/WarRoomView';

export const App: React.FC = () => {
  const [page, setPage] = useState<NavPage>('builder');
  const [theme, setTheme] = useState<ThemeMode>(() => (localStorage.getItem('kp_theme') as ThemeMode) || 'dark');
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [state, setState] = useState<AppState | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('kp_theme', theme);
  }, [theme]);

  useEffect(() => {
    fetchHealth().then(setHealth).catch(() => {});
    fetchState().then((st) => {
      setState(st);
      if (st.running) setPage('warroom');
    }).catch(() => {});

    const es = new EventSource('/api/stream');
    es.onmessage = (msg) => {
      try {
        const ev = JSON.parse(msg.data);
        setState((prev) => {
          if (!prev) return prev;
          if (ev.type === 'tick') {
            const metrics = ev.metric ? [...prev.metrics.slice(-119), ev.metric] : prev.metrics;
            return {
              ...prev,
              running: true,
              run_id: ev.run_id || prev.run_id,
              status: 'running',
              metrics,
              services: ev.services ?? prev.services,
              edges: ev.edges ?? prev.edges,
              errors: ev.errors ?? prev.errors,
              healthy_max_tps: ev.healthy_max_tps ?? prev.healthy_max_tps,
              degraded_max_tps: ev.degraded_max_tps ?? prev.degraded_max_tps,
              breaking_point_tps: ev.breaking_point_tps ?? prev.breaking_point_tps,
            };
          }
          if (ev.type === 'anomaly' && ev.anomaly) {
            return { ...prev, anomalies: [...prev.anomalies, ev.anomaly] };
          }
          if (ev.type === 'k8s_event' && ev.k8s_event) {
            return { ...prev, k8s_events: [...prev.k8s_events, ev.k8s_event] };
          }
          if (ev.type === 'finished') {
            return {
              ...prev,
              running: false,
              status: ev.status || 'completed',
              stop_reason: ev.stop_reason || prev.stop_reason,
              errors: ev.errors ?? prev.errors,
              edges: prev.edges.map((e) => ({ ...e, tps: 0, label: 'idle' })),
              services: prev.services.map((s) => ({ ...s, tps: 0 })),
              healthy_max_tps: ev.healthy_max_tps ?? prev.healthy_max_tps,
              degraded_max_tps: ev.degraded_max_tps ?? prev.degraded_max_tps,
              breaking_point_tps: ev.breaking_point_tps ?? prev.breaking_point_tps,
            };
          }
          return prev;
        });
      } catch {
        // ignore malformed event
      }
    };
    return () => es.close();
  }, []);

  const handleStart = async () => {
    if (!state) return;
    const res = await startRun(state.scenario);
    if (res.error) {
      alert(res.error);
      return;
    }
    setState({
      ...state,
      running: true,
      run_id: res.run_id ?? state.run_id,
      status: 'running',
      metrics: [],
      errors: [],
      anomalies: [],
      k8s_events: [],
      stop_reason: '',
      healthy_max_tps: 0,
      degraded_max_tps: 0,
      breaking_point_tps: 0,
      ai_report: undefined,
      ai_markdown: '',
    });
    setPage('warroom');
  };

  const handleStop = async () => {
    await stopRun();
  };

  const handleClear = async () => {
    await clearRun();
    const fresh = await fetchState();
    setState(fresh);
  };

  const handleScenarioChange = (sc: ScenarioConfig) => {
    setState((prev) => (prev ? { ...prev, scenario: sc } : prev));
  };

  const handleSaveScenario = async () => {
    if (!state) return;
    await saveScenario(state.scenario);
    if (!state.running && state.run_id === 0) {
      const fresh = await fetchState();
      setState(fresh);
    }
  };

  const handleUploadDataset = async (payload: { name: string; mode: 'random' | 'round_robin'; csv: string }) => {
    const res = await uploadDataset(payload);
    if (!res.error) {
      const fresh = await fetchState();
      setState(fresh);
    }
    return res;
  };

  const handleDeleteDataset = async (name: string) => {
    await deleteDataset(name);
    const fresh = await fetchState();
    setState(fresh);
  };

  const handleAnalyze = async () => {
    const res = await runAIAnalysis();
    setState((prev) => (prev ? { ...prev, ai_report: res.report, ai_markdown: res.markdown } : prev));
    return res;
  };

  return (
    <div className="app-shell">
      <Sidebar
        active={page}
        onSelect={setPage}
        theme={theme}
        onTheme={setTheme}
        health={health}
        running={Boolean(state?.running)}
        spikeCount={state?.anomalies.length ?? 0}
      />
      <main className="main-col">
        {!state ? (
          <div style={{ padding: 40, color: 'var(--text-sub)', fontSize: 14 }}>Connecting to KubePulse backend...</div>
        ) : (
          <div key={page} className="page-transition">
            {page === 'builder' ? (
              <TestBuilderView
                scenario={state.scenario}
                datasets={state.datasets ?? []}
                onChange={handleScenarioChange}
                onSave={handleSaveScenario}
                onStart={handleStart}
                onUploadDataset={handleUploadDataset}
                onDeleteDataset={handleDeleteDataset}
                running={state.running}
              />
            ) : page === 'warroom' ? (
              <WarRoomView
                state={state}
                onStop={handleStop}
                onClear={handleClear}
                onOpenBuilder={() => setPage('builder')}
                onOpenTopology={() => setPage('topology')}
                onOpenSpikes={() => setPage('spikes')}
              />
            ) : page === 'topology' ? (
              <TopologyView
                state={state}
                onStop={handleStop}
                onOpenBuilder={() => setPage('builder')}
                onOpenSpikes={() => setPage('spikes')}
                onOpenAI={() => setPage('ai')}
              />
            ) : page === 'spikes' ? (
              <SpikesView state={state} onOpenAI={() => setPage('ai')} />
            ) : page === 'ai' ? (
              <AIReportView state={state} onAnalyze={handleAnalyze} onReTest={handleStart} onOpenBuilder={() => setPage('builder')} />
            ) : (
              <SettingsView namespace={state.scenario.namespace} />
            )}
          </div>
        )}
      </main>
    </div>
  );
};
