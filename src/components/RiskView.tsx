import React from 'react';
import { CloudRain, ShieldAlert, Users } from 'lucide-react';
import type { MissionDetail } from '../types';
import { RiskBadge } from './RiskBadge';

interface RiskViewProps {
  mission: MissionDetail | null;
}

export const RiskView: React.FC<RiskViewProps> = ({ mission }) => {
  if (!mission || !mission.assessment?.risk) {
    return (
      <div className="bg-dl-panel border border-dl-border rounded-lg p-8 text-center">
        <h2 className="text-lg font-semibold text-dl-text">No Risk Breakdown Available</h2>
        <p className="text-sm text-dl-muted mt-1">
          Run an assessment first to inspect explainable risk factors, population exposure, and live weather.
        </p>
      </div>
    );
  }

  const { risk, population_exposure: pop, weather } = mission.assessment;

  return (
    <div className="space-y-6">
      <div className="border-b border-dl-border pb-4">
        <h1 className="text-xl font-semibold text-dl-text">
          Explainable Risk Scoring & Exposure Analytics
        </h1>
        <p className="text-xs text-dl-muted mt-0.5">
          Transparent weighted scoring model — every risk point traces back to empirical detections, telemetry, and live external feeds.
        </p>
      </div>

      {/* Top KPI Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
          <div className="flex items-center gap-2 text-xs text-dl-muted">
            <ShieldAlert className="w-4 h-4 text-dl-blue" aria-hidden="true" />
            Composite Risk Index
          </div>
          <div className="mt-2">
            <RiskBadge
              level={risk.level}
              score={risk.overall_score}
              className="text-2xl font-mono tabular-nums"
            />
          </div>
          <p className="text-xs text-dl-muted mt-2">
            Model Confidence: <span className="font-mono text-dl-text">{(risk.confidence * 100).toFixed(0)}%</span>
          </p>
          <p className="text-xs text-dl-muted mt-1">{risk.uncertainty_note}</p>
        </div>

        <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
          <div className="flex items-center gap-2 text-xs text-dl-muted">
            <Users className="w-4 h-4 text-dl-cyan" aria-hidden="true" />
            Population Exposure (Estimate)
          </div>
          {pop ? (
            <>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-3xl font-mono font-bold tabular-nums text-dl-text">
                  ~{pop.estimated_population.toLocaleString()}
                </span>
                <span className="text-xs text-dl-muted">
                  ({pop.range_low.toLocaleString()}–{pop.range_high.toLocaleString()})
                </span>
              </div>
              <p className="text-xs text-dl-blue mt-2">{pop.label}</p>
              <p className="text-xs text-dl-muted mt-1 font-mono">
                Area: {pop.affected_area_km2} km² · Source: {pop.source}
              </p>
            </>
          ) : (
            <p className="text-xs text-dl-muted mt-3">Population exposure unavailable.</p>
          )}
        </div>

        <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
          <div className="flex items-center gap-2 text-xs text-dl-muted">
            <CloudRain className="w-4 h-4 text-dl-blue" aria-hidden="true" />
            Incident Weather Conditions
          </div>
          {weather && weather.available ? (
            <>
              <div className="mt-2 text-2xl font-mono font-semibold text-dl-text tabular-nums">
                {weather.temperature_c ?? '--'}°C · {weather.wind_speed_kmh ?? '--'} km/h
              </div>
              <p className="text-xs text-dl-text mt-1">
                {weather.condition} · Precip: {weather.precipitation_mm ?? 0} mm
              </p>
              <p className="text-xs text-dl-muted mt-2 font-mono">
                {weather.source} · {new Date(weather.last_updated).toLocaleTimeString()}
              </p>
            </>
          ) : (
            <p className="text-xs text-dl-muted mt-3">
              {weather?.condition || 'Open-Meteo weather feed unavailable.'}
            </p>
          )}
        </div>
      </div>

      {/* Factor Breakdown Table */}
      <div className="bg-dl-panel border border-dl-border rounded-lg p-5">
        <h3 className="text-sm font-semibold text-dl-text pb-3 border-b border-dl-border">
          Factor-by-Factor Risk Score Breakdown
        </h3>
        <div className="overflow-x-auto mt-3">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-dl-border text-dl-muted">
                <th className="py-2.5 pr-4 font-medium">Factor</th>
                <th className="py-2.5 pr-4 font-medium">Weight</th>
                <th className="py-2.5 pr-4 font-medium">Raw Score</th>
                <th className="py-2.5 pr-4 font-medium">Contribution</th>
                <th className="py-2.5 font-medium">Empirical Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-dl-border/70">
              {risk.factors.map((f) => (
                <tr key={f.factor}>
                  <td className="py-3 pr-4 font-medium text-dl-text">{f.factor}</td>
                  <td className="py-3 pr-4 font-mono tabular-nums text-dl-text">
                    {(f.weight * 100).toFixed(0)}%
                  </td>
                  <td className="py-3 pr-4 font-mono tabular-nums text-dl-text">
                    {f.raw_score} / 100
                  </td>
                  <td className="py-3 pr-4 font-mono tabular-nums text-dl-cyan">
                    +{f.weighted_contribution.toFixed(1)} pts
                  </td>
                  <td className="py-3 text-dl-text">{f.evidence}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
