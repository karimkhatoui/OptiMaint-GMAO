import ExcelJS from 'exceljs';
import { Edit3, FileSpreadsheet, FileText, ListChecks, Printer, RotateCcw, Save } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { ROLE_LABELS, formatDateFr, fromIsoDateInput, toIsoDateInput } from '../lib/format.ts';
import { triggerPrintOrPdf } from '../lib/pdfExport.ts';
import type { Intervention, PreventiveN1Data, User } from '../types/gmao.ts';

interface PreventiveN1SheetProps {
  intervention: Intervention | null;
  users?: User[];
  blankMode?: boolean;
  onToggleBlankMode?: (blank: boolean) => void;
  onSaved?: () => Promise<void>;
}

const DEFAULT_N1_EQUIPMENTS = [
  'Portail',
  'Barrière',
  'Portails coulissant/Battant',
  'Fil Barbelé',
  "Poste d'accueil",
  'Mirador',
];

export function createBlankPreventiveN1Data(): PreventiveN1Data {
  return {
    unit_code: 'MIG/S/Y',
    ticket_number: '',
    location: '',
    technician_name: '',
    intervention_date: '',
    arrival_time: '',
    end_time: '',
    equipments_list: [...DEFAULT_N1_EQUIPMENTS],
    malfunction_nature: 'En service',
    state_on_arrival: 'En service',
    actions_chronology: 'Inspection, vérification et nettoyage',
    inspection_results: "L'équipement en service",
    corrective_work_needed: 'Rien à signaler',
    state_after_intervention: 'Rien à signaler',
    returned_to_contractor: 'Non',
    observations: 'Rien à signaler',
    visa_ocp: '',
  };
}

export function buildPreventiveN1FromIntervention(intervention: Intervention | null): PreventiveN1Data {
  if (!intervention) return createBlankPreventiveN1Data();
  if (intervention.preventive_n1) {
    return {
      ...createBlankPreventiveN1Data(),
      ...intervention.preventive_n1,
      technician_name: intervention.preventive_n1.technician_name || intervention.technician_name || '',
      equipments_list:
        Array.isArray(intervention.preventive_n1.equipments_list) &&
        intervention.preventive_n1.equipments_list.length > 0
          ? intervention.preventive_n1.equipments_list
          : [...DEFAULT_N1_EQUIPMENTS],
    };
  }

  const startDate = intervention.started_at ? intervention.started_at.slice(0, 10) : intervention.scheduled_date;
  const arrivalTime =
    intervention.started_at && intervention.started_at.length > 10
      ? intervention.started_at.slice(11, 16).replace(':', 'h')
      : '09h00';
  const endTime =
    intervention.completed_at && intervention.completed_at.length > 10
      ? intervention.completed_at.slice(11, 16).replace(':', 'h')
      : '11h30';
  const primaryItem = [intervention.equipment_code, intervention.equipment_name].filter(Boolean).join(' · ');

  return {
    unit_code: 'MIG/S/Y',
    ticket_number: intervention.reference,
    location: intervention.site_name || intervention.equipment_location || 'Calcination',
    technician_name: intervention.technician_name || '',
    intervention_date: formatDateFr(startDate),
    arrival_time: arrivalTime,
    end_time: endTime,
    equipments_list: primaryItem ? [primaryItem, ...DEFAULT_N1_EQUIPMENTS.slice(0, 5)] : [...DEFAULT_N1_EQUIPMENTS],
    malfunction_nature: intervention.type === 'preventive' ? 'En service' : intervention.title || 'En service',
    state_on_arrival: intervention.status === 'completed' ? 'En service' : 'En cours de contrôle',
    actions_chronology: intervention.report_notes || 'Inspection, vérification et nettoyage',
    inspection_results:
      intervention.status === 'completed' ? "L'équipement en service" : 'Vérification et contrôles en cours',
    corrective_work_needed: 'Rien à signaler',
    state_after_intervention:
      intervention.status === 'completed' ? 'Rien à signaler' : 'Intervention préventive en cours',
    returned_to_contractor: 'Non',
    observations: 'Rien à signaler',
    visa_ocp: '',
  };
}

