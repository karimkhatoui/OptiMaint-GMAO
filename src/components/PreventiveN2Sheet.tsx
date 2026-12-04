import { Edit3, FileText, Plus, Printer, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { formatDateFr, fromIsoDateInput, toIsoDateInput } from '../lib/format.ts';
import { triggerPrintOrPdf } from '../lib/pdfExport.ts';
import type { Intervention, PreventiveN2Data, PreventiveN2PartRow, User } from '../types/gmao.ts';

interface PreventiveN2SheetProps {
  intervention: Intervention | null;
  users?: User[];
  blankMode?: boolean;
  onToggleBlankMode?: (blank: boolean) => void;
  onSaved?: () => Promise<void>;
}

export const VIDEOSURVEILLANCE_NATURE_ITEMS = [
  'Caméras thermiques fixes',
  'Caméras Fixes HD Accès et installations',
  'Caméras PTZ visibles',
  'Coffret terrain + protections, encodeur, convertisseurs',
  'Mur d’écrans (PCS)',
  'Écrans tactiles',
  'Station opérateur',
  'Station superviseur',
  "Serveurs d'applications",
  "Serveurs d'enregistrement",
  'Serveurs (secours)',
  'Commutateur principal',
  'Onduleurs salle technique',
  'Baie local technique',
  'Mobilier de bureau',
];

export const ACCESS_CONTROL_NATURE_ITEMS = [
  'Tambours rotatifs piétons',
  'Lecteurs de carte piéton / Lecteurs de carte véhicule',
  'Lecteur de carte portatif (secours)',
  'Interphones',
  'Accessoires verrouillage et commande',
];

const DEFAULT_SAFETY_INSTRUCTIONS = [
  'Port des EPI',
  'Prise des mesures de sécurité',
  'Autorisation de travail',
];

function emptyPartRow(): PreventiveN2PartRow {
  return {
    quantity: '',
    designation: '',
    manufacturer: '',
    ref_sn: '',
    remark: '',
  };
}

export function createBlankPreventiveN2Data(): PreventiveN2Data {
  return {
    equipment_group: 'videosurveillance',
    ticket_number: '',
    site: '',
    site_extra: '',
    intervention_date: '',
    start_time: '',
    end_time: '',
    nature_header: 'Nettoyage et contrôle des :',
    nature_items: [...VIDEOSURVEILLANCE_NATURE_ITEMS],
    safety_instructions: [...DEFAULT_SAFETY_INSTRUCTIONS],
    parts_rows: [emptyPartRow(), emptyPartRow()],
    results: '',
    visa_ocp: '',
    visa_edet: '',
  };
}

export function buildPreventiveN2FromIntervention(intervention: Intervention | null): PreventiveN2Data {
  if (!intervention) return createBlankPreventiveN2Data();

  const startDate = intervention.started_at ? intervention.started_at.slice(0, 10) : intervention.scheduled_date;
  const startTime =
    intervention.started_at && intervention.started_at.length > 10 ? intervention.started_at.slice(11, 16) : '08:00';
  const endTime =
    intervention.completed_at && intervention.completed_at.length > 10 ? intervention.completed_at.slice(11, 16) : '16:00';

  const mappedParts: PreventiveN2PartRow[] =
    intervention.parts_used.length > 0
      ? intervention.parts_used.map((p) => ({
          quantity: String(p.quantity),
          designation: p.part_name,
          manufacturer: '',
          ref_sn: p.sku,
          remark: '',
        }))
      : [emptyPartRow(), emptyPartRow()];

  const saved = intervention.preventive_n2 ?? null;
  const group: 'videosurveillance' | 'access_control' =
    saved?.equipment_group === 'access_control' ? 'access_control' : 'videosurveillance';
  const groupNatureItems =
    group === 'access_control' ? ACCESS_CONTROL_NATURE_ITEMS : VIDEOSURVEILLANCE_NATURE_ITEMS;

  const defaults: PreventiveN2Data = {
    equipment_group: group,
    ticket_number: intervention.reference,
    site: intervention.site_name || intervention.equipment_location || '',
    site_extra: '',
    intervention_date: formatDateFr(startDate),
    start_time: startTime,
    end_time: endTime,
    nature_header: 'Nettoyage et contrôle des :',
    nature_items: [...groupNatureItems],
    safety_instructions: [...DEFAULT_SAFETY_INSTRUCTIONS],
    parts_rows: mappedParts,
    results:
      intervention.report_notes ||
      (intervention.status === 'completed' ? 'Bon état' : 'Contrôle préventif en cours'),
    visa_ocp: 'Signé : Karim KHATOUI',
    visa_edet: intervention.technician_name || '',
  };

  if (saved) {
    const savedRows = Array.isArray(saved.parts_rows) ? saved.parts_rows : [];
    return {
      ...defaults,
      ...saved,
      equipment_group: group,
      ticket_number: saved.ticket_number || defaults.ticket_number,
      site: saved.site || defaults.site,
      intervention_date: saved.intervention_date || defaults.intervention_date,
      start_time: saved.start_time || defaults.start_time,
      end_time: saved.end_time || defaults.end_time,
      nature_header: saved.nature_header || defaults.nature_header,
      nature_items:
        Array.isArray(saved.nature_items) && saved.nature_items.length > 0
          ? saved.nature_items
          : [...groupNatureItems],
      safety_instructions:
        Array.isArray(saved.safety_instructions) && saved.safety_instructions.length > 0
          ? saved.safety_instructions
          : [...DEFAULT_SAFETY_INSTRUCTIONS],
      parts_rows: savedRows.length > 0 ? savedRows : defaults.parts_rows,
      results: saved.results || defaults.results,
      visa_ocp: saved.visa_ocp || defaults.visa_ocp,
      visa_edet: saved.visa_edet || defaults.visa_edet,
    };
  }

  return defaults;
}

export function PreventiveN2Sheet({
  intervention,
  users = [],
  blankMode = false,
  onToggleBlankMode,
  onSaved,
}: PreventiveN2SheetProps) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<PreventiveN2Data>(() =>
    blankMode ? createBlankPreventiveN2Data() : buildPreventiveN2FromIntervention(intervention)
  );
  const [natureText, setNatureText] = useState<string>(() =>
    (blankMode ? createBlankPreventiveN2Data() : buildPreventiveN2FromIntervention(intervention)).nature_items.join('\n')
  );
  const [safetyText, setSafetyText] = useState<string>(() =>
    (blankMode ? createBlankPreventiveN2Data() : buildPreventiveN2FromIntervention(intervention)).safety_instructions.join(
      '\n'
    )
  );
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  const technicians = users.filter((u) => u.role === 'technician');

  useEffect(() => {
    const next = blankMode ? createBlankPreventiveN2Data() : buildPreventiveN2FromIntervention(intervention);
    setForm(next);
    setNatureText(next.nature_items.join('\n'));
    setSafetyText(next.safety_instructions.join('\n'));
    setSaveFeedback(null);
  }, [intervention?.id, intervention?.preventive_n2, blankMode]);

  function updateNatureFromText(raw: string) {
    setNatureText(raw);
    const items = raw
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    setForm((prev) => ({ ...prev, nature_items: items.length > 0 ? items : [''] }));
  }

  function updateSafetyFromText(raw: string) {
    setSafetyText(raw);
    const items = raw
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    setForm((prev) => ({ ...prev, safety_instructions: items.length > 0 ? items : [''] }));
  }

  function updatePartCell(index: number, field: keyof PreventiveN2PartRow, value: string) {
    setForm((prev) => {
      const nextRows = prev.parts_rows.map((row, idx) => (idx === index ? { ...row, [field]: value } : row));
      return { ...prev, parts_rows: nextRows };
    });
  }

  function addPartRow() {
    setForm((prev) => ({ ...prev, parts_rows: [...prev.parts_rows, emptyPartRow()] }));
  }

  function removePartRow(index: number) {
    setForm((prev) => {
      const remaining = prev.parts_rows.filter((_, idx) => idx !== index);
      return { ...prev, parts_rows: remaining.length > 0 ? remaining : [emptyPartRow()] };
    });
  }

  async function handleSave() {
    if (!intervention || blankMode) return;
    setSaving(true);
    setSaveFeedback(null);
    try {
      const cleanedNature = natureText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const cleanedSafety = safetyText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const defaultGroupItems =
        form.equipment_group === 'access_control' ? ACCESS_CONTROL_NATURE_ITEMS : VIDEOSURVEILLANCE_NATURE_ITEMS;
      const payload: PreventiveN2Data = {
        ...form,
        nature_items: cleanedNature.length > 0 ? cleanedNature : [...defaultGroupItems],
        safety_instructions: cleanedSafety.length > 0 ? cleanedSafety : [...DEFAULT_SAFETY_INSTRUCTIONS],
      };
      await api.updateIntervention(intervention.id, { preventive_n2: payload });
      if (onSaved) await onSaved();
      setSaveFeedback({ type: 'ok', text: 'PV de maintenance préventive 2ème niveau enregistré.' });
      setEditing(false);
    } catch (err) {
      setSaveFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erreur lors de l’enregistrement du PV',
      });
    } finally {
      setSaving(false);
    }
  }

  function handleResetFromIntervention() {
    if (!intervention) return;
    const preservedGroup = form.equipment_group ?? intervention.preventive_n2?.equipment_group;
    const reset = buildPreventiveN2FromIntervention({
      ...intervention,
      preventive_n2: preservedGroup ? ({ equipment_group: preservedGroup } as PreventiveN2Data) : null,
    });
    setForm(reset);
    setNatureText(reset.nature_items.join('\n'));
    setSafetyText(reset.safety_instructions.join('\n'));
    setSaveFeedback(null);
  }

  async function handleExportPdf() {
    if (!sheetRef.current) return;
    setExportingPdf(true);
    setSaveFeedback(null);
    try {
      const code = (form.ticket_number || 'modele').replace(/[^a-zA-Z0-9_-]/g, '_');
      const result = await triggerPrintOrPdf(sheetRef.current, `PV_Preventif_N2_${code}.pdf`, {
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

  const displayPartRows: PreventiveN2PartRow[] =
    form.parts_rows.length >= 2
      ? form.parts_rows
      : [...form.parts_rows, ...Array.from({ length: 2 - form.parts_rows.length }, emptyPartRow)];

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
              Compléter / Éditer le PV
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

      {/* EDITING MODE */}
      {editing && !blankMode && intervention && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h4 className="font-display text-sm font-semibold text-slate-900">
                Édition du PV Maintenance Préventive — 2ème Niveau
              </h4>
              <p className="text-xs text-slate-500">
                Renseignez les rubriques terrain puis enregistrez pour générer le PV officiel imprimable.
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
                {saving ? 'Enregistrement...' : 'Enregistrer le PV'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">N° du Ticket</label>
              <input
                type="text"
                value={form.ticket_number}
                onChange={(e) => setForm({ ...form, ticket_number: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Site</label>
              <input
                type="text"
                value={form.site}
                onChange={(e) => setForm({ ...form, site: e.target.value })}
                placeholder="Ex. Y22 - Y24"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Complément site / Zone</label>
              <input
                type="text"
                value={form.site_extra}
                onChange={(e) => setForm({ ...form, site_extra: e.target.value })}
                placeholder="Optionnel"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Date de l’intervention</label>
              <input
                type="date"
                value={toIsoDateInput(form.intervention_date)}
                onChange={(e) => setForm({ ...form, intervention_date: fromIsoDateInput(e.target.value) })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Heure début</label>
              <input
                type="text"
                value={form.start_time}
                onChange={(e) => setForm({ ...form, start_time: e.target.value })}
                placeholder="08:00"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Heure fin</label>
              <input
                type="text"
                value={form.end_time}
                onChange={(e) => setForm({ ...form, end_time: e.target.value })}
                placeholder="16:00"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Groupe d’équipements</label>
                <select
                  value={form.equipment_group || 'videosurveillance'}
                  onChange={(e) => {
                    const nextGroup = e.target.value as 'videosurveillance' | 'access_control';
                    const nextItems =
                      nextGroup === 'access_control' ? ACCESS_CONTROL_NATURE_ITEMS : VIDEOSURVEILLANCE_NATURE_ITEMS;
                    setForm((prev) => ({
                      ...prev,
                      equipment_group: nextGroup,
                      nature_items: [...nextItems],
                    }));
                    setNatureText(nextItems.join('\n'));
                  }}
                  className="w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg"
                >
                  <option value="videosurveillance">Vidéosurveillance</option>
                  <option value="access_control">Contrôle d’accès</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">En-tête nature de l’intervention</label>
                <input
                  type="text"
                  value={form.nature_header}
                  onChange={(e) => setForm({ ...form, nature_header: e.target.value })}
                  className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Points contrôlés (1 par ligne)
                </label>
                <textarea
                  rows={5}
                  value={natureText}
                  onChange={(e) => updateNatureFromText(e.target.value)}
                  className="w-full p-2.5 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Consignes de sécurité (1 par ligne)
              </label>
              <textarea
                rows={7}
                value={safetyText}
                onChange={(e) => updateSafetyFromText(e.target.value)}
                className="w-full p-2.5 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Parts Table Editor */}
          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">Pièces fournies ou échangées</span>
              <button
                type="button"
                onClick={addPartRow}
                className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Ajouter une ligne
              </button>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2 px-2.5 w-24">Nombre</th>
                    <th className="py-2 px-2.5">Désignation</th>
                    <th className="py-2 px-2.5">Fabricant</th>
                    <th className="py-2 px-2.5">Ref. ou S/N</th>
                    <th className="py-2 px-2.5">Remarque</th>
                    <th className="py-2 px-2 w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {form.parts_rows.map((row, idx) => (
                    <tr key={idx}>
                      <td className="p-1.5">
                        <input
                          type="text"
                          value={row.quantity}
                          onChange={(e) => updatePartCell(idx, 'quantity', e.target.value)}
                          className="w-full h-8 px-2 border border-slate-300 rounded text-xs font-mono"
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          type="text"
                          value={row.designation}
                          onChange={(e) => updatePartCell(idx, 'designation', e.target.value)}
                          className="w-full h-8 px-2 border border-slate-300 rounded text-xs"
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          type="text"
                          value={row.manufacturer}
                          onChange={(e) => updatePartCell(idx, 'manufacturer', e.target.value)}
                          className="w-full h-8 px-2 border border-slate-300 rounded text-xs"
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          type="text"
                          value={row.ref_sn}
                          onChange={(e) => updatePartCell(idx, 'ref_sn', e.target.value)}
                          className="w-full h-8 px-2 border border-slate-300 rounded text-xs font-mono"
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          type="text"
                          value={row.remark}
                          onChange={(e) => updatePartCell(idx, 'remark', e.target.value)}
                          className="w-full h-8 px-2 border border-slate-300 rounded text-xs"
                        />
                      </td>
                      <td className="p-1.5 text-center">
                        <button
                          type="button"
                          onClick={() => removePartRow(idx)}
                          aria-label="Supprimer la ligne"
                          className="w-7 h-7 text-slate-400 hover:text-red-700 inline-flex items-center justify-center rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="md:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">Résultats</label>
              <textarea
                rows={2}
                value={form.results}
                onChange={(e) => setForm({ ...form, results: e.target.value })}
                placeholder="Ex. Bon état"
                className="w-full p-2.5 border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">VISA OCP</label>
              <input
                type="text"
                value={form.visa_ocp}
                onChange={(e) => setForm({ ...form, visa_ocp: e.target.value })}
                placeholder="Ex. Signé : Karim KHATOUI"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">VISA EDET (Technicien)</label>
              {technicians.length > 0 ? (
                <select
                  value={form.visa_edet}
                  onChange={(e) => setForm({ ...form, visa_edet: e.target.value })}
                  className="w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">Sélectionner un technicien</option>
                  {form.visa_edet && !technicians.some((t) => t.name === form.visa_edet) && (
                    <option value={form.visa_edet}>{form.visa_edet}</option>
                  )}
                  {technicians.map((t) => (
                    <option key={t.id} value={t.name}>
                      {t.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={form.visa_edet}
                  onChange={(e) => setForm({ ...form, visa_edet: e.target.value })}
                  className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* OFFICIAL PRINTABLE A4 PV SHEET (exact structure of PV_maintenance_preventive_2eme_niveau) */}
      <div
        ref={sheetRef}
        className="bg-white border border-slate-300 rounded-xl p-5 sm:p-8 shadow-xs print:border-none print:shadow-none print:p-0"
      >
        <div className="max-w-[820px] mx-auto text-slate-900 space-y-4">
          {/* Header Logos Row */}
          <div className="flex items-center justify-between pb-1">
            <img
              src="/assets/aistudio/logo_OCP_1_15f5252e.png"
              alt="OCP SBU Mining"
              className="h-[74px] w-auto object-contain -my-3"
            />

            <img
              src="/assets/aistudio/logo_edet_e3f7b210.webp"
              alt="EDET Alarm & Security System"
              className="h-11 w-auto object-contain"
            />
          </div>

          {/* Identification Grid */}
          <div className="border-2 border-slate-900 text-xs">
            <div className="grid grid-cols-12 border-b border-slate-900 bg-slate-200/80 font-bold">
              <div className="col-span-6 py-1.5 px-3 border-r border-slate-900 text-sm">
                PV Maintenance Préventive
              </div>
              <div className="col-span-6 py-1.5 px-3 flex items-center gap-2 text-sm">
                <span className="whitespace-nowrap">N° du Ticket :</span>
                <span className="font-mono font-semibold text-slate-900">{form.ticket_number}</span>
              </div>
            </div>

            <div className="grid grid-cols-12 border-b border-slate-900">
              <div
                className={`${
                  form.site_extra?.trim() ? 'col-span-9 border-r border-slate-900' : 'col-span-12'
                } py-2 px-3 flex items-center gap-2`}
              >
                <span className="font-bold shrink-0 whitespace-nowrap">Site :</span>
                <span className="text-xs font-medium text-slate-900 whitespace-nowrap">
                  {form.site}
                </span>
              </div>
              {form.site_extra?.trim() && (
                <div className="col-span-3 py-2 px-3 text-xs text-slate-700 flex items-center whitespace-normal break-words">
                  {form.site_extra}
                </div>
              )}
            </div>

            <div className="grid grid-cols-12">
              <div className="col-span-6 py-2 px-3 border-r border-slate-900 flex items-center gap-3">
                <span className="font-bold">Date de l’intervention</span>
                <span className="font-mono text-sm font-medium text-slate-900">{form.intervention_date}</span>
              </div>
              <div className="col-span-6 flex flex-col">
                <div className="py-1.5 px-3 border-b border-slate-900 flex items-center gap-2">
                  <span className="font-bold">Heure début :</span>
                  <span className="font-mono text-xs font-medium text-slate-900">{form.start_time}</span>
                </div>
                <div className="py-1.5 px-3 flex items-center gap-2">
                  <span className="font-bold">Heure fin :</span>
                  <span className="font-mono text-xs font-medium text-slate-900">{form.end_time}</span>
                </div>
              </div>
            </div>
          </div>

          {/* NATURE DE L'INTERVENTION */}
          <div className="border-2 border-slate-900 text-xs">
            <div className="py-1 px-3 border-b border-slate-900 bg-slate-200/80 text-center font-bold uppercase tracking-wide">
              NATURE DE L’INTERVENTION
            </div>
            <div className="p-3 space-y-1.5">
              {form.nature_header && <div className="text-slate-900">{form.nature_header}</div>}
              <ul
                className={`list-disc pl-8 text-slate-900 ${
                  form.nature_items.length > 6 ? 'grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-0.5' : 'space-y-0.5'
                }`}
              >
                {form.nature_items.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* CONSIGNES DE SECURITE */}
          <div className="border-2 border-slate-900 text-xs">
            <div className="py-1 px-3 border-b border-slate-900 bg-slate-200/80 text-center font-bold uppercase tracking-wide">
              CONSIGNES DE SECURITE
            </div>
            <div className="p-3">
              <ul className="list-disc pl-8 space-y-0.5 font-semibold text-slate-900">
                {form.safety_instructions.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* PIECES FOURNIES OU ECHANGEES */}
          <div className="border-2 border-slate-900 text-xs">
            <div className="py-1 px-3 border-b border-slate-900 bg-slate-200/80 text-center font-bold uppercase tracking-wide">
              PIECES FOURNIES OU ECHANGEES
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-900 font-bold text-slate-900">
                  <th className="py-1.5 px-2.5 border-r border-slate-900 w-20">Nombre</th>
                  <th className="py-1.5 px-2.5 border-r border-slate-900">Désignation</th>
                  <th className="py-1.5 px-2.5 border-r border-slate-900">Fabricant</th>
                  <th className="py-1.5 px-2.5 border-r border-slate-900">Ref. ou S/N</th>
                  <th className="py-1.5 px-2.5">Remarque</th>
                </tr>
              </thead>
              <tbody>
                {displayPartRows.map((row, idx) => (
                  <tr
                    key={idx}
                    className={idx < displayPartRows.length - 1 ? 'border-b border-slate-900' : ''}
                  >
                    <td className="py-2.5 px-2.5 border-r border-slate-900 font-mono min-h-[28px]">
                      {row.quantity || '\u00A0'}
                    </td>
                    <td className="py-2.5 px-2.5 border-r border-slate-900">{row.designation || '\u00A0'}</td>
                    <td className="py-2.5 px-2.5 border-r border-slate-900">{row.manufacturer || '\u00A0'}</td>
                    <td className="py-2.5 px-2.5 border-r border-slate-900 font-mono">
                      {row.ref_sn || '\u00A0'}
                    </td>
                    <td className="py-2.5 px-2.5">{row.remark || '\u00A0'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* RESULTATS */}
          <div className="border-2 border-slate-900 text-xs">
            <div className="py-1 px-3 border-b border-slate-900 bg-slate-200/80 text-center font-bold uppercase tracking-wide">
              RESULTATS
            </div>
            <div className="min-h-[84px] p-4 flex items-center justify-center text-center text-sm font-medium text-slate-900 whitespace-pre-line">
              {form.results || '\u00A0'}
            </div>
          </div>

          {/* VISA OCP & VISA EDET */}
          <div className="border-2 border-slate-900 grid grid-cols-2 text-xs">
            <div className="border-r border-slate-900 flex flex-col">
              <div className="py-1 px-3 border-b border-slate-900 bg-slate-200/80 text-center font-bold uppercase">
                VISA OCP
              </div>
              <div className="h-24 p-3 flex flex-col items-center justify-center text-center">
                {form.visa_ocp ? (
                  <span className="font-display text-sm italic text-blue-800">{form.visa_ocp}</span>
                ) : (
                  <span className="text-[10px] text-slate-400">Signature &amp; validation OCP</span>
                )}
              </div>
            </div>

            <div className="flex flex-col">
              <div className="py-1 px-3 border-b border-slate-900 bg-slate-200/80 text-center font-bold uppercase">
                VISA EDET
              </div>
              <div className="h-24 p-3 flex flex-col items-center justify-center text-center">
                {form.visa_edet ? (
                  <span className="font-display text-sm italic text-slate-800">{form.visa_edet}</span>
                ) : (
                  <span className="text-[10px] text-slate-400">Signature &amp; cachet EDET</span>
                )}
              </div>
            </div>
          </div>

          {/* Optional attached proof photos on screen/print if present */}
          {!blankMode && intervention && intervention.proof_photos.length > 0 && (
            <div className="pt-3 border-t border-slate-200">
              <div className="text-[11px] font-semibold uppercase text-slate-600 mb-2">
                Annexe · Photos de preuve terrain ({intervention.proof_photos.length})
              </div>
              <div className="grid grid-cols-3 gap-2">
                {intervention.proof_photos.map((url, idx) => (
                  <img
                    key={url + idx}
                    src={url}
                    alt={`Preuve ${intervention.reference} #${idx + 1}`}
                    referrerPolicy="no-referrer"
                    className="w-full aspect-4/3 object-cover rounded border border-slate-300"
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
