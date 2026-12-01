import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Compass,
  Eye,
  FileText,
  Globe2,
  LayoutDashboard,
  Menu,
  Play,
  ShieldAlert,
  Siren,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { HumanAlertSettings, MissionDetail, NavSection } from './types';
import { markUserInteractionForAudio, playHumanDetectedBeep } from './utils/audioAlert';
import { CommandCenter } from './components/CommandCenter';
import { GlobalMonitorView } from './components/GlobalMonitorView';
import { AiAssessmentView } from './components/AiAssessmentView';
import { GeoIntelligenceView } from './components/GeoIntelligenceView';
import { AgentControlRoom } from './components/AgentControlRoom';
import { RiskView } from './components/RiskView';
import { ResponsePlannerView } from './components/ResponsePlannerView';
import { ReportsView } from './components/ReportsView';
import { EvaluationView } from './components/EvaluationView';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'command-center', label: 'Command Center', icon: LayoutDashboard },
  { id: 'global-monitor', label: 'Global Monitor', icon: Globe2 },
  { id: 'ai-assessment', label: 'AI Assessment', icon: Eye },
  { id: 'geo-intelligence', label: 'Geo Intelligence', icon: Compass },
  { id: 'agent-control', label: 'Agent Control Room', icon: Bot },
  { id: 'risk', label: 'Risk', icon: ShieldAlert },
  { id: 'response-planner', label: 'Response Planner', icon: Siren },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'evaluation', label: 'Evaluation', icon: Activity },
];

