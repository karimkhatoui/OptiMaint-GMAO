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

export function toIsoDateInput(val: string | null | undefined): string {
  if (!val) return '';
  const trimmed = val.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const frMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  if (frMatch) return `${frMatch[3]}-${frMatch[2]}-${frMatch[1]}`;
  return '';
}

export function fromIsoDateInput(iso: string): string {
  if (!iso) return '';
  return formatDateFr(iso);
}

export function formatDateTimeFr(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const datePart = formatDateFr(dateStr);
  if (dateStr.length > 10) {
    const timePart = dateStr.slice(11, 16);
    if (/^\d{2}:\d{2}$/.test(timePart)) {
      return `${datePart} · ${timePart}`;
    }
  }
  return datePart;
}

export const SITE_OPTIONS = [
  { code: 'C10', label: 'RECETTE 6' },
  { code: 'H28', label: 'BHIRA' },
  { code: 'M11', label: 'MZINDA' },
  { code: 'Y13', label: 'ACX + MAGASIN' },
  { code: 'Y14', label: 'SKILLS + ECONOMAT + CERCLE + LOCAL OCY' },
  { code: 'Y15', label: 'BLOC ADMINISTRATIF' },
  { code: 'Y16', label: 'FOYER + CLUB' },
  { code: 'Y17', label: "CHÂTEAU D'EAU VILLE" },
  { code: 'Y18', label: 'RECETTE 1' },
  { code: 'Y19', label: 'POSTE ELECTRIQUE RECETTE 3' },
  { code: 'Y20', label: 'POSTE ELECTRIQUE RECETTE 9' },
  { code: 'Y21', label: 'POSTE CULTURE' },
  { code: 'Y22', label: 'CALCINATION' },
  { code: 'Y23', label: 'LAVERIE + SECHAGE + DECHARGEMENT' },
  { code: 'Y24', label: 'CONVOYER CALCINATION' },
  { code: 'Y25', label: 'STADE DAKHLA' },
  { code: 'Y26', label: 'STEP' },
  { code: 'Y27', label: 'CHÂTEAU POINT HAUT' },
] as const;

export function formatSiteLabel(site: { code: string; label: string }): string {
  return `${site.code} - ${site.label}`;
}

