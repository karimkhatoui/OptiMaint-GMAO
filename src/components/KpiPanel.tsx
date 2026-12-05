import ExcelJS from 'exceljs';
import { Calculator, Download, FileText, RotateCcw } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { SITE_OPTIONS, formatDateFr, formatMinutes } from '../lib/format.ts';
import { exportElementToPdf } from '../lib/pdfExport.ts';
import type {
  Equipment,
  GmaoStats,
  Intervention,
  MaintenancePlan,
  SparePart,
  User,
} from '../types/gmao.ts';

interface KpiPanelProps {
  equipments: Equipment[];
  interventions: Intervention[];
  parts: SparePart[];
  plans: MaintenancePlan[];
  users: User[];
  stats: GmaoStats | null;
}

type KpiTab = 'live' | 'calculator';
type PeriodFilter = 'all' | 'year_2026' | 'last_90' | 'last_30' | 'custom';
type DisciplineFilter = 'all' | 'videosurveillance' | 'access_control' | 'other';

interface KpiMetricRow {
  id: string;
  name: string;
  formula: string;
  sourceDetail: string;
  valueDisplay: string;
  targetDisplay: string;
  status: 'ok' | 'warn' | 'crit' | 'info';
  statusLabel: string;
}

function classifyEquipmentDiscipline(eq: Equipment): 'videosurveillance' | 'access_control' | 'other' {
  const txt = `${eq.category} ${eq.name} ${eq.code}`.toLowerCase();
  if (
    txt.includes('accès') ||
    txt.includes('acces') ||
    txt.includes('badge') ||
    txt.includes('tambour') ||
    txt.includes('lecteur') ||
    txt.includes('interphon') ||
    txt.includes('utl')
  ) {
    return 'access_control';
  }
  if (
    txt.includes('vidéo') ||
    txt.includes('video') ||
    txt.includes('cam') ||
    txt.includes('coffret') ||
    txt.includes('genetec') ||
    txt.includes('acic') ||
    txt.includes('prysm') ||
    txt.includes('vigidev') ||
    txt.includes('dss') ||
    txt.includes('planar') ||
    txt.includes('matrice') ||
    txt.includes("mur d'image") ||
    txt.includes('opérateur') ||
    txt.includes('superviseur') ||
    txt.includes('administrateur') ||
    txt.includes('nvr') ||
    txt.includes('pcs')
  ) {
    return 'videosurveillance';
  }
  return 'other';
}

function formatHours(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return '—';
  if (hours >= 100) return `${hours.toFixed(0)} h`;
  return `${hours.toFixed(1)} h`;
}