const DEMO_STAGES: Array<{ title: string; tab: NavSection; durationMs: number }> = [
  { title: '1. Ingesting DEMO Before/After & SRT Telemetry', tab: 'command-center', durationMs: 14000 },
  { title: '2. Running YOLOv8n ONNX + Multimodal Reasoning', tab: 'ai-assessment', durationMs: 16000 },
  { title: '3. Projecting Pinhole Georeferenced Polygons', tab: 'geo-intelligence', durationMs: 15000 },
  { title: '4. Coordinating 5 Modular Response Agents', tab: 'agent-control', durationMs: 15000 },
  { title: '5. Computing Risk, Facilities & Detour Routes', tab: 'response-planner', durationMs: 15000 },
  { title: '6. Packaging PDF / CSV / GeoJSON / JSON Reports', tab: 'reports', durationMs: 15000 },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavSection>('command-center');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [missionsList, setMissionsList] = useState<
    Array<{ id: string; name: string; mode: string; created_at: string }>
  >([]);
  const [activeMission, setActiveMission] = useState<MissionDetail | null>(null);

  const [alertSettings, setAlertSettings] = useState<HumanAlertSettings>({
    enabled: true,
    volume: 0.6,
    confidenceThreshold: 0.35,
    cooldownSeconds: 8,
  });

  const [demoRunning, setDemoRunning] = useState(false);
  const [demoStageIndex, setDemoStageIndex] = useState(0);
  const [demoError, setDemoError] = useState<string | null>(null);
  const demoTimerRef = useRef<number | null>(null);
  const lastAlertedMissionIdRef = useRef<string | null>(null);

  useEffect(() => {
    fetch('/api/missions')
      .then((r) => r.json())
      .then((json) => {
        if (Array.isArray(json.missions) && json.missions.length > 0) {
          setMissionsList(json.missions);
          loadMissionById(json.missions[0].id, false);
        }
      })
      .catch(() => {});

    return () => {
      if (demoTimerRef.current) window.clearTimeout(demoTimerRef.current);
    };
  }, []);

  const loadMissionById = async (id: string, allowBeep = true) => {
    try {
      const res = await fetch(`/api/missions/${id}`);
      const json = await res.json();
      if (res.ok && json.mission) {
        handleMissionLoaded(json.mission, allowBeep);
      }
    } catch {
      // ignore
    }
  };

  const handleMissionLoaded = (mission: MissionDetail, allowBeep = true) => {
    setActiveMission(mission);
    setMissionsList((prev) => {
      const filtered = prev.filter((m) => m.id !== mission.id);
      return [
        { id: mission.id, name: mission.name, mode: mission.mode, created_at: mission.created_at },
        ...filtered,
      ];
    });

    if (allowBeep && lastAlertedMissionIdRef.current !== mission.id) {
      const realHumans = mission.detections.filter(
        (d) =>
          d.object_class === 'person' &&
          d.verification_status !== 'rejected' &&
          d.confidence >= alertSettings.confidenceThreshold
      );
      if (realHumans.length > 0) {
        lastAlertedMissionIdRef.current = mission.id;
        playHumanDetectedBeep({
          enabled: alertSettings.enabled,
          volume: alertSettings.volume,
          cooldownSeconds: alertSettings.cooldownSeconds,
        });
      }
    }
  };

  const startDemoWalkthrough = async () => {
    markUserInteractionForAudio();
    if (demoTimerRef.current) window.clearTimeout(demoTimerRef.current);
    setDemoError(null);
    setDemoRunning(true);
    setDemoStageIndex(0);
    setActiveTab('command-center');

    try {
      const res = await fetch('/api/missions/demo', { method: 'POST' });
      const json = await res.json();
      if (!res.ok || !json.mission) {
        throw new Error(json.error || 'Demo mission execution failed');
      }
      handleMissionLoaded(json.mission, true);

      const advanceStage = (idx: number) => {
        if (idx >= DEMO_STAGES.length) {
          setDemoRunning(false);
          return;
        }
        setDemoStageIndex(idx);
        setActiveTab(DEMO_STAGES[idx].tab);
        demoTimerRef.current = window.setTimeout(
          () => advanceStage(idx + 1),
          DEMO_STAGES[idx].durationMs
        );
      };
      advanceStage(1);
    } catch (err: unknown) {
      setDemoRunning(false);
      setDemoError(err instanceof Error ? err.message : 'Demo mission failed');
    }
  };

  const stopDemoWalkthrough = () => {
    if (demoTimerRef.current) window.clearTimeout(demoTimerRef.current);
    setDemoRunning(false);
  };

  const humanCount = (activeMission?.detections || []).filter(
    (d) =>
      d.object_class === 'person' &&
      d.verification_status !== 'rejected' &&
      d.confidence >= alertSettings.confidenceThreshold
  ).length;

  return (
    <div className="min-h-screen bg-dl-bg text-dl-text flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-dl-panel border-r border-dl-border">
        <div className="px-5 py-5 border-b border-dl-border">
          <div className="text-base font-display font-bold tracking-tight text-dl-text whitespace-nowrap">
            DisasterLens AI
          </div>
          <div className="text-xs text-dl-muted mt-0.5">
            ISRO-Aligned EO & UAV Response
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-dl-cyan/15 text-dl-cyan font-medium border border-dl-cyan/30'
                    : 'text-dl-muted hover:text-dl-text hover:bg-dl-bg/60 border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-dl-border text-xs text-dl-muted space-y-1">
          <div>YOLOv8n ONNX · Gemini Flash</div>
          <div>OSM Overpass · OSRM · Open-Meteo</div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-dl-panel border-r border-dl-border p-4 flex flex-col">
            <div className="flex items-center justify-between pb-4 border-b border-dl-border">
              <span className="font-display font-bold text-dl-text">DisasterLens AI</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-dl-muted hover:text-dl-text"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="mt-4 space-y-1 flex-1" aria-label="Mobile navigation">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm rounded-lg cursor-pointer ${
                      active
                        ? 'bg-dl-cyan/15 text-dl-cyan font-medium border border-dl-cyan/30'
                        : 'text-dl-muted hover:text-dl-text border border-transparent'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
          <div className="flex-1 bg-black/60" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-14 px-4 sm:px-6 border-b border-dl-border bg-dl-panel flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-dl-text hover:text-dl-cyan rounded"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>

            {missionsList.length > 0 ? (
              <select
                aria-label="Select active mission"
                value={activeMission?.id || ''}
                onChange={(e) => {
                  markUserInteractionForAudio();
                  loadMissionById(e.target.value, true);
                }}
                className="max-w-[260px] sm:max-w-sm px-2.5 py-1.5 text-xs bg-dl-bg border border-dl-border rounded text-dl-text truncate"
              >
                {missionsList.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-xs text-dl-muted truncate">No active mission</span>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {humanCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('ai-assessment')}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold bg-dl-red/15 border border-dl-red/50 text-dl-red rounded cursor-pointer whitespace-nowrap"
              >
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Humans: {humanCount} · Verify</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                markUserInteractionForAudio();
                setAlertSettings((s) => ({ ...s, enabled: !s.enabled }));
              }}
              className="p-2 rounded border border-dl-border bg-dl-bg text-dl-text hover:border-dl-cyan cursor-pointer"
              title={alertSettings.enabled ? 'Mute Human Detection Alert' : 'Enable Human Detection Alert'}
              aria-label={alertSettings.enabled ? 'Mute Human Detection Alert' : 'Enable Human Detection Alert'}
            >
              {alertSettings.enabled ? (
                <Volume2 className="w-4 h-4 text-dl-cyan" />
              ) : (
                <VolumeX className="w-4 h-4 text-dl-muted" />
              )}
            </button>

            <button
              type="button"
              onClick={startDemoWalkthrough}
              disabled={demoRunning}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-dl-cyan text-[#0B1220] hover:bg-dl-cyan/90 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              {demoRunning ? 'Demo Running' : 'Run demo mission'}
            </button>
          </div>
        </header>

        {/* Demo Mode 90-second Guided Progress Ribbon */}
        {demoRunning && (
          <div className="px-6 py-2.5 bg-dl-cyan/10 border-b border-dl-cyan/30 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
            <div className="flex items-center gap-3">
              <span className="font-mono font-semibold text-dl-cyan">
                DEMO WALKTHROUGH ({demoStageIndex + 1}/{DEMO_STAGES.length})
              </span>
              <span className="text-dl-text">{DEMO_STAGES[demoStageIndex]?.title}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (demoTimerRef.current) window.clearTimeout(demoTimerRef.current);
                  const next = demoStageIndex + 1;
                  if (next < DEMO_STAGES.length) {
                    setDemoStageIndex(next);
                    setActiveTab(DEMO_STAGES[next].tab);
                    demoTimerRef.current = window.setTimeout(
                      stopDemoWalkthrough,
                      DEMO_STAGES[next].durationMs
                    );
                  } else {
                    stopDemoWalkthrough();
                  }
                }}
                className="px-2.5 py-1 bg-dl-panel border border-dl-border hover:border-dl-cyan text-dl-text rounded cursor-pointer"
              >
                Next Step
              </button>
              <button
                type="button"
                onClick={stopDemoWalkthrough}
                className="px-2.5 py-1 bg-dl-cyan text-[#0B1220] font-semibold hover:bg-dl-cyan/90 rounded cursor-pointer"
              >
                Finish Walkthrough
              </button>
            </div>
          </div>
        )}

        {demoError && (
          <div className="mx-6 mt-4 p-3 rounded bg-dl-red/15 border border-dl-red/40 text-xs text-dl-red flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{demoError}</span>
          </div>
        )}

        {/* Active View Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {activeTab === 'command-center' && (
            <CommandCenter
              mission={activeMission}
              alertSettings={alertSettings}
              onUpdateAlertSettings={setAlertSettings}
              onMissionCreated={(m) => handleMissionLoaded(m, true)}
              onNavigate={(tab) => setActiveTab(tab)}
              onTriggerDemo={startDemoWalkthrough}
              demoRunning={demoRunning}
            />
          )}
          {activeTab === 'global-monitor' && <GlobalMonitorView />}
          {activeTab === 'ai-assessment' && (
            <AiAssessmentView
              mission={activeMission}
              onMissionUpdated={(m) => handleMissionLoaded(m, false)}
            />
          )}
          {activeTab === 'geo-intelligence' && (
            <GeoIntelligenceView
              mission={activeMission}
              onMissionUpdated={(m) => handleMissionLoaded(m, false)}
            />
          )}
          {activeTab === 'agent-control' && (
            <AgentControlRoom
              mission={activeMission}
              onMissionUpdated={(m) => handleMissionLoaded(m, false)}
            />
          )}
          {activeTab === 'risk' && <RiskView mission={activeMission} />}
          {activeTab === 'response-planner' && (
            <ResponsePlannerView
              mission={activeMission}
              onMissionUpdated={(m) => handleMissionLoaded(m, false)}
            />
          )}
          {activeTab === 'reports' && <ReportsView mission={activeMission} />}
          {activeTab === 'evaluation' && <EvaluationView />}
        </main>
      </div>
    </div>
  );
}
