import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Edit3,
  Hospital,
  Navigation,
  PhoneCall,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import type { MissionDetail, PriorityZone } from '../types';
import { RiskBadge } from './RiskBadge';

interface ResponsePlannerViewProps {
  mission: MissionDetail | null;
  onMissionUpdated: (mission: MissionDetail) => void;
}

const INDIA_HELPLINES = [
  { code: '112', label: 'National Emergency (ERSS)' },
  { code: '100', label: 'Police Control Room' },
  { code: '101', label: 'Fire & Rescue Service' },
  { code: '102', label: 'Emergency Ambulance' },
  { code: '1070', label: 'NDMA / State Disaster Helpline' },
  { code: '1098', label: 'Childline Emergency' },
];

export const ResponsePlannerView: React.FC<ResponsePlannerViewProps> = ({
  mission,
  onMissionUpdated,
}) => {
  const [teams, setTeams] = useState(4);
  const [boats, setBoats] = useState(3);
  const [ambulances, setAmbulances] = useState(2);
  const [replanning, setReplanning] = useState(false);

  const [englishAlert, setEnglishAlert] = useState('');
  const [hindiAlert, setHindiAlert] = useState('');
  const [savingAlert, setSavingAlert] = useState(false);

  const [editingZone, setEditingZone] = useState<PriorityZone | null>(null);
  const [zoneActionText, setZoneActionText] = useState('');

  useEffect(() => {
    if (!mission?.response_plan) return;
    setTeams(mission.response_plan.resources_input.teams);
    setBoats(mission.response_plan.resources_input.boats);
    setAmbulances(mission.response_plan.resources_input.ambulances);
    setEnglishAlert(mission.response_plan.alerts.english);
    setHindiAlert(mission.response_plan.alerts.hindi);
  }, [mission?.id, mission?.response_plan?.alerts.english]);

  if (!mission || !mission.response_plan) {
    return (
      <div className="bg-dl-panel border border-dl-border rounded-lg p-8 text-center">
        <h2 className="text-lg font-semibold text-dl-text">No Response Plan Generated</h2>
        <p className="text-sm text-dl-muted mt-1">
          Upload imagery or run the DEMO mission to compute priority zones, resource allocation, and flood-aware routing.
        </p>
      </div>
    );
  }

  const plan = mission.response_plan;

  const handleReplan = async (e: React.FormEvent) => {
    e.preventDefault();
    setReplanning(true);
    try {
      const res = await fetch(`/api/missions/${mission.id}/replan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teams, boats, ambulances }),
      });
      const json = await res.json();
      if (res.ok && json.mission) onMissionUpdated(json.mission);
    } finally {
      setReplanning(false);
    }
  };

  const updateZoneApproval = async (
    zoneId: string,
    status: 'approved' | 'rejected' | 'modified',
    actionOverride?: string
  ) => {
    const res = await fetch(`/api/missions/${mission.id}/plan/zones/${zoneId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        approval_status: status,
        recommended_action: actionOverride,
      }),
    });
    const json = await res.json();
    if (res.ok && json.mission) {
      onMissionUpdated(json.mission);
      setEditingZone(null);
    }
  };

  const handleApproveAlert = async (approved: boolean) => {
    setSavingAlert(true);
    try {
      const res = await fetch(`/api/missions/${mission.id}/plan/approve-alert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          english: englishAlert,
          hindi: hindiAlert,
          approved,
        }),
      });
      const json = await res.json();
      if (res.ok && json.mission) onMissionUpdated(json.mission);
    } finally {
      setSavingAlert(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-dl-border pb-4">
        <div>
          <h1 className="text-xl font-semibold text-dl-text">
            Response Planner & Emergency Connect
          </h1>
          <p className="text-xs text-dl-amber mt-0.5 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            AI recommendation, not an official instruction. Operator approval required for all actions.
          </p>
        </div>
      </div>

      {/* Resource Supply Optimizer + Flood-Aware Routing Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleReplan}
          className="bg-dl-panel border border-dl-border rounded-lg p-5 space-y-4"
        >
          <div className="border-b border-dl-border pb-2.5">
            <h3 className="text-sm font-semibold text-dl-text">
              Operator-Entered Available Resources
            </h3>
            <p className="text-xs text-dl-muted">
              Allocations strictly stay within your declared available unit counts.
            </p>
          </div>
          <div className="grid grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-dl-muted mb-1">Rescue Teams</label>
              <input
                type="number"
                min={0}
                max={200}
                value={teams}
                onChange={(e) => setTeams(parseInt(e.target.value, 10) || 0)}
                className="w-full px-3 py-2 bg-dl-bg border border-dl-border rounded font-mono tabular-nums text-dl-text"
              />
            </div>
            <div>
              <label className="block text-dl-muted mb-1">Rescue Boats</label>
              <input
                type="number"
                min={0}
                max={200}
                value={boats}
                onChange={(e) => setBoats(parseInt(e.target.value, 10) || 0)}
                className="w-full px-3 py-2 bg-dl-bg border border-dl-border rounded font-mono tabular-nums text-dl-text"
              />
            </div>
            <div>
              <label className="block text-dl-muted mb-1">Ambulances</label>
              <input
                type="number"
                min={0}
                max={200}
                value={ambulances}
                onChange={(e) => setAmbulances(parseInt(e.target.value, 10) || 0)}
                className="w-full px-3 py-2 bg-dl-bg border border-dl-border rounded font-mono tabular-nums text-dl-text"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={replanning}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-dl-cyan text-[#0B1220] hover:bg-dl-cyan/90 rounded-md cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${replanning ? 'animate-spin' : ''}`} />
            {replanning ? 'Re-allocating...' : 'Recompute Resource Allocation'}
          </button>
        </form>

        {/* Flood-Aware Routing Card */}
        <div className="bg-dl-panel border border-dl-border rounded-lg p-5 space-y-3">
          <div className="flex items-center gap-2 border-b border-dl-border pb-2.5">
            <Navigation className="w-4 h-4 text-dl-green" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-dl-text">Flood-Aware Detour Routing</h3>
          </div>
          {plan.routes.length === 0 ? (
            <p className="text-xs text-dl-muted">No route computed for this mission.</p>
          ) : (
            plan.routes.map((r, i) => (
              <div key={i} className="text-xs space-y-1.5">
                <div className="font-medium text-dl-text">
                  {r.from_name} → {r.to_name}
                </div>
                <div className="font-mono tabular-nums text-dl-cyan">
                  Detour Distance: {r.detour_distance_km} km · Est. Drive: {r.detour_duration_min} min
                </div>
                <p className="text-dl-text">{r.note}</p>
                <p className="text-xs text-dl-muted font-mono">Source: {r.source}</p>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Ranked Priority Zones & Operator Approval */}
      <div className="bg-dl-panel border border-dl-border rounded-lg p-5 space-y-4">
        <div className="border-b border-dl-border pb-3">
          <h3 className="text-sm font-semibold text-dl-text">
            Ranked Priority Zones & Allocation (AI recommendation, not an official instruction)
          </h3>
        </div>

        <div className="space-y-4">
          {plan.priority_zones.map((z) => {
            const alloc = plan.allocations.find((a) => a.zone_id === z.id);
            return (
              <div
                key={z.id}
                className="p-4 bg-dl-bg border border-dl-border rounded-lg space-y-2.5"
              >
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-dl-text">
                      #{z.rank}. {z.name}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-dl-muted mt-1">
                      <span>{z.lat.toFixed(5)}, {z.lon.toFixed(5)}</span>
                      <RiskBadge level={z.severity} className="text-xs" />
                      <span>Confidence: {(z.confidence * 100).toFixed(0)}%</span>
                      <span>Status: {z.approval_status.toUpperCase()}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => updateZoneApproval(z.id, 'approved')}
                      className="px-2.5 py-1.5 text-xs font-semibold bg-dl-green text-[#0B1220] hover:bg-dl-green/90 rounded cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5 inline mr-1" />
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingZone(z);
                        setZoneActionText(z.recommended_action);
                      }}
                      className="px-2.5 py-1.5 text-xs font-semibold bg-dl-amber text-[#0B1220] hover:bg-dl-amber/90 rounded cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5 inline mr-1" />
                      Modify
                    </button>
                    <button
                      type="button"
                      onClick={() => updateZoneApproval(z.id, 'rejected')}
                      className="px-2.5 py-1.5 text-xs bg-dl-red/15 hover:bg-dl-red/25 text-dl-red border border-dl-red/40 rounded cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5 inline mr-1" />
                      Reject
                    </button>
                  </div>
                </div>

                <p className="text-xs text-dl-text">{z.reason}</p>
                <div className="text-xs text-dl-muted">
                  Evidence: {z.evidence.join(' · ')}
                </div>
                <div className="text-xs text-dl-cyan">
                  Recommended Action: {z.recommended_action}
                </div>
                {alloc && (
                  <div className="text-xs font-mono text-dl-text pt-1 border-t border-dl-border">
                    Allocated Units — Teams: {alloc.teams} · Boats: {alloc.boats} · Ambulances: {alloc.ambulances}
                  </div>
                )}
                <div className="text-xs text-dl-muted">Uncertainty: {z.uncertainty}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Nearby Emergency Facilities (OpenStreetMap Overpass / Nominatim) */}
      <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
        <div className="flex items-center justify-between pb-3 border-b border-dl-border">
          <h3 className="text-sm font-semibold text-dl-text flex items-center gap-2">
            <Hospital className="w-4 h-4 text-dl-green" aria-hidden="true" />
            Nearby Hospitals, Fire & Police Stations
          </h3>
          <span className="text-xs font-mono text-dl-muted">
            Source: OpenStreetMap
          </span>
        </div>

        {plan.facilities.length === 0 ? (
          <p className="text-xs text-dl-muted mt-4">
            No OSM facilities returned within 20 km (Overpass/Nominatim timed out or area lacks mapped nodes).
          </p>
        ) : (
          <div className="overflow-x-auto mt-3">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-dl-border text-dl-muted">
                  <th className="py-2 pr-3 font-medium">Facility Name</th>
                  <th className="py-2 pr-3 font-medium">Category</th>
                  <th className="py-2 pr-3 font-medium">Address / Location</th>
                  <th className="py-2 pr-3 font-medium">Distance</th>
                  <th className="py-2 font-medium">Source & Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-dl-border/70">
                {plan.facilities.map((f) => (
                  <tr key={f.id}>
                    <td className="py-2.5 pr-3 font-medium text-dl-text">{f.name}</td>
                    <td className="py-2.5 pr-3 text-dl-text">{f.category}</td>
                    <td className="py-2.5 pr-3 text-dl-muted">{f.address}</td>
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-dl-cyan">
                      {f.distance_km} km
                    </td>
                    <td className="py-2.5 text-dl-muted font-mono">
                      {f.source} · {new Date(f.last_updated).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Emergency Connect & Bilingual Responder Alert */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-dl-panel border border-dl-border rounded-lg p-5 space-y-4">
          <div className="border-b border-dl-border pb-2.5">
            <h3 className="text-sm font-semibold text-dl-text">
              Emergency Connect — Official India Helplines
            </h3>
            <p className="text-xs text-dl-muted mt-0.5">
              Click-to-call opens your device dialer. DisasterLens AI never contacts services automatically.
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {INDIA_HELPLINES.map((h) => (
              <a
                key={h.code}
                href={`tel:${h.code}`}
                className="flex flex-col p-3 rounded-lg bg-dl-bg border border-dl-border hover:border-dl-cyan transition-colors"
              >
                <span className="flex items-center gap-1.5 text-base font-mono font-bold text-dl-cyan">
                  <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" /> {h.code}
                </span>
                <span className="text-xs text-dl-text mt-1">{h.label}</span>
              </a>
            ))}
          </div>
        </div>

        <div className="bg-dl-panel border border-dl-border rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-dl-border pb-2.5">
            <h3 className="text-sm font-semibold text-dl-text">
              Bilingual Responder Alert Draft (English & Hindi)
            </h3>
            <span
              className={`inline-flex items-center gap-1 text-xs font-medium ${
                plan.alerts.approved ? 'text-dl-green' : 'text-dl-amber'
              }`}
            >
              {plan.alerts.approved ? (
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {plan.alerts.approved ? 'Operator Approved' : 'Pending Operator Approval'}
            </span>
          </div>

          <div className="space-y-2.5 text-xs">
            <div>
              <label className="block text-dl-muted mb-1">English Dispatch Draft</label>
              <textarea
                rows={3}
                value={englishAlert}
                onChange={(e) => setEnglishAlert(e.target.value)}
                className="w-full p-2.5 bg-dl-bg border border-dl-border rounded text-dl-text"
              />
            </div>
            <div>
              <label className="block text-dl-muted mb-1">Hindi Dispatch Draft (हिन्दी)</label>
              <textarea
                rows={3}
                value={hindiAlert}
                onChange={(e) => setHindiAlert(e.target.value)}
                className="w-full p-2.5 bg-dl-bg border border-dl-border rounded text-dl-text"
              />
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-xs text-dl-muted">
                Operator must approve before manual copy/dispatch. Never auto-sent.
              </span>
              <button
                type="button"
                disabled={savingAlert}
                onClick={() => handleApproveAlert(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-dl-green text-[#0B1220] hover:bg-dl-green/90 rounded cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {savingAlert ? 'Saving...' : 'Approve Draft for Manual Dispatch'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Modify Zone Modal */}
      {editingZone && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-dl-panel border border-dl-border rounded-lg p-5 space-y-4">
            <h3 className="text-sm font-semibold text-dl-text">
              Modify Recommendation — {editingZone.name}
            </h3>
            <textarea
              rows={4}
              value={zoneActionText}
              onChange={(e) => setZoneActionText(e.target.value)}
              className="w-full p-3 text-xs bg-dl-bg border border-dl-border rounded text-dl-text"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingZone(null)}
                className="px-3 py-1.5 text-xs bg-dl-bg border border-dl-border text-dl-text rounded cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => updateZoneApproval(editingZone.id, 'modified', zoneActionText)}
                className="px-4 py-1.5 text-xs font-semibold bg-dl-cyan text-[#0B1220] hover:bg-dl-cyan/90 rounded cursor-pointer"
              >
                Save Modified Plan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