export function PreventiveN1Sheet({
  intervention,
  users = [],
  blankMode = false,
  onToggleBlankMode,
  onSaved,
}: PreventiveN1SheetProps) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<PreventiveN1Data>(() =>
    blankMode ? createBlankPreventiveN1Data() : buildPreventiveN1FromIntervention(intervention)
  );
  const [equipmentsText, setEquipmentsText] = useState<string>(() =>
    (blankMode ? createBlankPreventiveN1Data() : buildPreventiveN1FromIntervention(intervention)).equipments_list.join(
      '\n'
    )
  );
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  const resolvedTechnicianName = form.technician_name || (!blankMode ? intervention?.technician_name || '' : '');

  useEffect(() => {
    const next = blankMode ? createBlankPreventiveN1Data() : buildPreventiveN1FromIntervention(intervention);
    setForm(next);
    setEquipmentsText(next.equipments_list.join('\n'));
    setSaveFeedback(null);
  }, [intervention?.id, intervention?.preventive_n1, intervention?.technician_name, blankMode]);

  function updateEquipmentsFromText(raw: string) {
    setEquipmentsText(raw);
    const lines = raw
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    setForm((prev) => ({
      ...prev,
      equipments_list: lines.length > 0 ? lines : [''],
    }));
  }

  async function handleSave() {
    if (!intervention || blankMode) return;
    setSaving(true);
    setSaveFeedback(null);
    try {
      const cleanedList = equipmentsText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const payload: PreventiveN1Data = {
        ...form,
        technician_name: resolvedTechnicianName,
        equipments_list: cleanedList.length > 0 ? cleanedList : [...DEFAULT_N1_EQUIPMENTS],
      };
      await api.updateIntervention(intervention.id, { preventive_n1: payload });
      if (onSaved) await onSaved();
      setSaveFeedback({ type: 'ok', text: 'Rapport d’intervention préventive 1er niveau enregistré.' });
      setEditing(false);
    } catch (err) {
      setSaveFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erreur lors de l’enregistrement du rapport',
      });
    } finally {
      setSaving(false);
    }
  }

  function handleResetFromIntervention() {
    if (!intervention) return;
    const reset = buildPreventiveN1FromIntervention({ ...intervention, preventive_n1: null });
    setForm(reset);
    setEquipmentsText(reset.equipments_list.join('\n'));
    setSaveFeedback(null);
  }

  function handleLoadStandardList() {
    const joined = DEFAULT_N1_EQUIPMENTS.join('\n');
    setEquipmentsText(joined);
    setForm((prev) => ({ ...prev, equipments_list: [...DEFAULT_N1_EQUIPMENTS] }));
  }

  async function handleExportPdf() {
    if (!sheetRef.current) return;
    setExportingPdf(true);
    setSaveFeedback(null);
    try {
      const code = (form.ticket_number || 'modele').replace(/[^a-zA-Z0-9_-]/g, '_');
      const result = await triggerPrintOrPdf(sheetRef.current, `PV_Preventif_N1_${code}.pdf`, {
        fitSinglePage: true,
      });
      setSaveFeedback({
        type: 'ok',
        text:
          result === 'printed_and_exported'
            ? 'PDF téléchargé et fenêtre d’impression ouverte.'
            : 'PDF téléchargé avec succès.',
      });
    } catch (err) {
      setSaveFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erreur lors de l’export PDF',
      });
    } finally {
      setExportingPdf(false);
    }
  }

  async function handleExportExcel() {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Maintenance OCP GANTOUR';
    const ws = wb.addWorksheet('Rapport Préventif N1');

    ws.columns = [
      { width: 28 },
      { width: 22 },
      { width: 24 },
      { width: 24 },
    ];

    const thinBorder: Partial<ExcelJS.Borders> = {
      top: { style: 'thin', color: { argb: 'FF0F172A' } },
      bottom: { style: 'thin', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FF0F172A' } },
      right: { style: 'thin', color: { argb: 'FF0F172A' } },
    };

    const sageFill: ExcelJS.Fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE2EFDA' },
    };

    // Header row
    ws.mergeCells('A1:C1');
    ws.getCell('A1').value = 'OCP · SBU Mining';
    ws.getCell('A1').font = { bold: true, size: 13, color: { argb: 'FF15803D' } };
    ws.getCell('A1').alignment = { vertical: 'middle', horizontal: 'left' };
    ws.getCell('D1').value = form.unit_code || 'MIG/S/Y';
    ws.getCell('D1').font = { bold: true, size: 12 };
    ws.getCell('D1').alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(1).height = 34;
    ['A1', 'B1', 'C1', 'D1'].forEach((ref) => {
      ws.getCell(ref).border = thinBorder;
    });

    // Title
    ws.mergeCells('A2:D2');
    ws.getCell('A2').value = 'Rapport d’intervention préventive 1 er Niveau';
    ws.getCell('A2').font = { bold: true, underline: true, size: 14 };
    ws.getCell('A2').alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(2).height = 28;

    // Ticket & Location
    const metaPairs: Array<[string, string]> = [
      ['Numéro de ticket', form.ticket_number],
      ["Lieu d'intervention", form.location],
    ];
    let rIdx = 3;
    for (const [label, val] of metaPairs) {
      ws.mergeCells(`A${rIdx}:D${rIdx}`);
      const hCell = ws.getCell(`A${rIdx}`);
      hCell.value = label;
      hCell.font = { bold: true, size: 11 };
      hCell.alignment = { vertical: 'middle', horizontal: 'center' };
      hCell.fill = sageFill;
      ['A', 'B', 'C', 'D'].forEach((c) => {
        ws.getCell(`${c}${rIdx}`).border = thinBorder;
      });
      rIdx += 1;

      ws.mergeCells(`A${rIdx}:D${rIdx}`);
      const vCell = ws.getCell(`A${rIdx}`);
      vCell.value = val;
      vCell.font = { bold: true, size: 11 };
      vCell.alignment = { vertical: 'middle', horizontal: 'center' };
      ['A', 'B', 'C', 'D'].forEach((c) => {
        ws.getCell(`${c}${rIdx}`).border = thinBorder;
      });
      rIdx += 1;
    }

    rIdx += 1;
    // Intervenant table
    const headers = ["Nom d'intervenant", "Date d'intervention", "heure d'arrivée sur site", 'Heure de fin sur site'];
    headers.forEach((h, idx) => {
      const cell = ws.getRow(rIdx).getCell(idx + 1);
      cell.value = h;
      cell.font = { bold: true, size: 10 };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = thinBorder;
    });
    ws.getRow(rIdx).height = 24;
    rIdx += 1;

    const timingVals = [resolvedTechnicianName, form.intervention_date, form.arrival_time, form.end_time];
    timingVals.forEach((v, idx) => {
      const cell = ws.getRow(rIdx).getCell(idx + 1);
      cell.value = v;
      cell.font = { bold: true, size: 10 };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = thinBorder;
    });
    ws.getRow(rIdx).height = 22;
    rIdx += 2;

    // Matériels concernés
    const items = form.equipments_list.length > 0 ? form.equipments_list : [''];
    const matStart = rIdx;
    const matEnd = rIdx + items.length - 1;
    items.forEach((item, idx) => {
      const rowNum = matStart + idx;
      ws.mergeCells(`C${rowNum}:D${rowNum}`);
      const cCell = ws.getCell(`C${rowNum}`);
      cCell.value = item;
      cCell.font = { underline: true, size: 10 };
      cCell.alignment = { vertical: 'middle', horizontal: 'left' };
      ['A', 'B', 'C', 'D'].forEach((col) => {
        ws.getCell(`${col}${rowNum}`).border = thinBorder;
      });
      ws.getRow(rowNum).height = 22;
    });
    if (matEnd > matStart) {
      ws.mergeCells(`A${matStart}:A${matEnd}`);
      ws.mergeCells(`B${matStart}:B${matEnd}`);
    }
    ws.getCell(`A${matStart}`).value = "Matériels concerné par l'intervention";
    ws.getCell(`A${matStart}`).font = { bold: true, size: 10 };
    ws.getCell(`A${matStart}`).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    ws.getCell(`B${matStart}`).value = 'Dénomination';
    ws.getCell(`B${matStart}`).font = { bold: true, size: 10 };
    ws.getCell(`B${matStart}`).alignment = { vertical: 'middle', horizontal: 'center' };
    rIdx = matEnd + 1;

    const midRows: Array<[string, string]> = [
      ['Nature de dysfonctionnement', form.malfunction_nature],
      ["Etat de l'équipement en arrivant", form.state_on_arrival],
      ['Chronologie des actions', form.actions_chronology],
    ];
    for (const [label, val] of midRows) {
      ws.mergeCells(`B${rIdx}:D${rIdx}`);
      ws.getCell(`A${rIdx}`).value = label;
      ws.getCell(`A${rIdx}`).font = { bold: true, size: 10 };
      ws.getCell(`A${rIdx}`).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      ws.getCell(`B${rIdx}`).value = val;
      ws.getCell(`B${rIdx}`).font = { size: 10 };
      ws.getCell(`B${rIdx}`).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      ['A', 'B', 'C', 'D'].forEach((col) => {
        ws.getCell(`${col}${rIdx}`).border = thinBorder;
      });
      ws.getRow(rIdx).height = 24;
      rIdx += 1;
    }

    rIdx += 1;
    const closingRows: Array<[string, string]> = [
      ['Résultat des vérification inspections essais et contrôle', form.inspection_results],
      ['Les travaux de remise en ordre jugé nécessaire au entreprise', form.corrective_work_needed],
      ["Etat de l'équipement Après l'intervention", form.state_after_intervention],
      ['Matériel restitué au prestataire', form.returned_to_contractor],
      ['Observations', form.observations],
    ];
    for (const [label, val] of closingRows) {
      ws.mergeCells(`B${rIdx}:D${rIdx}`);
      ws.getCell(`A${rIdx}`).value = label;
      ws.getCell(`A${rIdx}`).font = { bold: true, size: 10 };
      ws.getCell(`A${rIdx}`).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      ws.getCell(`B${rIdx}`).value = val;
      ws.getCell(`B${rIdx}`).font = { size: 10 };
      ws.getCell(`B${rIdx}`).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      ['A', 'B', 'C', 'D'].forEach((col) => {
        ws.getCell(`${col}${rIdx}`).border = thinBorder;
      });
      ws.getRow(rIdx).height = 26;
      rIdx += 1;
    }

    rIdx += 1;
    ws.mergeCells(`A${rIdx}:D${rIdx}`);
    ws.getCell(`A${rIdx}`).value = 'Visa OCP';
    ws.getCell(`A${rIdx}`).font = { bold: true, size: 10 };
    ws.getCell(`A${rIdx}`).alignment = { vertical: 'middle', horizontal: 'center' };
    ['A', 'B', 'C', 'D'].forEach((col) => {
      ws.getCell(`${col}${rIdx}`).border = thinBorder;
    });
    rIdx += 1;
    ws.mergeCells(`A${rIdx}:D${rIdx}`);
    ws.getCell(`A${rIdx}`).value = form.visa_ocp || '';
    ws.getCell(`A${rIdx}`).alignment = { vertical: 'middle', horizontal: 'center' };
    ['A', 'B', 'C', 'D'].forEach((col) => {
      ws.getCell(`${col}${rIdx}`).border = thinBorder;
    });
    ws.getRow(rIdx).height = 42;

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rapport_preventif_N1_${form.ticket_number || 'modele'}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const displayEquipments = form.equipments_list.length > 0 ? form.equipments_list : [''];

  return (
    <div className="space-y-4">
      {/* Toolbar (hidden on print) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          {!blankMode && intervention && (
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg flex items-center gap-1.5 cursor-pointer ${
                editing ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Edit3 className="w-3.5 h-3.5" />
              Compléter / Éditer
            </button>
          )}

          {onToggleBlankMode && (
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                onToggleBlankMode(!blankMode);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border flex items-center gap-1.5 cursor-pointer ${
                blankMode
                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              {blankMode ? 'Revenir à l’intervention' : 'Modèle vierge imprimable'}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExportExcel()}
            className="px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Exporter Excel (.xlsx)
          </button>

          <button
            type="button"
            disabled={exportingPdf}
            onClick={() => void handleExportPdf()}
            className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            {exportingPdf ? 'Export PDF...' : 'Exporter en PDF'}
          </button>
        </div>
      </div>

      {saveFeedback && (
        <div
          className={`p-3 text-xs rounded-lg border print:hidden ${
            saveFeedback.type === 'ok'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-red-50 text-red-700 border-red-200'
          }`}
        >
          {saveFeedback.text}
        </div>
      )}

      {/* EDITING FORM */}
      {editing && !blankMode && intervention && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h4 className="font-display text-sm font-semibold text-slate-900">
                Édition — Rapport d’intervention préventive 1er Niveau
              </h4>
              <p className="text-xs text-slate-500">
                Adaptez les informations de ronde préventive puis enregistrez pour générer la fiche OCP / MIG/S/Y.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleResetFromIntervention}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Préremplir depuis OT
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Code service / Entité</label>
              <input
                type="text"
                value={form.unit_code}
                onChange={(e) => setForm({ ...form, unit_code: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Numéro de ticket</label>
              <input
                type="text"
                value={form.ticket_number}
                onChange={(e) => setForm({ ...form, ticket_number: e.target.value })}
                placeholder="Ex. 09-03 N1"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Lieu d’intervention</label>
              <input
                type="text"
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                placeholder="Ex. Calcination"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Nom d’intervenant</label>
              <select
                value={resolvedTechnicianName}
                onChange={(e) => setForm({ ...form, technician_name: e.target.value })}
                className="w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg"
              >
                <option value="">Sélectionner un intervenant</option>
                {resolvedTechnicianName && !users.some((u) => u.name === resolvedTechnicianName) && (
                  <option value={resolvedTechnicianName}>{resolvedTechnicianName}</option>
                )}
                {users.map((u) => (
                  <option key={u.id} value={u.name}>
                    {u.name} · {ROLE_LABELS[u.role]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Date d’intervention</label>
              <input
                type="date"
                value={toIsoDateInput(form.intervention_date)}
                onChange={(e) => setForm({ ...form, intervention_date: fromIsoDateInput(e.target.value) })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Heure d’arrivée sur site</label>
              <input
                type="text"
                value={form.arrival_time}
                onChange={(e) => setForm({ ...form, arrival_time: e.target.value })}
                placeholder="09h00"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Heure de fin sur site</label>
              <input
                type="text"
                value={form.end_time}
                onChange={(e) => setForm({ ...form, end_time: e.target.value })}
                placeholder="11h30"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>

          <div className="text-xs">
            <div className="flex items-center justify-between mb-1">
              <label className="font-medium text-slate-700">
                Matériels concernés par l’intervention (1 dénomination par ligne)
              </label>
              <button
                type="button"
                onClick={handleLoadStandardList}
                className="text-blue-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <ListChecks className="w-3.5 h-3.5" />
                Charger liste type N1 (Portail, Barrière...)
              </button>
            </div>
            <textarea
              rows={4}
              value={equipmentsText}
              onChange={(e) => updateEquipmentsFromText(e.target.value)}
              className="w-full p-2.5 border border-slate-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Nature de dysfonctionnement</label>
              <input
                type="text"
                value={form.malfunction_nature}
                onChange={(e) => setForm({ ...form, malfunction_nature: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">État de l’équipement en arrivant</label>
              <input
                type="text"
                value={form.state_on_arrival}
                onChange={(e) => setForm({ ...form, state_on_arrival: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">Chronologie des actions</label>
              <input
                type="text"
                value={form.actions_chronology}
                onChange={(e) => setForm({ ...form, actions_chronology: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Résultat des vérifications, inspections, essais et contrôle
              </label>
              <input
                type="text"
                value={form.inspection_results}
                onChange={(e) => setForm({ ...form, inspection_results: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Travaux de remise en ordre jugés nécessaires à l’entreprise
              </label>
              <input
                type="text"
                value={form.corrective_work_needed}
                onChange={(e) => setForm({ ...form, corrective_work_needed: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                État de l’équipement après l’intervention
              </label>
              <input
                type="text"
                value={form.state_after_intervention}
                onChange={(e) => setForm({ ...form, state_after_intervention: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Matériel restitué au prestataire</label>
              <select
                value={form.returned_to_contractor}
                onChange={(e) => setForm({ ...form, returned_to_contractor: e.target.value })}
                className="w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg"
              >
                <option value="Non">Non</option>
                <option value="Oui">Oui</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Observations</label>
              <input
                type="text"
                value={form.observations}
                onChange={(e) => setForm({ ...form, observations: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Visa OCP</label>
              <input
                type="text"
                value={form.visa_ocp}
                onChange={(e) => setForm({ ...form, visa_ocp: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
          </div>
        </div>
      )}

      {/* OFFICIAL PRINTABLE A4 SHEET (exact structure of rapport_1er_niveau) */}
      <div
        ref={sheetRef}
        className="bg-white border border-slate-300 rounded-xl p-5 sm:p-8 shadow-xs print:border-none print:shadow-none print:p-0"
      >
        <div className="max-w-[780px] mx-auto text-slate-900 space-y-3">
          {/* Top OCP / Unit Header Box */}
          <div className="border-2 border-slate-900 px-5 py-2.5 flex items-center justify-between">
            <img
              src="/assets/aistudio/logo_OCP_1_15f5252e.png"
              alt="OCP SBU Mining"
              className="h-[74px] w-auto object-contain -my-2.5"
            />
            <div className="font-display text-sm font-bold tracking-wide text-slate-900">
              {form.unit_code || 'MIG/S/Y'}
            </div>
          </div>

          {/* Centered Underlined Title */}
          <div className="text-center pt-1">
            <h3 className="font-display text-lg font-bold underline underline-offset-4 text-slate-900">
              Rapport d’intervention préventive 1 er Niveau
            </h3>
          </div>

          {/* Numéro de ticket & Lieu d'intervention */}
          <table className="w-full border-2 border-slate-900 border-collapse text-xs text-center">
            <tbody>
              <tr>
                <td className="border border-slate-900 bg-[#E2EFDA] py-1 px-3 font-bold">Numéro de ticket</td>
              </tr>
              <tr>
                <td className="border border-slate-900 py-1.5 px-3 font-bold font-mono min-h-[24px]">
                  {form.ticket_number || '\u00A0'}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-900 bg-[#E2EFDA] py-1 px-3 font-bold">Lieu d’intervention</td>
              </tr>
              <tr>
                <td className="border border-slate-900 py-1.5 px-3 font-bold min-h-[24px] whitespace-nowrap">
                  {form.location || '\u00A0'}
                </td>
              </tr>
            </tbody>
          </table>

          {/* Intervenant & Timing 4-column table */}
          <table className="w-full border-2 border-slate-900 border-collapse text-xs text-center">
            <thead>
              <tr>
                <th className="border border-slate-900 py-1.5 px-2 font-bold w-[34%]">Nom d&apos;intervenant</th>
                <th className="border border-slate-900 py-1.5 px-2 font-bold w-[22%]">Date d&apos;intervention</th>
                <th className="border border-slate-900 py-1.5 px-2 font-bold w-[22%]">
                  heure d&apos;arrivée sur site
                </th>
                <th className="border border-slate-900 py-1.5 px-2 font-bold w-[22%]">Heure de fin sur site</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border border-slate-900 py-1.5 px-2 font-bold">
                  {resolvedTechnicianName || '\u00A0'}
                </td>
                <td className="border border-slate-900 py-1.5 px-2 font-bold font-mono">
                  {form.intervention_date || '\u00A0'}
                </td>
                <td className="border border-slate-900 py-1.5 px-2 font-bold font-mono">
                  {form.arrival_time || '\u00A0'}
                </td>
                <td className="border border-slate-900 py-1.5 px-2 font-bold font-mono">
                  {form.end_time || '\u00A0'}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-900 py-2">&nbsp;</td>
                <td className="border border-slate-900 py-2">&nbsp;</td>
                <td className="border border-slate-900 py-2">&nbsp;</td>
                <td className="border border-slate-900 py-2">&nbsp;</td>
              </tr>
            </tbody>
          </table>

          {/* Matériels & Diagnostic Table */}
          <table className="w-full border-2 border-slate-900 border-collapse text-xs">
            <tbody>
              {displayEquipments.map((item, idx) => (
                <tr key={`${item}-${idx}`}>
                  {idx === 0 && (
                    <td
                      rowSpan={displayEquipments.length}
                      className="border border-slate-900 px-3 py-2 font-bold align-middle w-[34%]"
                    >
                      Matériels concerné par l&apos;intervention
                    </td>
                  )}
                  {idx === 0 && (
                    <td
                      rowSpan={displayEquipments.length}
                      className="border border-slate-900 px-3 py-2 font-bold text-center align-middle w-[32%]"
                    >
                      Dénomination
                    </td>
                  )}
                  <td className="border border-slate-900 px-3 py-2 underline underline-offset-2 w-[34%]">
                    {item || '\u00A0'}
                  </td>
                </tr>
              ))}
              <tr>
                <td className="border border-slate-900 px-3 py-2 font-bold">Nature de dysfonctionnement</td>
                <td colSpan={2} className="border border-slate-900 px-3 py-2">
                  {form.malfunction_nature}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-900 px-3 py-2 font-bold">Etat de l&apos;équipement en arrivant</td>
                <td colSpan={2} className="border border-slate-900 px-3 py-2">
                  {form.state_on_arrival}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-900 px-3 py-2 font-bold">Chronologie des actions</td>
                <td colSpan={2} className="border border-slate-900 px-3 py-2">
                  {form.actions_chronology}
                </td>
              </tr>
            </tbody>
          </table>

          {/* Résultats & Observations Table */}
          <table className="w-full border-2 border-slate-900 border-collapse text-xs">
            <tbody>
              <tr>
                <td className="border border-slate-900 px-3 py-2 font-bold w-[34%]">
                  Résultat des vérification inspections essais et contrôle
                </td>
                <td className="border border-slate-900 px-3 py-2">{form.inspection_results}</td>
              </tr>
              <tr>
                <td className="border border-slate-900 px-3 py-2 font-bold">
                  Les travaux de remise en ordre jugé nécessaire au entreprise
                </td>
                <td className="border border-slate-900 px-3 py-2">{form.corrective_work_needed}</td>
              </tr>
              <tr>
                <td className="border border-slate-900 px-3 py-2 font-bold">
                  Etat de l&apos;équipement Après l&apos;intervention
                </td>
                <td className="border border-slate-900 px-3 py-2">{form.state_after_intervention}</td>
              </tr>
              <tr>
                <td className="border border-slate-900 px-3 py-2 font-bold">Matériel restitué au prestataire</td>
                <td className="border border-slate-900 px-3 py-2">{form.returned_to_contractor}</td>
              </tr>
              <tr>
                <td className="border border-slate-900 px-3 py-2 font-bold">Observations</td>
                <td className="border border-slate-900 px-3 py-2">{form.observations}</td>
              </tr>
            </tbody>
          </table>

          {/* Visa OCP Footer */}
          <table className="w-full border-2 border-slate-900 border-collapse text-xs text-center">
            <thead>
              <tr>
                <th className="border border-slate-900 py-1 px-3 font-bold">Visa OCP</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border border-slate-900 h-14 px-3 align-middle">
                  {form.visa_ocp ? (
                    <span className="font-display text-sm italic text-blue-800">{form.visa_ocp}</span>
                  ) : (
                    '\u00A0'
                  )}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
