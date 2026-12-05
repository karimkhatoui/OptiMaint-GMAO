import { Download, FileCheck2, Printer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  INTERVENTION_STATUS_META,
  INTERVENTION_TYPE_LABELS,
  PRIORITY_META,
  formatDateFr,
  formatDateTimeFr,
  formatMinutes,
} from '../lib/format.ts';
import { triggerPrintOrPdf } from '../lib/pdfExport.ts';
import type { GmaoStats, Intervention, SparePart, User } from '../types/gmao.ts';
import { CorrectivePvSheet } from './CorrectivePvSheet.tsx';
import { PreventiveN1Sheet } from './PreventiveN1Sheet.tsx';
import { PreventiveN2Sheet } from './PreventiveN2Sheet.tsx';

export type ReportTab =
  | 'overview'
  | 'by_intervention'
  | 'pv_preventive_n1'
  | 'pv_preventive_n2'
  | 'pv_corrective'
  | 'stock';

interface ReportsPanelProps {
  stats: GmaoStats;
  interventions: Intervention[];
  parts: SparePart[];
  users?: User[];
  onRefresh?: () => Promise<void>;
  requestedTab?: ReportTab | null;
  requestedInterventionId?: number | null;
  onConsumeRequest?: () => void;
}

function downloadCsv(filename: string, headers: string[], rows: string[][]) {
  const csv = [
    headers.join(';'),
    ...rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')),
  ].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function ReportsPanel({
  stats,
  interventions,
  parts,
  users = [],
  onRefresh,
  requestedTab,
  requestedInterventionId,
  onConsumeRequest,
}: ReportsPanelProps) {
  const [reportTab, setReportTab] = useState<ReportTab>('overview');
  const [interventionModel, setInterventionModel] = useState<
    'standard' | 'pv_preventive_n1' | 'pv_preventive_n2' | 'pv_corrective_n2'
  >('standard');
  const [blankPvMode, setBlankPvMode] = useState(false);

  const correctiveDefault =
    interventions.find((i) => i.type === 'corrective') ?? interventions[0] ?? null;
  const [selectedIntId, setSelectedIntId] = useState<number>(correctiveDefault?.id ?? 0);
  const [stockScope, setStockScope] = useState<'all' | 'low'>('all');
  const [stockCategory, setStockCategory] = useState<string>('all');
  const [exportingPdf, setExportingPdf] = useState<'standard' | 'stock' | null>(null);
  const [pdfFeedback, setPdfFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const standardSheetRef = useRef<HTMLDivElement>(null);
  const stockSheetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (requestedTab) {
      setReportTab(requestedTab);
      if (
        requestedTab === 'pv_corrective' ||
        requestedTab === 'pv_preventive_n1' ||
        requestedTab === 'pv_preventive_n2'
      ) {
        setBlankPvMode(false);
      }
      if (requestedInterventionId) {
        setSelectedIntId(requestedInterventionId);
      }
      onConsumeRequest?.();
    } else if (requestedInterventionId) {
      setSelectedIntId(requestedInterventionId);
      onConsumeRequest?.();
    }
  }, [requestedTab, requestedInterventionId, onConsumeRequest]);

  const isPreventiveN1 = (item: Intervention): boolean =>
    Boolean(item.preventive_n1) ||
    (item.type === 'preventive' &&
      (item.title.toLowerCase().includes('1er niveau') ||
        (item.equipment_code ?? '').startsWith('EQ-N1-')));

  const isPreventiveN2 = (item: Intervention): boolean =>
    Boolean(item.preventive_n2) || (item.type === 'preventive' && !isPreventiveN1(item));

  const isCorrectiveN2 = (item: Intervention): boolean =>
    item.type === 'corrective' || Boolean(item.corrective_pv);

  const activeTabMode =
    reportTab === 'pv_preventive_n1'
      ? 'pv_preventive_n1'
      : reportTab === 'pv_preventive_n2'
        ? 'pv_preventive_n2'
        : reportTab === 'pv_corrective'
          ? 'pv_corrective'
          : reportTab === 'by_intervention'
            ? interventionModel
            : 'standard';

  const tabInterventions =
    activeTabMode === 'pv_preventive_n1'
      ? interventions.filter(isPreventiveN1)
      : activeTabMode === 'pv_preventive_n2'
        ? interventions.filter(isPreventiveN2)
        : activeTabMode === 'pv_corrective' || activeTabMode === 'pv_corrective_n2'
          ? interventions.filter(isCorrectiveN2)
          : interventions;

  const formatInterventionScope = (item: Intervention): string => {
    if (item.type === 'preventive' && item.preventive_n2?.equipment_group) {
      return item.preventive_n2.equipment_group === 'access_control'
        ? 'Contrôle d’accès'
        : 'Vidéosurveillance';
    }
    return item.equipment_code ?? '';
  };

  const activeIntervention =
    tabInterventions.find((i) => i.id === selectedIntId) ?? tabInterventions[0] ?? null;

  const stockCategories = Array.from(new Set(parts.map((p) => p.category)));
  const reportParts = parts.filter((p) => {
    const matchScope = stockScope === 'all' || p.quantity <= p.min_threshold;
    const matchCat = stockCategory === 'all' || p.category === stockCategory;
    return matchScope && matchCat;
  });

  const reportLowCount = reportParts.filter((p) => p.quantity <= p.min_threshold).length;

  function exportAllInterventionsCsv() {
    downloadCsv(
      `maintenance_ocp_gantour_interventions_${new Date().toISOString().slice(0, 10)}.csv`,
      ['Reference', 'Equipement', 'Titre', 'Type', 'Priorite', 'Statut', 'Date', 'Duree_min', 'Technicien'],
      interventions.map((i) => [
        i.reference,
        `${i.equipment_code ?? ''} ${i.equipment_name ?? ''}`.trim(),
        i.title,
        INTERVENTION_TYPE_LABELS[i.type],
        PRIORITY_META[i.priority].label,
        INTERVENTION_STATUS_META[i.status].label,
        i.scheduled_date,
        String(i.duration_minutes),
        i.technician_name || 'Non assigne',
      ])
    );
  }

  function exportSingleInterventionCsv(item: Intervention) {
    const partsLabel =
      item.parts_used.length > 0
        ? item.parts_used.map((pu) => `${pu.sku} x${pu.quantity}`).join(' | ')
        : 'Aucune';
    downloadCsv(
      `rapport_intervention_${item.reference}.csv`,
      [
        'Reference',
        'Equipement_Code',
        'Equipement_Nom',
        'Localisation',
        'Titre',
        'Type',
        'Priorite',
        'Statut',
        'Technicien',
        'Date_planifiee',
        'Debut',
        'Cloture',
        'Duree_min',
        'Pieces_consommees',
        'Compte_rendu',
      ],
      [
        [
          item.reference,
          item.equipment_code ?? '',
          item.equipment_name ?? '',
          item.site_name || item.equipment_location || '',
          item.title,
          INTERVENTION_TYPE_LABELS[item.type],
          PRIORITY_META[item.priority].label,
          INTERVENTION_STATUS_META[item.status].label,
          item.technician_name || 'Non assigne',
          item.scheduled_date,
          item.started_at || '',
          item.completed_at || '',
          String(item.duration_minutes),
          partsLabel,
          item.report_notes || '',
        ],
      ]
    );
  }

  function exportStockCsv() {
    downloadCsv(
      `maintenance_ocp_gantour_rapport_stock_${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'SKU',
        'Designation',
        'Categorie',
        'Emplacement',
        'Fournisseur',
        'Stock_actuel',
        'Seuil_min',
        'Etat',
      ],
      reportParts.map((p) => [
        p.sku,
        p.name,
        p.category,
        p.location_bin,
        p.supplier,
        String(p.quantity),
        String(p.min_threshold),
        p.quantity <= p.min_threshold ? 'Critique (a commander)' : 'Nominal',
      ])
    );
  }

  async function handleExportSectionPdf(section: 'standard' | 'stock') {
    const target = section === 'standard' ? standardSheetRef.current : stockSheetRef.current;
    if (!target) return;
    setExportingPdf(section);
    setPdfFeedback(null);
    try {
      const filename =
        section === 'standard' && activeIntervention
          ? `Rapport_Intervention_${activeIntervention.reference.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
          : `Rapport_Stock_OCP_GANTOUR_${new Date().toISOString().slice(0, 10)}.pdf`;
      const result = await triggerPrintOrPdf(target, filename, {
        fitSinglePage: section === 'standard',
      });
      setPdfFeedback({
        type: 'ok',
        text:
          result === 'printed_and_exported'
            ? 'PDF téléchargé et fenêtre d’impression ouverte.'
            : 'PDF téléchargé avec succès.',
      });
    } catch (err) {
      setPdfFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erreur lors de l’export PDF',
      });
    } finally {
      setExportingPdf(null);
    }
  }

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Rapports & indicateurs de performance
          </h2>
          <p className="text-xs text-slate-500">
            Générez des rapports ciblés par intervention, des états de stock ou exportez vos données
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          {[
            { id: 'overview' as const, label: 'Synthèse globale' },
            { id: 'by_intervention' as const, label: 'Rapport par intervention' },
            { id: 'pv_preventive_n1' as const, label: 'Préventif 1er Niveau' },
            { id: 'pv_preventive_n2' as const, label: 'PV Préventive N2' },
            { id: 'pv_corrective' as const, label: 'PV Corrective N2' },
            { id: 'stock' as const, label: 'Rapport de stock' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setReportTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                reportTab === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* 1. SYNTHÈSE GLOBALE */}
      {reportTab === 'overview' && (
        <div className="space-y-6">
          <div className="flex justify-end print:hidden">
            <button
              type="button"
              onClick={exportAllInterventionsCsv}
              className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Exporter toutes les interventions (CSV)
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Ratio Préventif / Total</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {stats.kpis.preventiveShare}%
              </div>
              <div className="mt-3 h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                <div className="h-full bg-blue-700" style={{ width: `${stats.kpis.preventiveShare}%` }} />
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Temps moyen de réparation (MTTR)</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {formatMinutes(stats.kpis.mttrMinutes)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Basé sur {stats.kpis.completedThisMonth} intervention(s) clôturée(s)
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Charge et performance par technicien
              </h3>
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                  <th className="py-3 px-4">Technicien</th>
                  <th className="py-3 px-4 text-right">OT actifs</th>
                  <th className="py-3 px-4 text-right">OT clôturés</th>
                  <th className="py-3 px-4 text-right">Durée moyenne</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {stats.technicianWorkload.map((tw) => (
                  <tr key={tw.name}>
                    <td className="py-3 px-4 font-medium text-slate-900">{tw.name}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{tw.active}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">{tw.completed}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {formatMinutes(tw.avgMinutes)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. RAPPORT PAR INTERVENTION */}
      {reportTab === 'by_intervention' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 print:hidden">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
                <label htmlFor="report-int-select" className="text-xs font-medium text-slate-700 whitespace-nowrap">
                  Sélectionner l’intervention :
                </label>
                <select
                  id="report-int-select"
                  value={activeIntervention?.id ?? ''}
                  onChange={(e) => setSelectedIntId(Number(e.target.value))}
                  className="flex-1 max-w-xl h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  {tabInterventions.length === 0 ? (
                    <option value="">Aucune intervention correspondante</option>
                  ) : (
                    tabInterventions.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.reference} · {formatInterventionScope(i)} · {i.title} ({INTERVENTION_STATUS_META[i.status].label})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setInterventionModel('standard')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      interventionModel === 'standard' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Standard
                  </button>
                  <button
                    type="button"
                    onClick={() => setInterventionModel('pv_preventive_n1')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md flex items-center gap-1 cursor-pointer ${
                      interventionModel === 'pv_preventive_n1' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    Préventif N1
                  </button>
                  <button
                    type="button"
                    onClick={() => setInterventionModel('pv_preventive_n2')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md flex items-center gap-1 cursor-pointer ${
                      interventionModel === 'pv_preventive_n2' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    Préventive N2
                  </button>
                  <button
                    type="button"
                    onClick={() => setInterventionModel('pv_corrective_n2')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md flex items-center gap-1 cursor-pointer ${
                      interventionModel === 'pv_corrective_n2' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    <FileCheck2 className="w-3.5 h-3.5" />
                    Corrective N2
                  </button>
                </div>

                {activeIntervention && interventionModel === 'standard' && (
                  <>
                    <button
                      type="button"
                      onClick={() => exportSingleInterventionCsv(activeIntervention)}
                      className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Exporter CSV
                    </button>
                    <button
                      type="button"
                      disabled={exportingPdf === 'standard'}
                      onClick={() => void handleExportSectionPdf('standard')}
                      className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      {exportingPdf === 'standard' ? 'Export PDF...' : 'Exporter en PDF'}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          {interventionModel === 'standard' && pdfFeedback && (
            <div
              className={`p-3 text-xs rounded-lg border print:hidden ${
                pdfFeedback.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-red-50 text-red-700 border-red-200'
              }`}
            >
              {pdfFeedback.text}
            </div>
          )}

          {interventionModel === 'pv_preventive_n1' ? (
            <PreventiveN1Sheet
              intervention={activeIntervention}
              users={users}
              blankMode={blankPvMode}
              onToggleBlankMode={setBlankPvMode}
              onSaved={onRefresh}
            />
          ) : interventionModel === 'pv_preventive_n2' ? (
            <PreventiveN2Sheet
              intervention={activeIntervention}
              users={users}
              blankMode={blankPvMode}
              onToggleBlankMode={setBlankPvMode}
              onSaved={onRefresh}
            />
          ) : interventionModel === 'pv_corrective_n2' ? (
            <CorrectivePvSheet
              intervention={activeIntervention}
              users={users}
              blankMode={blankPvMode}
              onToggleBlankMode={setBlankPvMode}
              onSaved={onRefresh}
            />
          ) : activeIntervention ? (
            <div
              ref={standardSheetRef}
              className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6 print:border-none print:p-0"
            >
              <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-200">
                <div>
                  <div className="text-xs font-mono text-slate-500">
                    Maintenance OCP GANTOUR · Fiche Rapport d’Intervention
                  </div>
                  <h3 className="mt-1 font-display text-xl font-bold text-slate-900">
                    {activeIntervention.reference} — {activeIntervention.title}
                  </h3>
                </div>
                <div className="text-right text-xs">
                  <div className={`font-semibold ${INTERVENTION_STATUS_META[activeIntervention.status].textClass}`}>
                    {INTERVENTION_STATUS_META[activeIntervention.status].label}
                  </div>
                  <div className="text-slate-500 mt-0.5 font-mono">
                    Édité le {formatDateFr(new Date().toISOString().slice(0, 10))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">Équipement</div>
                  <div className="mt-1 font-mono font-semibold text-slate-900">
                    {activeIntervention.equipment_code}
                  </div>
                  <div className="text-slate-700 mt-0.5">{activeIntervention.equipment_name}</div>
                  <div className="text-slate-500 mt-0.5">
                    {activeIntervention.site_name || activeIntervention.equipment_location}
                  </div>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">Classification</div>
                  <div className="mt-1 font-semibold text-slate-900">
                    {INTERVENTION_TYPE_LABELS[activeIntervention.type]}
                  </div>
                  <div className={`mt-0.5 ${PRIORITY_META[activeIntervention.priority].textClass}`}>
                    Priorité : {PRIORITY_META[activeIntervention.priority].label}
                  </div>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">Intervenant</div>
                  <div className="mt-1 font-semibold text-slate-900">
                    {activeIntervention.technician_name || 'Non assigné'}
                  </div>
                  <div className="text-slate-500 mt-0.5 font-mono tabular-nums">
                    Durée : {formatMinutes(activeIntervention.duration_minutes)}
                  </div>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-slate-500">Jalons temporels</div>
                  <div className="mt-1 text-slate-800 font-mono tabular-nums">
                    Planifiée : {formatDateFr(activeIntervention.scheduled_date)}
                  </div>
                  <div className="text-slate-600 mt-0.5 font-mono tabular-nums">
                    Début : {formatDateTimeFr(activeIntervention.started_at)}
                  </div>
                  <div className="text-slate-600 mt-0.5 font-mono tabular-nums">
                    Fin : {formatDateTimeFr(activeIntervention.completed_at)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div>
                  <h4 className="text-xs font-semibold text-slate-700 mb-2">
                    Demande & consignes initiales
                  </h4>
                  <div className="p-4 border border-slate-200 rounded-lg text-sm text-slate-700 min-h-[96px]">
                    {activeIntervention.description || 'Aucune description complémentaire.'}
                  </div>
                </div>

                <div>
                  <h4 className="text-xs font-semibold text-slate-700 mb-2">
                    Compte-rendu technique d’intervention
                  </h4>
                  <div className="p-4 border border-slate-200 rounded-lg text-sm text-slate-900 min-h-[96px]">
                    {activeIntervention.report_notes || 'Compte-rendu non encore renseigné par le technicien.'}
                  </div>
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold text-slate-700 mb-2">
                  Pièces détachées imputées ({activeIntervention.parts_used.length})
                </h4>
                {activeIntervention.parts_used.length === 0 ? (
                  <p className="text-xs text-slate-500 border border-slate-200 rounded-lg p-3.5">
                    Aucune pièce sortie du magasin pour cette intervention.
                  </p>
                ) : (
                  <table className="w-full text-left border-collapse border border-slate-200 rounded-lg overflow-hidden">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                        <th className="py-2 px-3">SKU</th>
                        <th className="py-2 px-3">Désignation</th>
                        <th className="py-2 px-3 text-right">Quantité</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {activeIntervention.parts_used.map((pu) => (
                        <tr key={pu.part_id}>
                          <td className="py-2 px-3 font-mono text-slate-700">{pu.sku}</td>
                          <td className="py-2 px-3 text-slate-900">{pu.part_name}</td>
                          <td className="py-2 px-3 text-right font-mono font-semibold tabular-nums">
                            {pu.quantity}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {activeIntervention.proof_photos.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold text-slate-700 mb-2">
                    Photos de preuve ({activeIntervention.proof_photos.length})
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {activeIntervention.proof_photos.map((url, idx) => (
                      <img
                        key={url + idx}
                        src={url}
                        alt={`Preuve ${activeIntervention.reference} #${idx + 1}`}
                        referrerPolicy="no-referrer"
                        className="w-full aspect-4/3 object-cover rounded-lg border border-slate-200"
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
              Aucune intervention disponible pour générer un rapport.
            </div>
          )}
        </div>
      )}

      {/* 2A. MODÈLE RAPPORT PRÉVENTIF 1ER NIVEAU */}
      {reportTab === 'pv_preventive_n1' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
              <label htmlFor="pv-n1-int-select" className="text-xs font-medium text-slate-700 whitespace-nowrap">
                Intervention associée :
              </label>
              <select
                id="pv-n1-int-select"
                disabled={blankPvMode}
                value={activeIntervention?.id ?? ''}
                onChange={(e) => setSelectedIntId(Number(e.target.value))}
                className="flex-1 max-w-xl h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg disabled:opacity-50"
              >
                {tabInterventions.length === 0 ? (
                  <option value="">Aucune intervention préventive 1er niveau</option>
                ) : (
                  tabInterventions.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.reference} · {formatInterventionScope(i)} · {i.title}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="text-xs text-slate-500">
              Modèle officiel OCP · SBU Mining (MIG/S/Y) · Préventive 1er Niveau
            </div>
          </div>

          <PreventiveN1Sheet
            intervention={activeIntervention}
            users={users}
            blankMode={blankPvMode}
            onToggleBlankMode={setBlankPvMode}
            onSaved={onRefresh}
          />
        </div>
      )}

      {/* 2A-bis. MODÈLE PV MAINTENANCE PRÉVENTIVE 2ÈME NIVEAU */}
      {reportTab === 'pv_preventive_n2' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
              <label htmlFor="pv-n2-int-select" className="text-xs font-medium text-slate-700 whitespace-nowrap">
                Intervention associée au PV :
              </label>
              <select
                id="pv-n2-int-select"
                disabled={blankPvMode}
                value={activeIntervention?.id ?? ''}
                onChange={(e) => setSelectedIntId(Number(e.target.value))}
                className="flex-1 max-w-xl h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg disabled:opacity-50"
              >
                {tabInterventions.length === 0 ? (
                  <option value="">Aucune intervention préventive 2ème niveau</option>
                ) : (
                  tabInterventions.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.reference} · {formatInterventionScope(i)} · {i.title}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="text-xs text-slate-500">
              Modèle officiel OCP / EDET · Maintenance Préventive 2ème Niveau
            </div>
          </div>

          <PreventiveN2Sheet
            intervention={activeIntervention}
            users={users}
            blankMode={blankPvMode}
            onToggleBlankMode={setBlankPvMode}
            onSaved={onRefresh}
          />
        </div>
      )}

      {/* 2B. MODÈLE PV MAINTENANCE CORRECTIVE 2ÈME NIVEAU */}
      {reportTab === 'pv_corrective' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
              <label htmlFor="pv-int-select" className="text-xs font-medium text-slate-700 whitespace-nowrap">
                Intervention associée au PV :
              </label>
              <select
                id="pv-int-select"
                disabled={blankPvMode}
                value={activeIntervention?.id ?? ''}
                onChange={(e) => setSelectedIntId(Number(e.target.value))}
                className="flex-1 max-w-xl h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg disabled:opacity-50"
              >
                {tabInterventions.length === 0 ? (
                  <option value="">Aucune intervention corrective 2ème niveau</option>
                ) : (
                  tabInterventions.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.reference} · {formatInterventionScope(i)} · {i.title}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="text-xs text-slate-500">
              Modèle officiel EDET / OCP · Maintenance Corrective 2ème Niveau
            </div>
          </div>

          <CorrectivePvSheet
            intervention={activeIntervention}
            users={users}
            blankMode={blankPvMode}
            onToggleBlankMode={setBlankPvMode}
            onSaved={onRefresh}
          />
        </div>
      )}

      {/* 3. RAPPORT DE STOCK */}
      {reportTab === 'stock' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setStockScope('all')}
                  className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    stockScope === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Inventaire complet
                </button>
                <button
                  type="button"
                  onClick={() => setStockScope('low')}
                  className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    stockScope === 'low' ? 'bg-white text-red-700 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Alertes réapprovisionnement
                </button>
              </div>

              <select
                value={stockCategory}
                onChange={(e) => setStockCategory(e.target.value)}
                aria-label="Filtrer par catégorie de stock"
                className="h-9 px-3 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="all">Toutes catégories</option>
                {stockCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={exportStockCsv}
                className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Exporter CSV
              </button>
              <button
                type="button"
                disabled={exportingPdf === 'stock'}
                onClick={() => void handleExportSectionPdf('stock')}
                className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                {exportingPdf === 'stock' ? 'Export PDF...' : 'Exporter en PDF'}
              </button>
            </div>
          </div>

          {pdfFeedback && (
            <div
              className={`p-3 text-xs rounded-lg border print:hidden ${
                pdfFeedback.type === 'ok'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-red-50 text-red-700 border-red-200'
              }`}
            >
              {pdfFeedback.text}
            </div>
          )}

          <div ref={stockSheetRef} className="bg-white border border-slate-200 rounded-xl overflow-hidden print:border-none">
            <div className="p-6 border-b border-slate-200 flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-xs font-mono text-slate-500">
                  Maintenance OCP GANTOUR · Rapport d’État des Stocks Magasin
                </div>
                <h3 className="mt-1 font-display text-lg font-bold text-slate-900">
                  {stockScope === 'low'
                    ? 'Liste de réapprovisionnement critique'
                    : 'Inventaire valorisé des pièces détachées'}
                </h3>
              </div>

              <div className="flex items-center gap-6 text-xs">
                <div>
                  <div className="text-slate-500">Références</div>
                  <div className="font-mono text-base font-semibold text-slate-900 tabular-nums">
                    {reportParts.length}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Sous seuil critique</div>
                  <div className="font-mono text-base font-semibold text-red-700 tabular-nums">
                    {reportLowCount}
                  </div>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                    <th className="py-2.5 px-4">SKU</th>
                    <th className="py-2.5 px-4">Désignation</th>
                    <th className="py-2.5 px-4">Emplacement</th>
                    <th className="py-2.5 px-4">Fournisseur</th>
                    <th className="py-2.5 px-4 text-right">Stock</th>
                    <th className="py-2.5 px-4 text-right">Seuil</th>
                    <th className="py-2.5 px-4">État</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {reportParts.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        Aucune référence ne correspond à ces critères de rapport.
                      </td>
                    </tr>
                  ) : (
                    reportParts.map((part) => {
                      const isLow = part.quantity <= part.min_threshold;
                      return (
                        <tr key={part.id}>
                          <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">{part.sku}</td>
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-slate-900">{part.name}</div>
                            <div className="text-[11px] text-slate-500">{part.category}</div>
                          </td>
                          <td className="py-2.5 px-4 text-slate-600">{part.location_bin}</td>
                          <td className="py-2.5 px-4 text-slate-600">{part.supplier}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                            {part.quantity}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                            {part.min_threshold}
                          </td>
                          <td className={`py-2.5 px-4 font-medium ${isLow ? 'text-red-700' : 'text-emerald-700'}`}>
                            {isLow ? 'À commander' : 'Nominal'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
