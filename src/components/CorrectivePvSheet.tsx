import { Check, Edit3, FileText, Printer, RotateCcw, Save } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import { formatDateFr, formatMinutes, fromIsoDateInput, toIsoDateInput } from '../lib/format.ts';
import { triggerPrintOrPdf } from '../lib/pdfExport.ts';
import type { CorrectivePvData, Intervention, User } from '../types/gmao.ts';

interface CorrectivePvSheetProps {
  intervention: Intervention | null;
  users?: User[];
  blankMode?: boolean;
  onToggleBlankMode?: (blank: boolean) => void;
  onSaved?: () => Promise<void>;
}

function inferCategory(intervention: Intervention | null): 'videosurveillance' | 'access_control' | 'other' {
  if (!intervention) return 'videosurveillance';
  const hay = `${intervention.equipment_name ?? ''} ${intervention.title} ${intervention.description}`.toLowerCase();
  if (
    hay.includes('cam') ||
    hay.includes('nvr') ||
    hay.includes('dss') ||
    hay.includes('genetec') ||
    hay.includes('hik') ||
    hay.includes('acic') ||
    hay.includes('vidéo') ||
    hay.includes('video') ||
    hay.includes('mur d')
  ) {
    return 'videosurveillance';
  }
  if (
    hay.includes('badge') ||
    hay.includes('utl') ||
    hay.includes('accès') ||
    hay.includes('acces') ||
    hay.includes('interphone') ||
    hay.includes('tambour')
  ) {
    return 'access_control';
  }
  return 'other';
}

export function createBlankPvData(): CorrectivePvData {
  return {
    ticket_number: '',
    site: '',
    requester: '',
    request_date: '',
    request_time: '',
    responsible: '',
    intervention_date: '',
    intervention_time: '',
    intervention_category: '',
    intervention_category_other: '',
    equipment_denomination: '',
    equipment_serial: '',
    equipment_brand_model: '',
    malfunction_nature: '',
    safety_instructions: 'Port des EPI',
    documents: {
      autorisation_travail: false,
      fi: false,
      pth: false,
      fpr: false,
      analyse_risques_hauteur: false,
      fiche_recul_hauteur: false,
    },
    state_on_arrival: '',
    failure_cause_type: '',
    failure_cause_detail: '',
    maintenance_chronology: '',
    verification_results: '',
    could_be_anticipated: '',
    state_after_intervention: '',
    observations: 'R.A.S.',
    gti: '',
    gtr: '',
    end_date: '',
    end_time: '',
    visa_edet: '',
    visa_ocp: '',
  };
}

