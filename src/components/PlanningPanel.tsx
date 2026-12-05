import ExcelJS from 'exceljs';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  ANNUAL_PLANNING_TASKS,
  FULL_WEEK_NAMES,
  FULL_WEEK_SHORT,
  MONTHLY_SITE_CYCLES,
  MONTH_FULL_LABELS,
  MONTH_SHORT_LABELS,
  WEEKDAY_NAMES,
  computeSlotWeekNumbers,
  getMonthWeekSlots,
  getTaskSiteForWeekDay,
  getYearWeeks,
  resolveSiteDisplay,
  type AnnualPeriodicity,
  type AnnualTaskSpec,
  type AnnualTaskType,
  type CycleKey,
  type YearWeekInfo,
} from '../lib/annualPlanning.ts';
import { api } from '../lib/api.ts';
import { SITE_OPTIONS, formatDateFr } from '../lib/format.ts';
import { exportElementToPdf, exportElementsToPdf } from '../lib/pdfExport.ts';
import type {
  Equipment,
  MaintenancePlan,
  PlanningCycleOverride,
  PlanningDayOverride,
  PlanningTemplate,
  User,
} from '../types/gmao.ts';

interface PlanningPanelProps {
  plans: MaintenancePlan[];
  equipments: Equipment[];
  users: User[];
  isManager: boolean;
  onNewPlan: () => void;
  onTriggerPlan: (planId: number, scheduledDate?: string, siteName?: string) => Promise<void>;
  onTriggerCategory: (
    category: 'CA' | 'VS' | 'VSI',
    planIds: number[],
    scheduledDate?: string,
    siteName?: string
  ) => Promise<void>;
  onRefresh: () => Promise<void>;
}

interface ParsedExcelRow {
  rowNumber: number;
  equipment_code: string;
  title: string;
  frequency_days: number;
  next_due_date: string;
  technician_name: string;
  checklist: string[];
  validEquipment: boolean;
  error?: string;
}

interface AnnualDisplayRow {
  key: string;
  taskCode: string;
  taskType: AnnualTaskType;
  sectionIndex: 1 | 2 | 3 | 4;
  periodicity: AnnualPeriodicity;
  description: string;
  scheduleSlot: string;
  siteScope: string;
  plan?: MaintenancePlan;
  activeWeeks: Set<number>;
}

const MONTH_LABELS = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Jun', 'Jul', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc'];

