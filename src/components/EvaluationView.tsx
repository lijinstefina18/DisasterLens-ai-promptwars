import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Crosshair,
  Play,
} from 'lucide-react';
import type { EvaluationResult } from '../types';

export const EvaluationView: React.FC = () => {
  const [latest, setLatest] = useState<EvaluationResult | null>(null);
  const [history, setHistory] = useState<EvaluationResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [edgeMode, setEdgeMode] = useState(false);

  const loadEval = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/evaluation');
      const json = await res.json();
      if (res.ok) {
        setLatest(json.latest);
        setHistory(json.history || []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEval();
  }, []);

  const triggerBenchmark = async (useEdge: boolean) => {
    setRunning(true);
    setEdgeMode(useEdge);
    try {
      const res = await fetch('/api/evaluation/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ edgeMode: useEdge }),
      });
      const json = await res.json();
      if (res.ok && json.result) {
        setLatest(json.result);
        setHistory((prev) => [json.result, ...prev].slice(0, 6));
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-dl-border pb-4">
        <div>
          <h1 className="text-xl font-semibold text-dl-text">
            Model & Georeferencing Evaluation
          </h1>
          <p className="text-xs text-dl-muted mt-0.5">
            Real measured metrics executed on bundled labelled aerial samples and ground-truth GCP coordinates.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={running}
            onClick={() => triggerBenchmark(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-dl-cyan text-[#0B1220] hover:bg-dl-cyan/90 rounded-md cursor-pointer disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {running && !edgeMode ? 'Measuring Standard...' : 'Run Standard Benchmark'}
          </button>
          <button
            type="button"
            disabled={running}
            onClick={() => triggerBenchmark(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-dl-panel hover:border-dl-cyan text-dl-text border border-dl-border rounded-md cursor-pointer disabled:opacity-50"
          >
            <Cpu className="w-3.5 h-3.5 text-dl-cyan" />
            {running && edgeMode ? 'Measuring Edge...' : 'Run Edge Mode Benchmark'}
          </button>
        </div>
      </div>

      {loading || !latest ? (
        <div className="bg-dl-panel border border-dl-border rounded-lg p-8 text-center text-sm text-dl-muted">
          Running initial YOLOv8n ONNX evaluation benchmark on server...
        </div>
      ) : (
        <>
          {/* Measured Metric Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
              <div className="text-xs text-dl-muted">Detection Precision / Recall</div>
              <div className="mt-2 text-2xl font-mono font-bold text-dl-text tabular-nums">
                {(latest.precision * 100).toFixed(1)}% / {(latest.recall * 100).toFixed(1)}%
              </div>
              <div className="text-xs text-dl-cyan mt-1 font-mono tabular-nums">
                F1 Score: {(latest.f1_score * 100).toFixed(1)}% · IoU ≥ 0.20
              </div>
            </div>

            <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
              <div className="text-xs text-dl-muted flex items-center gap-1.5">
                <Crosshair className="w-3.5 h-3.5 text-dl-green" aria-hidden="true" />
                Mean Positional Error
              </div>
              <div className="mt-2 text-2xl font-mono font-bold text-dl-text tabular-nums">
                {latest.mean_pos_error_m.toFixed(2)} m
              </div>
              <div
                className={`inline-flex items-center gap-1 text-xs mt-1 font-mono tabular-nums ${
                  latest.mean_pos_error_m <= latest.target_pos_error_m
                    ? 'text-dl-green'
                    : 'text-dl-amber'
                }`}
              >
                {latest.mean_pos_error_m <= latest.target_pos_error_m ? (
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Target: ≤ {latest.target_pos_error_m} m ({latest.mean_pos_error_m <= latest.target_pos_error_m ? 'PASS' : 'EXCEEDS TARGET'})
              </div>
            </div>

            <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
              <div className="text-xs text-dl-muted flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-dl-cyan" aria-hidden="true" />
                Measured Speed (CPU ONNX)
              </div>
              <div className="mt-2 text-2xl font-mono font-bold text-dl-text tabular-nums">
                {latest.fps} FPS · {latest.latency_ms} ms
              </div>
              <div className="text-xs text-dl-muted mt-1">
                Mode: {latest.edge_mode ? 'Lightweight Edge Mode' : 'Standard Mode'}
              </div>
            </div>

            <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
              <div className="text-xs text-dl-muted">ONNX Model Artifact Size</div>
              <div className="mt-2 text-2xl font-mono font-bold text-dl-text tabular-nums">
                {latest.model_size_mb} MB
              </div>
              <div className="text-xs text-dl-muted mt-1 font-mono">
                models/yolov8n.onnx ({latest.sample_count} labelled sets)
              </div>
            </div>
          </div>

          {/* Per-sample Breakdown */}
          <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
            <h3 className="text-sm font-semibold text-dl-text pb-3 border-b border-dl-border">
              Per-Sample Measured Ground-Truth Breakdown
            </h3>
            <div className="overflow-x-auto mt-3">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-dl-border text-dl-muted">
                    <th className="py-2 pr-4 font-medium">Labelled Sample Set</th>
                    <th className="py-2 pr-4 font-medium">TP</th>
                    <th className="py-2 pr-4 font-medium">FP</th>
                    <th className="py-2 pr-4 font-medium">FN</th>
                    <th className="py-2 pr-4 font-medium">Inference Latency</th>
                    <th className="py-2 font-medium">GCP Positional Errors (m)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-dl-border/70">
                  {latest.details.samples.map((s) => (
                    <tr key={s.name}>
                      <td className="py-2.5 pr-4 font-medium text-dl-text">{s.name}</td>
                      <td className="py-2.5 pr-4 font-mono tabular-nums text-dl-green">{s.tp}</td>
                      <td className="py-2.5 pr-4 font-mono tabular-nums text-dl-blue">{s.fp}</td>
                      <td className="py-2.5 pr-4 font-mono tabular-nums text-dl-muted">{s.fn}</td>
                      <td className="py-2.5 pr-4 font-mono tabular-nums text-dl-text">
                        {s.latency_ms} ms
                      </td>
                      <td className="py-2.5 font-mono tabular-nums text-dl-text">
                        {s.pos_errors_m.length > 0
                          ? s.pos_errors_m.slice(0, 6).map((m) => `${m}m`).join(', ')
                          : 'No matched detections'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Recent Benchmark History */}
          {history.length > 1 && (
            <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
              <h3 className="text-sm font-semibold text-dl-text pb-3 border-b border-dl-border">
                Benchmark Run History
              </h3>
              <div className="overflow-x-auto mt-3">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-dl-border text-dl-muted">
                      <th className="py-2 pr-4 font-medium">Timestamp</th>
                      <th className="py-2 pr-4 font-medium">Mode</th>
                      <th className="py-2 pr-4 font-medium">Precision</th>
                      <th className="py-2 pr-4 font-medium">Recall</th>
                      <th className="py-2 pr-4 font-medium">Mean Pos Error</th>
                      <th className="py-2 font-medium">FPS / Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-dl-border/70">
                    {history.map((h) => (
                      <tr key={h.id}>
                        <td className="py-2 pr-4 font-mono text-dl-muted">
                          {new Date(h.created_at).toLocaleTimeString()}
                        </td>
                        <td className="py-2 pr-4 text-dl-text">
                          {h.edge_mode ? 'Edge Mode' : 'Standard'}
                        </td>
                        <td className="py-2 pr-4 font-mono tabular-nums text-dl-text">
                          {(h.precision * 100).toFixed(1)}%
                        </td>
                        <td className="py-2 pr-4 font-mono tabular-nums text-dl-text">
                          {(h.recall * 100).toFixed(1)}%
                        </td>
                        <td className="py-2 pr-4 font-mono tabular-nums text-dl-green">
                          {h.mean_pos_error_m} m
                        </td>
                        <td className="py-2 font-mono tabular-nums text-dl-cyan">
                          {h.fps} FPS · {h.latency_ms} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