export function buildPvFromIntervention(intervention: Intervention | null): CorrectivePvData {
  if (!intervention) return createBlankPvData();

  const startDate = intervention.started_at ? intervention.started_at.slice(0, 10) : intervention.scheduled_date;
  const startTime =
    intervention.started_at && intervention.started_at.length > 10 ? intervention.started_at.slice(11, 16) : '08:30';
  const endDate = intervention.completed_at ? intervention.completed_at.slice(0, 10) : '';
  const endTime =
    intervention.completed_at && intervention.completed_at.length > 10 ? intervention.completed_at.slice(11, 16) : '';
  const brandModel = [intervention.equipment_manufacturer, intervention.equipment_model]
    .filter((v) => v && v !== '-')
    .join(' · ');

  const defaults: CorrectivePvData = {
    ticket_number: intervention.reference,
    site: intervention.site_name || intervention.equipment_location || '',
    requester: 'KHATOUI',
    request_date: formatDateFr(intervention.scheduled_date),
    request_time: '08:00',
    responsible: intervention.technician_name || '',
    intervention_date: formatDateFr(startDate),
    intervention_time: startTime,
    intervention_category: inferCategory(intervention),
    intervention_category_other: '',
    equipment_denomination: [intervention.equipment_code, intervention.equipment_name].filter(Boolean).join(' · '),
    equipment_serial: intervention.equipment_serial && intervention.equipment_serial !== '-' ? intervention.equipment_serial : '',
    equipment_brand_model: brandModel,
    malfunction_nature: [intervention.title, intervention.description].filter(Boolean).join(' — '),
    safety_instructions: 'Port des EPI',
    documents: {
      autorisation_travail: true,
      fi: true,
      pth: false,
      fpr: false,
      analyse_risques_hauteur: false,
      fiche_recul_hauteur: false,
    },
    state_on_arrival: intervention.status === 'completed' ? 'Équipement hors service / En panne' : 'En cours de diagnostic',
    failure_cause_type: 'other',
    failure_cause_detail: '',
    maintenance_chronology: intervention.report_notes || '',
    verification_results:
      intervention.parts_used.length > 0
        ? `Pièces remplacées : ${intervention.parts_used.map((p) => `${p.part_name} (×${p.quantity})`).join(', ')}`
        : '',
    could_be_anticipated: 'no',
    state_after_intervention:
      intervention.status === 'completed' ? 'Équipement en service (OK)' : 'Intervention en cours',
    observations: 'R.A.S.',
    gti: '30 min',
    gtr: intervention.duration_minutes > 0 ? formatMinutes(intervention.duration_minutes) : '',
    end_date: endDate ? formatDateFr(endDate) : '',
    end_time: endTime,
    visa_edet: intervention.technician_name || '',
    visa_ocp: 'Signé : Karim KHATOUI',
  };

  if (intervention.corrective_pv) {
    const mergedResponsible = intervention.corrective_pv.responsible || defaults.responsible;
    return {
      ...defaults,
      ...intervention.corrective_pv,
      responsible: mergedResponsible,
      visa_edet: mergedResponsible || intervention.corrective_pv.visa_edet || '',
      documents: {
        ...defaults.documents,
        ...(intervention.corrective_pv.documents ?? {}),
      },
    };
  }

  return defaults;
}