function computeMonthOccurrences(plan: MaintenancePlan, year: number): Record<number, number[]> {
  const byMonth: Record<number, number[]> = {};
  const baseDate = new Date(`${plan.next_due_date.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(baseDate.getTime())) return byMonth;

  const freqMs = Math.max(1, plan.frequency_days) * 86400000;
  const yearStart = Date.UTC(year, 0, 1);
  const yearEnd = Date.UTC(year, 11, 31, 23, 59, 59);

  let cursor = baseDate.getTime();
  let guard = 0;
  while (cursor > yearStart && guard < 400) {
    cursor -= freqMs;
    guard += 1;
  }

  guard = 0;
  while (cursor <= yearEnd && guard < 400) {
    if (cursor >= yearStart) {
      const d = new Date(cursor);
      const m = d.getUTCMonth();
      const day = d.getUTCDate();
      if (!byMonth[m]) byMonth[m] = [];
      if (!byMonth[m].includes(day)) byMonth[m].push(day);
    }
    cursor += freqMs;
    guard += 1;
  }

  return byMonth;
}

function triggerBlobDownload(buffer: ArrayBuffer, filename: string) {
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

function cellToString(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    if ('text' in val && typeof val.text === 'string') return val.text;
    if ('result' in val && val.result !== undefined) return String(val.result);
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join('');
    }
  }
  return String(val);
}

function inferTypeCellBg(taskType: AnnualTaskType): string {
  if (taskType === 'VSI') return 'bg-slate-100 text-slate-900';
  return 'bg-slate-50 text-slate-900';
}

function inferPeriodicityTextClass(periodicity: AnnualPeriodicity): string {
  if (periodicity === 'Mensuel') return 'text-blue-800 font-semibold';
  if (periodicity === 'BIMensuel') return 'text-teal-800 font-semibold';
  return 'text-amber-800 font-semibold';
}

function addDaysIso(isoDate: string, offsetDays: number): string {
  const base = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return isoDate;
  return new Date(base.getTime() + offsetDays * 86400000).toISOString().slice(0, 10);
}

type GammeCategory = 'CA' | 'VS' | 'VSI';

function classifyPlanCategory(plan: MaintenancePlan): GammeCategory {
  const typeStr = (plan.task_type || '').toLowerCase();
  const codeStr = (plan.task_code || '').trim();
  const titleStr = (plan.title || '').toLowerCase();
  if (typeStr === 'vsi' || codeStr.startsWith('4.') || titleStr.includes('vsi')) {
    return 'VSI';
  }
  if (
    typeStr.includes('accès') ||
    typeStr.includes('acces') ||
    codeStr.startsWith('2.') ||
    titleStr.includes('badge') ||
    titleStr.includes('tambour') ||
    titleStr.includes('lecteur') ||
    titleStr.includes('interphone') ||
    titleStr.includes('contrôle d’accès') ||
    titleStr.includes("controle d'acces")
  ) {
    return 'CA';
  }
  return 'VS';
}

const GAMME_CATEGORY_META: Record<
  GammeCategory,
  { title: string; subtitle: string; badgeClass: string; borderClass: string }
> = {
  CA: {
    title: 'CA · Contrôle d’accès',
    subtitle: 'Tambours rotatifs, lecteurs de carte, interphones et imprimantes de badges',
    badgeClass: 'bg-emerald-50 text-emerald-900 border-emerald-200',
    borderClass: '',
  },
  VS: {
    title: 'VS · Vidéosurveillance',
    subtitle: 'Caméras terrain, coffrets, serveurs, commutateurs, onduleurs et postes PCS',
    badgeClass: 'bg-blue-50 text-blue-900 border-blue-200',
    borderClass: '',
  },
  VSI: {
    title: 'VSI · Visite Semestrielle d’Inspection',
    subtitle: 'Essais fonctionnels d’alarme et inspection visuelle sur moniteur PCS (2× / an)',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
    borderClass: '',
  },
};

export function PlanningPanel({
  plans,
  equipments,
  users,
  isManager,
  onNewPlan,
  onTriggerPlan,
  onTriggerCategory,
  onRefresh,
}: PlanningPanelProps) {
  const [viewMode, setViewMode] = useState<
    'weekly_days' | 'annual_matrix' | 'sites_rotation' | 'monthly_plans' | 'cards'
  >('weekly_days');
  const [year, setYear] = useState<number>(2026);
  const [selectedMonthIndex, setSelectedMonthIndex] = useState<number>(0);
  const [horizon, setHorizon] = useState<'full' | 's1' | 's2'>('full');
  const [typeFilter, setTypeFilter] = useState<'all' | AnnualTaskType>('all');
  const [periodFilter, setPeriodFilter] = useState<'all' | AnnualPeriodicity>('all');
  const [gammeCategory, setGammeCategory] = useState<'all' | GammeCategory>('all');
  const [gammeOtDate, setGammeOtDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [gammeOtSite, setGammeOtSite] = useState<string>('');
  const [triggeringCategory, setTriggeringCategory] = useState<GammeCategory | null>(null);
  const [gammeOtError, setGammeOtError] = useState<string>('');
  const [selectedWeekNumber, setSelectedWeekNumber] = useState<number>(1);
  const [focusedDayCell, setFocusedDayCell] = useState<{
    taskCode: string;
    taskDesc: string;
    planId?: number;
    weekNumber: number;
    weekCode: string;
    dayIndex: 1 | 2 | 3 | 4 | 5;
    dateIso: string;
    siteCode: string;
    defaultSiteCode: string;
  } | null>(null);
  const [weekTriggering, setWeekTriggering] = useState(false);
  const [weekFeedback, setWeekFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const [dayOverrides, setDayOverrides] = useState<PlanningDayOverride[]>([]);
  const [cycleOverrides, setCycleOverrides] = useState<PlanningCycleOverride[]>([]);

  // Edit modals state
  const [editingPlan, setEditingPlan] = useState<MaintenancePlan | null>(null);
  const [editPlanTitle, setEditPlanTitle] = useState('');
  const [editPlanEqId, setEditPlanEqId] = useState<number>(0);
  const [editPlanTechId, setEditPlanTechId] = useState<string>('');
  const [editPlanTaskType, setEditPlanTaskType] = useState<string>('');
  const [editPlanPeriodicity, setEditPlanPeriodicity] = useState<string>('');
  const [editPlanFreq, setEditPlanFreq] = useState<number>(30);
  const [editPlanDue, setEditPlanDue] = useState<string>('');
  const [editPlanChecklist, setEditPlanChecklist] = useState<string>('');
  const [editPlanSaving, setEditPlanSaving] = useState(false);
  const [editPlanError, setEditPlanError] = useState('');

  const [editingDayCell, setEditingDayCell] = useState<{
    year: number;
    weekNumber: number;
    weekCode: string;
    dayIndex: 1 | 2 | 3 | 4 | 5;
    dateIso: string;
    taskCode: string;
    taskDesc: string;
    defaultSite: string;
  } | null>(null);
  const [editDaySiteValue, setEditDaySiteValue] = useState('');
  const [editDaySaving, setEditDaySaving] = useState(false);
  const [editDayError, setEditDayError] = useState('');

  const [editingCycleDay, setEditingCycleDay] = useState<{
    cycleKey: CycleKey;
    cycleTitle: string;
    dayIndex: 1 | 2 | 3 | 4 | 5;
    dayLabel: string;
  } | null>(null);
  const [editCyclePrimary, setEditCyclePrimary] = useState('');
  const [editCycleSecondary, setEditCycleSecondary] = useState('');
  const [editCycleBadges, setEditCycleBadges] = useState('');
  const [editCycleTasks, setEditCycleTasks] = useState('');
  const [editCycleSaving, setEditCycleSaving] = useState(false);
  const [editCycleError, setEditCycleError] = useState('');

  const weeklyPdfSheetRef = useRef<HTMLDivElement>(null);
  const annualMonthPdfRefs = useRef<Array<HTMLDivElement | null>>([]);
  const sitesRotationPdfRef = useRef<HTMLDivElement>(null);
  const monthlyPlansPdfRef = useRef<HTMLDivElement>(null);
  const gammesPdfRef = useRef<HTMLDivElement>(null);

  const [showImportModal, setShowImportModal] = useState(false);
  const [parsedRows, setParsedRows] = useState<ParsedExcelRow[]>([]);
  const [importError, setImportError] = useState('');
  const [importResult, setImportResult] = useState<{ importedCount: number; skippedCount: number } | null>(null);
  const [importing, setImporting] = useState(false);

  const [templates, setTemplates] = useState<PlanningTemplate[]>([]);
  const [showTemplatesModal, setShowTemplatesModal] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplLevel, setTplLevel] = useState('2ème niveau');
  const [tplFileMeta, setTplFileMeta] = useState<{
    filename: string;
    base64Data: string;
    rowCount: number;
    columns: string[];
  } | null>(null);
  const [tplError, setTplError] = useState('');
  const [tplSaving, setTplSaving] = useState(false);

  async function refreshCustomizations() {
    try {
      const res = await api.getPlanningCustomizations();
      setDayOverrides(res.dayOverrides);
      setCycleOverrides(res.cycleOverrides);
    } catch {
      // Ignore silent background load error
    }
  }

  useEffect(() => {
    void api
      .getPlanningTemplates()
      .then((res) => setTemplates(res.templates))
      .catch(() => {});
    void refreshCustomizations();
  }, []);

  const yearWeeks = useMemo(() => getYearWeeks(year), [year]);
  const monthWeekSlots = useMemo(() => getMonthWeekSlots(yearWeeks), [yearWeeks]);

  const visibleWeeks = useMemo(() => {
    if (horizon === 's1') return yearWeeks.filter((w) => w.weekNumber <= 26);
    if (horizon === 's2') return yearWeeks.filter((w) => w.weekNumber >= 27);
    return yearWeeks;
  }, [yearWeeks, horizon]);

  const visibleMonthSlots = useMemo(() => {
    const visibleSet = new Set(visibleWeeks.map((w) => w.weekNumber));
    return monthWeekSlots
      .map((m) => ({
        ...m,
        weeks: m.weeks.filter((w) => visibleSet.has(w.weekNumber)),
      }))
      .filter((m) => m.weeks.length > 0);
  }, [monthWeekSlots, visibleWeeks]);

  const selectedMonthWeeks = useMemo(
    () => yearWeeks.filter((w) => w.monthIndex === selectedMonthIndex),
    [yearWeeks, selectedMonthIndex]
  );

  const planByTaskCode = useMemo(() => {
    const map = new Map<string, MaintenancePlan>();
    for (const p of plans) {
      if (p.task_code) map.set(p.task_code.trim(), p);
    }
    return map;
  }, [plans]);

  const annualRows: AnnualDisplayRow[] = useMemo(() => {
    return ANNUAL_PLANNING_TASKS.map((spec: AnnualTaskSpec) => {
      const linked = planByTaskCode.get(spec.taskCode);
      const rawTitle = linked?.title?.trim() || '';
      const strippedTitle = rawTitle.startsWith(`${spec.taskCode} · `)
        ? rawTitle.slice(spec.taskCode.length + 3).trim()
        : rawTitle;
      const liveType =
        linked?.task_type === 'Vidéosurveillance' ||
        linked?.task_type === 'Contrôle d’accès' ||
        linked?.task_type === 'VSI'
          ? linked.task_type
          : spec.taskType;
      const livePeriodicity =
        linked?.periodicity === 'Mensuel' ||
        linked?.periodicity === 'BIMensuel' ||
        linked?.periodicity === 'Semestriel'
          ? linked.periodicity
          : spec.periodicity;
      const liveSlot = linked?.schedule_slot?.trim() || spec.scheduleSlot;
      return {
        key: spec.taskCode,
        taskCode: spec.taskCode,
        taskType: liveType,
        sectionIndex: spec.sectionIndex,
        periodicity: livePeriodicity,
        description: strippedTitle || spec.description,
        scheduleSlot: liveSlot,
        siteScope: spec.siteScope,
        plan: linked,
        activeWeeks: computeSlotWeekNumbers(liveSlot, yearWeeks),
      };
    });
  }, [planByTaskCode, yearWeeks]);

  const effectiveSiteCycles = useMemo(() => {
    const ovMap = new Map<string, PlanningCycleOverride>();
    for (const ov of cycleOverrides) {
      ovMap.set(`${ov.cycle_key}|${ov.day_index}`, ov);
    }
    return MONTHLY_SITE_CYCLES.map((block) => ({
      ...block,
      days: block.days.map((d) => {
        const ov = ovMap.get(`${block.key}|${d.dayIndex}`);
        if (!ov) return d;
        const parts: string[] = [resolveSiteDisplay(ov.primary_sites)];
        if (ov.badges_note) parts.push(ov.badges_note);
        if (ov.secondary_sites) parts.push(resolveSiteDisplay(ov.secondary_sites));
        return {
          ...d,
          primarySites: ov.primary_sites,
          secondarySites: ov.secondary_sites || undefined,
          badgesNote: ov.badges_note || undefined,
          taskCodes: ov.task_codes.length > 0 ? ov.task_codes : d.taskCodes,
          resolvedSiteLabel: parts.filter(Boolean).join(' · '),
        };
      }),
    }));
  }, [cycleOverrides]);

  const dayOverrideMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const ov of dayOverrides) {
      map.set(`${ov.year}|${ov.week_number}|${ov.day_index}|${ov.task_code}`, ov.site_code);
    }
    return map;
  }, [dayOverrides]);

  function resolveCellSite(
    taskCode: string,
    scheduleSlot: string,
    wk: YearWeekInfo,
    dayIdx: 1 | 2 | 3 | 4 | 5,
    isActiveInWk: boolean
  ): string {
    const key = `${year}|${wk.weekNumber}|${dayIdx}|${taskCode}`;
    if (dayOverrideMap.has(key)) {
      return dayOverrideMap.get(key) ?? '';
    }
    return getTaskSiteForWeekDay(taskCode, scheduleSlot, wk, dayIdx, isActiveInWk);
  }

  const gammesByCategory = useMemo(() => {
    const grouped: Record<GammeCategory, MaintenancePlan[]> = { CA: [], VS: [], VSI: [] };
    for (const p of plans) {
      grouped[classifyPlanCategory(p)].push(p);
    }
    return grouped;
  }, [plans]);

  const visibleGammeCategories = useMemo((): GammeCategory[] => {
    if (gammeCategory === 'all') {
      return (['CA', 'VS', 'VSI'] as GammeCategory[]).filter((cat) => gammesByCategory[cat].length > 0);
    }
    return [gammeCategory];
  }, [gammeCategory, gammesByCategory]);

  const filteredAnnualRows = useMemo(() => {
    return annualRows.filter((row) => {
      if (typeFilter !== 'all' && row.taskType !== typeFilter) return false;
      if (periodFilter !== 'all' && row.periodicity !== periodFilter) return false;
      return true;
    });
  }, [annualRows, typeFilter, periodFilter]);

  const sectionGroups = useMemo(() => {
    const groups: Array<{
      sectionIndex: number;
      taskType: AnnualTaskType;
      rows: AnnualDisplayRow[];
    }> = [];

    for (const row of filteredAnnualRows) {
      const last = groups[groups.length - 1];
      if (last && last.sectionIndex === row.sectionIndex) {
        last.rows.push(row);
      } else {
        groups.push({
          sectionIndex: row.sectionIndex,
          taskType: row.taskType,
          rows: [row],
        });
      }
    }
    return groups;
  }, [filteredAnnualRows]);

  const selectedWeekInfo = useMemo(
    () => yearWeeks.find((w) => w.weekNumber === selectedWeekNumber) ?? yearWeeks[0],
    [yearWeeks, selectedWeekNumber]
  );

  const selectedCycleBlock = useMemo(
    () => effectiveSiteCycles.find((c) => c.key === selectedWeekInfo.cycleKey) ?? effectiveSiteCycles[0],
    [effectiveSiteCycles, selectedWeekInfo]
  );

  const selectedWeekTasks = useMemo(() => {
    return annualRows.filter((r) => r.activeWeeks.has(selectedWeekInfo.weekNumber));
  }, [annualRows, selectedWeekInfo]);

  function openEditPlanModal(plan: MaintenancePlan) {
    setEditingPlan(plan);
    setEditPlanTitle(plan.title);
    setEditPlanEqId(plan.equipment_id);
    setEditPlanTechId(plan.assigned_technician_id ? String(plan.assigned_technician_id) : '');
    setEditPlanTaskType(plan.task_type || '');
    setEditPlanPeriodicity(plan.periodicity || '');
    setEditPlanFreq(plan.frequency_days);
    setEditPlanDue(plan.next_due_date);
    setEditPlanChecklist(plan.checklist.join('\n'));
    setEditPlanError('');
  }

  async function handleSavePlanEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingPlan) return;
    setEditPlanSaving(true);
    setEditPlanError('');
    try {
      const checklistItems = editPlanChecklist
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      await api.updatePlan(editingPlan.id, {
        title: editPlanTitle.trim(),
        equipment_id: editPlanEqId,
        assigned_technician_id: editPlanTechId ? Number(editPlanTechId) : null,
        task_type: editPlanTaskType,
        periodicity: editPlanPeriodicity,
        frequency_days: editPlanFreq,
        next_due_date: editPlanDue,
        checklist: checklistItems,
      });
      await onRefresh();
      setEditingPlan(null);
    } catch (err) {
      setEditPlanError(err instanceof Error ? err.message : 'Erreur lors de la modification du plan');
    } finally {
      setEditPlanSaving(false);
    }
  }

  async function handleSaveDayCellOverride(reset = false) {
    if (!editingDayCell) return;
    setEditDaySaving(true);
    setEditDayError('');
    try {
      await api.savePlanningDayOverride({
        year: editingDayCell.year,
        week_number: editingDayCell.weekNumber,
        day_index: editingDayCell.dayIndex,
        task_code: editingDayCell.taskCode,
        site_code: reset ? '' : editDaySiteValue.trim(),
        reset,
      });
      await refreshCustomizations();
      if (
        focusedDayCell &&
        focusedDayCell.taskCode === editingDayCell.taskCode &&
        focusedDayCell.weekNumber === editingDayCell.weekNumber &&
        focusedDayCell.dayIndex === editingDayCell.dayIndex
      ) {
        setFocusedDayCell({
          ...focusedDayCell,
          siteCode: reset ? editingDayCell.defaultSite : editDaySiteValue.trim(),
        });
      }
      setEditingDayCell(null);
    } catch (err) {
      setEditDayError(err instanceof Error ? err.message : 'Erreur lors de la modification de la cellule');
    } finally {
      setEditDaySaving(false);
    }
  }

  async function handleSaveCycleOverride(reset = false) {
    if (!editingCycleDay) return;
    setEditCycleSaving(true);
    setEditCycleError('');
    try {
      const codes = editCycleTasks
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await api.savePlanningCycleOverride({
        cycle_key: editingCycleDay.cycleKey,
        day_index: editingCycleDay.dayIndex,
        primary_sites: editCyclePrimary.trim(),
        secondary_sites: editCycleSecondary.trim(),
        badges_note: editCycleBadges.trim(),
        task_codes: codes,
        reset,
      });
      await refreshCustomizations();
      setEditingCycleDay(null);
    } catch (err) {
      setEditCycleError(err instanceof Error ? err.message : 'Erreur lors de la modification de la rotation');
    } finally {
      setEditCycleSaving(false);
    }
  }

  const normalizeKey = (val: string) =>
    val
      .trim()
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ');

  const equipmentByCode = new Map<string, Equipment>();
  const equipmentByName = new Map<string, Equipment>();
  for (const eq of equipments) {
    equipmentByCode.set(eq.code.trim().toUpperCase(), eq);
    equipmentByName.set(normalizeKey(eq.name), eq);
  }

  function resolveEquipment(codeOrName: string): Equipment | undefined {
    const clean = codeOrName.trim();
    if (!clean) return undefined;
    const byCode = equipmentByCode.get(clean.toUpperCase());
    if (byCode) return byCode;
    const norm = normalizeKey(clean);
    const byExactName = equipmentByName.get(norm);
    if (byExactName) return byExactName;
    return equipments.find((eq) => {
      const eqNorm = normalizeKey(eq.name);
      return eqNorm.includes(norm) || norm.includes(eqNorm);
    });
  }

  function siteSummaryForTaskInWeek(task: AnnualDisplayRow): string {
    if (task.taskType === 'VSI') return 'PCS-YOUSS · Contrôle Semestriel';
    const matchingDays = selectedCycleBlock.days.filter((d) => d.taskCodes.includes(task.taskCode));
    if (matchingDays.length === 0) return task.siteScope;
    if (matchingDays.length === 1) {
      return `${matchingDays[0].dayLabel}: ${matchingDays[0].primarySites}`;
    }
    return matchingDays.map((d) => `${d.dayLabel}: ${d.primarySites}`).join(' · ');
  }

  async function handleTriggerWeek() {
    const planIds = selectedWeekTasks.map((t) => t.plan?.id).filter((id): id is number => typeof id === 'number');
    if (planIds.length === 0) return;

    setWeekTriggering(true);
    setWeekFeedback(null);
    try {
      const siteSummary = `${selectedCycleBlock.title} : ${selectedCycleBlock.days
        .map((d) => d.primarySites)
        .join(', ')}`;
      const res = await api.triggerPlanningWeek({
        plan_ids: planIds,
        scheduled_date: selectedWeekInfo.startDate,
        week_code: selectedWeekInfo.code,
        site_name: siteSummary,
      });
      await onRefresh();
      setWeekFeedback({
        type: 'ok',
        text: `${res.createdCount} ordre(s) généré(s) pour ${selectedWeekInfo.code} (${selectedCycleBlock.title}) au ${formatDateFr(selectedWeekInfo.startDate)}.`,
      });
    } catch (err) {
      setWeekFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erreur lors de la génération des ordres de la semaine',
      });
    } finally {
      setWeekTriggering(false);
    }
  }

  async function handleTriggerGammeCategory(cat: GammeCategory, list: MaintenancePlan[]) {
    const planIds = list.map((p) => p.id);
    if (planIds.length === 0) return;

    setTriggeringCategory(cat);
    setGammeOtError('');
    try {
      await onTriggerCategory(
        cat,
        planIds,
        gammeOtDate || undefined,
        gammeOtSite.trim() || undefined
      );
    } catch (err) {
      setGammeOtError(
        err instanceof Error
          ? err.message
          : `Erreur lors de la génération de l’OT ${cat}`
      );
    } finally {
      setTriggeringCategory(null);
    }
  }

  async function handleExportAnnualPdf() {
    setExportingPdf(true);
    try {
      const monthSlug = MONTH_SHORT_LABELS[selectedMonthIndex]
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

      if (viewMode === 'weekly_days' && weeklyPdfSheetRef.current) {
        await exportElementToPdf(
          weeklyPdfSheetRef.current,
          `affectation_semaines_${monthSlug}_${year}.pdf`,
          { fitSinglePage: true, orientation: 'landscape', captureWidth: 1760 }
        );
      } else if (viewMode === 'annual_matrix') {
        const els = annualMonthPdfRefs.current
          .slice(0, visibleMonthSlots.length)
          .filter((el): el is HTMLDivElement => el !== null);
        if (els.length > 0) {
          await exportElementsToPdf(
            els,
            `planning_annuel_${horizon}_${year}.pdf`,
            { fitSinglePage: true, orientation: 'landscape', captureWidth: 1760 }
          );
        }
      } else if (viewMode === 'sites_rotation' && sitesRotationPdfRef.current) {
        await exportElementToPdf(
          sitesRotationPdfRef.current,
          `rotation_sites_4x5j_${year}.pdf`,
          { fitSinglePage: true, orientation: 'landscape', captureWidth: 1520 }
        );
      } else if (viewMode === 'monthly_plans' && monthlyPlansPdfRef.current) {
        await exportElementToPdf(
          monthlyPlansPdfRef.current,
          `vue_mensuelle_${year}.pdf`,
          { fitSinglePage: false, orientation: 'landscape', captureWidth: 1520 }
        );
      } else if (viewMode === 'cards' && gammesPdfRef.current) {
        await exportElementToPdf(
          gammesPdfRef.current,
          `vue_gammes_${gammeCategory.toLowerCase()}_${year}.pdf`,
          { fitSinglePage: false, orientation: 'portrait', captureWidth: 1120 }
        );
      }
    } finally {
      setExportingPdf(false);
    }
  }

  function buildWeeklyDispatchSheet(
    wb: ExcelJS.Workbook,
    sheetName: string,
    titleText: string,
    weeksList: YearWeekInfo[],
    includeAnnualTotalCol: boolean
  ) {
    const wsDaily = wb.addWorksheet(sheetName);
    const totalDailyCols = 4 + weeksList.length * 7 + (includeAnnualTotalCol ? 1 : 0);
    wsDaily.mergeCells(1, 1, 1, totalDailyCols);
    const dTitle = wsDaily.getCell(1, 1);
    dTitle.value = titleText;
    dTitle.font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
    dTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4C2B57' } };
    dTitle.alignment = { vertical: 'middle', horizontal: 'center' };
    wsDaily.getRow(1).height = 24;

    const dHead = wsDaily.getRow(2);
    dHead.getCell(1).value = 'Types';
    dHead.getCell(2).value = 'Periodicité';
    dHead.getCell(3).value = 'ID';
    dHead.getCell(4).value = 'Task Description';
    for (let c = 1; c <= 4; c += 1) {
      wsDaily.mergeCells(2, c, 4, c);
      const cell = dHead.getCell(c);
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF5B3768' } };
      cell.alignment = { vertical: 'middle', horizontal: c === 4 ? 'left' : 'center' };
    }

    let dCol = 5;
    for (const wk of weeksList) {
      wsDaily.mergeCells(2, dCol, 2, dCol + 6);
      const wHeadCell = wsDaily.getCell(2, dCol);
      wHeadCell.value = `${wk.code} · ${wk.cycleLabel} (${wk.rangeLabel})`;
      wHeadCell.font = {
        bold: true,
        size: 9,
        color: { argb: wk.discipline === 'videosurveillance' ? 'FF1E3A8A' : 'FF065F46' },
      };
      wHeadCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: wk.discipline === 'videosurveillance' ? 'FFDBEAFE' : 'FFD1FAE5' },
      };
      wHeadCell.alignment = { vertical: 'middle', horizontal: 'center' };
      wsDaily.getCell(2, dCol + 6).border = { right: { style: 'medium', color: { argb: 'FF64748B' } } };

      for (const dIdx of [1, 2, 3, 4, 5, 6, 7] as const) {
        const isWe = dIdx >= 6;
        const subCell = wsDaily.getCell(3, dCol + dIdx - 1);
        subCell.value = FULL_WEEK_SHORT[dIdx - 1];
        subCell.font = { bold: !isWe, italic: isWe, size: 8, color: { argb: isWe ? 'FF9A3412' : 'FF334155' } };
        subCell.fill = isWe
          ? { type: 'pattern', pattern: 'lightUp', fgColor: { argb: 'FFFDBA74' }, bgColor: { argb: 'FFE7E5E4' } }
          : { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
        subCell.alignment = { vertical: 'middle', horizontal: 'center' };

        const dateCell = wsDaily.getCell(4, dCol + dIdx - 1);
        const dIso = addDaysIso(wk.startDate, dIdx - 1);
        dateCell.value = `${dIso.slice(8, 10)}/${dIso.slice(5, 7)}`;
        dateCell.font = { italic: isWe, size: 7.5, color: { argb: isWe ? 'FF9A3412' : 'FF64748B' } };
        dateCell.fill = isWe
          ? { type: 'pattern', pattern: 'lightUp', fgColor: { argb: 'FFFDBA74' }, bgColor: { argb: 'FFF5F5F4' } }
          : { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        dateCell.alignment = { vertical: 'middle', horizontal: 'center' };

        if (dIdx === 6) {
          subCell.border = { left: { style: 'thin', color: { argb: 'FFFB923C' } } };
          dateCell.border = { left: { style: 'thin', color: { argb: 'FFFB923C' } } };
        } else if (dIdx === 7) {
          subCell.border = { right: { style: 'medium', color: { argb: 'FF64748B' } } };
          dateCell.border = { right: { style: 'medium', color: { argb: 'FF64748B' } } };
        }
        wsDaily.getColumn(dCol + dIdx - 1).width = isWe ? 5.5 : 13;
      }
      dCol += 7;
    }

    if (includeAnnualTotalCol) {
      wsDaily.mergeCells(2, totalDailyCols, 4, totalDailyCols);
      const anHead = wsDaily.getCell(2, totalDailyCols);
      anHead.value = 'An';
      anHead.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      anHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF5B3768' } };
      anHead.alignment = { vertical: 'middle', horizontal: 'center' };
      wsDaily.getColumn(totalDailyCols).width = 9;
    }

    wsDaily.getColumn(1).width = 18;
    wsDaily.getColumn(2).width = 13;
    wsDaily.getColumn(3).width = 8;
    wsDaily.getColumn(4).width = 40;

    filteredAnnualRows.forEach((row, rIdx) => {
      const exRow = wsDaily.getRow(5 + rIdx);
      exRow.getCell(1).value = row.taskType;
      exRow.getCell(2).value = row.periodicity;
      exRow.getCell(3).value = row.taskCode;
      exRow.getCell(4).value = row.description;
      exRow.getCell(3).alignment = { vertical: 'middle', horizontal: 'center' };
      exRow.getCell(2).alignment = { vertical: 'middle', horizontal: 'center' };

      let cursor = 5;
      for (const wk of weeksList) {
        const active = row.activeWeeks.has(wk.weekNumber);
        for (const dIdx of [1, 2, 3, 4, 5, 6, 7] as const) {
          const cell = exRow.getCell(cursor);
          if (dIdx === 6 || dIdx === 7) {
            cell.value = 'WE';
            cell.font = { italic: true, size: 7.5, color: { argb: 'FF9A3412' } };
            cell.fill = {
              type: 'pattern',
              pattern: 'lightUp',
              fgColor: { argb: 'FFFDBA74' },
              bgColor: { argb: 'FFF5F5F4' },
            };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
            cell.border =
              dIdx === 6
                ? { left: { style: 'thin', color: { argb: 'FFFDBA74' } } }
                : { right: { style: 'medium', color: { argb: 'FF64748B' } } };
          } else {
            const siteCode = resolveCellSite(row.taskCode, row.scheduleSlot, wk, dIdx, active);
            cell.value = siteCode || '';
            cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
            if (siteCode) {
              cell.font = { bold: true, size: 8, color: { argb: 'FF0F172A' } };
              cell.fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: {
                  argb:
                    row.periodicity === 'Mensuel'
                      ? 'FFEFF6FF'
                      : row.periodicity === 'BIMensuel'
                        ? 'FFF0FDFA'
                        : 'FFFEF3C7',
                },
              };
            }
          }
          cursor += 1;
        }
      }

      if (includeAnnualTotalCol) {
        const totCell = exRow.getCell(totalDailyCols);
        totCell.value =
          row.scheduleSlot === 'VS_M_SITE_SPLIT' || row.scheduleSlot === 'CA_M_SITE_SPLIT'
            ? '12×/site'
            : `${row.activeWeeks.size}×`;
        totCell.font = { bold: true, size: 9, color: { argb: 'FF0F172A' } };
        totCell.alignment = { vertical: 'middle', horizontal: 'center' };
      }
    });
  }

  async function handleExportAnnualExcel() {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Maintenance OCP GANTOUR';

    const monthSlug = MONTH_SHORT_LABELS[selectedMonthIndex]
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    if (viewMode === 'weekly_days') {
      const mLabel = MONTH_FULL_LABELS[selectedMonthIndex].toUpperCase();
      buildWeeklyDispatchSheet(
        wb,
        `Affectation ${MONTH_SHORT_LABELS[selectedMonthIndex]} ${year}`,
        `AFFECTATION QUOTIDIENNE DES SITES — ${mLabel} ${year} (LUNDI À DIMANCHE)`,
        selectedMonthWeeks,
        false
      );
      const buffer = await wb.xlsx.writeBuffer();
      triggerBlobDownload(buffer as ArrayBuffer, `affectation_semaines_${monthSlug}_${year}.xlsx`);
      return;
    }

    if (viewMode === 'annual_matrix') {
      buildWeeklyDispatchSheet(
        wb,
        `Planning Annuel ${year}`,
        `PLANNING ANNUEL SEMAINE PAR SEMAINE (${year} · ${horizon.toUpperCase()}) — LUNDI À DIMANCHE`,
        visibleWeeks,
        true
      );
      const buffer = await wb.xlsx.writeBuffer();
      triggerBlobDownload(buffer as ArrayBuffer, `planning_annuel_${horizon}_${year}.xlsx`);
      return;
    }

    if (viewMode === 'sites_rotation') {
      const wsSites = wb.addWorksheet('Rotation Sites 4x5j');
      wsSites.columns = [
        { header: 'Semaine Type', key: 'cycle', width: 28 },
        { header: 'Jour', key: 'day', width: 12 },
        { header: 'Sites principaux', key: 'primary', width: 28 },
        { header: 'Sites dédiés / Badges', key: 'secondary', width: 32 },
        { header: 'Libellés complets', key: 'resolved', width: 46 },
        { header: 'Tâches affectées', key: 'tasks', width: 30 },
      ];
      const sHead = wsSites.getRow(1);
      sHead.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      sHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
      for (const block of effectiveSiteCycles) {
        for (const day of block.days) {
          wsSites.addRow({
            cycle: `${block.title} (${block.subtitle})`,
            day: day.dayLabel,
            primary: day.primarySites,
            secondary: [day.secondarySites, day.badgesNote].filter(Boolean).join(' · ') || '—',
            resolved: day.resolvedSiteLabel,
            tasks: day.taskCodes.join(', '),
          });
        }
      }
      wsSites.addRow({
        cycle: 'VSI · Semestriel (2×/an : Juin & Déc.)',
        day: 'Lundi',
        primary: 'PCS-YOUSS',
        secondary: 'Tous sites',
        resolved: 'Essais fonctionnels d’alarme (4.1) & Inspection visuelle moniteur PCS (4.2)',
        tasks: '4.1, 4.2',
      });
      const buffer = await wb.xlsx.writeBuffer();
      triggerBlobDownload(buffer as ArrayBuffer, `rotation_sites_4x5j_${year}.xlsx`);
      return;
    }

    if (viewMode === 'monthly_plans') {
      const ws = wb.addWorksheet(`Vue mensuelle ${year}`);
      ws.columns = [
        { header: 'Code', key: 'code', width: 18 },
        { header: 'Gamme / Équipement', key: 'title', width: 40 },
        { header: 'Type', key: 'taskType', width: 18 },
        { header: 'Pér. (jours)', key: 'freq', width: 12 },
        { header: 'Technicien', key: 'tech', width: 18 },
        { header: 'Prochaine échéance', key: 'due', width: 16 },
        ...MONTH_LABELS.map((m, idx) => ({ header: `${m} ${year}`, key: `m${idx}`, width: 9 })),
      ];

      const headerRow = ws.getRow(1);
      headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
      headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
      headerRow.height = 24;

      plans.forEach((plan) => {
        const occ = computeMonthOccurrences(plan, year);
        const rowValues: Record<string, string | number> = {
          code: plan.task_code ? `${plan.task_code} · ${plan.equipment_code}` : plan.equipment_code || '',
          title: plan.title,
          taskType: plan.task_type || classifyPlanCategory(plan),
          freq: plan.frequency_days,
          tech: plan.technician_name || 'À affecter',
          due: plan.next_due_date,
        };
        for (let m = 0; m < 12; m += 1) {
          rowValues[`m${m}`] = occ[m]?.length ? occ[m].map((d) => `J${d}`).join(', ') : '';
        }
        const row = ws.addRow(rowValues);
        row.alignment = { vertical: 'middle' };
        for (let m = 0; m < 12; m += 1) {
          const cell = row.getCell(7 + m);
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
          if (occ[m]?.length) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
            cell.font = { bold: true, color: { argb: 'FF1E40AF' }, size: 10 };
          }
        }
      });

      const buffer = await wb.xlsx.writeBuffer();
      triggerBlobDownload(buffer as ArrayBuffer, `vue_mensuelle_${year}.xlsx`);
      return;
    }

    // viewMode === 'cards' (Vue gammes par CA, VS et VSI)
    const wsGammes = wb.addWorksheet('Gammes CA-VS-VSI');
    wsGammes.columns = [
      { header: 'Catégorie', key: 'cat', width: 12 },
      { header: 'Code Tâche', key: 'taskCode', width: 12 },
      { header: 'Code Équipement', key: 'eqCode', width: 16 },
      { header: 'Équipement', key: 'eqName', width: 28 },
      { header: 'Intitulé Gamme', key: 'title', width: 42 },
      { header: 'Périodicité (jours)', key: 'freq', width: 16 },
      { header: 'Échéance', key: 'due', width: 14 },
      { header: 'Dernière exécution', key: 'last', width: 16 },
      { header: 'Technicien', key: 'tech', width: 20 },
      { header: 'Points de contrôle', key: 'checklist', width: 48 },
    ];
    const gHead = wsGammes.getRow(1);
    gHead.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    gHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };

    for (const cat of visibleGammeCategories) {
      for (const plan of gammesByCategory[cat]) {
        wsGammes.addRow({
          cat,
          taskCode: plan.task_code || '—',
          eqCode: plan.equipment_code || '—',
          eqName: plan.equipment_name || '—',
          title: plan.title,
          freq: plan.frequency_days,
          due: plan.next_due_date,
          last: plan.last_executed_date || '—',
          tech: plan.technician_name || 'À affecter',
          checklist: plan.checklist.join(' ; '),
        });
      }
    }

    const buffer = await wb.xlsx.writeBuffer();
    triggerBlobDownload(buffer as ArrayBuffer, `vue_gammes_${gammeCategory.toLowerCase()}_${year}.xlsx`);
  }

  async function handleDownloadTemplate() {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Maintenance OCP GANTOUR';
    const ws = wb.addWorksheet('Modèle Planning Annuel');

    ws.columns = [
      { header: 'Code Équipement', key: 'code', width: 18 },
      { header: 'Intitulé Gamme', key: 'title', width: 38 },
      { header: 'Périodicité (jours)', key: 'freq', width: 18 },
      { header: 'Prochaine échéance (AAAA-MM-JJ)', key: 'due', width: 28 },
      { header: 'Technicien', key: 'tech', width: 22 },
      { header: 'Points de contrôle (séparés par ;)', key: 'checklist', width: 42 },
    ];

    const headerRow = ws.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
    headerRow.height = 24;

    const firstEq = equipments[0]?.code || 'C10-CM-01';
    const secondEq = equipments[1]?.code || 'C10-LC-01';
    const firstTech = users.find((u) => u.role === 'technician')?.name || 'Marc Lefèvre';

    ws.addRow({
      code: firstEq,
      title: 'Contrôle mensuel caméras thermiques fixes',
      freq: 30,
      due: `${year}-03-15`,
      tech: firstTech,
      checklist: 'Nettoyage optique; Contrôle alimentation; Vérification champ',
    });
    ws.addRow({
      code: secondEq,
      title: 'Inspection bimensuelle lecteurs de badge',
      freq: 15,
      due: `${year}-02-01`,
      tech: firstTech,
      checklist: 'Test lecture badge; Vérification voyants',
    });

    const buffer = await wb.xlsx.writeBuffer();
    triggerBlobDownload(buffer as ArrayBuffer, `modele_planning_annuel_ocp_gantour.xlsx`);
  }

  async function parseWorkbookBuffer(arrayBuffer: ArrayBuffer): Promise<ParsedExcelRow[]> {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(arrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) {
      throw new Error('Le classeur Excel ne contient aucune feuille.');
    }

    const headerRow = ws.getRow(1);
    const colIndexByRole: Record<string, number> = {};
    const monthColIndices: Array<{ monthIdx: number; colIdx: number }> = [];

    const MONTH_ALIASES: Array<[number, string[]]> = [
      [0, ['jan']],
      [1, ['fév', 'fev', 'feb']],
      [2, ['mar']],
      [3, ['avr', 'apr']],
      [4, ['mai', 'may']],
      [5, ['jun', 'juin']],
      [6, ['jul', 'juil']],
      [7, ['aoû', 'aou', 'aug']],
      [8, ['sep']],
      [9, ['oct']],
      [10, ['nov']],
      [11, ['déc', 'dec']],
    ];

    headerRow.eachCell((cell, colNumber) => {
      const raw = cellToString(cell.value).trim().toLowerCase();
      if (
        raw.includes('task description') ||
        raw.includes('task_description') ||
        ((raw.includes('nom') || raw.includes('equip') || raw.includes('équip') || raw.includes('machine')) &&
          !raw.includes('code'))
      ) {
        colIndexByRole.equipmentName = colNumber;
      } else if (raw.includes('code') && (raw.includes('equip') || raw.includes('équip') || raw.includes('machine'))) {
        colIndexByRole.code = colNumber;
      } else if (raw === 'code' && !colIndexByRole.code) {
        colIndexByRole.code = colNumber;
      } else if (
        raw.includes('intitul') ||
        raw.includes('gamme') ||
        raw.includes('titre') ||
        raw === 'title' ||
        raw.includes('action')
      ) {
        colIndexByRole.title = colNumber;
      } else if (raw.includes('périod') || raw.includes('period') || raw.includes('fréq') || raw.includes('freq')) {
        colIndexByRole.freq = colNumber;
      } else if (raw.includes('échéance') || raw.includes('echeance') || raw.includes('date')) {
        colIndexByRole.due = colNumber;
      } else if (raw.includes('tech')) {
        colIndexByRole.tech = colNumber;
      } else if (raw.includes('contrôle') || raw.includes('controle') || raw.includes('check')) {
        colIndexByRole.checklist = colNumber;
      } else {
        for (const [mIdx, aliases] of MONTH_ALIASES) {
          if (aliases.some((alias) => raw.startsWith(alias))) {
            monthColIndices.push({ monthIdx: mIdx, colIdx: colNumber });
            break;
          }
        }
      }
    });

    if (!colIndexByRole.code && !colIndexByRole.equipmentName) {
      colIndexByRole.code = 1;
      if (!colIndexByRole.title) colIndexByRole.title = 2;
    }

    const parsed: ParsedExcelRow[] = [];
    ws.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const eqNameCell = colIndexByRole.equipmentName
        ? cellToString(row.getCell(colIndexByRole.equipmentName).value).trim()
        : '';
      const eqCodeCell = colIndexByRole.code
        ? cellToString(row.getCell(colIndexByRole.code).value).trim()
        : '';
      const rawTitle = colIndexByRole.title
        ? cellToString(row.getCell(colIndexByRole.title).value).trim()
        : '';

      if (!eqNameCell && !eqCodeCell && !rawTitle) return;

      const matchedEq = resolveEquipment(eqCodeCell) ?? resolveEquipment(eqNameCell);
      const displayIdentifier = eqNameCell || eqCodeCell;

      let freq = colIndexByRole.freq ? Number(cellToString(row.getCell(colIndexByRole.freq).value)) : 0;
      let due = colIndexByRole.due ? cellToString(row.getCell(colIndexByRole.due).value).trim().slice(0, 10) : '';

      if ((!freq || !/^\d{4}-\d{2}-\d{2}$/.test(due)) && monthColIndices.length > 0) {
        const markedMonths = monthColIndices
          .filter((mc) => cellToString(row.getCell(mc.colIdx).value).trim() !== '')
          .map((mc) => mc.monthIdx);
        if (markedMonths.length > 0) {
          if (!freq || Number.isNaN(freq)) {
            freq = Math.max(7, Math.round(365 / markedMonths.length));
          }
          if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) {
            due = `${year}-${String(markedMonths[0] + 1).padStart(2, '0')}-01`;
          }
        }
      }

      if (!Number.isFinite(freq) || freq < 1) freq = 30;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) due = `${year}-01-15`;

      const techName = colIndexByRole.tech ? cellToString(row.getCell(colIndexByRole.tech).value).trim() : '';
      const checklistRaw = colIndexByRole.checklist
        ? cellToString(row.getCell(colIndexByRole.checklist).value)
        : '';
      const checklist = checklistRaw
        .split(/[;\n]/)
        .map((s) => s.trim())
        .filter(Boolean);

      const validEquipment = Boolean(matchedEq);
      const resolvedCode = matchedEq ? matchedEq.code : eqCodeCell.toUpperCase() || eqNameCell;
      const resolvedTitle =
        rawTitle || (matchedEq ? `Maintenance préventive · ${matchedEq.name}` : '');

      parsed.push({
        rowNumber,
        equipment_code: resolvedCode,
        title: resolvedTitle,
        frequency_days: Math.round(freq),
        next_due_date: due,
        technician_name: techName,
        checklist,
        validEquipment,
        error: !validEquipment
          ? `Équipement "${displayIdentifier || '?'}" absent du parc`
          : !resolvedTitle
            ? 'Intitulé manquant'
            : undefined,
      });
    });

    return parsed;
  }

  async function handleExcelFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError('');
    setImportResult(null);
    setParsedRows([]);

    try {
      const arrayBuffer = await file.arrayBuffer();
      const parsed = await parseWorkbookBuffer(arrayBuffer);
      if (parsed.length === 0) {
        setImportError('Aucune ligne exploitable détectée dans ce fichier Excel.');
      }
      setParsedRows(parsed);
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Impossible de lire ce fichier. Utilisez un fichier Excel (.xlsx) valide.'
      );
    } finally {
      e.target.value = '';
    }
  }

  async function handleTemplateFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setTplError('');
    try {
      const arrayBuffer = await file.arrayBuffer();
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(arrayBuffer);
      const ws = wb.worksheets[0];
      if (!ws) {
        setTplError('Le classeur Excel ne contient aucune feuille.');
        return;
      }

      const columns: string[] = [];
      ws.getRow(1).eachCell((cell) => {
        const text = cellToString(cell.value).trim();
        if (text) columns.push(text);
      });

      const rowCount = Math.max(0, ws.actualRowCount - 1);
      const bytes = new Uint8Array(arrayBuffer);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64Data = btoa(binary);

      if (!tplName.trim()) {
        setTplName(file.name.replace(/\.xlsx$/i, ''));
      }
      setTplFileMeta({
        filename: file.name,
        base64Data,
        rowCount,
        columns,
      });
    } catch {
      setTplError('Fichier .xlsx invalide ou illisible.');
      setTplFileMeta(null);
    } finally {
      e.target.value = '';
    }
  }

  async function handleSaveTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (!tplFileMeta || !tplName.trim()) return;
    setTplSaving(true);
    setTplError('');
    try {
      const res = await api.uploadPlanningTemplate({
        name: tplName.trim(),
        level: tplLevel.trim() || '2ème niveau',
        filename: tplFileMeta.filename,
        base64Data: tplFileMeta.base64Data,
        rowCount: tplFileMeta.rowCount,
        columns: tplFileMeta.columns,
      });
      setTemplates((prev) => [res.template, ...prev]);
      setTplName('');
      setTplFileMeta(null);
    } catch (err) {
      setTplError(err instanceof Error ? err.message : 'Erreur lors de l’enregistrement du modèle');
    } finally {
      setTplSaving(false);
    }
  }

  async function handleDownloadSavedTemplate(tpl: PlanningTemplate) {
    try {
      const buf = await api.downloadPlanningTemplate(tpl.id);
      triggerBlobDownload(buf, tpl.filename);
    } catch (err) {
      setTplError(err instanceof Error ? err.message : 'Erreur lors du téléchargement');
    }
  }

  async function handleImportFromSavedTemplate(tpl: PlanningTemplate) {
    setTplError('');
    try {
      const buf = await api.downloadPlanningTemplate(tpl.id);
      const parsed = await parseWorkbookBuffer(buf);
      setShowTemplatesModal(false);
      setImportError(parsed.length === 0 ? 'Aucune ligne exploitable détectée dans ce modèle.' : '');
      setImportResult(null);
      setParsedRows(parsed);
      setShowImportModal(true);
    } catch (err) {
      setTplError(err instanceof Error ? err.message : 'Impossible de charger ce modèle');
    }
  }

  async function handleDeleteSavedTemplate(id: string) {
    try {
      await api.deletePlanningTemplate(id);
      setTemplates((prev) => prev.filter((t) => t.id !== id));
    } catch (err) {
      setTplError(err instanceof Error ? err.message : 'Suppression impossible');
    }
  }

  async function handleConfirmImport() {
    const validRows = parsedRows.filter((r) => !r.error);
    if (validRows.length === 0) return;
    setImporting(true);
    setImportError('');
    try {
      const res = await api.importPlanning(
        validRows.map((r) => ({
          equipment_code: r.equipment_code,
          title: r.title,
          frequency_days: r.frequency_days,
          next_due_date: r.next_due_date,
          technician_name: r.technician_name,
          checklist: r.checklist,
        }))
      );
      setImportResult({
        importedCount: res.importedCount,
        skippedCount: res.skipped.length,
      });
      await onRefresh();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Erreur lors de l’importation');
    } finally {
      setImporting(false);
    }
  }

  return (
    <section className="space-y-5">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Planning annuel de maintenance préventive
          </h2>
          <p className="text-xs text-slate-500">
            Rotation 5j VS · 5j CA · 5j VS · 5j CA sur les sites — Mensuel (1×/mois), BIMensuel (1×/15j), VSI Semestriel (2×/an)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('weekly_days')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'weekly_days' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Affectation par semaine (Lun–Dim)
            </button>
            <button
              type="button"
              onClick={() => setViewMode('annual_matrix')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'annual_matrix' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Vue annuelle (52 sem.)
            </button>
            <button
              type="button"
              onClick={() => setViewMode('sites_rotation')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'sites_rotation' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Rotation Sites (4×5j)
            </button>
            <button
              type="button"
              onClick={() => setViewMode('monthly_plans')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'monthly_plans' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Vue mensuelle
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'cards' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Vue gammes
            </button>
          </div>

          <button
            type="button"
            disabled={exportingPdf}
            onClick={() => void handleExportAnnualPdf()}
            className="px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5 text-slate-700" />
            {exportingPdf ? 'Export PDF...' : 'Exporter en PDF'}
          </button>

          <button
            type="button"
            onClick={() => void handleExportAnnualExcel()}
            className="px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Exporter .xlsx
          </button>

          <button
            type="button"
            onClick={() => {
              setTplError('');
              setShowTemplatesModal(true);
            }}
            className="px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5 text-blue-700" />
            Modèles ({templates.length + 1})
          </button>

          {isManager && (
            <>
              <button
                type="button"
                onClick={() => {
                  setParsedRows([]);
                  setImportError('');
                  setImportResult(null);
                  setShowImportModal(true);
                }}
                className="px-3 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Importer Excel
              </button>

              <button
                type="button"
                onClick={onNewPlan}
                className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Nouveau plan
              </button>
            </>
          )}
        </div>
      </div>

      {/* 0. WEEKLY DAILY SITE DISPATCH MATRIX (EACH WEEK HAS J1..J5 WITH ITS DISPATCHED SITE) */}
      {viewMode === 'weekly_days' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {/* Month & Filter Toolbar */}
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <label htmlFor="planning-year-weekly" className="font-medium text-slate-700">
                    Année :
                  </label>
                  <select
                    id="planning-year-weekly"
                    value={year}
                    onChange={(e) => setYear(Number(e.target.value))}
                    className="h-8 px-2.5 font-mono text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value={2026}>2026</option>
                    <option value={2027}>2027</option>
                    <option value={2028}>2028</option>
                  </select>
                </div>

                <div className="inline-flex items-center border border-slate-300 rounded-md overflow-hidden bg-white">
                  <button
                    type="button"
                    onClick={() => {
                      const nextM = selectedMonthIndex <= 0 ? 11 : selectedMonthIndex - 1;
                      setSelectedMonthIndex(nextM);
                      const firstWk = yearWeeks.find((w) => w.monthIndex === nextM);
                      if (firstWk) setSelectedWeekNumber(firstWk.weekNumber);
                      setFocusedDayCell(null);
                    }}
                    aria-label="Mois précédent"
                    className="h-8 w-8 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <select
                    aria-label="Mois affiché"
                    value={selectedMonthIndex}
                    onChange={(e) => {
                      const nextM = Number(e.target.value);
                      setSelectedMonthIndex(nextM);
                      const firstWk = yearWeeks.find((w) => w.monthIndex === nextM);
                      if (firstWk) setSelectedWeekNumber(firstWk.weekNumber);
                      setFocusedDayCell(null);
                    }}
                    className="h-8 px-3 text-xs font-semibold bg-white border-x border-slate-200"
                  >
                    {MONTH_FULL_LABELS.map((mName, idx) => (
                      <option key={mName} value={idx}>
                        {mName} {year}
                        {idx === 5 || idx === 11 ? ' · VSI Semestriel' : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const nextM = selectedMonthIndex >= 11 ? 0 : selectedMonthIndex + 1;
                      setSelectedMonthIndex(nextM);
                      const firstWk = yearWeeks.find((w) => w.monthIndex === nextM);
                      if (firstWk) setSelectedWeekNumber(firstWk.weekNumber);
                      setFocusedDayCell(null);
                    }}
                    aria-label="Mois suivant"
                    className="h-8 w-8 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <select
                  aria-label="Filtrer par type"
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value as 'all' | AnnualTaskType)}
                  className="h-8 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="all">Tous les types (25 tâches)</option>
                  <option value="Vidéosurveillance">Vidéosurveillance (15 tâches)</option>
                  <option value="Contrôle d’accès">Contrôle d’accès (8 tâches)</option>
                  <option value="VSI">VSI Semestriel (2 tâches)</option>
                </select>

                <select
                  aria-label="Filtrer par périodicité"
                  value={periodFilter}
                  onChange={(e) => setPeriodFilter(e.target.value as 'all' | AnnualPeriodicity)}
                  className="h-8 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="all">Toutes périodicités</option>
                  <option value="Mensuel">Mensuel (1× / mois)</option>
                  <option value="BIMensuel">BIMensuel (1× / 15 jours)</option>
                  <option value="Semestriel">Semestriel VSI (2× / an)</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                <span>
                  <strong className="text-blue-800">5j VS</strong> (Vidéosurveillance) ·{' '}
                  <strong className="text-emerald-800">5j CA</strong> (Contrôle d’accès)
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-block w-3 h-3 rounded-xs bg-orange-100 border border-orange-300 bg-[repeating-linear-gradient(-45deg,rgba(234,88,12,0.24),rgba(234,88,12,0.24)_2px,rgba(214,211,209,0.45)_2px,rgba(214,211,209,0.45)_4px)]"
                  />
                  <span>Week-end (Sam–Dim) · Séparation semaines</span>
                </span>
              </div>
            </div>

            {/* Daily Dispatch Table (Weeks of Month x Lun..Dim) */}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#563363] text-white text-[11px] font-semibold">
                    <th
                      rowSpan={3}
                      className="sticky left-0 z-20 bg-[#563363] py-2 px-2.5 border-r border-white/20 min-w-[114px] w-[114px]"
                    >
                      Types
                    </th>
                    <th
                      rowSpan={3}
                      className="sticky left-[114px] z-20 bg-[#563363] py-2 px-2 border-r border-white/20 text-center min-w-[82px] w-[82px]"
                    >
                      Periodicité
                    </th>
                    <th
                      rowSpan={3}
                      className="sticky left-[196px] z-20 bg-[#563363] py-2 px-1.5 border-r border-white/20 text-center min-w-[44px] w-[44px]"
                    >
                      ID
                    </th>
                    <th
                      rowSpan={3}
                      className="sticky left-[240px] z-20 bg-[#563363] py-2 px-3 border-r border-white/30 min-w-[215px] w-[215px]"
                    >
                      Task Description
                    </th>
                    {selectedMonthWeeks.map((wk) => {
                      const isVs = wk.discipline === 'videosurveillance';
                      const isSelected = wk.weekNumber === selectedWeekNumber;
                      return (
                        <th
                          key={`wd-wk-${wk.code}`}
                          colSpan={7}
                          onClick={() => setSelectedWeekNumber(wk.weekNumber)}
                          className={`py-1.5 px-2 border-r-2 border-slate-500 border-b border-white/30 text-center cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-slate-900 text-white'
                              : isVs
                                ? 'bg-blue-900/80 text-white hover:bg-blue-800'
                                : 'bg-emerald-900/80 text-white hover:bg-emerald-800'
                          }`}
                        >
                          {wk.code} · {wk.cycleLabel} ({wk.rangeLabel})
                        </th>
                      );
                    })}
                  </tr>

                  <tr className="bg-slate-100 text-slate-800 text-[10px] font-mono font-semibold border-b border-slate-200">
                    {selectedMonthWeeks.map((wk) =>
                      ([1, 2, 3, 4, 5, 6, 7] as const).map((dayIdx) => {
                        const isWeekend = dayIdx >= 6;
                        return (
                          <th
                            key={`wd-j-${wk.code}-${dayIdx}`}
                            className={`py-1 px-1 text-center ${
                              isWeekend
                                ? `bg-orange-100/90 bg-[repeating-linear-gradient(-45deg,rgba(234,88,12,0.13),rgba(234,88,12,0.13)_4px,rgba(231,229,228,0.65)_4px,rgba(231,229,228,0.65)_8px)] text-orange-800 italic font-medium min-w-[36px] w-[36px] ${
                                    dayIdx === 6
                                      ? 'border-l-2 border-orange-300 border-r border-orange-200'
                                      : 'border-r-2 border-slate-500'
                                  }`
                                : 'min-w-[76px] border-r border-slate-200'
                            }`}
                          >
                            {FULL_WEEK_SHORT[dayIdx - 1]}
                          </th>
                        );
                      })
                    )}
                  </tr>

                  <tr className="bg-slate-50 text-slate-500 text-[9px] font-mono tabular-nums border-b border-slate-300">
                    {selectedMonthWeeks.map((wk) =>
                      ([1, 2, 3, 4, 5, 6, 7] as const).map((dayIdx) => {
                        const dIso = addDaysIso(wk.startDate, dayIdx - 1);
                        const isWeekend = dayIdx >= 6;
                        return (
                          <th
                            key={`wd-dt-${wk.code}-${dayIdx}`}
                            className={`py-0.5 px-1 text-center font-normal ${
                              isWeekend
                                ? `bg-orange-50/90 bg-[repeating-linear-gradient(-45deg,rgba(234,88,12,0.10),rgba(234,88,12,0.10)_4px,rgba(231,229,228,0.55)_4px,rgba(231,229,228,0.55)_8px)] text-orange-700/80 italic ${
                                    dayIdx === 6
                                      ? 'border-l-2 border-orange-300 border-r border-orange-200'
                                      : 'border-r-2 border-slate-500'
                                  }`
                                : 'border-r border-slate-200'
                            }`}
                          >
                            {dIso.slice(8, 10)}/{dIso.slice(5, 7)}
                          </th>
                        );
                      })
                    )}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-200">
                  {sectionGroups.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4 + selectedMonthWeeks.length * 7}
                        className="py-8 text-center text-slate-500"
                      >
                        Aucune tâche ne correspond aux filtres sélectionnés.
                      </td>
                    </tr>
                  ) : (
                    sectionGroups.map((group) => (
                      <Fragment key={`wd-sec-${group.sectionIndex}`}>
                        {group.rows.map((row, idxInGroup) => {
                          const cellTint =
                            row.periodicity === 'Mensuel'
                              ? 'bg-blue-50/90 text-blue-950 hover:bg-blue-100'
                              : row.periodicity === 'BIMensuel'
                                ? 'bg-teal-50/90 text-teal-950 hover:bg-teal-100'
                                : 'bg-amber-50/90 text-amber-950 hover:bg-amber-100';
                          return (
                            <tr key={`wd-row-${row.key}`} className="hover:bg-slate-50/60">
                              {idxInGroup === 0 && (
                                <td
                                  rowSpan={group.rows.length}
                                  className={`sticky left-0 z-10 py-2 px-2 border-r border-slate-200 font-semibold text-center align-middle text-[11px] ${inferTypeCellBg(group.taskType)}`}
                                >
                                  {group.taskType}
                                </td>
                              )}
                              <td
                                className={`sticky left-[114px] z-10 bg-white py-1.5 px-2 border-r border-slate-200 text-center text-[11px] whitespace-nowrap ${inferPeriodicityTextClass(row.periodicity)}`}
                              >
                                {row.periodicity}
                              </td>
                              <td className="sticky left-[196px] z-10 bg-white py-1.5 px-1.5 border-r border-slate-200 text-center font-mono tabular-nums text-[11px] text-slate-700 font-medium">
                                {row.taskCode}
                              </td>
                              <td
                                className="sticky left-[240px] z-10 bg-white py-1.5 px-3 border-r border-slate-300 text-[11px] text-slate-900 leading-snug"
                                title={row.description}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <div className="line-clamp-2">{row.description}</div>
                                  {isManager && row.plan && (
                                    <button
                                      type="button"
                                      onClick={() => openEditPlanModal(row.plan!)}
                                      title="Modifier cette tâche"
                                      aria-label={`Modifier ${row.taskCode}`}
                                      className="p-1 text-slate-400 hover:text-blue-700 hover:bg-blue-50 rounded shrink-0 cursor-pointer"
                                    >
                                      <Pencil className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </td>

                              {selectedMonthWeeks.map((wk) => {
                                const isActiveInWk = row.activeWeeks.has(wk.weekNumber);
                                return ([1, 2, 3, 4, 5, 6, 7] as const).map((dayIdx) => {
                                  const dayDateIso = addDaysIso(wk.startDate, dayIdx - 1);

                                  if (dayIdx === 6 || dayIdx === 7) {
                                    return (
                                      <td
                                        key={`wd-c-${row.key}-${wk.code}-${dayIdx}`}
                                        onClick={() => {
                                          setSelectedWeekNumber(wk.weekNumber);
                                          setFocusedDayCell(null);
                                        }}
                                        title={`${wk.code} ${FULL_WEEK_NAMES[dayIdx - 1]} (${formatDateFr(dayDateIso)}) · Week-end (séparation semaine)`}
                                        className={`py-1.5 px-0.5 text-center font-mono text-[9px] italic select-none bg-orange-50/85 bg-[repeating-linear-gradient(-45deg,rgba(234,88,12,0.14),rgba(234,88,12,0.14)_4px,rgba(214,211,209,0.40)_4px,rgba(214,211,209,0.40)_8px)] text-orange-800/75 ${
                                          dayIdx === 6
                                            ? 'border-l-2 border-orange-300 border-r border-orange-200'
                                            : 'border-r-2 border-slate-500'
                                        }`}
                                      >
                                        WE
                                      </td>
                                    );
                                  }

                                  const defaultSiteCode = getTaskSiteForWeekDay(
                                    row.taskCode,
                                    row.scheduleSlot,
                                    wk,
                                    dayIdx,
                                    isActiveInWk
                                  );
                                  const siteCode = resolveCellSite(
                                    row.taskCode,
                                    row.scheduleSlot,
                                    wk,
                                    dayIdx,
                                    isActiveInWk
                                  );
                                  const isOverridden = dayOverrideMap.has(
                                    `${year}|${wk.weekNumber}|${dayIdx}|${row.taskCode}`
                                  );
                                  const isFocused =
                                    focusedDayCell?.taskCode === row.taskCode &&
                                    focusedDayCell?.weekNumber === wk.weekNumber &&
                                    focusedDayCell?.dayIndex === dayIdx;

                                  return (
                                    <td
                                      key={`wd-c-${row.key}-${wk.code}-${dayIdx}`}
                                      onClick={() => {
                                        setSelectedWeekNumber(wk.weekNumber);
                                        if (siteCode || isManager) {
                                          setFocusedDayCell({
                                            taskCode: row.taskCode,
                                            taskDesc: row.description,
                                            planId: row.plan?.id,
                                            weekNumber: wk.weekNumber,
                                            weekCode: wk.code,
                                            dayIndex: dayIdx,
                                            dateIso: dayDateIso,
                                            siteCode,
                                            defaultSiteCode,
                                          });
                                        } else {
                                          setFocusedDayCell(null);
                                        }
                                      }}
                                      title={
                                        siteCode
                                          ? `${wk.code} ${WEEKDAY_NAMES[dayIdx - 1]} (${formatDateFr(dayDateIso)}) · ${siteCode} (${resolveSiteDisplay(siteCode)}) — ${row.description}`
                                          : isManager
                                            ? `${wk.code} ${WEEKDAY_NAMES[dayIdx - 1]} (${formatDateFr(dayDateIso)}) · Cliquer pour affecter un site`
                                            : `${wk.code} ${WEEKDAY_NAMES[dayIdx - 1]} (${formatDateFr(dayDateIso)})`
                                      }
                                      className={`py-1.5 px-1 text-center font-mono text-[10px] leading-tight transition-colors border-r border-slate-200 ${
                                        siteCode
                                          ? `${cellTint} font-semibold cursor-pointer ${
                                              isFocused ? 'ring-2 ring-inset ring-slate-900' : ''
                                            } ${isOverridden ? 'underline decoration-amber-600 decoration-2 underline-offset-2' : ''}`
                                          : isManager
                                            ? `text-slate-300 hover:bg-slate-100 hover:text-slate-600 cursor-pointer ${
                                                isFocused ? 'ring-2 ring-inset ring-slate-900 bg-slate-100' : ''
                                              }`
                                            : 'text-slate-200'
                                      }`}
                                    >
                                      {siteCode || '·'}
                                    </td>
                                  );
                                });
                              })}
                            </tr>
                          );
                        })}
                      </Fragment>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Selected Day Cell Quick Action & OT Bar */}
            {focusedDayCell && (
              <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-slate-900">
                    {focusedDayCell.weekCode} · {WEEKDAY_NAMES[focusedDayCell.dayIndex - 1]} ({formatDateFr(focusedDayCell.dateIso)})
                  </span>
                  <span aria-hidden="true">·</span>
                  {focusedDayCell.siteCode ? (
                    <>
                      <span className="font-semibold text-blue-800 font-mono">{focusedDayCell.siteCode}</span>
                      <span className="text-slate-600">({resolveSiteDisplay(focusedDayCell.siteCode)})</span>
                    </>
                  ) : (
                    <span className="text-slate-500 italic">Aucun site affecté</span>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-700">
                    Tâche <strong className="font-mono">{focusedDayCell.taskCode}</strong> — {focusedDayCell.taskDesc}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isManager && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingDayCell({
                          year,
                          weekNumber: focusedDayCell.weekNumber,
                          weekCode: focusedDayCell.weekCode,
                          dayIndex: focusedDayCell.dayIndex,
                          dateIso: focusedDayCell.dateIso,
                          taskCode: focusedDayCell.taskCode,
                          taskDesc: focusedDayCell.taskDesc,
                          defaultSite: focusedDayCell.defaultSiteCode,
                        });
                        setEditDaySiteValue(focusedDayCell.siteCode);
                        setEditDayError('');
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      Modifier cette cellule
                    </button>
                  )}
                  {isManager && focusedDayCell.planId && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const found = plans.find((p) => p.id === focusedDayCell.planId);
                          if (found) openEditPlanModal(found);
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        Modifier la gamme
                      </button>
                      {focusedDayCell.siteCode && (
                        <button
                          type="button"
                          onClick={() =>
                            void onTriggerPlan(
                              focusedDayCell.planId!,
                              focusedDayCell.dateIso,
                              `${focusedDayCell.siteCode} (${resolveSiteDisplay(focusedDayCell.siteCode)})`
                            )
                          }
                          className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Play className="w-3 h-3" />
                          Générer OT pour {focusedDayCell.siteCode}
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setFocusedDayCell(null)}
                    className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                    aria-label="Fermer la sélection"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 1. ANNUAL 52-WEEK MATRIX VIEW (WEEK-BY-WEEK WITH LUN–DIM SITE DISPATCH) */}
      {viewMode === 'annual_matrix' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {/* Controls & Filters Row */}
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <label htmlFor="planning-year-matrix" className="font-medium text-slate-700">
                    Année :
                  </label>
                  <select
                    id="planning-year-matrix"
                    value={year}
                    onChange={(e) => setYear(Number(e.target.value))}
                    className="h-8 px-2.5 font-mono text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value={2026}>2026</option>
                    <option value={2027}>2027</option>
                    <option value={2028}>2028</option>
                  </select>
                </div>

                <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md">
                  {(
                    [
                      ['full', 'Année (S1–S52)'],
                      ['s1', 'Jan–Jun (S1–S26)'],
                      ['s2', 'Jul–Déc (S27–S52)'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setHorizon(id)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                        horizon === id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <select
                  aria-label="Filtrer par type"
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value as 'all' | AnnualTaskType)}
                  className="h-8 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="all">Tous les types (25 tâches)</option>
                  <option value="Vidéosurveillance">Vidéosurveillance (15 tâches)</option>
                  <option value="Contrôle d’accès">Contrôle d’accès (8 tâches)</option>
                  <option value="VSI">VSI Semestriel (2 tâches)</option>
                </select>

                <select
                  aria-label="Filtrer par périodicité"
                  value={periodFilter}
                  onChange={(e) => setPeriodFilter(e.target.value as 'all' | AnnualPeriodicity)}
                  className="h-8 px-2.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="all">Toutes périodicités</option>
                  <option value="Mensuel">Mensuel (1× / mois)</option>
                  <option value="BIMensuel">BIMensuel (1× / 15 jours)</option>
                  <option value="Semestriel">Semestriel VSI (2× / an)</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                <span>
                  <strong className="text-blue-800">5j VS</strong> (Vidéosurveillance) ·{' '}
                  <strong className="text-emerald-800">5j CA</strong> (Contrôle d’accès)
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="inline-block w-3 h-3 rounded-xs bg-orange-100 border border-orange-300 bg-[repeating-linear-gradient(-45deg,rgba(234,88,12,0.24),rgba(234,88,12,0.24)_2px,rgba(214,211,209,0.45)_2px,rgba(214,211,209,0.45)_4px)]"
                  />
                  <span>Week-end (Sam–Dim) · Séparation semaines</span>
                </span>
              </div>
            </div>

            {/* Annual Week-by-Week Matrix Table (Months -> Weeks -> Lun..Dim) */}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#563363] text-white text-[11px] font-semibold">
                    <th
                      rowSpan={4}
                      className="sticky left-0 z-20 bg-[#563363] py-2 px-2.5 border-r border-white/20 min-w-[114px] w-[114px]"
                    >
                      Types
                    </th>
                    <th
                      rowSpan={4}
                      className="sticky left-[114px] z-20 bg-[#563363] py-2 px-2 border-r border-white/20 text-center min-w-[82px] w-[82px]"
                    >
                      Periodicité
                    </th>
                    <th
                      rowSpan={4}
                      className="sticky left-[196px] z-20 bg-[#563363] py-2 px-1.5 border-r border-white/20 text-center min-w-[44px] w-[44px]"
                    >
                      ID
                    </th>
                    <th
                      rowSpan={4}
                      className="sticky left-[240px] z-20 bg-[#563363] py-2 px-3 border-r border-white/30 min-w-[215px] w-[215px]"
                    >
                      Task Description
                    </th>
                    {visibleMonthSlots.map((m) => (
                      <th
                        key={`ann-m-${m.monthIndex}`}
                        colSpan={m.weeks.length * 7}
                        className="py-1.5 px-2 border-r-2 border-white/40 border-b border-white/20 text-center uppercase tracking-wide"
                      >
                        {m.label} {year}
                      </th>
                    ))}
                    <th
                      rowSpan={4}
                      className="py-2 px-2 border-l border-white/20 text-center min-w-[54px] whitespace-nowrap"
                    >
                      An
                    </th>
                  </tr>

                  <tr className="text-[11px] font-semibold">
                    {visibleWeeks.map((wk) => {
                      const isVs = wk.discipline === 'videosurveillance';
                      const isSelected = wk.weekNumber === selectedWeekNumber;
                      return (
                        <th
                          key={`ann-wk-${wk.code}`}
                          colSpan={7}
                          onClick={() => setSelectedWeekNumber(wk.weekNumber)}
                          className={`py-1.5 px-2 border-r-2 border-slate-500 border-b border-white/30 text-center cursor-pointer transition-colors whitespace-nowrap ${
                            isSelected
                              ? 'bg-slate-900 text-white'
                              : isVs
                                ? 'bg-blue-900/80 text-white hover:bg-blue-800'
                                : 'bg-emerald-900/80 text-white hover:bg-emerald-800'
                          }`}
                        >
                          {wk.code} · {wk.cycleLabel} ({wk.rangeLabel})
                        </th>
                      );
                    })}
                  </tr>

                  <tr className="bg-slate-100 text-slate-800 text-[10px] font-mono font-semibold border-b border-slate-200">
                    {visibleWeeks.map((wk) =>
                      ([1, 2, 3, 4, 5, 6, 7] as const).map((dayIdx) => {
                        const isWeekend = dayIdx >= 6;
                        return (
                          <th
                            key={`ann-j-${wk.code}-${dayIdx}`}
                            className={`py-1 px-1 text-center ${
                              isWeekend
                                ? `bg-orange-100/90 bg-[repeating-linear-gradient(-45deg,rgba(234,88,12,0.13),rgba(234,88,12,0.13)_4px,rgba(231,229,228,0.65)_4px,rgba(231,229,228,0.65)_8px)] text-orange-800 italic font-medium min-w-[34px] w-[34px] ${
                                    dayIdx === 6
                                      ? 'border-l-2 border-orange-300 border-r border-orange-200'
                                      : 'border-r-2 border-slate-500'
                                  }`
                                : 'min-w-[70px] border-r border-slate-200'
                            }`}
                          >
                            {FULL_WEEK_SHORT[dayIdx - 1]}
                          </th>
                        );
                      })
                    )}
                  </tr>

                  <tr className="bg-slate-50 text-slate-500 text-[9px] font-mono tabular-nums border-b border-slate-300">
                    {visibleWeeks.map((wk) =>
                      ([1, 2, 3, 4, 5, 6, 7] as const).map((dayIdx) => {
                        const dIso = addDaysIso(wk.startDate, dayIdx - 1);
                        const isWeekend = dayIdx >= 6;
                        return (
                          <th
                            key={`ann-dt-${wk.code}-${dayIdx}`}
                            className={`py-0.5 px-1 text-center font-normal ${
                              isWeekend
                                ? `bg-orange-50/90 bg-[repeating-linear-gradient(-45deg,rgba(234,88,12,0.10),rgba(234,88,12,0.10)_4px,rgba(231,229,228,0.55)_4px,rgba(231,229,228,0.55)_8px)] text-orange-700/80 italic ${
                                    dayIdx === 6
                                      ? 'border-l-2 border-orange-300 border-r border-orange-200'
                                      : 'border-r-2 border-slate-500'
                                  }`
                                : 'border-r border-slate-200'
                            }`}
                          >
                            {dIso.slice(8, 10)}/{dIso.slice(5, 7)}
                          </th>
                        );
                      })
                    )}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-200">
                  {sectionGroups.length === 0 ? (
                    <tr>
                      <td colSpan={5 + visibleWeeks.length * 7} className="py-8 text-center text-slate-500">
                        Aucune tâche ne correspond aux filtres sélectionnés.
                      </td>
                    </tr>
                  ) : (
                    sectionGroups.map((group) => (
                      <Fragment key={`sec-${group.sectionIndex}`}>
                        {group.rows.map((row, idxInGroup) => {
                          const cellTint =
                            row.periodicity === 'Mensuel'
                              ? 'bg-blue-50/90 text-blue-950 hover:bg-blue-100'
                              : row.periodicity === 'BIMensuel'
                                ? 'bg-teal-50/90 text-teal-950 hover:bg-teal-100'
                                : 'bg-amber-50/90 text-amber-950 hover:bg-amber-100';
                          return (
                            <tr key={row.key} className="hover:bg-slate-50/70">
                              {idxInGroup === 0 && (
                                <td
                                  rowSpan={group.rows.length}
                                  className={`sticky left-0 z-10 py-2 px-2 border-r border-slate-200 font-semibold text-center align-middle text-[11px] ${inferTypeCellBg(group.taskType)}`}
                                >
                                  {group.taskType}
                                </td>
                              )}

                              <td
                                className={`sticky left-[114px] z-10 bg-white py-1.5 px-2 border-r border-slate-200 text-center text-[11px] whitespace-nowrap ${inferPeriodicityTextClass(row.periodicity)}`}
                              >
                                {row.periodicity}
                              </td>

                              <td className="sticky left-[196px] z-10 bg-white py-1.5 px-1.5 border-r border-slate-200 text-center font-mono tabular-nums text-[11px] text-slate-700 font-medium">
                                {row.taskCode}
                              </td>

                              <td
                                className="sticky left-[240px] z-10 bg-white py-1.5 px-3 border-r border-slate-300 text-[11px] text-slate-900 leading-snug"
                                title={row.description}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <div className="line-clamp-2">{row.description}</div>
                                  {isManager && row.plan && (
                                    <button
                                      type="button"
                                      onClick={() => openEditPlanModal(row.plan!)}
                                      title="Modifier cette tâche"
                                      aria-label={`Modifier ${row.taskCode}`}
                                      className="p-1 text-slate-400 hover:text-blue-700 hover:bg-blue-50 rounded shrink-0 cursor-pointer"
                                    >
                                      <Pencil className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              </td>

                              {visibleWeeks.map((wk) => {
                                const isActiveInWk = row.activeWeeks.has(wk.weekNumber);
                                return ([1, 2, 3, 4, 5, 6, 7] as const).map((dayIdx) => {
                                  const dayDateIso = addDaysIso(wk.startDate, dayIdx - 1);

                                  if (dayIdx === 6 || dayIdx === 7) {
                                    return (
                                      <td
                                        key={`ann-c-${row.key}-${wk.code}-${dayIdx}`}
                                        onClick={() => {
                                          setSelectedWeekNumber(wk.weekNumber);
                                          setFocusedDayCell(null);
                                        }}
                                        title={`${wk.code} ${FULL_WEEK_NAMES[dayIdx - 1]} (${formatDateFr(dayDateIso)}) · Week-end (séparation semaine)`}
                                        className={`py-1.5 px-0.5 text-center font-mono text-[9px] italic select-none bg-orange-50/85 bg-[repeating-linear-gradient(-45deg,rgba(234,88,12,0.14),rgba(234,88,12,0.14)_4px,rgba(214,211,209,0.40)_4px,rgba(214,211,209,0.40)_8px)] text-orange-800/75 ${
                                          dayIdx === 6
                                            ? 'border-l-2 border-orange-300 border-r border-orange-200'
                                            : 'border-r-2 border-slate-500'
                                        }`}
                                      >
                                        WE
                                      </td>
                                    );
                                  }

                                  const defaultSiteCode = getTaskSiteForWeekDay(
                                    row.taskCode,
                                    row.scheduleSlot,
                                    wk,
                                    dayIdx,
                                    isActiveInWk
                                  );
                                  const siteCode = resolveCellSite(
                                    row.taskCode,
                                    row.scheduleSlot,
                                    wk,
                                    dayIdx,
                                    isActiveInWk
                                  );
                                  const isOverridden = dayOverrideMap.has(
                                    `${year}|${wk.weekNumber}|${dayIdx}|${row.taskCode}`
                                  );
                                  const isFocused =
                                    focusedDayCell?.taskCode === row.taskCode &&
                                    focusedDayCell?.weekNumber === wk.weekNumber &&
                                    focusedDayCell?.dayIndex === dayIdx;

                                  return (
                                    <td
                                      key={`ann-c-${row.key}-${wk.code}-${dayIdx}`}
                                      onClick={() => {
                                        setSelectedWeekNumber(wk.weekNumber);
                                        if (siteCode || isManager) {
                                          setFocusedDayCell({
                                            taskCode: row.taskCode,
                                            taskDesc: row.description,
                                            planId: row.plan?.id,
                                            weekNumber: wk.weekNumber,
                                            weekCode: wk.code,
                                            dayIndex: dayIdx,
                                            dateIso: dayDateIso,
                                            siteCode,
                                            defaultSiteCode,
                                          });
                                        } else {
                                          setFocusedDayCell(null);
                                        }
                                      }}
                                      title={
                                        siteCode
                                          ? `${wk.code} ${WEEKDAY_NAMES[dayIdx - 1]} (${formatDateFr(dayDateIso)}) · ${siteCode} (${resolveSiteDisplay(siteCode)}) — ${row.description}`
                                          : isManager
                                            ? `${wk.code} ${WEEKDAY_NAMES[dayIdx - 1]} (${formatDateFr(dayDateIso)}) · Cliquer pour affecter un site`
                                            : `${wk.code} ${WEEKDAY_NAMES[dayIdx - 1]} (${formatDateFr(dayDateIso)})`
                                      }
                                      className={`py-1.5 px-1 text-center font-mono text-[10px] leading-tight transition-colors border-r border-slate-200 ${
                                        siteCode
                                          ? `${cellTint} font-semibold cursor-pointer ${
                                              isFocused ? 'ring-2 ring-inset ring-slate-900' : ''
                                            } ${isOverridden ? 'underline decoration-amber-600 decoration-2 underline-offset-2' : ''}`
                                          : isManager
                                            ? `text-slate-300 hover:bg-slate-100 hover:text-slate-600 cursor-pointer ${
                                                isFocused ? 'ring-2 ring-inset ring-slate-900 bg-slate-100' : ''
                                              }`
                                            : 'text-slate-200'
                                      }`}
                                    >
                                      {siteCode || '·'}
                                    </td>
                                  );
                                });
                              })}

                              <td className="py-1.5 px-2 border-l border-slate-200 text-center font-mono tabular-nums text-[11px] font-semibold text-slate-700 whitespace-nowrap">
                                {row.scheduleSlot === 'VS_M_SITE_SPLIT' || row.scheduleSlot === 'CA_M_SITE_SPLIT'
                                  ? '12×/site'
                                  : `${row.activeWeeks.size}×`}
                              </td>
                            </tr>
                          );
                        })}
                      </Fragment>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Selected Day Cell Quick Action & OT Bar */}
            {focusedDayCell && (
              <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-slate-900">
                    {focusedDayCell.weekCode} · {WEEKDAY_NAMES[focusedDayCell.dayIndex - 1]} ({formatDateFr(focusedDayCell.dateIso)})
                  </span>
                  <span aria-hidden="true">·</span>
                  {focusedDayCell.siteCode ? (
                    <>
                      <span className="font-semibold text-blue-800 font-mono">{focusedDayCell.siteCode}</span>
                      <span className="text-slate-600">({resolveSiteDisplay(focusedDayCell.siteCode)})</span>
                    </>
                  ) : (
                    <span className="text-slate-500 italic">Aucun site affecté</span>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-700">
                    Tâche <strong className="font-mono">{focusedDayCell.taskCode}</strong> — {focusedDayCell.taskDesc}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isManager && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingDayCell({
                          year,
                          weekNumber: focusedDayCell.weekNumber,
                          weekCode: focusedDayCell.weekCode,
                          dayIndex: focusedDayCell.dayIndex,
                          dateIso: focusedDayCell.dateIso,
                          taskCode: focusedDayCell.taskCode,
                          taskDesc: focusedDayCell.taskDesc,
                          defaultSite: focusedDayCell.defaultSiteCode,
                        });
                        setEditDaySiteValue(focusedDayCell.siteCode);
                        setEditDayError('');
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      Modifier cette cellule
                    </button>
                  )}
                  {isManager && focusedDayCell.planId && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const found = plans.find((p) => p.id === focusedDayCell.planId);
                          if (found) openEditPlanModal(found);
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        Modifier la gamme
                      </button>
                      {focusedDayCell.siteCode && (
                        <button
                          type="button"
                          onClick={() =>
                            void onTriggerPlan(
                              focusedDayCell.planId!,
                              focusedDayCell.dateIso,
                              `${focusedDayCell.siteCode} (${resolveSiteDisplay(focusedDayCell.siteCode)})`
                            )
                          }
                          className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Play className="w-3 h-3" />
                          Générer OT pour {focusedDayCell.siteCode}
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setFocusedDayCell(null)}
                    className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                    aria-label="Fermer la sélection"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SHARED SELECTED WEEK 5-DAY SITE BREAKDOWN PANEL FOR WEEKLY & ANNUAL VIEWS */}
      {(viewMode === 'weekly_days' || viewMode === 'annual_matrix') && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-mono font-semibold text-slate-900">
                  Semaine {selectedWeekInfo.code} · {year}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Du {formatDateFr(selectedWeekInfo.startDate)} au {formatDateFr(selectedWeekInfo.endDate)}
                </span>
                <span aria-hidden="true">·</span>
                <span
                  className={`font-semibold ${
                    selectedWeekInfo.discipline === 'videosurveillance' ? 'text-blue-700' : 'text-emerald-700'
                  }`}
                >
                  {selectedCycleBlock.title} ({selectedCycleBlock.subtitle})
                </span>
              </div>
              <h3 className="mt-1 font-display text-base font-semibold text-slate-900">
                Programme Lundi → Vendredi par site ({selectedWeekInfo.code})
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white">
                <button
                  type="button"
                  onClick={() => setSelectedWeekNumber((w) => (w <= 1 ? 52 : w - 1))}
                  aria-label="Semaine précédente"
                  className="h-8 w-8 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <select
                  aria-label="Sélectionner une semaine"
                  value={selectedWeekNumber}
                  onChange={(e) => setSelectedWeekNumber(Number(e.target.value))}
                  className="h-8 px-2 text-xs font-mono bg-white border-x border-slate-200"
                >
                  {yearWeeks.map((w) => (
                    <option key={w.weekNumber} value={w.weekNumber}>
                      {w.code} ({w.shortDate}) · {w.cycleLabel}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setSelectedWeekNumber((w) => (w >= 52 ? 1 : w + 1))}
                  aria-label="Semaine suivante"
                  className="h-8 w-8 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {isManager && (
                <button
                  type="button"
                  disabled={weekTriggering || selectedWeekTasks.every((t) => !t.plan)}
                  onClick={() => void handleTriggerWeek()}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  {weekTriggering
                    ? 'Génération...'
                    : `Générer les OT de ${selectedWeekInfo.code} (${selectedWeekTasks.length})`}
                </button>
              )}
            </div>
          </div>

          {weekFeedback && (
            <div
              className={`p-3 text-xs rounded-lg border ${
                weekFeedback.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-red-50 text-red-700 border-red-200'
              }`}
            >
              {weekFeedback.text}
            </div>
          )}

          {/* 5-Day Site Cards Grid for Selected Week */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {selectedCycleBlock.days.map((day) => {
              const dayDate = addDaysIso(selectedWeekInfo.startDate, day.dayIndex - 1);
              const isVsiWeek = annualRows.some(
                (r) => r.taskType === 'VSI' && r.activeWeeks.has(selectedWeekInfo.weekNumber)
              );
              const showVsiNote = isVsiWeek && day.dayIndex === 1;
              return (
                <div
                  key={`${selectedCycleBlock.key}-${day.dayIndex}`}
                  className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 flex flex-col justify-between gap-2"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-900">{day.dayLabel}</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono tabular-nums text-slate-500">{formatDateFr(dayDate)}</span>
                        {isManager && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCycleDay({
                                cycleKey: selectedCycleBlock.key,
                                cycleTitle: selectedCycleBlock.title,
                                dayIndex: day.dayIndex,
                                dayLabel: day.dayLabel,
                              });
                              setEditCyclePrimary(day.primarySites);
                              setEditCycleSecondary(day.secondarySites || '');
                              setEditCycleBadges(day.badgesNote || '');
                              setEditCycleTasks(day.taskCodes.join(', '));
                              setEditCycleError('');
                            }}
                            title={`Modifier ${day.dayLabel}`}
                            aria-label={`Modifier ${day.dayLabel}`}
                            className="p-0.5 text-slate-400 hover:text-blue-700 rounded cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="text-xs font-semibold text-slate-900 font-mono">
                      {day.primarySites}
                    </div>

                    {day.secondarySites && (
                      <div className="text-[11px] font-medium text-emerald-800">
                        Sites CA mensuels : <span className="font-mono">{day.secondarySites}</span>
                      </div>
                    )}

                    {day.badgesNote && (
                      <div className="text-[11px] text-blue-800 font-medium">{day.badgesNote}</div>
                    )}

                    <div className="text-[11px] text-slate-600 leading-snug">{day.resolvedSiteLabel}</div>

                    {showVsiNote && (
                      <div className="text-[11px] font-semibold text-amber-800 pt-1 border-t border-amber-200">
                        + VSI Semestriel (4.1, 4.2) · PCS-YOUSS
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-200 text-[10px] font-mono text-slate-600">
                    Tâches : {day.taskCodes.join(', ')}
                    {showVsiNote ? ', 4.1, 4.2' : ''}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Tasks Table for Selected Week */}
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-medium">
                  <th className="py-2 px-3 w-16">Task ID</th>
                  <th className="py-2 px-3 w-36">Type</th>
                  <th className="py-2 px-3 w-28">Périodicité</th>
                  <th className="py-2 px-3">Description de la tâche</th>
                  <th className="py-2 px-3 w-64">Sites affectés ({selectedWeekInfo.code})</th>
                  {isManager && <th className="py-2 px-3 text-right w-44">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {selectedWeekTasks.map((t) => {
                  const siteLabelForTask = siteSummaryForTaskInWeek(t);
                  return (
                    <tr key={`wk-task-${t.taskCode}`} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-mono font-semibold text-slate-800">{t.taskCode}</td>
                      <td className="py-2 px-3 text-slate-700 font-medium">{t.taskType}</td>
                      <td className={`py-2 px-3 ${inferPeriodicityTextClass(t.periodicity)}`}>{t.periodicity}</td>
                      <td className="py-2 px-3 text-slate-900">{t.description}</td>
                      <td className="py-2 px-3 text-slate-600 font-mono text-[11px]">{siteLabelForTask}</td>
                      {isManager && (
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          {t.plan ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditPlanModal(t.plan!)}
                                className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                Modifier
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void onTriggerPlan(t.plan!.id, selectedWeekInfo.startDate, siteLabelForTask)
                                }
                                className="px-2.5 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded cursor-pointer"
                              >
                                Générer OT
                              </button>
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. DEDICATED 4x5 DAYS SITE ROTATION VIEW (EDITABLE BY MANAGERS) */}
      {viewMode === 'sites_rotation' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Affectation mensuelle des sites · Cycle 5 jours VS / 5 jours CA / 5 jours VS / 5 jours CA
                </h3>
                <p className="text-xs text-slate-500">
                  Répartition exacte des 4 semaines mensuelles (Lundi à Vendredi) et contrôle VSI Semestriel (2 fois par an)
                </p>
              </div>
              <div className="text-xs text-slate-600 font-mono">
                4 semaines × 5 jours = 20 jours/mois
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {effectiveSiteCycles.map((block) => {
                const isVs = block.discipline === 'videosurveillance';
                return (
                  <div key={block.key} className="border border-slate-200 rounded-xl overflow-hidden">
                    <div
                      className={`px-4 py-2.5 border-b border-slate-200 flex items-center justify-between ${
                        isVs ? 'bg-blue-50/80 text-blue-950' : 'bg-emerald-50/80 text-emerald-950'
                      }`}
                    >
                      <div>
                        <div className="text-sm font-semibold">{block.title}</div>
                        <div className="text-[11px] opacity-80">{block.subtitle}</div>
                      </div>
                      <span className="font-mono text-xs font-bold">
                        {isVs ? 'VS · 5 jours' : 'CA · 5 jours'}
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                            <th className="py-2 px-3 w-16">Jour</th>
                            <th className="py-2 px-3">
                              {isVs ? 'Site(s) Vidéosurveillance' : 'Sites Contrôle d’accès'}
                            </th>
                            <th className="py-2 px-3">Désignation complète</th>
                            <th className="py-2 px-3 w-32">Tâches</th>
                            {isManager && <th className="py-2 px-3 text-right w-24">Action</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {block.days.map((day) => (
                            <tr key={`${block.key}-d-${day.dayIndex}`} className="hover:bg-slate-50">
                              <td className="py-2 px-3 font-semibold text-slate-800 whitespace-nowrap">
                                {day.dayLabel}
                              </td>
                              <td className="py-2 px-3 font-mono text-[11px]">
                                <div className="font-semibold text-slate-900">{day.primarySites}</div>
                                {day.secondarySites && (
                                  <div className="text-emerald-700 font-medium">
                                    Site CA : {day.secondarySites}
                                  </div>
                                )}
                                {day.badgesNote && (
                                  <div className="text-blue-700 font-sans text-[10px]">{day.badgesNote}</div>
                                )}
                              </td>
                              <td className="py-2 px-3 text-[11px] text-slate-600 leading-snug">
                                {day.resolvedSiteLabel}
                              </td>
                              <td className="py-2 px-3 font-mono text-[10px] text-slate-700">
                                {day.taskCodes.join(', ')}
                              </td>
                              {isManager && (
                                <td className="py-2 px-3 text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingCycleDay({
                                        cycleKey: block.key,
                                        cycleTitle: block.title,
                                        dayIndex: day.dayIndex,
                                        dayLabel: day.dayLabel,
                                      });
                                      setEditCyclePrimary(day.primarySites);
                                      setEditCycleSecondary(day.secondarySites || '');
                                      setEditCycleBadges(day.badgesNote || '');
                                      setEditCycleTasks(day.taskCodes.join(', '));
                                      setEditCycleError('');
                                    }}
                                    className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    Modifier
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* VSI Semestriel Summary Block */}
            <div className="border border-amber-200 bg-amber-50/50 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-amber-900">
                  VSI — Périodicité Semestrielle (2 fois par an · Semestre 1 en Juin & Semestre 2 en Décembre)
                </div>
                <div className="text-xs text-slate-700">
                  <span className="font-mono font-semibold">4.1</span> Essais fonctionnels (provocation des alarmes) ·{' '}
                  <span className="font-mono font-semibold">4.2</span> Inspection visuelle sur moniteur PCS & correction zones d’intrusions
                </div>
              </div>
              <div className="font-mono text-xs text-amber-900 font-semibold">
                Site : PCS-YOUSS (Tous sites)
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. MONTHLY EXCEL-STYLE PLANS MATRIX */}
      {viewMode === 'monthly_plans' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-xs">
              <label htmlFor="planning-year" className="font-medium text-slate-700">
                Exercice annuel :
              </label>
              <select
                id="planning-year"
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="h-8 px-2.5 font-mono text-xs bg-white border border-slate-300 rounded-md"
              >
                <option value={2026}>2026</option>
                <option value={2027}>2027</option>
                <option value={2028}>2028</option>
              </select>
              <span className="text-slate-500 tabular-nums">
                {plans.length} gamme(s) planifiée(s)
              </span>
            </div>

            <div className="flex items-center gap-4 text-[11px] text-slate-600">
              <span>Cellule bleue = jour(s) d’intervention prévus</span>
              {isManager && (
                <button
                  type="button"
                  onClick={() => void handleDownloadTemplate()}
                  className="text-blue-700 hover:underline font-medium cursor-pointer"
                >
                  Télécharger modèle .xlsx
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-100/70 text-[11px] font-semibold text-slate-600">
                  <th className="py-2.5 px-3 border-r border-slate-200 min-w-[110px]">Code</th>
                  <th className="py-2.5 px-3 border-r border-slate-200 min-w-[220px]">Gamme / Équipement</th>
                  <th className="py-2.5 px-2 border-r border-slate-200 text-center w-14">Pér.</th>
                  {MONTH_LABELS.map((m) => (
                    <th key={m} className="py-2.5 px-1.5 border-r border-slate-200 text-center min-w-[48px]">
                      {m}
                    </th>
                  ))}
                  {isManager && <th className="py-2.5 px-3 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {plans.length === 0 ? (
                  <tr>
                    <td colSpan={16} className="py-10 text-center text-slate-500">
                      Aucun plan préventif enregistré. Importez un planning annuel Excel ou créez un plan.
                    </td>
                  </tr>
                ) : (
                  plans.map((plan) => {
                    const occ = computeMonthOccurrences(plan, year);
                    return (
                      <tr key={plan.id} className="hover:bg-slate-50/80">
                        <td className="py-2 px-3 border-r border-slate-200 font-mono text-slate-800 whitespace-nowrap">
                          {plan.task_code ? `${plan.task_code} · ` : ''}
                          {plan.equipment_code}
                        </td>
                        <td className="py-2 px-3 border-r border-slate-200">
                          <div className="font-medium text-slate-900 truncate max-w-[240px]" title={plan.title}>
                            {plan.title}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate max-w-[240px]">
                            {plan.task_type ? `${plan.task_type} · ` : ''}
                            {plan.technician_name || 'À affecter'}
                          </div>
                        </td>
                        <td className="py-2 px-2 border-r border-slate-200 text-center font-mono tabular-nums text-slate-600">
                          {plan.frequency_days}j
                        </td>
                        {MONTH_LABELS.map((_, mIdx) => {
                          const days = occ[mIdx];
                          const hasOcc = Boolean(days && days.length > 0);
                          return (
                            <td
                              key={mIdx}
                              className={`py-1.5 px-1 border-r border-slate-200 text-center font-mono text-[11px] tabular-nums ${
                                hasOcc ? 'bg-blue-50 text-blue-800 font-semibold' : 'text-slate-300'
                              }`}
                            >
                              {hasOcc ? days!.map((d) => `J${d}`).join(' ') : '·'}
                            </td>
                          );
                        })}
                        {isManager && (
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openEditPlanModal(plan)}
                                className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                Modifier
                              </button>
                              <button
                                type="button"
                                onClick={() => void onTriggerPlan(plan.id)}
                                className="px-2.5 py-1 text-[11px] font-medium text-white bg-blue-700 hover:bg-blue-800 rounded cursor-pointer"
                              >
                                Générer OT
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. GAMMES VIEW GROUPED BY CA, VS AND VSI */}
      {viewMode === 'cards' && (
        <div className="space-y-5">
          {/* Category Filter Toolbar */}
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', `Toutes (${plans.length})`],
                  ['CA', `CA · Contrôle d’accès (${gammesByCategory.CA.length})`],
                  ['VS', `VS · Vidéosurveillance (${gammesByCategory.VS.length})`],
                  ['VSI', `VSI · Semestriel (${gammesByCategory.VSI.length})`],
                ] as const
              ).map(([catKey, label]) => (
                <button
                  key={catKey}
                  type="button"
                  onClick={() => setGammeCategory(catKey)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                    gammeCategory === catKey
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {isManager ? (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-1.5 text-slate-600">
                  <span className="whitespace-nowrap font-medium">Date OT</span>
                  <input
                    type="date"
                    value={gammeOtDate}
                    onChange={(e) => setGammeOtDate(e.target.value)}
                    className="h-8 px-2 bg-white border border-slate-300 rounded-md text-xs text-slate-800 font-mono"
                  />
                </label>
                <label className="flex items-center gap-1.5 text-slate-600">
                  <span className="whitespace-nowrap font-medium">Site</span>
                  <input
                    type="text"
                    list="gamme-site-options"
                    value={gammeOtSite}
                    onChange={(e) => setGammeOtSite(e.target.value)}
                    placeholder="Site (optionnel)"
                    className="h-8 px-2.5 w-40 bg-white border border-slate-300 rounded-md text-xs text-slate-800"
                  />
                  <datalist id="gamme-site-options">
                    {SITE_OPTIONS.map((site) => (
                      <option key={site.code} value={`${site.code} (${site.label})`} />
                    ))}
                  </datalist>
                </label>
              </div>
            ) : (
              <div className="text-xs text-slate-500">
                Classement par discipline : Contrôle d’accès (CA), Vidéosurveillance (VS) et VSI Semestriel
              </div>
            )}
          </div>

          {gammeOtError && (
            <div className="bg-red-50 border border-red-200 text-red-800 rounded-xl px-4 py-2.5 text-xs font-medium">
              {gammeOtError}
            </div>
          )}

          {visibleGammeCategories.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Aucune gamme enregistrée dans cette catégorie.
            </div>
          ) : (
            visibleGammeCategories.map((cat) => {
              const meta = GAMME_CATEGORY_META[cat];
              const list = gammesByCategory[cat];
              const isBusy = triggeringCategory === cat;
              return (
                <div key={`gamme-cat-${cat}`} className="space-y-3">
                  <div className={`border rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${meta.badgeClass}`}>
                    <div>
                      <h3 className="font-display text-sm font-bold">{meta.title}</h3>
                      <p className="text-xs opacity-85">{meta.subtitle}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-mono text-xs font-semibold tabular-nums whitespace-nowrap">
                        {list.length} gamme(s)
                      </span>
                      {isManager && list.length > 0 && (
                        <button
                          type="button"
                          disabled={triggeringCategory !== null}
                          onClick={() => void handleTriggerGammeCategory(cat, list)}
                          className="px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" />
                          {isBusy
                            ? `Génération OT ${cat}…`
                            : `Générer 1 OT · ${cat} (${list.length} tâches)`}
                        </button>
                      )}
                    </div>
                  </div>

                  {list.length === 0 ? (
                    <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
                      Aucune gamme dans {meta.title}.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      {list.map((plan) => {
                        const isDue = plan.next_due_date <= '2026-12-01';
                        return (
                          <div
                            key={plan.id}
                            className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                                <span className="font-mono font-semibold text-slate-800">
                                  {cat}
                                  {plan.task_code ? ` · Tâche ${plan.task_code}` : ''} · {plan.equipment_code} · Tous les {plan.frequency_days}j
                                </span>
                                <span className={isDue ? 'text-amber-700 font-semibold whitespace-nowrap' : 'text-slate-600 whitespace-nowrap'}>
                                  Échéance : {formatDateFr(plan.next_due_date)}
                                </span>
                              </div>
                              <h4 className="mt-1.5 font-display text-base font-semibold text-slate-900">
                                {plan.title}
                              </h4>
                              <div className="mt-1 text-xs text-slate-500">
                                {plan.equipment_name} · Technicien : {plan.technician_name || 'À affecter'}
                              </div>

                              {plan.checklist.length > 0 && (
                                <ul className="mt-3 space-y-1 text-xs text-slate-600 border-t border-slate-100 pt-3">
                                  {plan.checklist.map((step, i) => (
                                    <li key={i}>· {step}</li>
                                  ))}
                                </ul>
                              )}
                            </div>

                            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="text-slate-500">
                                Dernière exécution : {formatDateFr(plan.last_executed_date)}
                              </span>
                              {isManager && (
                                <button
                                  type="button"
                                  onClick={() => openEditPlanModal(plan)}
                                  className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                  Modifier
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* OFFSCREEN SYNCHRONIZED PDF SHEETS FOR ALL 5 VIEWS */}
      <div className="fixed left-[-10000px] top-0 pointer-events-none space-y-10" aria-hidden="true">
        {/* 1. OFFSCREEN WEEKLY DAILY SITE DISPATCH PDF (SELECTED MONTH: Lundi..Dimanche) */}
        <div ref={weeklyPdfSheetRef} className="w-[1760px] bg-white p-5 text-slate-900 font-sans space-y-3">
          <div className="flex items-center justify-between border-b-2 border-slate-900 pb-2.5">
            <div className="flex items-center gap-3">
              <img src="/assets/logo_ocp_gantour.svg" alt="OCP" className="h-12 w-12 object-contain" />
              <div>
                <div className="text-base font-bold text-slate-900">
                  MAINTENANCE OCP GANTOUR · AFFECTATION QUOTIDIENNE DES SITES ({MONTH_FULL_LABELS[selectedMonthIndex].toUpperCase()} {year})
                </div>
                <div className="text-xs text-slate-600">
                  Semaines du Lundi au Vendredi + Week-end séparateur Sam–Dim (5j VS / 5j CA / 5j VS / 5j CA) · VSI Semestriel (Juin & Déc.)
                </div>
              </div>
            </div>
            <div className="text-right text-[11px] text-slate-600">
              <div>
                <strong>Mensuel</strong> = 1×/mois par site · <strong>BIMensuel</strong> = 1×/15 jours · <strong>Semestriel</strong> = 2×/an (VSI)
              </div>
            </div>
          </div>

          <table className="w-full border-collapse text-[8px]">
            <thead>
              <tr className="bg-[#563363] text-white font-semibold">
                <th rowSpan={2} className="border border-slate-400 px-1.5 py-1 w-[84px]">
                  Types
                </th>
                <th rowSpan={2} className="border border-slate-400 px-1 py-1 w-[60px]">
                  Periodicité
                </th>
                <th rowSpan={2} className="border border-slate-400 px-1 py-1 w-[28px]">
                  ID
                </th>
                <th rowSpan={2} className="border border-slate-400 px-2 py-1 text-left w-[195px]">
                  Task Description
                </th>
                {selectedMonthWeeks.map((wk) => (
                  <th
                    key={`wpdf-wk-${wk.code}`}
                    colSpan={7}
                    className={`border border-slate-400 border-r-2 border-r-slate-800 py-1 text-center ${
                      wk.discipline === 'videosurveillance' ? 'bg-blue-900 text-white' : 'bg-emerald-900 text-white'
                    }`}
                  >
                    {wk.code} · {wk.cycleLabel} ({wk.rangeLabel})
                  </th>
                ))}
              </tr>
              <tr className="bg-slate-100 text-slate-800 font-mono text-[7.5px]">
                {selectedMonthWeeks.map((wk) =>
                  ([1, 2, 3, 4, 5, 6, 7] as const).map((dayIdx) => {
                    const dIso = addDaysIso(wk.startDate, dayIdx - 1);
                    const isWeekend = dayIdx >= 6;
                    return (
                      <th
                        key={`wpdf-j-${wk.code}-${dayIdx}`}
                        className={`border border-slate-300 py-0.5 text-center ${
                          isWeekend
                            ? `bg-orange-100/90 bg-[repeating-linear-gradient(-45deg,rgba(234,88,12,0.13),rgba(234,88,12,0.13)_4px,rgba(231,229,228,0.65)_4px,rgba(231,229,228,0.65)_8px)] text-orange-800 italic w-[24px] ${
                                dayIdx === 6 ? 'border-l-2 border-l-orange-300' : 'border-r-2 border-r-slate-800'
                              }`
                            : ''
                        }`}
                      >
                        {FULL_WEEK_SHORT[dayIdx - 1]} ({dIso.slice(8, 10)}/{dIso.slice(5, 7)})
                      </th>
                    );
                  })
                )}
              </tr>
            </thead>
            <tbody>
              {sectionGroups.map((g) => (
                <Fragment key={`wpdf-g-${g.sectionIndex}`}>
                  {g.rows.map((row, idxInGroup) => (
                    <tr key={`wpdf-r-${row.key}`}>
                      {idxInGroup === 0 && (
                        <td
                          rowSpan={g.rows.length}
                          className="border border-slate-400 px-1 py-1 font-bold text-center bg-slate-50"
                        >
                          {g.taskType}
                        </td>
                      )}
                      <td
                        className={`border border-slate-300 px-1 py-0.5 text-center ${inferPeriodicityTextClass(row.periodicity)}`}
                      >
                        {row.periodicity}
                      </td>
                      <td className="border border-slate-300 px-1 py-0.5 text-center font-mono font-semibold">
                        {row.taskCode}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-0.5 text-left leading-tight">
                        {row.description}
                      </td>
                      {selectedMonthWeeks.map((wk) => {
                        const isActiveInWk = row.activeWeeks.has(wk.weekNumber);
                        return ([1, 2, 3, 4, 5, 6, 7] as const).map((dayIdx) => {
                          if (dayIdx === 6 || dayIdx === 7) {
                            return (
                              <td
                                key={`wpdf-c-${row.key}-${wk.code}-${dayIdx}`}
                                className={`border border-slate-300 px-0.5 py-0.5 text-center font-mono text-[6.5px] italic bg-orange-50/85 bg-[repeating-linear-gradient(-45deg,rgba(234,88,12,0.14),rgba(234,88,12,0.14)_4px,rgba(214,211,209,0.40)_4px,rgba(214,211,209,0.40)_8px)] text-orange-800/75 ${
                                  dayIdx === 6 ? 'border-l-2 border-l-orange-300' : 'border-r-2 border-r-slate-800'
                                }`}
                              >
                                WE
                              </td>
                            );
                          }
                          const siteCode = resolveCellSite(
                            row.taskCode,
                            row.scheduleSlot,
                            wk,
                            dayIdx,
                            isActiveInWk
                          );
                          return (
                            <td
                              key={`wpdf-c-${row.key}-${wk.code}-${dayIdx}`}
                              className={`border border-slate-300 px-0.5 py-0.5 text-center font-mono text-[7px] ${
                                siteCode
                                  ? row.periodicity === 'Mensuel'
                                    ? 'bg-blue-50 text-blue-950 font-semibold'
                                    : row.periodicity === 'BIMensuel'
                                      ? 'bg-teal-50 text-teal-950 font-semibold'
                                      : 'bg-amber-100 text-amber-950 font-semibold'
                                  : 'text-slate-300'
                              }`}
                            >
                              {siteCode}
                            </td>
                          );
                        });
                      })}
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>

        {/* 2. OFFSCREEN ANNUAL MATRIX MULTI-PAGE PDF (1 LANDSCAPE PAGE PER VISIBLE MONTH, WEEK-BY-WEEK LUN–DIM) */}
        {visibleMonthSlots.map((mSlot, mIdx) => (
          <div
            key={`apdf-m-${mSlot.monthIndex}`}
            ref={(el) => {
              annualMonthPdfRefs.current[mIdx] = el;
            }}
            className="w-[1760px] bg-white p-5 text-slate-900 font-sans space-y-3"
          >
            <div className="flex items-center justify-between border-b-2 border-slate-900 pb-2.5">
              <div className="flex items-center gap-3">
                <img src="/assets/logo_ocp_gantour.svg" alt="OCP" className="h-12 w-12 object-contain" />
                <div>
                  <div className="text-base font-bold text-slate-900">
                    MAINTENANCE OCP GANTOUR · PLANNING ANNUEL {year} — {MONTH_FULL_LABELS[mSlot.monthIndex].toUpperCase()}
                  </div>
                  <div className="text-xs text-slate-600">
                    Vue semaine par semaine (Lundi à Dimanche) · Page {mIdx + 1}/{visibleMonthSlots.length} · Cycle 5j VS / 5j CA / 5j VS / 5j CA
                  </div>
                </div>
              </div>
              <div className="text-right text-[11px] text-slate-600">
                <div>
                  Horizon : <strong>{horizon.toUpperCase()}</strong> · Week-end hachuré (Sam–Dim) séparateur de semaines
                </div>
              </div>
            </div>

            <table className="w-full border-collapse text-[8px]">
              <thead>
                <tr className="bg-[#563363] text-white font-semibold">
                  <th rowSpan={2} className="border border-slate-400 px-1.5 py-1 w-[84px]">
                    Types
                  </th>
                  <th rowSpan={2} className="border border-slate-400 px-1 py-1 w-[60px]">
                    Periodicité
                  </th>
                  <th rowSpan={2} className="border border-slate-400 px-1 py-1 w-[28px]">
                    ID
                  </th>
                  <th rowSpan={2} className="border border-slate-400 px-2 py-1 text-left w-[195px]">
                    Task Description
                  </th>
                  {mSlot.weeks.map((wk) => (
                    <th
                      key={`apdf-wk-${wk.code}`}
                      colSpan={7}
                      className={`border border-slate-400 border-r-2 border-r-slate-800 py-1 text-center ${
                        wk.discipline === 'videosurveillance' ? 'bg-blue-900 text-white' : 'bg-emerald-900 text-white'
                      }`}
                    >
                      {wk.code} · {wk.cycleLabel} ({wk.rangeLabel})
                    </th>
                  ))}
                  <th rowSpan={2} className="border border-slate-400 px-1 py-1 w-[44px] text-center">
                    An
                  </th>
                </tr>
                <tr className="bg-slate-100 text-slate-800 font-mono text-[7.5px]">
                  {mSlot.weeks.map((wk) =>
                    ([1, 2, 3, 4, 5, 6, 7] as const).map((dayIdx) => {
                      const dIso = addDaysIso(wk.startDate, dayIdx - 1);
                      const isWeekend = dayIdx >= 6;
                      return (
                        <th
                          key={`apdf-j-${wk.code}-${dayIdx}`}
                          className={`border border-slate-300 py-0.5 text-center ${
                            isWeekend
                              ? `bg-orange-100/90 bg-[repeating-linear-gradient(-45deg,rgba(234,88,12,0.13),rgba(234,88,12,0.13)_4px,rgba(231,229,228,0.65)_4px,rgba(231,229,228,0.65)_8px)] text-orange-800 italic w-[24px] ${
                                  dayIdx === 6 ? 'border-l-2 border-l-orange-300' : 'border-r-2 border-r-slate-800'
                                }`
                              : ''
                          }`}
                        >
                          {FULL_WEEK_SHORT[dayIdx - 1]} ({dIso.slice(8, 10)}/{dIso.slice(5, 7)})
                        </th>
                      );
                    })
                  )}
                </tr>
              </thead>
              <tbody>
                {sectionGroups.map((g) => (
                  <Fragment key={`apdf-g-${mSlot.monthIndex}-${g.sectionIndex}`}>
                    {g.rows.map((row, idxInGroup) => (
                      <tr key={`apdf-r-${mSlot.monthIndex}-${row.key}`}>
                        {idxInGroup === 0 && (
                          <td
                            rowSpan={g.rows.length}
                            className="border border-slate-400 px-1 py-1 font-bold text-center bg-slate-50"
                          >
                            {g.taskType}
                          </td>
                        )}
                        <td
                          className={`border border-slate-300 px-1 py-0.5 text-center ${inferPeriodicityTextClass(row.periodicity)}`}
                        >
                          {row.periodicity}
                        </td>
                        <td className="border border-slate-300 px-1 py-0.5 text-center font-mono font-semibold">
                          {row.taskCode}
                        </td>
                        <td className="border border-slate-300 px-1.5 py-0.5 text-left leading-tight">
                          {row.description}
                        </td>
                        {mSlot.weeks.map((wk) => {
                          const isActiveInWk = row.activeWeeks.has(wk.weekNumber);
                          return ([1, 2, 3, 4, 5, 6, 7] as const).map((dayIdx) => {
                            if (dayIdx === 6 || dayIdx === 7) {
                              return (
                                <td
                                  key={`apdf-c-${row.key}-${wk.code}-${dayIdx}`}
                                  className={`border border-slate-300 px-0.5 py-0.5 text-center font-mono text-[6.5px] italic bg-orange-50/85 bg-[repeating-linear-gradient(-45deg,rgba(234,88,12,0.14),rgba(234,88,12,0.14)_4px,rgba(214,211,209,0.40)_4px,rgba(214,211,209,0.40)_8px)] text-orange-800/75 ${
                                    dayIdx === 6 ? 'border-l-2 border-l-orange-300' : 'border-r-2 border-r-slate-800'
                                  }`}
                                >
                                  WE
                                </td>
                              );
                            }
                            const siteCode = resolveCellSite(
                              row.taskCode,
                              row.scheduleSlot,
                              wk,
                              dayIdx,
                              isActiveInWk
                            );
                            return (
                              <td
                                key={`apdf-c-${row.key}-${wk.code}-${dayIdx}`}
                                className={`border border-slate-300 px-0.5 py-0.5 text-center font-mono text-[7px] ${
                                  siteCode
                                    ? row.periodicity === 'Mensuel'
                                      ? 'bg-blue-50 text-blue-950 font-semibold'
                                      : row.periodicity === 'BIMensuel'
                                        ? 'bg-teal-50 text-teal-950 font-semibold'
                                        : 'bg-amber-100 text-amber-950 font-semibold'
                                    : 'text-slate-300'
                                }`}
                              >
                                {siteCode}
                              </td>
                            );
                          });
                        })}
                        <td className="border border-slate-300 px-1 py-0.5 text-center font-mono font-semibold">
                          {row.scheduleSlot === 'VS_M_SITE_SPLIT' || row.scheduleSlot === 'CA_M_SITE_SPLIT'
                            ? '12×/site'
                            : `${row.activeWeeks.size}×`}
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        ))}

        {/* 3. OFFSCREEN SITES ROTATION (4x5j) PDF */}
        <div ref={sitesRotationPdfRef} className="w-[1520px] bg-white p-6 text-slate-900 font-sans space-y-4">
          <div className="flex items-center justify-between border-b-2 border-slate-900 pb-3">
            <div className="flex items-center gap-3">
              <img src="/assets/logo_ocp_gantour.svg" alt="OCP" className="h-12 w-12 object-contain" />
              <div>
                <div className="text-base font-bold text-slate-900">
                  MAINTENANCE OCP GANTOUR · ROTATION DES SITES (CYCLE 4×5 JOURS) · {year}
                </div>
                <div className="text-xs text-slate-600">
                  5 jours VS · 5 jours CA · 5 jours VS · 5 jours CA (Lundi à Vendredi) + VSI Semestriel (Juin & Décembre)
                </div>
              </div>
            </div>
            <div className="font-mono text-xs font-semibold text-slate-700">20 jours ouvrés / mois</div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            {effectiveSiteCycles.map((block) => {
              const isVs = block.discipline === 'videosurveillance';
              return (
                <div key={`spdf-${block.key}`} className="border border-slate-400 rounded-lg overflow-hidden">
                  <div
                    className={`px-3 py-2 border-b border-slate-300 flex items-center justify-between ${
                      isVs ? 'bg-blue-50 text-blue-950' : 'bg-emerald-50 text-emerald-950'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold">{block.title}</div>
                      <div className="text-[10px] opacity-80">{block.subtitle}</div>
                    </div>
                    <span className="font-mono text-[11px] font-bold">
                      {isVs ? 'VS · 5 jours' : 'CA · 5 jours'}
                    </span>
                  </div>
                  <table className="w-full border-collapse text-[10px]">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-300 text-slate-700 font-semibold">
                        <th className="py-1.5 px-2 text-left w-20">Jour</th>
                        <th className="py-1.5 px-2 text-left w-44">Sites</th>
                        <th className="py-1.5 px-2 text-left">Désignation complète</th>
                        <th className="py-1.5 px-2 text-left w-28">Tâches</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {block.days.map((day) => (
                        <tr key={`spdf-d-${block.key}-${day.dayIndex}`}>
                          <td className="py-1.5 px-2 font-semibold">{day.dayLabel}</td>
                          <td className="py-1.5 px-2 font-mono">
                            <div className="font-semibold">{day.primarySites}</div>
                            {day.secondarySites && (
                              <div className="text-emerald-800">Site CA : {day.secondarySites}</div>
                            )}
                            {day.badgesNote && <div className="text-blue-800 font-sans text-[9px]">{day.badgesNote}</div>}
                          </td>
                          <td className="py-1.5 px-2 text-slate-700">{day.resolvedSiteLabel}</td>
                          <td className="py-1.5 px-2 font-mono text-[9px]">{day.taskCodes.join(', ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })}
          </div>

          <div className="border border-amber-300 bg-amber-50 rounded-lg p-3 flex items-center justify-between text-xs">
            <div>
              <strong className="text-amber-950">VSI — Périodicité Semestrielle (Juin & Décembre) :</strong>{' '}
              4.1 Essais fonctionnels (alarmes) · 4.2 Inspection visuelle sur moniteur PCS & correction zones d’intrusions
            </div>
            <div className="font-mono font-bold text-amber-950">Site : PCS-YOUSS</div>
          </div>
        </div>

        {/* 4. OFFSCREEN MONTHLY PLANS MATRIX PDF */}
        <div ref={monthlyPlansPdfRef} className="w-[1520px] bg-white p-6 text-slate-900 font-sans space-y-4">
          <div className="flex items-center justify-between border-b-2 border-slate-900 pb-3">
            <div className="flex items-center gap-3">
              <img src="/assets/logo_ocp_gantour.svg" alt="OCP" className="h-12 w-12 object-contain" />
              <div>
                <div className="text-base font-bold text-slate-900">
                  MAINTENANCE OCP GANTOUR · VUE MENSUELLE DES GAMMES ({year})
                </div>
                <div className="text-xs text-slate-600">
                  {plans.length} gamme(s) préventive(s) planifiée(s) sur les 12 mois de l’exercice
                </div>
              </div>
            </div>
          </div>

          <table className="w-full border-collapse text-[9.5px]">
            <thead>
              <tr className="bg-slate-900 text-white font-semibold">
                <th className="border border-slate-500 py-1.5 px-2 text-left w-28">Code</th>
                <th className="border border-slate-500 py-1.5 px-2 text-left">Gamme / Équipement</th>
                <th className="border border-slate-500 py-1.5 px-2 text-center w-14">Pér.</th>
                {MONTH_LABELS.map((m) => (
                  <th key={`mpdf-${m}`} className="border border-slate-500 py-1.5 px-1 text-center w-12">
                    {m}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {plans.map((plan) => {
                const occ = computeMonthOccurrences(plan, year);
                return (
                  <tr key={`mpdf-r-${plan.id}`} className="border-b border-slate-300">
                    <td className="border border-slate-300 py-1 px-2 font-mono">
                      {plan.task_code ? `${plan.task_code} · ` : ''}
                      {plan.equipment_code}
                    </td>
                    <td className="border border-slate-300 py-1 px-2">
                      <div className="font-semibold">{plan.title}</div>
                      <div className="text-[8.5px] text-slate-500">
                        {plan.task_type ? `${plan.task_type} · ` : ''}
                        {plan.technician_name || 'À affecter'}
                      </div>
                    </td>
                    <td className="border border-slate-300 py-1 px-2 text-center font-mono">
                      {plan.frequency_days}j
                    </td>
                    {MONTH_LABELS.map((_, mIdx) => {
                      const days = occ[mIdx];
                      const hasOcc = Boolean(days && days.length > 0);
                      return (
                        <td
                          key={`mpdf-c-${plan.id}-${mIdx}`}
                          className={`border border-slate-300 py-1 px-1 text-center font-mono ${
                            hasOcc ? 'bg-blue-50 text-blue-900 font-bold' : 'text-slate-300'
                          }`}
                        >
                          {hasOcc ? days!.map((d) => `J${d}`).join(' ') : '·'}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* 5. OFFSCREEN GAMMES (CA / VS / VSI) PDF */}
        <div ref={gammesPdfRef} className="w-[1120px] bg-white p-6 text-slate-900 font-sans space-y-5">
          <div className="flex items-center justify-between border-b-2 border-slate-900 pb-3">
            <div className="flex items-center gap-3">
              <img src="/assets/logo_ocp_gantour.svg" alt="OCP" className="h-12 w-12 object-contain" />
              <div>
                <div className="text-base font-bold text-slate-900">
                  MAINTENANCE OCP GANTOUR · RÉFÉRENTIEL DES GAMMES ({gammeCategory === 'all' ? 'CA, VS & VSI' : gammeCategory}) · {year}
                </div>
                <div className="text-xs text-slate-600">
                  Fiches de maintenance préventive classées par discipline (Contrôle d’accès, Vidéosurveillance, VSI)
                </div>
              </div>
            </div>
          </div>

          {visibleGammeCategories.map((cat) => {
            const meta = GAMME_CATEGORY_META[cat];
            const list = gammesByCategory[cat];
            return (
              <div key={`gpdf-${cat}`} className="space-y-2.5">
                <div className={`border rounded-lg px-3 py-2 flex items-center justify-between ${meta.badgeClass}`}>
                  <div>
                    <div className="text-xs font-bold">{meta.title}</div>
                    <div className="text-[10px] opacity-85">{meta.subtitle}</div>
                  </div>
                  <div className="font-mono text-[11px] font-semibold">{list.length} gamme(s)</div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {list.map((plan) => (
                    <div key={`gpdf-card-${plan.id}`} className={`border border-slate-300 ${meta.borderClass} rounded-lg p-3 space-y-1.5`}>
                      <div className="flex justify-between text-[10px] font-mono text-slate-600">
                        <span className="font-bold text-slate-900">
                          {cat}
                          {plan.task_code ? ` · ${plan.task_code}` : ''} · {plan.equipment_code}
                        </span>
                        <span>Tous les {plan.frequency_days}j · Éch. {formatDateFr(plan.next_due_date)}</span>
                      </div>
                      <div className="text-xs font-bold text-slate-900">{plan.title}</div>
                      <div className="text-[10px] text-slate-600">
                        {plan.equipment_name} · Technicien : {plan.technician_name || 'À affecter'}
                      </div>
                      {plan.checklist.length > 0 && (
                        <ul className="pt-1 border-t border-slate-200 text-[9.5px] text-slate-700 space-y-0.5">
                          {plan.checklist.map((step, i) => (
                            <li key={i}>· {step}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* EXCEL IMPORT MODAL */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl overflow-hidden shadow-lg max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Importer un planning annuel depuis Excel (.xlsx)
              </h3>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                aria-label="Fermer"
                className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-600 space-y-0.5">
                  <div className="font-semibold text-slate-800">Format reconnu automatiquement</div>
                  <div>
                    Colonnes : <span className="font-mono">Task Description</span> (nom d’équipement) ou{' '}
                    <span className="font-mono">Code Équipement</span>,{' '}
                    <span className="font-mono">Intitulé Gamme</span>,{' '}
                    <span className="font-mono">Périodicité (jours)</span>,{' '}
                    <span className="font-mono">Prochaine échéance</span> (ou colonnes mois{' '}
                    <span className="font-mono">Jan..Déc</span>).
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDownloadTemplate()}
                  className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Télécharger le modèle
                </button>
              </div>

              <label className="block border-2 border-dashed border-slate-300 hover:border-blue-700 rounded-xl p-6 text-center cursor-pointer transition-colors">
                <Upload className="w-6 h-6 text-blue-700 mx-auto" />
                <span className="mt-2 block text-sm font-medium text-slate-900">
                  Choisir un fichier Excel (.xlsx)
                </span>
                <span className="mt-0.5 block text-xs text-slate-500">
                  Les lignes sont vérifiées avant l’enregistrement en base SQLite
                </span>
                <input
                  type="file"
                  accept=".xlsx"
                  onChange={(e) => void handleExcelFileSelect(e)}
                  className="hidden"
                />
              </label>

              {importError && (
                <div className="p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {importError}
                </div>
              )}

              {importResult && (
                <div className="p-3 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
                  Import terminé : {importResult.importedCount} gamme(s) ajoutée(s) au planning annuel
                  {importResult.skippedCount > 0 ? ` (${importResult.skippedCount} ignorée(s))` : ''}.
                </div>
              )}

              {parsedRows.length > 0 && (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-700 flex justify-between">
                    <span>Aperçu ({parsedRows.length} ligne(s) détectée(s))</span>
                    <span className="text-emerald-700">
                      {parsedRows.filter((r) => !r.error).length} valide(s)
                    </span>
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 text-xs">
                    {parsedRows.map((r) => (
                      <div key={r.rowNumber} className="px-3.5 py-2 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">
                            <span className="font-mono text-slate-600">{r.equipment_code}</span> · {r.title || '—'}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Tous les {r.frequency_days}j · Échéance {r.next_due_date}
                            {r.technician_name ? ` · ${r.technician_name}` : ''}
                          </div>
                        </div>
                        <span className={r.error ? 'text-red-700 font-medium shrink-0' : 'text-emerald-700 font-medium shrink-0'}>
                          {r.error ? r.error : 'Prêt'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Fermer
              </button>
              <button
                type="button"
                disabled={importing || parsedRows.filter((r) => !r.error).length === 0}
                onClick={() => void handleConfirmImport()}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {importing
                  ? 'Importation...'
                  : `Importer (${parsedRows.filter((r) => !r.error).length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EXCEL TEMPLATES MANAGER MODAL */}
      {showTemplatesModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl overflow-hidden shadow-lg max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Modèles de planning depuis fichier Excel (.xlsx)
              </h3>
              <button
                type="button"
                onClick={() => setShowTemplatesModal(false)}
                aria-label="Fermer"
                className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5">
              {isManager && (
                <form
                  onSubmit={(e) => void handleSaveTemplate(e)}
                  className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3"
                >
                  <div className="text-xs font-semibold text-slate-900">
                    Ajouter un nouveau modèle à partir d’un fichier Excel
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Nom du modèle
                      </label>
                      <input
                        type="text"
                        required
                        value={tplName}
                        onChange={(e) => setTplName(e.target.value)}
                        placeholder="Ex. Planning préventif 2ème niveau"
                        className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Niveau / Catégorie
                      </label>
                      <input
                        type="text"
                        value={tplLevel}
                        onChange={(e) => setTplLevel(e.target.value)}
                        placeholder="2ème niveau"
                        className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg inline-flex items-center gap-2 cursor-pointer">
                      <Upload className="w-3.5 h-3.5 text-blue-700" />
                      <span>{tplFileMeta ? tplFileMeta.filename : 'Sélectionner un fichier .xlsx'}</span>
                      <input
                        type="file"
                        accept=".xlsx"
                        onChange={(e) => void handleTemplateFileSelect(e)}
                        className="hidden"
                      />
                    </label>

                    <button
                      type="submit"
                      disabled={tplSaving || !tplFileMeta || !tplName.trim()}
                      className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
                    >
                      {tplSaving ? 'Enregistrement...' : 'Enregistrer le modèle'}
                    </button>
                  </div>

                  {tplFileMeta && (
                    <div className="text-[11px] text-slate-600">
                      Détecté : {tplFileMeta.rowCount} ligne(s) · Colonnes :{' '}
                      <span className="font-mono">{tplFileMeta.columns.join(', ') || '—'}</span>
                    </div>
                  )}

                  {tplError && (
                    <div className="p-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
                      {tplError}
                    </div>
                  )}
                </form>
              )}

              <div className="space-y-2.5">
                <div className="text-xs font-semibold text-slate-700">
                  Modèles disponibles ({templates.length + 1})
                </div>

                <div className="border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      Modèle standard Maintenance OCP GANTOUR
                    </div>
                    <div className="text-xs text-slate-500">
                      Modèle natif · 6 colonnes prêtes à remplir
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDownloadTemplate()}
                    className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Télécharger (.xlsx)
                  </button>
                </div>

                {templates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="border border-slate-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">{tpl.name}</div>
                      <div className="text-xs text-slate-500">
                        {tpl.level} · {tpl.row_count} ligne(s) ·{' '}
                        <span className="font-mono">{tpl.filename}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleDownloadSavedTemplate(tpl)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        .xlsx
                      </button>
                      {isManager && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleImportFromSavedTemplate(tpl)}
                            className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                          >
                            Importer
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteSavedTemplate(tpl.id)}
                            aria-label={`Supprimer ${tpl.name}`}
                            className="p-1.5 text-slate-500 hover:text-red-700 rounded-lg hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* EDIT PLAN / GAMME MODAL (ACCESSIBLE FROM ALL PLANNINGS) */}
      {editingPlan && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSavePlanEdit(e)}
            className="w-full max-w-xl bg-white border border-slate-200 rounded-xl overflow-hidden shadow-lg max-h-[90vh] flex flex-col"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Modifier la gamme / tâche planifiée
                </h3>
                <p className="text-xs text-slate-500 font-mono">
                  {editingPlan.task_code ? `Tâche ${editingPlan.task_code} · ` : ''}
                  {editingPlan.equipment_code}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingPlan(null)}
                aria-label="Fermer"
                className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Intitulé de la tâche / gamme</label>
                <input
                  type="text"
                  required
                  value={editPlanTitle}
                  onChange={(e) => setEditPlanTitle(e.target.value)}
                  className="w-full h-9 px-3 bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Équipement rattaché</label>
                  <select
                    value={editPlanEqId}
                    onChange={(e) => setEditPlanEqId(Number(e.target.value))}
                    className="w-full h-9 px-3 bg-white border border-slate-300 rounded-lg"
                  >
                    {equipments.map((eq) => (
                      <option key={eq.id} value={eq.id}>
                        {eq.code} · {eq.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Technicien affecté</label>
                  <select
                    value={editPlanTechId}
                    onChange={(e) => setEditPlanTechId(e.target.value)}
                    className="w-full h-9 px-3 bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">À affecter</option>
                    {users
                      .filter((u) => u.role === 'technician' || u.role === 'manager')
                      .map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Discipline (Catégorie)</label>
                  <select
                    value={editPlanTaskType}
                    onChange={(e) => setEditPlanTaskType(e.target.value)}
                    className="w-full h-9 px-3 bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="Vidéosurveillance">Vidéosurveillance (VS)</option>
                    <option value="Contrôle d’accès">Contrôle d’accès (CA)</option>
                    <option value="VSI">VSI Semestriel (VSI)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Périodicité</label>
                  <select
                    value={editPlanPeriodicity}
                    onChange={(e) => setEditPlanPeriodicity(e.target.value)}
                    className="w-full h-9 px-3 bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="Mensuel">Mensuel</option>
                    <option value="BIMensuel">BIMensuel</option>
                    <option value="Semestriel">Semestriel</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Fréquence (jours)</label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    required
                    value={editPlanFreq}
                    onChange={(e) => setEditPlanFreq(Number(e.target.value))}
                    className="w-full h-9 px-3 font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Prochaine échéance</label>
                  <input
                    type="date"
                    required
                    value={editPlanDue}
                    onChange={(e) => setEditPlanDue(e.target.value)}
                    className="w-full h-9 px-3 font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Points de contrôle (1 ligne par point)
                </label>
                <textarea
                  rows={4}
                  value={editPlanChecklist}
                  onChange={(e) => setEditPlanChecklist(e.target.value)}
                  className="w-full p-3 bg-white border border-slate-300 rounded-lg leading-relaxed"
                />
              </div>

              {editPlanError && (
                <div className="p-2.5 text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {editPlanError}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingPlan(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={editPlanSaving}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {editPlanSaving ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EDIT DAY CELL OVERRIDE MODAL (WEEKLY & ANNUAL VIEWS) */}
      {editingDayCell && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl overflow-hidden shadow-lg">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Modifier l’affectation du {WEEKDAY_NAMES[editingDayCell.dayIndex - 1]} ({formatDateFr(editingDayCell.dateIso)})
                </h3>
                <p className="text-xs text-slate-500 font-mono">
                  {editingDayCell.weekCode} · Tâche {editingDayCell.taskCode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingDayCell(null)}
                aria-label="Fermer"
                className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                <div className="font-medium text-slate-900">{editingDayCell.taskDesc}</div>
                <div className="text-slate-500">
                  Affectation standard :{' '}
                  <strong className="font-mono text-slate-800">
                    {editingDayCell.defaultSite || 'Aucune (cellule vide)'}
                  </strong>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Code(s) site(s) affecté(s) pour ce jour
                </label>
                <input
                  type="text"
                  value={editDaySiteValue}
                  onChange={(e) => setEditDaySiteValue(e.target.value)}
                  placeholder="Ex. Y17, Y18/Y19, C10/M11, PCS-YOUSS..."
                  className="w-full h-9 px-3 font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-slate-600">Sélection rapide des sites :</div>
                <div className="flex flex-wrap gap-1.5">
                  {[...SITE_OPTIONS.map((s) => s.code), 'PCS-YOUSS', 'Badges-YOUSS'].map((code) => (
                    <button
                      key={`quick-site-${code}`}
                      type="button"
                      onClick={() => setEditDaySiteValue(code)}
                      className={`px-2 py-1 font-mono text-[11px] border rounded cursor-pointer ${
                        editDaySiteValue === code
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {code}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setEditDaySiteValue('')}
                    className="px-2 py-1 text-[11px] border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 rounded cursor-pointer"
                  >
                    Vider la cellule
                  </button>
                </div>
              </div>

              {editDayError && (
                <div className="p-2.5 text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {editDayError}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={editDaySaving}
                onClick={() => void handleSaveDayCellOverride(true)}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Réinitialiser par défaut
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingDayCell(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  disabled={editDaySaving}
                  onClick={() => void handleSaveDayCellOverride(false)}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
                >
                  {editDaySaving ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* EDIT CYCLE ROTATION DAY MODAL (ROTATION 4x5j & SELECTED WEEK) */}
      {editingCycleDay && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl overflow-hidden shadow-lg">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-900">
                  Modifier la rotation · {editingCycleDay.cycleTitle}
                </h3>
                <p className="text-xs text-slate-500">
                  Jour : <strong>{editingCycleDay.dayLabel}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCycleDay(null)}
                aria-label="Fermer"
                className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Sites principaux</label>
                <input
                  type="text"
                  required
                  value={editCyclePrimary}
                  onChange={(e) => setEditCyclePrimary(e.target.value)}
                  placeholder="Ex. Y17 ou C10/M11"
                  className="w-full h-9 px-3 font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Sites dédiés / complémentaires (optionnel)
                </label>
                <input
                  type="text"
                  value={editCycleSecondary}
                  onChange={(e) => setEditCycleSecondary(e.target.value)}
                  placeholder="Ex. Y23 ou Y14/Y16/Y17"
                  className="w-full h-9 px-3 font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Note PCS / Délivrance des badges (optionnel)
                </label>
                <input
                  type="text"
                  value={editCycleBadges}
                  onChange={(e) => setEditCycleBadges(e.target.value)}
                  placeholder="Ex. PCS-YOUSS / Délivrance des badges-YOUSS"
                  className="w-full h-9 px-3 bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Codes tâches affectées (séparés par des virgules)
                </label>
                <input
                  type="text"
                  value={editCycleTasks}
                  onChange={(e) => setEditCycleTasks(e.target.value)}
                  placeholder="Ex. 1.1, 1.2, 1.3, 2.1, 2.2"
                  className="w-full h-9 px-3 font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              {editCycleError && (
                <div className="p-2.5 text-red-700 bg-red-50 border border-red-200 rounded-lg">
                  {editCycleError}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={editCycleSaving}
                onClick={() => void handleSaveCycleOverride(true)}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Réinitialiser par défaut
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingCycleDay(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  disabled={editCycleSaving || !editCyclePrimary.trim()}
                  onClick={() => void handleSaveCycleOverride(false)}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
                >
                  {editCycleSaving ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
