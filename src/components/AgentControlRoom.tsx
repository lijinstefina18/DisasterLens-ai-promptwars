import React, { useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  RefreshCw,
} from 'lucide-react';
import type { MissionDetail } from '../types';

interface AgentControlRoomProps {
  mission: MissionDetail | null;
  onMissionUpdated: (mission: MissionDetail) => void;
}

export const AgentControlRoom: React.FC<AgentControlRoomProps> = ({
  mission,
  onMissionUpdated,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [rerunning, setRerunning] = useState(false);

  if (!mission) {
    return (
      <div className="bg-dl-panel border border-dl-border rounded-lg p-8 text-center">
        <h2 className="text-lg font-semibold text-dl-text">Agent Control Room Idle</h2>
        <p className="text-sm text-dl-muted mt-1">
          Run the DEMO mission or upload imagery to inspect modular agent inputs, outputs, and traces.
        </p>
      </div>
    );
  }

  const rerunAgents = async () => {
    setRerunning(true);
    try {
      const res = await fetch(`/api/missions/${mission.id}/replan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          mission.response_plan?.resources_input || { teams: 4, boats: 3, ambulances: 2 }
        ),
      });
      const json = await res.json();
      if (res.ok && json.mission) onMissionUpdated(json.mission);
    } finally {
      setRerunning(false);
    }
  };

  const renderStatus = (status: string) => {
    if (status === 'completed') {
      return (
        <span className="inline-flex items-center gap-1 font-medium text-dl-green">
          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          Completed
        </span>
      );
    }
    if (status === 'warning') {
      return (
        <span className="inline-flex items-center gap-1 font-medium text-dl-amber">
          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
          Completed with Warning
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 font-medium text-dl-red">
        <AlertOctagon className="w-3.5 h-3.5" aria-hidden="true" />
        Error
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-dl-border pb-4">
        <div>
          <h1 className="text-xl font-semibold text-dl-text">
            Agent Control Room — Modular Orchestrator
          </h1>
          <p className="text-xs text-dl-muted mt-0.5">
            Five deterministic/multimodal backend functions coordinated sequentially by the server orchestrator.
          </p>
        </div>

        <button
          type="button"
          onClick={rerunAgents}
          disabled={rerunning}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-dl-cyan text-[#0B1220] hover:bg-dl-cyan/90 rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${rerunning ? 'animate-spin' : ''}`} />
          {rerunning ? 'Re-running Pipeline...' : 'Re-run Agent Pipeline'}
        </button>
      </div>

      {/* Pipeline Flow Strip */}
      <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
        {mission.agent_runs.map((run, idx) => (
          <div
            key={run.id}
            className="bg-dl-panel border border-dl-border rounded-lg p-3.5 text-xs space-y-1.5"
          >
            <div className="flex items-center justify-between text-dl-muted font-mono">
              <span>0{idx + 1}</span>
              <span className="tabular-nums">{run.duration_ms} ms</span>
            </div>
            <div className="font-semibold text-dl-text flex items-center gap-1.5">
              <Bot className="w-3.5 h-3.5 text-dl-cyan shrink-0" aria-hidden="true" />
              {run.agent_name}
            </div>
            <div>{renderStatus(run.status)}</div>
          </div>
        ))}
      </div>

      {/* Detailed Agent Inspector */}
      <div className="space-y-4">
        {mission.agent_runs.map((run) => {
          const isOpen = expandedId === null ? true : expandedId === run.id;
          return (
            <div
              key={run.id}
              className="bg-dl-panel border border-dl-border rounded-lg overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setExpandedId(isOpen && expandedId === run.id ? '' : run.id)}
                className="w-full flex items-center justify-between px-5 py-3.5 text-left hover:bg-dl-bg/50 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  {isOpen ? (
                    <ChevronDown className="w-4 h-4 text-dl-muted" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-dl-muted" />
                  )}
                  <span className="text-sm font-semibold text-dl-text">{run.agent_name}</span>
                  <span className="text-xs text-dl-muted font-mono tabular-nums">
                    {run.duration_ms} ms · {new Date(run.created_at).toLocaleTimeString()}
                  </span>
                </div>
                <div className="text-xs">{renderStatus(run.status)}</div>
              </button>

              {isOpen && (
                <div className="px-5 pb-5 pt-2 border-t border-dl-border space-y-4">
                  <div>
                    <div className="text-xs font-medium text-dl-text mb-1.5">
                      Reasoning Trace
                    </div>
                    <ul className="space-y-1 text-xs text-dl-text font-mono">
                      {run.reasoning_trace.map((step, i) => (
                        <li key={i} className="py-1 border-b border-dl-border/60 last:border-0">
                          {i + 1}. {step}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div>
                      <div className="text-xs font-medium text-dl-muted mb-1">Inputs</div>
                      <pre className="p-3 rounded bg-dl-bg border border-dl-border text-xs font-mono text-dl-text overflow-x-auto">
                        {JSON.stringify(run.inputs, null, 2)}
                      </pre>
                    </div>
                    <div>
                      <div className="text-xs font-medium text-dl-muted mb-1">Outputs</div>
                      <pre className="p-3 rounded bg-dl-bg border border-dl-border text-xs font-mono text-dl-cyan overflow-x-auto">
                        {JSON.stringify(run.outputs, null, 2)}
                      </pre>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
