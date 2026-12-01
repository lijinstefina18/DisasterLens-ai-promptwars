import React from 'react';
import { AlertOctagon, AlertTriangle, CheckCircle2, Info } from 'lucide-react';

interface RiskBadgeProps {
  level: string;
  score?: number;
  className?: string;
}

export const RiskBadge: React.FC<RiskBadgeProps> = ({ level, score, className = '' }) => {
  const norm = level.toLowerCase();

  if (norm === 'critical') {
    return (
      <span className={`inline-flex items-center gap-1.5 font-semibold text-dl-red ${className}`}>
        <AlertOctagon className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>{score !== undefined ? `${score} / 100 · Critical Risk` : 'Critical'}</span>
      </span>
    );
  }

  if (norm === 'high') {
    return (
      <span className={`inline-flex items-center gap-1.5 font-semibold text-dl-amber ${className}`}>
        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>{score !== undefined ? `${score} / 100 · High Risk` : 'High'}</span>
      </span>
    );
  }

  if (norm === 'moderate') {
    return (
      <span className={`inline-flex items-center gap-1.5 font-semibold text-dl-blue ${className}`}>
        <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>{score !== undefined ? `${score} / 100 · Moderate Risk` : 'Moderate'}</span>
      </span>
    );
  }

  return (
    <span className={`inline-flex items-center gap-1.5 font-semibold text-dl-green ${className}`}>
      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>{score !== undefined ? `${score} / 100 · Low Risk` : 'Low'}</span>
    </span>
  );
};