function PvCheckbox({ checked, label }: { checked: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-900">
      <span
        className={`w-3.5 h-3.5 border border-slate-800 inline-flex items-center justify-center shrink-0 ${
          checked ? 'bg-slate-900 text-white' : 'bg-white'
        }`}
      >
        {checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
      </span>
      <span>{label}</span>
    </span>
  );
}

function PvRadioCircle({ checked, label }: { checked: boolean; label: string }) {
  return (
    <div className="flex items-center gap-2 text-[11px] text-slate-900 leading-snug">
      <span
        className={`w-3 h-3 rounded-full border border-slate-800 inline-flex items-center justify-center shrink-0 ${
          checked ? 'bg-slate-900' : 'bg-white'
        }`}
      >
        {checked && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
      </span>
      <span>{label}</span>
    </div>
  );
}

export function CorrectivePvSheet({
  intervention,
  users = [],
  blankMode = false,
  onToggleBlankMode,
  onSaved,
}: CorrectivePvSheetProps) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<CorrectivePvData>(() =>
    blankMode ? createBlankPvData() : buildPvFromIntervention(intervention)
  );
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);

  const technicians = users.filter((u) => u.role === 'technician');

  useEffect(() => {
    setForm(blankMode ? createBlankPvData() : buildPvFromIntervention(intervention));
    setSaveFeedback(null);
  }, [intervention?.id, intervention?.corrective_pv, blankMode]);

  async function handleSavePv() {
    if (!intervention || blankMode) return;
    setSaving(true);
    setSaveFeedback(null);
    try {
      await api.updateIntervention(intervention.id, { corrective_pv: form });
      if (onSaved) await onSaved();
      setSaveFeedback({ type: 'ok', text: 'PV de maintenance corrective 2ème niveau enregistré.' });
      setEditing(false);
    } catch (err) {
      setSaveFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erreur lors de la sauvegarde du PV',
      });
    } finally {
      setSaving(false);
    }
  }

  function handleResetFromIntervention() {
    if (!intervention) return;
    setForm(buildPvFromIntervention({ ...intervention, corrective_pv: null }));
    setSaveFeedback(null);
  }

  async function handleExportPdf() {
    if (!sheetRef.current) return;
    setExportingPdf(true);
    setSaveFeedback(null);
    try {
      const code = (form.ticket_number || 'modele').replace(/[^a-zA-Z0-9_-]/g, '_');
      const result = await triggerPrintOrPdf(sheetRef.current, `PV_Correctif_N2_${code}.pdf`, {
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
                Édition de la Fiche d’Intervention — Maintenance Corrective 2ème Niveau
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
                onClick={() => void handleSavePv()}
                className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? 'Enregistrement...' : 'Enregistrer le PV'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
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
                placeholder="Ex. YAS, YA3, YAG, MA1, PCS..."
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Demandeur</label>
              <input
                type="text"
                value={form.requester}
                onChange={(e) => setForm({ ...form, requester: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Responsable intervention (Technicien)
              </label>
              <select
                value={form.responsible}
                onChange={(e) => {
                  const techName = e.target.value;
                  setForm({ ...form, responsible: techName, visa_edet: techName });
                }}
                className="w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg"
              >
                <option value="">Sélectionner un technicien</option>
                {form.responsible &&
                  !technicians.some((t) => t.name === form.responsible) && (
                    <option value={form.responsible}>{form.responsible}</option>
                  )}
                {technicians.map((t) => (
                  <option key={t.id} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Date demande</label>
              <input
                type="date"
                value={toIsoDateInput(form.request_date)}
                onChange={(e) => setForm({ ...form, request_date: fromIsoDateInput(e.target.value) })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Heure demande</label>
              <input
                type="text"
                value={form.request_time}
                onChange={(e) => setForm({ ...form, request_time: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
              />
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
              <label className="block font-medium text-slate-700 mb-1">Heure d’intervention</label>
              <input
                type="text"
                value={form.intervention_time}
                onChange={(e) => setForm({ ...form, intervention_time: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Type d’intervention</label>
              <select
                value={form.intervention_category}
                onChange={(e) =>
                  setForm({
                    ...form,
                    intervention_category: e.target.value as CorrectivePvData['intervention_category'],
                  })
                }
                className="w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg"
              >
                <option value="">Non sélectionné</option>
                <option value="videosurveillance">Maintenance de la vidéosurveillance</option>
                <option value="access_control">Maintenance de contrôle d’accès</option>
                <option value="other">Réseau / Serveurs / Autre</option>
              </select>
              {form.intervention_category === 'other' && (
                <input
                  type="text"
                  value={form.intervention_category_other}
                  onChange={(e) => setForm({ ...form, intervention_category_other: e.target.value })}
                  placeholder="Préciser le type (optionnel)"
                  className="mt-2 w-full h-8 px-2.5 border border-slate-300 rounded-lg"
                />
              )}
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Dénomination matériel</label>
              <input
                type="text"
                value={form.equipment_denomination}
                onChange={(e) => setForm({ ...form, equipment_denomination: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-medium text-slate-700 mb-1">N° de série</label>
                <input
                  type="text"
                  value={form.equipment_serial}
                  onChange={(e) => setForm({ ...form, equipment_serial: e.target.value })}
                  className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Modèle marque</label>
                <input
                  type="text"
                  value={form.equipment_brand_model}
                  onChange={(e) => setForm({ ...form, equipment_brand_model: e.target.value })}
                  className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
          </div>

          <div className="text-xs">
            <label className="block font-medium text-slate-700 mb-1">La nature du dysfonctionnement</label>
            <textarea
              rows={2}
              value={form.malfunction_nature}
              onChange={(e) => setForm({ ...form, malfunction_nature: e.target.value })}
              className="w-full p-2.5 border border-slate-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Consignes de sécurité</label>
              <textarea
                rows={3}
                value={form.safety_instructions}
                onChange={(e) => setForm({ ...form, safety_instructions: e.target.value })}
                className="w-full p-2.5 border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <span className="block font-medium text-slate-700 mb-1.5">Documentations jointes</span>
              <div className="grid grid-cols-2 gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                {(
                  [
                    ['autorisation_travail', 'Autorisation de travail'],
                    ['fi', 'FI'],
                    ['pth', 'PTH'],
                    ['fpr', 'FPR'],
                    ['analyse_risques_hauteur', 'Analyse des risques hauteur'],
                    ['fiche_recul_hauteur', 'Fiche de recul hauteur'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.documents[key]}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          documents: { ...form.documents, [key]: e.target.checked },
                        })
                      }
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">État de l’équipement en arrivant</label>
              <input
                type="text"
                value={form.state_on_arrival}
                onChange={(e) => setForm({ ...form, state_on_arrival: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Cause de la panne</label>
                <select
                  value={form.failure_cause_type}
                  onChange={(e) =>
                    setForm({ ...form, failure_cause_type: e.target.value as CorrectivePvData['failure_cause_type'] })
                  }
                  className="w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">Non sélectionné</option>
                  <option value="other">Autre</option>
                  <option value="voluntary_damage">Dégradation volontaire</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Précision cause</label>
                <input
                  type="text"
                  value={form.failure_cause_detail}
                  onChange={(e) => setForm({ ...form, failure_cause_detail: e.target.value })}
                  className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="md:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">
                La chronologie des actions de la maintenance
              </label>
              <textarea
                rows={2}
                value={form.maintenance_chronology}
                onChange={(e) => setForm({ ...form, maintenance_chronology: e.target.value })}
                className="w-full p-2.5 border border-slate-300 rounded-lg"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">
                Les résultats des vérifications et l’origine de la panne
              </label>
              <textarea
                rows={2}
                value={form.verification_results}
                onChange={(e) => setForm({ ...form, verification_results: e.target.value })}
                className="w-full p-2.5 border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Panne aurait pu être anticipée ?
              </label>
              <select
                value={form.could_be_anticipated}
                onChange={(e) => setForm({ ...form, could_be_anticipated: e.target.value as 'yes' | 'no' | '' })}
                className="w-full h-9 px-2.5 bg-white border border-slate-300 rounded-lg"
              >
                <option value="">Non précisé</option>
                <option value="no">NON</option>
                <option value="yes">OUI</option>
              </select>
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
            <div className="md:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">Les observations relevées</label>
              <input
                type="text"
                value={form.observations}
                onChange={(e) => setForm({ ...form, observations: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">GTI (Temps d’intervention)</label>
              <input
                type="text"
                value={form.gti}
                onChange={(e) => setForm({ ...form, gti: e.target.value })}
                placeholder="Ex. 30 min"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">GTR (Temps de rétablissement)</label>
              <input
                type="text"
                value={form.gtr}
                onChange={(e) => setForm({ ...form, gtr: e.target.value })}
                placeholder="Ex. 3 h"
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Date fin d’intervention</label>
              <input
                type="date"
                value={toIsoDateInput(form.end_date)}
                onChange={(e) => setForm({ ...form, end_date: fromIsoDateInput(e.target.value) })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Heure de fin</label>
              <input
                type="text"
                value={form.end_time}
                onChange={(e) => setForm({ ...form, end_time: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">VISA OCP</label>
              <input
                type="text"
                value={form.visa_ocp}
                onChange={(e) => setForm({ ...form, visa_ocp: e.target.value })}
                className="w-full h-9 px-2.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">
                VISA EDET (nom du technicien)
              </label>
              <input
                type="text"
                readOnly
                value={form.visa_edet || form.responsible}
                placeholder="Sélectionnez un technicien responsable"
                className="w-full h-9 px-2.5 bg-slate-50 text-slate-700 border border-slate-300 rounded-lg"
              />
            </div>
          </div>
        </div>
      )}

      {/* OFFICIAL PRINTABLE A4 PV SHEET (exact structure of PV_maintenance_corrective) */}
      <div
        ref={sheetRef}
        className="bg-white border border-slate-300 rounded-xl p-5 sm:p-8 shadow-xs print:border-none print:shadow-none print:p-0"
      >
        <div className="max-w-[820px] mx-auto text-slate-900 space-y-2.5">
          {/* Header Logos Row */}
          <div className="flex items-center justify-between pb-1">
            <img
              src="/assets/aistudio/logo_OCP_1_15f5252e.png"
              alt="OCP SBU Mining"
              className="h-[74px] w-auto object-contain -my-3"
            />

            <div className="text-center">
              <div className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">
                PV Maintenance Corrective · 2ème Niveau
              </div>
            </div>

            <img
              src="/assets/aistudio/logo_edet_e3f7b210.webp"
              alt="EDET Alarm & Security System"
              className="h-11 w-auto object-contain"
            />
          </div>

          {/* Identification Grid */}
          <div className="border-2 border-slate-900 text-xs">
            <div className="grid grid-cols-12 border-b border-slate-900 bg-slate-100">
              <div className="col-span-7 py-1.5 px-3 font-display font-bold text-sm tracking-wide text-right pr-6 uppercase">
                FICHE D’INTERVENTION
              </div>
              <div className="col-span-5 py-1.5 px-3 border-l border-slate-900 flex items-center gap-2">
                <span className="font-bold whitespace-nowrap">N° du Ticket :</span>
                <span className="font-mono text-slate-800 border-b border-dotted border-slate-500 flex-1 min-h-[16px]">
                  {form.ticket_number}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-12 border-b border-slate-900">
              <div className="col-span-12 py-1.5 px-2.5 flex items-center gap-2">
                <span className="font-semibold shrink-0 whitespace-nowrap">Site :</span>
                <span className="text-xs font-medium text-slate-900 whitespace-nowrap">
                  {form.site}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-12 border-b border-slate-900">
              <div className="col-span-6 py-1.5 px-2.5 border-r border-slate-900 flex items-baseline gap-1.5">
                <span className="font-semibold shrink-0">Demandeur :</span>
                <span className="text-[11px] whitespace-normal break-words">{form.requester}</span>
              </div>
              <div className="col-span-4 py-1.5 px-2.5 border-r border-slate-900 flex items-baseline gap-1">
                <span className="font-semibold shrink-0">Date demande :</span>
                <span className="font-mono text-[11px]">{form.request_date}</span>
              </div>
              <div className="col-span-2 py-1.5 px-2.5 flex items-baseline gap-1">
                <span className="font-semibold shrink-0">Heure :</span>
                <span className="font-mono text-[11px]">{form.request_time}</span>
              </div>
            </div>

            <div className="grid grid-cols-12">
              <div className="col-span-6 py-1.5 px-2.5 border-r border-slate-900 flex items-baseline gap-1.5">
                <span className="font-semibold shrink-0">Responsable de l’intervention :</span>
                <span className="text-[11px] font-medium whitespace-normal break-words">{form.responsible}</span>
              </div>
              <div className="col-span-4 py-1.5 px-2.5 border-r border-slate-900 flex items-baseline gap-1.5">
                <span className="font-semibold shrink-0">Date d’intervention :</span>
                <span className="font-mono text-[11px]">{form.intervention_date}</span>
              </div>
              <div className="col-span-2 py-1.5 px-2.5 flex items-baseline gap-1">
                <span className="font-semibold shrink-0">Heure :</span>
                <span className="font-mono text-[11px]">{form.intervention_time}</span>
              </div>
            </div>
          </div>

          {/* Type d'intervention & Matériel */}
          <div className="border-2 border-slate-900 p-3 space-y-2.5 text-xs">
            <div className="text-center font-bold underline uppercase tracking-wide text-[11px]">
              TYPE D’INTERVENTION
            </div>

            <div className="flex flex-wrap items-center justify-around gap-3 py-0.5">
              <PvCheckbox
                checked={form.intervention_category === 'videosurveillance'}
                label="Maintenance de la vidéosurveillance"
              />
              <PvCheckbox
                checked={form.intervention_category === 'access_control'}
                label="Maintenance de contrôle d’accès"
              />
              <PvCheckbox
                checked={form.intervention_category === 'other'}
                label={
                  form.intervention_category_other
                    ? `Autre : ${form.intervention_category_other}`
                    : 'Maintenance réseau / systèmes'
                }
              />
            </div>

            <div className="text-center font-bold underline uppercase tracking-wide text-[11px] pt-1">
              LE MATÉRIEL CONCERNÉ PAR L’INTERVENTION
            </div>

            <div className="grid grid-cols-12 gap-2 pt-0.5">
              <div className="col-span-5 flex items-baseline gap-1.5">
                <span className="font-semibold shrink-0">Dénomination :</span>
                <span className="border-b border-dotted border-slate-500 flex-1 min-h-[16px] text-[11px] font-medium">
                  {form.equipment_denomination}
                </span>
              </div>
              <div className="col-span-3 flex items-baseline gap-1.5">
                <span className="font-semibold shrink-0">N° de série :</span>
                <span className="border-b border-dotted border-slate-500 flex-1 min-h-[16px] font-mono text-[11px]">
                  {form.equipment_serial}
                </span>
              </div>
              <div className="col-span-4 flex items-baseline gap-1.5">
                <span className="font-semibold shrink-0">Modèle marque :</span>
                <span className="border-b border-dotted border-slate-500 flex-1 min-h-[16px] text-[11px]">
                  {form.equipment_brand_model}
                </span>
              </div>
            </div>

            <div className="pt-1">
              <div className="text-center font-bold underline uppercase tracking-wide text-[11px] mb-1.5">
                LA NATURE DU DYSFONCTIONNEMENT
              </div>
              <div className="min-h-[38px] border-b border-dotted border-slate-500 px-2 py-1 text-xs leading-relaxed">
                {form.malfunction_nature}
              </div>
            </div>
          </div>

          {/* Consignes de sécurité + Documentations */}
          <div className="border-2 border-slate-900 grid grid-cols-12 text-xs">
            <div className="col-span-5 border-r border-slate-900 flex flex-col">
              <div className="py-1 px-2 border-b border-slate-900 text-center font-bold uppercase text-[11px] bg-slate-50">
                CONSIGNES DE SÉCURITÉ
              </div>
              <div className="p-3 flex-1 min-h-[92px] text-xs whitespace-pre-line">
                {form.safety_instructions}
              </div>
            </div>
            <div className="col-span-7 flex flex-col">
              <div className="py-1 px-2 border-b border-slate-900 text-center font-bold uppercase text-[11px] bg-slate-50">
                DOCUMENTATIONS
              </div>
              <div className="p-2.5 space-y-1">
                <PvRadioCircle checked={form.documents.autorisation_travail} label="Autorisation de travail" />
                <PvRadioCircle checked={form.documents.fi} label="FI" />
                <PvRadioCircle checked={form.documents.pth} label="PTH" />
                <PvRadioCircle checked={form.documents.fpr} label="FPR" />
                <PvRadioCircle
                  checked={form.documents.analyse_risques_hauteur}
                  label="Analyse des risques des travaux en hauteur"
                />
                <PvRadioCircle
                  checked={form.documents.fiche_recul_hauteur}
                  label="Fiche de recul pour travaux de hauteur"
                />
              </div>
            </div>
          </div>

          {/* Diagnostique */}
          <div className="border-2 border-slate-900 p-3 space-y-2 text-xs">
            <div className="text-center font-bold underline uppercase tracking-wide text-[11px]">
              DIAGNOSTIQUE
            </div>

            <div className="flex items-baseline gap-2">
              <span className="font-semibold shrink-0">• État de l’équipement en arrivant :</span>
              <span className="border-b border-dotted border-slate-500 flex-1 min-h-[16px]">
                {form.state_on_arrival}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <span className="font-semibold">• La cause de la panne :</span>
              <PvCheckbox checked={form.failure_cause_type === 'voluntary_damage'} label="Dégradation volontaire" />
              <div className="flex items-center gap-2 flex-1 min-w-[180px]">
                <PvCheckbox checked={form.failure_cause_type === 'other'} label="Autre :" />
                <span className="border-b border-dotted border-slate-500 flex-1 min-h-[15px]">
                  {form.failure_cause_detail}
                </span>
              </div>
            </div>

            <div>
              <div className="font-semibold">• La chronologie des actions de la maintenance :</div>
              <div className="mt-1 min-h-[36px] border-b border-dotted border-slate-500 pl-3 py-0.5 leading-relaxed">
                {form.maintenance_chronology}
              </div>
            </div>

            <div>
              <div className="font-semibold">• Les résultats des vérifications et l’origine de la panne :</div>
              <div className="mt-1 min-h-[32px] border-b border-dotted border-slate-500 pl-3 py-0.5 leading-relaxed">
                {form.verification_results}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-6 pt-0.5">
              <span className="font-semibold">• Est-ce que cette panne aurait pu être anticipée :</span>
              <PvCheckbox checked={form.could_be_anticipated === 'yes'} label="OUI" />
              <PvCheckbox checked={form.could_be_anticipated === 'no'} label="NON" />
            </div>

            <div className="flex items-baseline gap-2">
              <span className="font-semibold shrink-0">• État de l’équipement après l’intervention :</span>
              <span className="border-b border-dotted border-slate-500 flex-1 min-h-[16px] font-medium">
                {form.state_after_intervention}
              </span>
            </div>

            <div className="flex items-baseline gap-2">
              <span className="font-semibold shrink-0">• Les observations relevées :</span>
              <span className="border-b border-dotted border-slate-500 flex-1 min-h-[16px]">
                {form.observations}
              </span>
            </div>
          </div>

          {/* Les délais d'intervention */}
          <div className="border-2 border-slate-900 p-3 space-y-2 text-xs">
            <div className="text-center font-bold underline uppercase tracking-wide text-[11px]">
              LES DÉLAIS D’INTERVENTION
            </div>

            <div className="grid grid-cols-12 gap-3">
              <div className="col-span-6 flex items-baseline gap-1.5">
                <span className="font-semibold shrink-0">Gestion Temps d’interventions GTI :</span>
                <span className="border-b border-dotted border-slate-500 flex-1 font-mono min-h-[16px]">
                  {form.gti}
                </span>
              </div>
              <div className="col-span-6 flex items-baseline gap-1.5">
                <span className="font-semibold shrink-0">Gestion Temps de Rétablissement GTR :</span>
                <span className="border-b border-dotted border-slate-500 flex-1 font-mono min-h-[16px]">
                  {form.gtr}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-12 gap-3">
              <div className="col-span-6 flex items-baseline gap-1.5">
                <span className="font-semibold shrink-0">Date de fin d’intervention :</span>
                <span className="border-b border-dotted border-slate-500 flex-1 font-mono min-h-[16px]">
                  {form.end_date}
                </span>
              </div>
              <div className="col-span-6 flex items-baseline gap-1.5">
                <span className="font-semibold shrink-0">Heure :</span>
                <span className="border-b border-dotted border-slate-500 flex-1 font-mono min-h-[16px]">
                  {form.end_time}
                </span>
              </div>
            </div>
          </div>

          {/* Signatures */}
          <div className="border-2 border-slate-900 grid grid-cols-2 text-xs">
            <div className="border-r border-slate-900 flex flex-col">
              <div className="py-1.5 px-2 border-b border-slate-900 text-center font-bold uppercase text-[11px] bg-slate-50">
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
              <div className="py-1.5 px-2 border-b border-slate-900 text-center font-bold uppercase text-[11px] bg-slate-50">
                VISA EDET
              </div>
              <div className="h-24 p-3 flex flex-col items-center justify-center text-center">
                {form.visa_edet || form.responsible ? (
                  <span className="font-display text-sm italic text-slate-800">
                    {form.visa_edet || form.responsible}
                  </span>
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