function triggerExcelDownload(buffer: ArrayBuffer, filename: string) {
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const STATUS_TEXT_CLASS: Record<KpiMetricRow['status'], string> = {
  ok: 'text-emerald-700 font-semibold',
  warn: 'text-amber-700 font-semibold',
  crit: 'text-red-700 font-semibold',
  info: 'text-slate-700 font-medium',
};

export function KpiPanel({
  equipments,
  interventions,
  parts,
  plans,
  users,
}: KpiPanelProps) {
  const [activeTab, setActiveTab] = useState<KpiTab>('live');
  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>('all');
  const [customStart, setCustomStart] = useState('2026-01-01');
  const [customEnd, setCustomEnd] = useState('2026-12-31');
  const [disciplineFilter, setDisciplineFilter] = useState<DisciplineFilter>('all');
  const [siteFilter, setSiteFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');

  // Configurable calculation parameters
  const [operatingHoursPerDay, setOperatingHoursPerDay] = useState<number>(24);
  const [targetAvailability, setTargetAvailability] = useState<number>(95);
  const [targetMttrMinutes, setTargetMttrMinutes] = useState<number>(120);
  const [targetPreventivePct, setTargetPreventivePct] = useState<number>(75);

  const [exportingPdf, setExportingPdf] = useState(false);
  const kpiPdfRef = useRef<HTMLDivElement>(null);

  const equipmentMap = useMemo(() => {
    const map = new Map<number, Equipment>();
    for (const eq of equipments) map.set(eq.id, eq);
    return map;
  }, [equipments]);

  const availableSites = useMemo(() => {
    return SITE_OPTIONS.map((s) => ({ code: s.code, label: `${s.code} - ${s.label}` }));
  }, []);

  const availableTypes = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const eq of equipments) {
      const raw = (eq.name || '').trim();
      if (!raw) continue;
      const key = raw.toLowerCase();
      const existing = counts.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(key, { label: raw, count: 1 });
      }
    }
    return Array.from(counts.entries())
      .map(([key, v]) => ({ key, label: v.label, count: v.count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'fr'));
  }, [equipments]);

  // Determine period day span and date boundaries
  const periodBounds = useMemo(() => {
    const today = '2026-12-05';
    if (periodFilter === 'last_30') {
      return { start: '2026-11-05', end: today, days: 30, label: '30 derniers jours' };
    }
    if (periodFilter === 'last_90') {
      return { start: '2026-09-06', end: today, days: 90, label: '90 derniers jours' };
    }
    if (periodFilter === 'year_2026') {
      return { start: '2026-01-01', end: '2026-12-31', days: 365, label: 'Année 2026' };
    }
    if (periodFilter === 'custom') {
      const s = new Date(`${customStart}T00:00:00Z`).getTime();
      const e = new Date(`${customEnd}T00:00:00Z`).getTime();
      const diffDays = Number.isFinite(s) && Number.isFinite(e) && e >= s
        ? Math.max(1, Math.round((e - s) / 86400000) + 1)
        : 30;
      return {
        start: customStart,
        end: customEnd,
        days: diffDays,
        label: `Du ${formatDateFr(customStart)} au ${formatDateFr(customEnd)}`,
      };
    }
    // 'all': calculate span from earliest scheduled date to latest (minimum 30 days)
    const dates = interventions
      .map((i) => i.scheduled_date?.slice(0, 10))
      .filter((d): d is string => Boolean(d && /^\d{4}-\d{2}-\d{2}$/.test(d)))
      .sort();
    const minDate = dates[0] ?? '2026-01-01';
    const maxDate = dates[dates.length - 1] ?? today;
    const s = new Date(`${minDate}T00:00:00Z`).getTime();
    const e = new Date(`${maxDate}T00:00:00Z`).getTime();
    const span = Number.isFinite(s) && Number.isFinite(e) && e >= s
      ? Math.max(30, Math.round((e - s) / 86400000) + 1)
      : 90;
    return { start: '', end: '', days: span, label: 'Toutes périodes' };
  }, [periodFilter, customStart, customEnd, interventions]);

  // Filtered datasets
  const filteredEquipments = useMemo(() => {
    return equipments.filter((eq) => {
      if (disciplineFilter !== 'all' && classifyEquipmentDiscipline(eq) !== disciplineFilter) {
        return false;
      }
      if (siteFilter !== 'all') {
        const loc = (eq.location || '').toUpperCase();
        if (!loc.includes(siteFilter.toUpperCase())) return false;
      }
      if (typeFilter !== 'all') {
        if ((eq.name || '').trim().toLowerCase() !== typeFilter) return false;
      }
      return true;
    });
  }, [equipments, disciplineFilter, siteFilter, typeFilter]);

  const filteredInterventions = useMemo(() => {
    return interventions.filter((item) => {
      const eq = equipmentMap.get(item.equipment_id);
      if (disciplineFilter !== 'all') {
        const isAccess =
          item.preventive_n2?.equipment_group === 'access_control' ||
          item.corrective_pv?.intervention_category === 'access_control' ||
          (eq ? classifyEquipmentDiscipline(eq) === 'access_control' : false);
        const isVideo =
          item.preventive_n2?.equipment_group === 'videosurveillance' ||
          item.corrective_pv?.intervention_category === 'videosurveillance' ||
          (eq ? classifyEquipmentDiscipline(eq) === 'videosurveillance' : false);
        if (disciplineFilter === 'access_control' && !isAccess) return false;
        if (disciplineFilter === 'videosurveillance' && !isVideo) return false;
        if (disciplineFilter === 'other' && (isAccess || isVideo)) return false;
      }

      if (siteFilter !== 'all') {
        const siteStr = `${item.site_name || ''} ${item.equipment_location || ''} ${eq?.location || ''}`.toUpperCase();
        if (!siteStr.includes(siteFilter.toUpperCase())) return false;
      }

      if (typeFilter !== 'all') {
        const eqType = (eq?.name || item.equipment_name || '').trim().toLowerCase();
        if (eqType !== typeFilter) return false;
      }

      if (periodBounds.start && periodBounds.end) {
        const d = item.scheduled_date.slice(0, 10);
        if (d < periodBounds.start || d > periodBounds.end) return false;
      }

      return true;
    });
  }, [interventions, equipmentMap, disciplineFilter, siteFilter, typeFilter, periodBounds]);

  const filteredPlans = useMemo(() => {
    const eqIds = new Set(filteredEquipments.map((e) => e.id));
    return plans.filter((p) => {
      if (p.active === false) return false;
      if (disciplineFilter !== 'all' || siteFilter !== 'all' || typeFilter !== 'all') {
        return eqIds.has(p.equipment_id);
      }
      return true;
    });
  }, [plans, filteredEquipments, disciplineFilter, siteFilter, typeFilter]);

  // Core GMAO KPI Calculations
  const computed = useMemo(() => {
    const activeEquipments = filteredEquipments.filter((e) => e.status !== 'retired');
    const totalEq = filteredEquipments.length;
    const activeFleetCount = activeEquipments.length;
    const operationalEq = activeEquipments.filter((e) => e.status === 'operational').length;
    const maintenanceEq = activeEquipments.filter((e) => e.status === 'maintenance').length;
    const breakdownEq = activeEquipments.filter((e) => e.status === 'breakdown').length;
    const parcAvailabilityPct = activeFleetCount > 0 ? (operationalEq / activeFleetCount) * 100 : 100;

    const nonCancelled = filteredInterventions.filter((i) => i.status !== 'cancelled');
    const completed = nonCancelled.filter((i) => i.status === 'completed');
    const open = nonCancelled.filter((i) => i.status === 'planned' || i.status === 'in_progress');
    const urgentOpen = open.filter((i) => i.priority === 'urgent').length;

    const correctiveAll = nonCancelled.filter((i) => i.type === 'corrective');
    const correctiveCompleted = correctiveAll.filter((i) => i.status === 'completed');
    const correctiveOpen = correctiveAll.filter((i) => i.status === 'planned' || i.status === 'in_progress');
    const preventiveAll = nonCancelled.filter((i) => i.type === 'preventive');
    const preventiveCompleted = preventiveAll.filter((i) => i.status === 'completed');
    const inspectionAll = nonCancelled.filter((i) => i.type === 'inspection');

    // Downtime / Repair time
    const correctiveDurationSource = correctiveCompleted.length > 0 ? correctiveCompleted : correctiveAll;
    const totalCorrectiveMinutes = correctiveDurationSource.reduce(
      (sum, i) => sum + (i.duration_minutes || 0),
      0
    );
    const totalCorrectiveHours = totalCorrectiveMinutes / 60;
    const mttrMinutes =
      correctiveCompleted.length > 0
        ? Math.round(
            correctiveCompleted.reduce((sum, i) => sum + (i.duration_minutes || 0), 0) /
              correctiveCompleted.length
          )
        : correctiveAll.length > 0
          ? Math.round(totalCorrectiveMinutes / correctiveAll.length)
          : 0;
    const mttrHours = mttrMinutes / 60;

    const globalAvgMinutes =
      completed.length > 0
        ? Math.round(completed.reduce((sum, i) => sum + (i.duration_minutes || 0), 0) / completed.length)
        : 0;

    // Operating time & MTBF
    const activeAssetCount = Math.max(1, activeFleetCount || totalEq);
    const theoreticalOperatingHours = activeAssetCount * periodBounds.days * Math.max(1, operatingHoursPerDay);
    const netOperatingHours = Math.max(0, theoreticalOperatingHours - totalCorrectiveHours);
    const failureCount = correctiveAll.length;
    const mtbfHours = failureCount > 0 ? netOperatingHours / failureCount : null;
    const failureRatePer1000h = mtbfHours && mtbfHours > 0 ? 1000 / mtbfHours : 0;

    // Operational time availability & Intrinsic Availability D = MTBF / (MTBF + MTTR)
    const timeAvailabilityPct =
      theoreticalOperatingHours > 0 ? (netOperatingHours / theoreticalOperatingHours) * 100 : 100;
    const intrinsicAvailabilityPct =
      mtbfHours !== null && mtbfHours + mttrHours > 0
        ? (mtbfHours / (mtbfHours + mttrHours)) * 100
        : 100;

    // Preventive ratio
    const prevPlusCorr = preventiveAll.length + correctiveAll.length;
    const preventiveRatioPct = prevPlusCorr > 0 ? (preventiveAll.length / prevPlusCorr) * 100 : 100;

    // Schedule compliance (TRP)
    const todayIso = '2026-12-05';
    const plansOnTime = filteredPlans.filter((p) => p.next_due_date >= todayIso).length;
    const scheduleCompliancePct =
      filteredPlans.length > 0
        ? (plansOnTime / filteredPlans.length) * 100
        : preventiveAll.length > 0
          ? (preventiveCompleted.length / preventiveAll.length) * 100
          : 100;

    // Work order closure rate
    const closureRatePct = nonCancelled.length > 0 ? (completed.length / nonCancelled.length) * 100 : 100;

    // Stock health
    const totalStockRefs = parts.length;
    const lowStockRefs = parts.filter((p) => p.quantity <= p.min_threshold).length;
    const stockAvailabilityPct =
      totalStockRefs > 0 ? ((totalStockRefs - lowStockRefs) / totalStockRefs) * 100 : 100;

    const kpiRows: KpiMetricRow[] = [
      {
        id: 'failure_count',
        name: 'Nombre de pannes (défaillances)',
        formula: '∑ OT correctifs non annulés sur la période',
        sourceDetail: `${correctiveOpen.length} en cours · ${correctiveCompleted.length} clôturée(s) · ${breakdownEq} matériel(s) en panne`,
        valueDisplay: `${failureCount} panne(s)`,
        targetDisplay: 'Suivi continu',
        status: breakdownEq > 0 ? 'crit' : correctiveOpen.length > 0 ? 'warn' : 'ok',
        statusLabel:
          breakdownEq > 0
            ? `${breakdownEq} matériel(s) arrêté(s)`
            : correctiveOpen.length > 0
              ? `${correctiveOpen.length} en cours`
              : 'Aucune panne active',
      },
      {
        id: 'availability_parc',
        name: 'Disponibilité des matériels (parc)',
        formula: 'Matériels opérationnels ÷ Parc actif × 100',
        sourceDetail: `${operationalEq} / ${activeFleetCount} matériels (${maintenanceEq} en maint. · ${breakdownEq} en panne)`,
        valueDisplay: `${parcAvailabilityPct.toFixed(1)}%`,
        targetDisplay: `≥ ${targetAvailability}%`,
        status:
          parcAvailabilityPct >= targetAvailability
            ? 'ok'
            : parcAvailabilityPct >= targetAvailability - 10
              ? 'warn'
              : 'crit',
        statusLabel: parcAvailabilityPct >= targetAvailability ? 'Conforme' : 'Sous objectif',
      },
      {
        id: 'availability_time',
        name: 'Disponibilité opérationnelle (temps de marche)',
        formula: '(Temps requis − Temps d’arrêt pannes) ÷ Temps requis × 100',
        sourceDetail: `${Math.round(netOperatingHours)} h utiles / ${Math.round(theoreticalOperatingHours)} h (${formatMinutes(totalCorrectiveMinutes)} d’arrêt)`,
        valueDisplay: `${timeAvailabilityPct.toFixed(2)}%`,
        targetDisplay: `≥ ${targetAvailability}%`,
        status: timeAvailabilityPct >= targetAvailability ? 'ok' : 'warn',
        statusLabel: timeAvailabilityPct >= targetAvailability ? 'Conforme' : 'À surveiller',
      },
      {
        id: 'availability_intrinsic',
        name: 'Disponibilité intrinsèque (MTBF / MTTR)',
        formula: 'MTBF ÷ (MTBF + MTTR) × 100',
        sourceDetail:
          mtbfHours !== null
            ? `MTBF ${formatHours(mtbfHours)} · MTTR ${formatHours(mttrHours)}`
            : 'Aucune panne corrective enregistrée',
        valueDisplay: `${intrinsicAvailabilityPct.toFixed(2)}%`,
        targetDisplay: `≥ ${targetAvailability}%`,
        status: intrinsicAvailabilityPct >= targetAvailability ? 'ok' : 'warn',
        statusLabel: intrinsicAvailabilityPct >= targetAvailability ? 'Conforme' : 'À surveiller',
      },
      {
        id: 'mtbf',
        name: 'MTBF (Temps Moyen Entre Pannes)',
        formula: '(Nb équipements × Jours × Heures/j − Arrêt) ÷ Nb pannes',
        sourceDetail: `${Math.round(netOperatingHours)} h fonct. ÷ ${failureCount} panne(s)`,
        valueDisplay: mtbfHours !== null ? formatHours(mtbfHours) : '∞ (0 panne)',
        targetDisplay: '≥ 250 h',
        status: mtbfHours === null || mtbfHours >= 250 ? 'ok' : mtbfHours >= 120 ? 'warn' : 'crit',
        statusLabel: mtbfHours === null || mtbfHours >= 250 ? 'Nominal' : 'Fiabilité faible',
      },
      {
        id: 'mttr',
        name: 'MTTR (Temps Moyen de Réparation)',
        formula: '∑ Durées correctives ÷ Nb pannes réparées',
        sourceDetail: `${totalCorrectiveMinutes} min sur ${Math.max(1, correctiveDurationSource.length)} corrective(s)`,
        valueDisplay: mttrMinutes > 0 ? formatMinutes(mttrMinutes) : '0 min',
        targetDisplay: `≤ ${formatMinutes(targetMttrMinutes)}`,
        status: mttrMinutes <= targetMttrMinutes ? 'ok' : mttrMinutes <= targetMttrMinutes * 1.5 ? 'warn' : 'crit',
        statusLabel: mttrMinutes <= targetMttrMinutes ? 'Conforme' : 'Délai élevé',
      },
      {
        id: 'failure_rate',
        name: 'Taux de défaillance (λ)',
        formula: '1 000 ÷ MTBF (pannes / 1 000 h)',
        sourceDetail: `${failureCount} défaillance(s) sur ${Math.round(netOperatingHours)} h`,
        valueDisplay: `${failureRatePer1000h.toFixed(2)} / 1000h`,
        targetDisplay: '≤ 4,00 / 1000h',
        status: failureRatePer1000h <= 4 ? 'ok' : 'warn',
        statusLabel: failureRatePer1000h <= 4 ? 'Maîtrisé' : 'Élevé',
      },
      {
        id: 'preventive_ratio',
        name: 'Taux de maintenance préventive',
        formula: 'OT Préventifs ÷ (OT Préventifs + OT Correctifs) × 100',
        sourceDetail: `${preventiveAll.length} prév. / ${prevPlusCorr} OT (${inspectionAll.length} insp.)`,
        valueDisplay: `${preventiveRatioPct.toFixed(1)}%`,
        targetDisplay: `≥ ${targetPreventivePct}%`,
        status: preventiveRatioPct >= targetPreventivePct ? 'ok' : preventiveRatioPct >= 50 ? 'warn' : 'crit',
        statusLabel: preventiveRatioPct >= targetPreventivePct ? 'Conforme' : 'Correctif dominant',
      },
      {
        id: 'schedule_compliance',
        name: 'Respect du planning préventif (TRP)',
        formula: 'Gammes à échéance respectée ÷ Total gammes actives × 100',
        sourceDetail: `${plansOnTime} / ${filteredPlans.length} gammes à jour`,
        valueDisplay: `${scheduleCompliancePct.toFixed(1)}%`,
        targetDisplay: '≥ 90%',
        status: scheduleCompliancePct >= 90 ? 'ok' : scheduleCompliancePct >= 75 ? 'warn' : 'crit',
        statusLabel: scheduleCompliancePct >= 90 ? 'Conforme' : 'Retards détectés',
      },
      {
        id: 'closure_rate',
        name: 'Taux de clôture des OT (Backlog)',
        formula: 'OT clôturés ÷ Total OT actifs × 100',
        sourceDetail: `${completed.length} clôturés · ${open.length} ouverts (${urgentOpen} urg.)`,
        valueDisplay: `${closureRatePct.toFixed(1)}%`,
        targetDisplay: '≥ 80%',
        status: closureRatePct >= 80 ? 'ok' : closureRatePct >= 50 ? 'warn' : 'crit',
        statusLabel: `${open.length} en backlog`,
      },
    ];

    return {
      totalEq,
      activeFleetCount,
      operationalEq,
      maintenanceEq,
      breakdownEq,
      parcAvailabilityPct,
      timeAvailabilityPct,
      intrinsicAvailabilityPct,
      mtbfHours,
      mttrMinutes,
      globalAvgMinutes,
      failureCount,
      correctiveOpenCount: correctiveOpen.length,
      correctiveCompletedCount: correctiveCompleted.length,
      totalCorrectiveMinutes,
      failureRatePer1000h,
      preventiveRatioPct,
      preventiveCount: preventiveAll.length,
      correctiveCount: correctiveAll.length,
      scheduleCompliancePct,
      closureRatePct,
      openCount: open.length,
      urgentOpen,
      completedCount: completed.length,
      stockAvailabilityPct,
      lowStockRefs,
      totalStockRefs,
      theoreticalOperatingHours,
      netOperatingHours,
      kpiRows,
    };
  }, [
    filteredEquipments,
    filteredInterventions,
    filteredPlans,
    parts,
    periodBounds,
    operatingHoursPerDay,
    targetAvailability,
    targetMttrMinutes,
    targetPreventivePct,
  ]);

  // Per-discipline breakdown (Nombre de pannes & Disponibilité du matériel)
  const disciplineBreakdown = useMemo(() => {
    const groups: Array<{
      key: 'videosurveillance' | 'access_control' | 'other';
      label: string;
    }> = [
      { key: 'videosurveillance', label: 'Vidéosurveillance (VS)' },
      { key: 'access_control', label: 'Contrôle d’accès (CA)' },
      { key: 'other', label: 'Réseau, Énergie & Infrastructure' },
    ];

    return groups
      .map((g) => {
        const eqs = filteredEquipments.filter(
          (e) => e.status !== 'retired' && classifyEquipmentDiscipline(e) === g.key
        );
        const eqIds = new Set(eqs.map((e) => e.id));
        const op = eqs.filter((e) => e.status === 'operational').length;
        const maint = eqs.filter((e) => e.status === 'maintenance').length;
        const brk = eqs.filter((e) => e.status === 'breakdown').length;
        const parcAvail = eqs.length > 0 ? (op / eqs.length) * 100 : 100;

        const corr = filteredInterventions.filter((i) => {
          if (i.status === 'cancelled' || i.type !== 'corrective') return false;
          const pvCat = i.corrective_pv?.intervention_category;
          if (pvCat === 'access_control' || pvCat === 'videosurveillance') {
            return pvCat === g.key;
          }
          const eq = equipmentMap.get(i.equipment_id);
          const inferred = eq ? classifyEquipmentDiscipline(eq) : 'other';
          return inferred === g.key || eqIds.has(i.equipment_id);
        });

        const downMins = corr.reduce((s, i) => s + (i.duration_minutes || 0), 0);
        const downHours = downMins / 60;
        const reqHours = Math.max(1, eqs.length) * periodBounds.days * Math.max(1, operatingHoursPerDay);
        const netHours = Math.max(0, reqHours - downHours);
        const mttrMins = corr.length > 0 ? Math.round(downMins / corr.length) : 0;
        const mtbfHrs = corr.length > 0 ? netHours / corr.length : null;
        const timeAvail = reqHours > 0 ? (netHours / reqHours) * 100 : 100;

        return {
          key: g.key,
          label: g.label,
          total: eqs.length,
          operational: op,
          maintenance: maint,
          breakdown: brk,
          parcAvail,
          failureCount: corr.length,
          downMins,
          mtbfHrs,
          mttrMins,
          timeAvail,
        };
      })
      .filter((row) => row.key !== 'other' || row.total > 0 || row.failureCount > 0);
  }, [filteredEquipments, filteredInterventions, equipmentMap, periodBounds, operatingHoursPerDay]);

  // Per-equipment KPI breakdown
  const equipmentBreakdown = useMemo(() => {
    const periodHours = periodBounds.days * Math.max(1, operatingHoursPerDay);
    return filteredEquipments
      .map((eq) => {
        const eqInts = filteredInterventions.filter((i) => i.equipment_id === eq.id && i.status !== 'cancelled');
        const corr = eqInts.filter((i) => i.type === 'corrective');
        const prev = eqInts.filter((i) => i.type === 'preventive');
        const downMins = corr.reduce((s, i) => s + (i.duration_minutes || 0), 0);
        const downHours = downMins / 60;
        const eqMttr = corr.length > 0 ? Math.round(downMins / corr.length) : 0;
        const eqMtbf = corr.length > 0 ? Math.max(0, periodHours - downHours) / corr.length : null;
        const eqAvail =
          eq.status === 'breakdown'
            ? 0
            : eqMtbf !== null && eqMtbf + eqMttr / 60 > 0
              ? (eqMtbf / (eqMtbf + eqMttr / 60)) * 100
              : 100;
        return {
          eq,
          totalCount: eqInts.length,
          corrCount: corr.length,
          prevCount: prev.length,
          downMins,
          eqMttr,
          eqMtbf,
          eqAvail,
        };
      })
      .sort((a, b) => {
        const aRank = a.eq.status === 'breakdown' ? 0 : a.eq.status === 'maintenance' ? 1 : 2;
        const bRank = b.eq.status === 'breakdown' ? 0 : b.eq.status === 'maintenance' ? 1 : 2;
        if (aRank !== bRank) return aRank - bRank;
        if (b.corrCount !== a.corrCount) return b.corrCount - a.corrCount;
        return a.eq.code.localeCompare(b.eq.code);
      });
  }, [filteredEquipments, filteredInterventions, periodBounds, operatingHoursPerDay]);

  // Per-technician KPI breakdown
  const technicianBreakdown = useMemo(() => {
    const techs = users.filter((u) => u.role === 'technician' || u.role === 'manager');
    return techs
      .map((u) => {
        const tInts = filteredInterventions.filter((i) => i.technician_id === u.id && i.status !== 'cancelled');
        const completed = tInts.filter((i) => i.status === 'completed');
        const prev = tInts.filter((i) => i.type === 'preventive').length;
        const corr = tInts.filter((i) => i.type === 'corrective').length;
        const totalMins = completed.reduce((s, i) => s + (i.duration_minutes || 0), 0);
        const avgMins = completed.length > 0 ? Math.round(totalMins / completed.length) : 0;
        const rate = tInts.length > 0 ? (completed.length / tInts.length) * 100 : 0;
        return {
          user: u,
          assigned: tInts.length,
          completed: completed.length,
          prev,
          corr,
          totalHours: totalMins / 60,
          avgMins,
          rate,
        };
      })
      .filter((row) => row.assigned > 0 || row.user.role === 'technician');
  }, [users, filteredInterventions]);

  // Interactive Manual Simulator State
  const [simEquipments, setSimEquipments] = useState<number>(6);
  const [simDays, setSimDays] = useState<number>(30);
  const [simHoursPerDay, setSimHoursPerDay] = useState<number>(24);
  const [simFailures, setSimFailures] = useState<number>(3);
  const [simDowntimeHours, setSimDowntimeHours] = useState<number>(5.5);
  const [simPrevPlanned, setSimPrevPlanned] = useState<number>(12);
  const [simPrevCompleted, setSimPrevCompleted] = useState<number>(11);

  function prefillCalculatorFromGmao() {
    setSimEquipments(Math.max(1, computed.totalEq));
    setSimDays(periodBounds.days);
    setSimHoursPerDay(operatingHoursPerDay);
    setSimFailures(computed.failureCount);
    const totalCorrHrs =
      Math.round(
        ((filteredInterventions
          .filter((i) => i.type === 'corrective' && i.status !== 'cancelled')
          .reduce((s, i) => s + (i.duration_minutes || 0), 0)) /
          60) *
          100
      ) / 100;
    setSimDowntimeHours(totalCorrHrs);
    setSimPrevPlanned(Math.max(computed.preventiveCount, filteredPlans.length));
    setSimPrevCompleted(
      filteredInterventions.filter((i) => i.type === 'preventive' && i.status === 'completed').length
    );
  }

  function resetCalculatorDefaults() {
    setSimEquipments(6);
    setSimDays(30);
    setSimHoursPerDay(24);
    setSimFailures(3);
    setSimDowntimeHours(5.5);
    setSimPrevPlanned(12);
    setSimPrevCompleted(11);
  }

  const simResults = useMemo(() => {
    const theoreticalHours = Math.max(0, simEquipments * simDays * simHoursPerDay);
    const netHours = Math.max(0, theoreticalHours - simDowntimeHours);
    const mtbf = simFailures > 0 ? netHours / simFailures : null;
    const mttrHours = simFailures > 0 ? simDowntimeHours / simFailures : 0;
    const mttrMins = Math.round(mttrHours * 60);
    const availPct = mtbf !== null && mtbf + mttrHours > 0 ? (mtbf / (mtbf + mttrHours)) * 100 : 100;
    const lambda = mtbf && mtbf > 0 ? 1000 / mtbf : 0;
    const totalActions = simPrevCompleted + simFailures;
    const preventivePct = totalActions > 0 ? (simPrevCompleted / totalActions) * 100 : 100;
    const trpPct = simPrevPlanned > 0 ? Math.min(100, (simPrevCompleted / simPrevPlanned) * 100) : 100;
    return {
      theoreticalHours,
      netHours,
      mtbf,
      mttrHours,
      mttrMins,
      availPct,
      lambda,
      preventivePct,
      trpPct,
    };
  }, [
    simEquipments,
    simDays,
    simHoursPerDay,
    simFailures,
    simDowntimeHours,
    simPrevPlanned,
    simPrevCompleted,
  ]);

  async function handleExportKpiPdf() {
    if (!kpiPdfRef.current) return;
    setExportingPdf(true);
    try {
      await exportElementToPdf(
        kpiPdfRef.current,
        `kpi_maintenance_ocp_gantour_${new Date().toISOString().slice(0, 10)}.pdf`,
        { fitSinglePage: true, orientation: 'landscape', captureWidth: 1520 }
      );
    } finally {
      setExportingPdf(false);
    }
  }

  async function handleExportKpiExcel() {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Maintenance OCP GANTOUR';

    const ws = wb.addWorksheet('KPI Maintenance');
    ws.columns = [
      { header: 'Indicateur KPI', key: 'name', width: 34 },
      { header: 'Formule', key: 'formula', width: 46 },
      { header: 'Données mesurées', key: 'source', width: 38 },
      { header: 'Valeur calculée', key: 'value', width: 18 },
      { header: 'Objectif', key: 'target', width: 16 },
      { header: 'Conformité', key: 'status', width: 20 },
    ];
    const hRow = ws.getRow(1);
    hRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    hRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };

    for (const r of computed.kpiRows) {
      ws.addRow({
        name: r.name,
        formula: r.formula,
        source: r.sourceDetail,
        value: r.valueDisplay,
        target: r.targetDisplay,
        status: r.statusLabel,
      });
    }

    const wsCat = wb.addWorksheet('Pannes & Dispo. Catégories');
    wsCat.columns = [
      { header: 'Catégorie', key: 'label', width: 28 },
      { header: 'Matériels actifs', key: 'total', width: 16 },
      { header: 'Opérationnels', key: 'op', width: 14 },
      { header: 'En maint.', key: 'maint', width: 12 },
      { header: 'En panne', key: 'brk', width: 12 },
      { header: 'Dispo. parc', key: 'parcAvail', width: 14 },
      { header: 'Nb pannes', key: 'failures', width: 14 },
      { header: 'Temps d’arrêt', key: 'down', width: 16 },
      { header: 'MTBF', key: 'mtbf', width: 12 },
      { header: 'MTTR', key: 'mttr', width: 12 },
      { header: 'Dispo. temps', key: 'timeAvail', width: 14 },
    ];
    const catHead = wsCat.getRow(1);
    catHead.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    catHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };

    for (const d of disciplineBreakdown) {
      wsCat.addRow({
        label: d.label,
        total: d.total,
        op: d.operational,
        maint: d.maintenance,
        brk: d.breakdown,
        parcAvail: `${d.parcAvail.toFixed(1)}%`,
        failures: d.failureCount,
        down: d.downMins > 0 ? formatMinutes(d.downMins) : '0 min',
        mtbf: d.mtbfHrs !== null ? formatHours(d.mtbfHrs) : '∞',
        mttr: d.mttrMins > 0 ? formatMinutes(d.mttrMins) : '—',
        timeAvail: `${d.timeAvail.toFixed(2)}%`,
      });
    }

    const wsEq = wb.addWorksheet('KPI par Matériel');
    wsEq.columns = [
      { header: 'Code', key: 'code', width: 14 },
      { header: 'Matériel', key: 'name', width: 34 },
      { header: 'Site', key: 'site', width: 22 },
      { header: 'État', key: 'status', width: 16 },
      { header: 'OT Total', key: 'total', width: 10 },
      { header: 'Nb Pannes', key: 'corr', width: 12 },
      { header: 'Temps d’arrêt', key: 'down', width: 14 },
      { header: 'Préventifs', key: 'prev', width: 12 },
      { header: 'MTBF', key: 'mtbf', width: 12 },
      { header: 'MTTR', key: 'mttr', width: 12 },
      { header: 'Disponibilité', key: 'avail', width: 14 },
    ];
    const eqHead = wsEq.getRow(1);
    eqHead.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    eqHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };

    for (const row of equipmentBreakdown) {
      wsEq.addRow({
        code: row.eq.code,
        name: row.eq.name,
        site: row.eq.location,
        status:
          row.eq.status === 'operational'
            ? 'Opérationnel'
            : row.eq.status === 'breakdown'
              ? 'En panne'
              : row.eq.status === 'maintenance'
                ? 'En maintenance'
                : 'Retiré',
        total: row.totalCount,
        corr: row.corrCount,
        down: row.downMins > 0 ? formatMinutes(row.downMins) : '0 min',
        prev: row.prevCount,
        mtbf: row.eqMtbf !== null ? formatHours(row.eqMtbf) : '∞',
        mttr: row.eqMttr > 0 ? formatMinutes(row.eqMttr) : '—',
        avail: `${row.eqAvail.toFixed(1)}%`,
      });
    }

    const buffer = await wb.xlsx.writeBuffer();
    triggerExcelDownload(buffer as ArrayBuffer, `kpi_maintenance_ocp_gantour_${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  return (
    <section className="space-y-6">
      {/* Top Header & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            KPI Maintenance · Nombre de Pannes & Disponibilité des Matériels
          </h2>
          <p className="text-xs text-slate-500">
            Suivi des pannes, disponibilité du parc matériel, MTBF, MTTR et respect du préventif (ISO 14224 / EN 15341)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('live')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'live' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Indicateurs GMAO en direct
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('calculator')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'calculator'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Calculator className="w-3.5 h-3.5" />
              Calculateur & Simulation KPI
            </button>
          </div>

          <button
            type="button"
            disabled={exportingPdf}
            onClick={() => void handleExportKpiPdf()}
            className="px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5 text-slate-700" />
            {exportingPdf ? 'Export PDF...' : 'Exporter en PDF'}
          </button>

          <button
            type="button"
            onClick={() => void handleExportKpiExcel()}
            className="px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Exporter .xlsx
          </button>
        </div>
      </div>

      {/* TAB 1: LIVE GMAO KPI COMPUTATION */}
      {activeTab === 'live' && (
        <div className="space-y-6">
          {/* Scope Filters & Calculation Hypothesis Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <select
                  aria-label="Période d'analyse"
                  value={periodFilter}
                  onChange={(e) => setPeriodFilter(e.target.value as PeriodFilter)}
                  className="h-8 px-2.5 bg-white border border-slate-300 rounded-md"
                >
                  <option value="all">Toutes périodes ({periodBounds.days} j)</option>
                  <option value="year_2026">Exercice 2026 (365 j)</option>
                  <option value="last_90">90 derniers jours</option>
                  <option value="last_30">30 derniers jours</option>
                  <option value="custom">Plage personnalisée</option>
                </select>

                {periodFilter === 'custom' && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      value={customStart}
                      onChange={(e) => setCustomStart(e.target.value)}
                      className="h-8 px-2 font-mono bg-white border border-slate-300 rounded-md"
                    />
                    <span className="text-slate-400">→</span>
                    <input
                      type="date"
                      value={customEnd}
                      onChange={(e) => setCustomEnd(e.target.value)}
                      className="h-8 px-2 font-mono bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                )}

                <select
                  aria-label="Discipline"
                  value={disciplineFilter}
                  onChange={(e) => setDisciplineFilter(e.target.value as DisciplineFilter)}
                  className="h-8 px-2.5 bg-white border border-slate-300 rounded-md"
                >
                  <option value="all">Toutes disciplines</option>
                  <option value="videosurveillance">Vidéosurveillance (VS)</option>
                  <option value="access_control">Contrôle d’accès (CA)</option>
                  <option value="other">Autres équipements</option>
                </select>

                <select
                  aria-label="Site"
                  value={siteFilter}
                  onChange={(e) => setSiteFilter(e.target.value)}
                  className="h-8 px-2.5 bg-white border border-slate-300 rounded-md"
                >
                  <option value="all">Tous les sites</option>
                  {availableSites.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Type d'équipement"
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  className="h-8 px-2.5 bg-white border border-slate-300 rounded-md"
                >
                  <option value="all">Tous les types</option>
                  {availableTypes.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.label} ({t.count})
                    </option>
                  ))}
                </select>
              </div>

              <div className="text-xs text-slate-500 font-mono tabular-nums">
                Base : {computed.totalEq} équipement(s) · {filteredInterventions.length} OT · {periodBounds.days} jours
              </div>
            </div>

            {/* Configurable Engineering Assumptions & Targets */}
            <div className="pt-3 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Régime fonct. (h/jour)</label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={operatingHoursPerDay}
                  onChange={(e) => setOperatingHoursPerDay(Math.max(1, Math.min(24, Number(e.target.value) || 24)))}
                  className="w-full h-8 px-2.5 font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Cible Disponibilité (%)</label>
                <input
                  type="number"
                  min={50}
                  max={100}
                  step={0.5}
                  value={targetAvailability}
                  onChange={(e) => setTargetAvailability(Number(e.target.value) || 95)}
                  className="w-full h-8 px-2.5 font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Cible MTTR max (min)</label>
                <input
                  type="number"
                  min={10}
                  step={15}
                  value={targetMttrMinutes}
                  onChange={(e) => setTargetMttrMinutes(Number(e.target.value) || 120)}
                  className="w-full h-8 px-2.5 font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Cible Préventif (%)</label>
                <input
                  type="number"
                  min={10}
                  max={100}
                  step={5}
                  value={targetPreventivePct}
                  onChange={(e) => setTargetPreventivePct(Number(e.target.value) || 75)}
                  className="w-full h-8 px-2.5 font-mono tabular-nums bg-slate-50 border border-slate-300 rounded-md"
                />
              </div>
            </div>
          </div>

          {/* 4-Column Executive KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="font-medium text-slate-500">Nombre de pannes</span>
                <span
                  className={
                    computed.breakdownEq > 0
                      ? 'text-red-700 font-semibold whitespace-nowrap'
                      : computed.correctiveOpenCount > 0
                        ? 'text-amber-700 font-semibold whitespace-nowrap'
                        : 'text-emerald-700 font-semibold whitespace-nowrap'
                  }
                >
                  {computed.breakdownEq > 0
                    ? `${computed.breakdownEq} matériel(s) en panne`
                    : computed.correctiveOpenCount > 0
                      ? `${computed.correctiveOpenCount} en cours`
                      : '0 panne active'}
                </span>
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {computed.failureCount} <span className="text-sm font-sans font-normal text-slate-500">panne(s)</span>
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                {computed.correctiveOpenCount} ouverte(s) · {computed.correctiveCompletedCount} réparée(s) · Arrêt :{' '}
                {computed.totalCorrectiveMinutes > 0 ? formatMinutes(computed.totalCorrectiveMinutes) : '0 min'}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="font-medium text-slate-500">Disponibilité des matériels</span>
                <span
                  className={
                    computed.parcAvailabilityPct >= targetAvailability
                      ? 'text-emerald-700 font-semibold whitespace-nowrap'
                      : 'text-amber-700 font-semibold whitespace-nowrap'
                  }
                >
                  {computed.parcAvailabilityPct >= targetAvailability ? 'Conforme' : 'Sous cible'}
                </span>
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {computed.parcAvailabilityPct.toFixed(1)}%
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                {computed.operationalEq}/{computed.activeFleetCount} opérationnels · Dispo. temps :{' '}
                {computed.timeAvailabilityPct.toFixed(2)}%
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="font-medium text-slate-500">MTBF & MTTR</span>
                <span
                  className={
                    computed.mttrMinutes <= targetMttrMinutes
                      ? 'text-emerald-700 font-semibold whitespace-nowrap'
                      : 'text-red-700 font-semibold whitespace-nowrap'
                  }
                >
                  MTTR : {computed.mttrMinutes > 0 ? formatMinutes(computed.mttrMinutes) : '0 min'}
                </span>
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {computed.mtbfHours !== null ? formatHours(computed.mtbfHours) : '∞ (0 panne)'}
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                λ = {computed.failureRatePer1000h.toFixed(2)}/1000h · Dispo. intrinsèque :{' '}
                {computed.intrinsicAvailabilityPct.toFixed(2)}%
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="font-medium text-slate-500">Part Préventif & Planning</span>
                <span
                  className={
                    computed.preventiveRatioPct >= targetPreventivePct
                      ? 'text-emerald-700 font-semibold whitespace-nowrap'
                      : 'text-amber-700 font-semibold whitespace-nowrap'
                  }
                >
                  TRP {computed.scheduleCompliancePct.toFixed(1)}%
                </span>
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {computed.preventiveRatioPct.toFixed(1)}%
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                {computed.preventiveCount} prév. / {computed.correctiveCount} corr. · Clôture :{' '}
                {computed.closureRatePct.toFixed(1)}%
              </div>
            </div>
          </div>

          {/* Pannes & Disponibilité des Matériels par Catégorie */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Nombre de pannes & disponibilité par catégorie de matériel
                </h3>
                <p className="text-xs text-slate-500">
                  État temps réel du parc et taux de disponibilité opérationnelle sur {periodBounds.label}
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                Parc actif : {computed.activeFleetCount} matériels
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                    <th className="py-2.5 px-4">Catégorie de matériel</th>
                    <th className="py-2.5 px-3 text-right">Matériels</th>
                    <th className="py-2.5 px-3 text-right">Opérationnels</th>
                    <th className="py-2.5 px-3 text-right">En maint.</th>
                    <th className="py-2.5 px-3 text-right">En panne</th>
                    <th className="py-2.5 px-3 text-right">Dispo. matériel</th>
                    <th className="py-2.5 px-3 text-right">Nb pannes</th>
                    <th className="py-2.5 px-3 text-right">Temps d’arrêt</th>
                    <th className="py-2.5 px-3 text-right">MTBF</th>
                    <th className="py-2.5 px-3 text-right">MTTR</th>
                    <th className="py-2.5 px-4 text-right">Dispo. temps</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {disciplineBreakdown.map((row) => (
                    <tr key={row.key} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-semibold text-slate-900">{row.label}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">{row.total}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                        {row.operational}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                        {row.maintenance}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                          row.breakdown > 0 ? 'text-red-700' : 'text-slate-500'
                        }`}
                      >
                        {row.breakdown}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                          row.parcAvail >= targetAvailability ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {row.parcAvail.toFixed(1)}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {row.failureCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                        {row.downMins > 0 ? formatMinutes(row.downMins) : '0 min'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {row.mtbfHrs !== null ? formatHours(row.mtbfHrs) : '∞'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {row.mttrMins > 0 ? formatMinutes(row.mttrMins) : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {row.timeAvail.toFixed(2)}%
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50/90 font-semibold border-t border-slate-200">
                    <td className="py-2.5 px-4 text-slate-900">Total Parc Actif</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                      {computed.activeFleetCount}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                      {computed.operationalEq}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                      {computed.maintenanceEq}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                        computed.breakdownEq > 0 ? 'text-red-700' : 'text-slate-700'
                      }`}
                    >
                      {computed.breakdownEq}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                      {computed.parcAvailabilityPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                      {computed.failureCount}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {computed.totalCorrectiveMinutes > 0 ? formatMinutes(computed.totalCorrectiveMinutes) : '0 min'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                      {computed.mtbfHours !== null ? formatHours(computed.mtbfHours) : '∞'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                      {computed.mttrMinutes > 0 ? formatMinutes(computed.mttrMinutes) : '0 min'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {computed.timeAvailabilityPct.toFixed(2)}%
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Complete Formula & KPI Calculation Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Détail du calcul des KPI de maintenance
                </h3>
                <p className="text-xs text-slate-500">
                  Chaque indicateur est calculé en temps réel à partir des ordres d’intervention, équipements, gammes et stocks
                </p>
              </div>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {computed.kpiRows.length} indicateurs normalisés
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                    <th className="py-2.5 px-4">Indicateur KPI</th>
                    <th className="py-2.5 px-4">Formule mathématique</th>
                    <th className="py-2.5 px-4">Données sources ({periodBounds.label})</th>
                    <th className="py-2.5 px-4 text-right">Valeur calculée</th>
                    <th className="py-2.5 px-4 text-right">Objectif</th>
                    <th className="py-2.5 px-4 text-right">Conformité</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {computed.kpiRows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-slate-900">{row.name}</td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600">{row.formula}</td>
                      <td className="py-3 px-4 text-slate-600 tabular-nums">{row.sourceDetail}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {row.valueDisplay}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {row.targetDisplay}
                      </td>
                      <td className={`py-3 px-4 text-right whitespace-nowrap ${STATUS_TEXT_CLASS[row.status]}`}>
                        {row.statusLabel}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Equipment & Technician KPI Breakdown */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* By Equipment */}
            <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Pannes & disponibilité par matériel ({equipmentBreakdown.length})
                </h3>
                <span className="text-xs text-slate-500">État · Pannes · Arrêt · Dispo.</span>
              </div>

              {equipmentBreakdown.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Aucun équipement ne correspond aux filtres sélectionnés.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                        <th className="py-2.5 px-3">Matériel</th>
                        <th className="py-2.5 px-3">État</th>
                        <th className="py-2.5 px-3 text-right">Pannes</th>
                        <th className="py-2.5 px-3 text-right">Arrêt</th>
                        <th className="py-2.5 px-3 text-right">MTBF</th>
                        <th className="py-2.5 px-3 text-right">MTTR</th>
                        <th className="py-2.5 px-3 text-right">Dispo.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {equipmentBreakdown.map((item) => (
                        <tr key={item.eq.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-slate-900">
                              <span className="font-mono text-slate-600">{item.eq.code}</span> · {item.eq.name}
                            </div>
                            <div className="text-[11px] text-slate-500">{item.eq.location}</div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={
                                item.eq.status === 'operational'
                                  ? 'text-emerald-700 font-semibold'
                                  : item.eq.status === 'breakdown'
                                    ? 'text-red-700 font-semibold'
                                    : item.eq.status === 'maintenance'
                                      ? 'text-amber-700 font-semibold'
                                      : 'text-slate-500'
                              }
                            >
                              {item.eq.status === 'operational'
                                ? 'Opérationnel'
                                : item.eq.status === 'breakdown'
                                  ? 'En panne'
                                  : item.eq.status === 'maintenance'
                                    ? 'En maint.'
                                    : 'Retiré'}
                            </span>
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                              item.corrCount > 0 ? 'text-slate-900' : 'text-slate-500'
                            }`}
                          >
                            {item.corrCount}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {item.downMins > 0 ? formatMinutes(item.downMins) : '0 min'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {item.eqMtbf !== null ? formatHours(item.eqMtbf) : '∞'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {item.eqMttr > 0 ? formatMinutes(item.eqMttr) : '—'}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                              item.eqAvail >= targetAvailability
                                ? 'text-emerald-700'
                                : item.eqAvail > 0
                                  ? 'text-amber-700'
                                  : 'text-red-700'
                            }`}
                          >
                            {item.eqAvail.toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* By Technician + Stock Summary */}
            <div className="xl:col-span-5 space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    Performance par technicien
                  </h3>
                  <span className="text-xs text-slate-500">Clôture & durée moyenne</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                        <th className="py-2.5 px-3">Intervenant</th>
                        <th className="py-2.5 px-3 text-right">Clôt./Tot.</th>
                        <th className="py-2.5 px-3 text-right">Heures</th>
                        <th className="py-2.5 px-3 text-right">Moy./OT</th>
                        <th className="py-2.5 px-3 text-right">Taux</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {technicianBreakdown.map((t) => (
                        <tr key={t.user.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-slate-900">{t.user.name}</div>
                            <div className="text-[11px] text-slate-500">
                              {t.prev} prév. · {t.corr} corr.
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                            {t.completed}/{t.assigned}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                            {t.totalHours.toFixed(1)} h
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                            {t.avgMins > 0 ? formatMinutes(t.avgMins) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {t.rate.toFixed(0)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs">
                <div className="font-display text-sm font-semibold text-slate-900">
                  Synthèse Backlog OT & Disponibilité Magasin
                </div>
                <div className="divide-y divide-slate-100">
                  <div className="py-2 flex justify-between">
                    <span className="text-slate-600">OT clôturés sur la période</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {computed.completedCount} ({computed.closureRatePct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-slate-600">OT en backlog ({computed.urgentOpen} urgent(s))</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {computed.openCount}
                    </span>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-slate-600">Références stock sous seuil</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {computed.lowStockRefs} / {computed.totalStockRefs}
                    </span>
                  </div>
                  <div className="py-2 flex justify-between">
                    <span className="text-slate-600">Taux de disponibilité magasin</span>
                    <span
                      className={`font-mono tabular-nums font-semibold ${
                        computed.stockAvailabilityPct >= 80 ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {computed.stockAvailabilityPct.toFixed(1)}%
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: INTERACTIVE KPI CALCULATOR & SIMULATOR */}
      {activeTab === 'calculator' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Input Parameters Card */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Paramètres de calcul KPI
                </h3>
                <p className="text-xs text-slate-500">
                  Saisissez vos données terrain ou pré-remplissez depuis la base GMAO
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={prefillCalculatorFromGmao}
                className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
              >
                Pré-remplir depuis GMAO
              </button>
              <button
                type="button"
                onClick={resetCalculatorDefaults}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Réinitialiser
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nombre d’équipements</label>
                <input
                  type="number"
                  min={1}
                  value={simEquipments}
                  onChange={(e) => setSimEquipments(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full h-9 px-3 font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Durée de la période (jours)</label>
                <input
                  type="number"
                  min={1}
                  value={simDays}
                  onChange={(e) => setSimDays(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full h-9 px-3 font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Heures d’exploitation / jour</label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={simHoursPerDay}
                  onChange={(e) => setSimHoursPerDay(Math.max(1, Math.min(24, Number(e.target.value) || 1)))}
                  className="w-full h-9 px-3 font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Nombre de pannes (correctives)</label>
                <input
                  type="number"
                  min={0}
                  value={simFailures}
                  onChange={(e) => setSimFailures(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full h-9 px-3 font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Temps total d’arrêt (heures)</label>
                <input
                  type="number"
                  min={0}
                  step={0.25}
                  value={simDowntimeHours}
                  onChange={(e) => setSimDowntimeHours(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full h-9 px-3 font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">OT préventifs planifiés</label>
                <input
                  type="number"
                  min={0}
                  value={simPrevPlanned}
                  onChange={(e) => setSimPrevPlanned(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full h-9 px-3 font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">OT préventifs réalisés à temps</label>
                <input
                  type="number"
                  min={0}
                  value={simPrevCompleted}
                  onChange={(e) => setSimPrevCompleted(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full h-9 px-3 font-mono tabular-nums bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          </div>

          {/* Calculated Outputs Panel */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Résultats calculés & formules détaillées
              </h3>
              <p className="text-xs text-slate-500 tabular-nums">
                Temps requis : {simResults.theoreticalHours} h · Temps net de bon fonctionnement :{' '}
                {simResults.netHours.toFixed(1)} h
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-xs text-slate-500">Disponibilité (D)</div>
                <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {simResults.availPct.toFixed(2)}%
                </div>
                <div className="mt-1 text-[11px] font-mono text-slate-500">MTBF ÷ (MTBF + MTTR)</div>
              </div>

              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-xs text-slate-500">MTBF</div>
                <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {simResults.mtbf !== null ? formatHours(simResults.mtbf) : '∞'}
                </div>
                <div className="mt-1 text-[11px] font-mono text-slate-500">
                  λ = {simResults.lambda.toFixed(2)} pannes/1000h
                </div>
              </div>

              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="text-xs text-slate-500">MTTR</div>
                <div className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {simResults.mttrMins > 0 ? formatMinutes(simResults.mttrMins) : '0 min'}
                </div>
                <div className="mt-1 text-[11px] font-mono text-slate-500">
                  {simResults.mttrHours.toFixed(2)} h / panne
                </div>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                    <th className="py-2.5 px-4">KPI Calculé</th>
                    <th className="py-2.5 px-4">Application numérique</th>
                    <th className="py-2.5 px-4 text-right">Résultat</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-slate-900">Temps net de fonctionnement</td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600">
                      ({simEquipments} × {simDays} j × {simHoursPerDay} h) − {simDowntimeHours} h
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                      {simResults.netHours.toFixed(1)} h
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-slate-900">MTBF</td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600">
                      {simResults.netHours.toFixed(1)} h ÷ {simFailures} panne(s)
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                      {simResults.mtbf !== null ? formatHours(simResults.mtbf) : '∞ (0 panne)'}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-slate-900">MTTR</td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600">
                      {simDowntimeHours} h ÷ {simFailures} panne(s)
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                      {simResults.mttrMins > 0 ? formatMinutes(simResults.mttrMins) : '0 min'}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-slate-900">Taux de défaillance (λ)</td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600">
                      1 000 ÷ {simResults.mtbf !== null ? `${simResults.mtbf.toFixed(1)} h` : '∞'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                      {simResults.lambda.toFixed(2)} / 1000h
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-slate-900">Ratio Maintenance Préventive</td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600">
                      {simPrevCompleted} ÷ ({simPrevCompleted} + {simFailures}) × 100
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                      {simResults.preventivePct.toFixed(1)}%
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-semibold text-slate-900">Respect du Planning (TRP)</td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600">
                      {simPrevCompleted} ÷ {simPrevPlanned} × 100
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                      {simResults.trpPct.toFixed(1)}%
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* OFFSCREEN LANDSCAPE PDF EXPORT TEMPLATE */}
      <div className="fixed left-[-10000px] top-0 pointer-events-none" aria-hidden="true">
        <div ref={kpiPdfRef} className="w-[1520px] bg-white p-6 text-slate-900 font-sans space-y-4">
          <div className="flex items-center justify-between border-b-2 border-slate-900 pb-3">
            <div className="flex items-center gap-3">
              <img src="/assets/logo_ocp_gantour.svg" alt="OCP" className="h-12 w-12 object-contain" />
              <div>
                <div className="text-base font-bold text-slate-900">
                  MAINTENANCE OCP GANTOUR · TABLEAU DES KPI DE PERFORMANCE
                </div>
                <div className="text-xs text-slate-600">
                  Période : {periodBounds.label} · Équipements : {computed.totalEq} · OT analysés :{' '}
                  {filteredInterventions.length} · Régime : {operatingHoursPerDay} h/j
                </div>
              </div>
            </div>
            <div className="text-right font-mono text-xs text-slate-600">
              Edité le {formatDateFr(new Date().toISOString().slice(0, 10))}
            </div>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <div className="border border-slate-300 rounded-lg p-3">
              <div className="text-[11px] text-slate-500">Nombre de pannes</div>
              <div className="text-xl font-mono font-bold text-slate-900">
                {computed.failureCount} panne(s)
              </div>
              <div className="text-[10px] text-slate-500">
                {computed.breakdownEq} matériel(s) en panne · Arrêt :{' '}
                {computed.totalCorrectiveMinutes > 0 ? formatMinutes(computed.totalCorrectiveMinutes) : '0 min'}
              </div>
            </div>
            <div className="border border-slate-300 rounded-lg p-3">
              <div className="text-[11px] text-slate-500">Disponibilité des matériels</div>
              <div className="text-xl font-mono font-bold text-slate-900">
                {computed.parcAvailabilityPct.toFixed(1)}%
              </div>
              <div className="text-[10px] text-slate-500">
                {computed.operationalEq}/{computed.activeFleetCount} opérationnels · Temps :{' '}
                {computed.timeAvailabilityPct.toFixed(2)}%
              </div>
            </div>
            <div className="border border-slate-300 rounded-lg p-3">
              <div className="text-[11px] text-slate-500">MTBF / MTTR</div>
              <div className="text-xl font-mono font-bold text-slate-900">
                {computed.mtbfHours !== null ? formatHours(computed.mtbfHours) : '∞'} /{' '}
                {computed.mttrMinutes > 0 ? formatMinutes(computed.mttrMinutes) : '0 min'}
              </div>
              <div className="text-[10px] text-slate-500">
                Dispo. intrinsèque : {computed.intrinsicAvailabilityPct.toFixed(2)}%
              </div>
            </div>
            <div className="border border-slate-300 rounded-lg p-3">
              <div className="text-[11px] text-slate-500">Part Préventif & Planning</div>
              <div className="text-xl font-mono font-bold text-slate-900">
                {computed.preventiveRatioPct.toFixed(1)}% · TRP {computed.scheduleCompliancePct.toFixed(1)}%
              </div>
              <div className="text-[10px] text-slate-500">
                {computed.preventiveCount} prév. / {computed.correctiveCount} corr. · Clôture :{' '}
                {computed.closureRatePct.toFixed(1)}%
              </div>
            </div>
          </div>

          <table className="w-full border-collapse text-[10px]">
            <thead>
              <tr className="bg-slate-900 text-white font-semibold">
                <th className="border border-slate-600 py-1.5 px-2 text-left">Indicateur KPI</th>
                <th className="border border-slate-600 py-1.5 px-2 text-left">Formule</th>
                <th className="border border-slate-600 py-1.5 px-2 text-left">Données sources</th>
                <th className="border border-slate-600 py-1.5 px-2 text-right">Valeur</th>
                <th className="border border-slate-600 py-1.5 px-2 text-right">Objectif</th>
                <th className="border border-slate-600 py-1.5 px-2 text-right">Statut</th>
              </tr>
            </thead>
            <tbody>
              {computed.kpiRows.map((r) => (
                <tr key={`kpdf-${r.id}`}>
                  <td className="border border-slate-300 py-1.5 px-2 font-semibold">{r.name}</td>
                  <td className="border border-slate-300 py-1.5 px-2 font-mono">{r.formula}</td>
                  <td className="border border-slate-300 py-1.5 px-2">{r.sourceDetail}</td>
                  <td className="border border-slate-300 py-1.5 px-2 text-right font-mono font-bold">
                    {r.valueDisplay}
                  </td>
                  <td className="border border-slate-300 py-1.5 px-2 text-right font-mono">{r.targetDisplay}</td>
                  <td className={`border border-slate-300 py-1.5 px-2 text-right ${STATUS_TEXT_CLASS[r.status]}`}>
                    {r.statusLabel}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
