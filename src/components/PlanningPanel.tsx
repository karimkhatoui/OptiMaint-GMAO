import ExcelJS from 'exceljs';
import { Download, FileSpreadsheet, FolderPlus, Plus, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { formatDateFr } from '../lib/format.ts';
import type { Equipment, MaintenancePlan, PlanningTemplate, User } from '../types/gmao.ts';

interface PlanningPanelProps {
  plans: MaintenancePlan[];
  equipments: Equipment[];
  users: User[];
  isManager: boolean;
  onNewPlan: () => void;
  onTriggerPlan: (planId: number) => Promise<void>;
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

const MONTH_LABELS = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Jun', 'Jul', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc'];

function computeMonthOccurrences(plan: MaintenancePlan, year: number): Record<number, number[]> {
  const byMonth: Record<number, number[]> = {};
  const baseDate = new Date(`${plan.next_due_date.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(baseDate.getTime())) return byMonth;

  const freqMs = Math.max(1, plan.frequency_days) * 86400000;
  const yearStart = Date.UTC(year, 0, 1);
  const yearEnd = Date.UTC(year, 11, 31, 23, 59, 59);

  // Step backward to find earliest occurrence in or before yearStart
  let cursor = baseDate.getTime();
  let guard = 0;
  while (cursor > yearStart && guard < 400) {
    cursor -= freqMs;
    guard += 1;
  }

  // Step forward across the year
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

export function PlanningPanel({
  plans,
  equipments,
  users,
  isManager,
  onNewPlan,
  onTriggerPlan,
  onRefresh,
}: PlanningPanelProps) {
  const [viewMode, setViewMode] = useState<'annual' | 'cards'>('annual');
  const [year, setYear] = useState<number>(2026);
  const [showImportModal, setShowImportModal] = useState(false);
  const [parsedRows, setParsedRows] = useState<ParsedExcelRow[]>([]);
  const [importError, setImportError] = useState('');
  const [importResult, setImportResult] = useState<{ importedCount: number; skippedCount: number } | null>(null);
  const [importing, setImporting] = useState(false);

  // Saved Excel planning models ("modèles à partir d'un fichier Excel")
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

  useEffect(() => {
    void api
      .getPlanningTemplates()
      .then((res) => setTemplates(res.templates))
      .catch(() => {});
  }, []);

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
    // Partial fallback if Task Description contains or starts with an equipment name
    return equipments.find((eq) => {
      const eqNorm = normalizeKey(eq.name);
      return eqNorm.includes(norm) || norm.includes(eqNorm);
    });
  }

  async function handleExportAnnualExcel() {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Maintenance OCP GANTOUR';
    const ws = wb.addWorksheet(`Planning ${year}`);

    ws.columns = [
      { header: 'Code Équipement', key: 'code', width: 16 },
      { header: 'Équipement', key: 'eqName', width: 28 },
      { header: 'Intitulé Gamme', key: 'title', width: 36 },
      { header: 'Périodicité (j)', key: 'freq', width: 14 },
      { header: 'Technicien', key: 'tech', width: 18 },
      { header: 'Prochaine échéance', key: 'due', width: 18 },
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
        code: plan.equipment_code ?? '',
        eqName: plan.equipment_name ?? '',
        title: plan.title,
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

    ws.eachRow((row) => {
      row.eachCell((cell) => {
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        };
      });
    });

    const buffer = await wb.xlsx.writeBuffer();
    triggerBlobDownload(buffer as ArrayBuffer, `planning_annuel_ocp_gantour_${year}.xlsx`);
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

    const firstEq = equipments[0]?.code || 'EQ-CNC-01';
    const secondEq = equipments[1]?.code || 'EQ-CMP-02';
    const firstTech = users.find((u) => u.role === 'technician')?.name || 'Marc Lefèvre';

    ws.addRow({
      code: firstEq,
      title: 'Contrôle annuel sécurité & géométrie',
      freq: 365,
      due: `${year}-03-15`,
      tech: firstTech,
      checklist: 'Test arrêt urgence; Contrôle alignement; Graissage général',
    });
    ws.addRow({
      code: secondEq,
      title: 'Inspection trimestrielle filtres & soupapes',
      freq: 90,
      due: `${year}-02-01`,
      tech: firstTech,
      checklist: 'Remplacement cartouche; Purge condensats',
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
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Planning de maintenance préventive
          </h2>
          <p className="text-xs text-slate-500">
            Planification annuelle au format Excel (.xlsx), import en masse et déclenchement d’ordres
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('annual')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'annual' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Planning annuel (Excel)
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'cards' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Vue gammes
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setTplError('');
              setShowTemplatesModal(true);
            }}
            className="px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5 text-blue-700" />
            Modèles Excel ({templates.length + 1})
          </button>

          <button
            type="button"
            onClick={() => void handleExportAnnualExcel()}
            className="px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Exporter .xlsx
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
                className="px-3 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Importer planning Excel
              </button>

              <button
                type="button"
                onClick={onNewPlan}
                className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Nouveau plan
              </button>
            </>
          )}
        </div>
      </div>

      {/* ANNUAL EXCEL-STYLE MATRIX */}
      {viewMode === 'annual' && (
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
                          {plan.equipment_code}
                        </td>
                        <td className="py-2 px-3 border-r border-slate-200">
                          <div className="font-medium text-slate-900 truncate max-w-[240px]" title={plan.title}>
                            {plan.title}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate max-w-[240px]">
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
                            <button
                              type="button"
                              onClick={() => void onTriggerPlan(plan.id)}
                              className="px-2.5 py-1 text-[11px] font-medium text-white bg-blue-700 hover:bg-blue-800 rounded cursor-pointer"
                            >
                              Générer OT
                            </button>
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

      {/* CARDS VIEW */}
      {viewMode === 'cards' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {plans.map((plan) => {
            const isDue = plan.next_due_date <= '2026-12-01';
            return (
              <div
                key={plan.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="font-mono font-semibold text-slate-800">
                      {plan.equipment_code} · Tous les {plan.frequency_days} jours
                    </span>
                    <span className={isDue ? 'text-amber-700 font-semibold' : 'text-slate-600'}>
                      Échéance : {formatDateFr(plan.next_due_date)}
                    </span>
                  </div>
                  <h3 className="mt-1.5 font-display text-base font-semibold text-slate-900">{plan.title}</h3>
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

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                  <span className="text-slate-500">
                    Dernière exécution : {formatDateFr(plan.last_executed_date)}
                  </span>
                  {isManager && (
                    <button
                      type="button"
                      onClick={() => void onTriggerPlan(plan.id)}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                    >
                      Générer OT
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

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

                {/* Built-in default template */}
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

                {/* User uploaded Excel templates */}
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
    </section>
  );
}
