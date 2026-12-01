import type {
  Criticality,
  EquipmentStatus,
  InterventionPriority,
  InterventionStatus,
  InterventionType,
  UserRole,
} from '../types/gmao.ts';

export const EQUIPMENT_STATUS_META: Record<
  EquipmentStatus,
  { label: string; textClass: string; markClass: string }
> = {
  operational: {
    label: 'Opérationnel',
    textClass: 'text-emerald-700',
    markClass: 'bg-emerald-600',
  },
  maintenance: {
    label: 'En maintenance',
    textClass: 'text-amber-700',
    markClass: 'bg-amber-600',
  },
  breakdown: {
    label: 'En panne',
    textClass: 'text-red-700',
    markClass: 'bg-red-600',
  },
  retired: {
    label: 'Hors service',
    textClass: 'text-slate-500',
    markClass: 'bg-slate-400',
  },
};

export const CRITICALITY_LABELS: Record<Criticality, string> = {
  high: 'Critique',
  medium: 'Standard',
  low: 'Secondaire',
};

export const INTERVENTION_STATUS_META: Record<
  InterventionStatus,
  { label: string; textClass: string; markClass: string }
> = {
  planned: {
    label: 'Planifiée',
    textClass: 'text-blue-700',
    markClass: 'bg-blue-700',
  },
  in_progress: {
    label: 'En cours',
    textClass: 'text-amber-700',
    markClass: 'bg-amber-600',
  },
  completed: {
    label: 'Clôturée',
    textClass: 'text-emerald-700',
    markClass: 'bg-emerald-600',
  },
  cancelled: {
    label: 'Annulée',
    textClass: 'text-slate-500',
    markClass: 'bg-slate-400',
  },
};

export const INTERVENTION_TYPE_LABELS: Record<InterventionType, string> = {
  corrective: 'Corrective',
  preventive: 'Préventive',
  inspection: 'Inspection',
};

export const PRIORITY_META: Record<InterventionPriority, { label: string; textClass: string }> = {
  urgent: { label: 'Urgente', textClass: 'text-red-700 font-semibold' },
  high: { label: 'Haute', textClass: 'text-amber-700 font-medium' },
  normal: { label: 'Normale', textClass: 'text-slate-700' },
  low: { label: 'Basse', textClass: 'text-slate-500' },
};

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Administrateur',
  manager: 'Responsable Maintenance',
  technician: 'Technicien Terrain',
};

export function formatMinutes(mins: number): string {
  if (!mins || mins <= 0) return '—';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} min`;
  return `${h}h ${String(m).padStart(2, '0')}`;
}

export function formatCurrency(val: number): string {
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
  }).format(val);
}

export function formatDateFr(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const clean = dateStr.slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}
