import { FileCheck2, QrCode, ShieldCheck, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../lib/api.ts';
import {
  INTERVENTION_STATUS_META,
  INTERVENTION_TYPE_LABELS,
  PRIORITY_META,
  ROLE_LABELS,
  SITE_OPTIONS,
  formatDateFr,
  formatDateTimeFr,
  formatMinutes,
  formatSiteLabel,
} from '../lib/format.ts';
import type {
  CorrectivePvDocuments,
  Equipment,
  Intervention,
  InterventionStatus,
  PreventiveN1Data,
  User,
  UserRole,
} from '../types/gmao.ts';
import { ACCESS_CONTROL_NATURE_ITEMS, VIDEOSURVEILLANCE_NATURE_ITEMS } from './PreventiveN2Sheet.tsx';

interface ModalShellProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

function ModalShell({ title, onClose, children }: ModalShellProps) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl overflow-hidden shadow-lg max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function NewInterventionModal({
  equipments,
  users,
  onClose,
  onSaved,
}: {
  equipments: Equipment[];
  users: User[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const findSiteOption = (val: string) => {
    const trimmed = val.trim().toLowerCase();
    if (!trimmed) return undefined;
    return SITE_OPTIONS.find(
      (s) =>
        formatSiteLabel(s).toLowerCase() === trimmed ||
        trimmed.startsWith(`${s.code.toLowerCase()} `) ||
        trimmed.startsWith(`${s.code.toLowerCase()}-`) ||
        trimmed === s.code.toLowerCase() ||
        trimmed.includes(s.label.toLowerCase())
    );
  };

  const matchSiteForEquipment = (eq?: Equipment): string => {
    const loc = (eq?.location ?? '').trim();
    const found = findSiteOption(loc) ?? (eq?.code ? findSiteOption(eq.code.split('-')[0] ?? '') : undefined);
    return found ? formatSiteLabel(found) : formatSiteLabel(SITE_OPTIONS[0]);
  };

  const doesEquipmentMatchSite = (eq: Equipment, targetSite: string): boolean => {
    const site = findSiteOption(targetSite);
    if (!site) return true;
    const loc = (eq.location || '').trim().toUpperCase();
    const code = (eq.code || '').trim().toUpperCase();
    const siteCode = site.code.toUpperCase();
    return (
      loc.startsWith(`${siteCode} `) ||
      loc.startsWith(`${siteCode}-`) ||
      loc === siteCode ||
      loc.includes(site.label.toUpperCase()) ||
      code.startsWith(`${siteCode}-`)
    );
  };

  const [siteName, setSiteName] = useState<string>(() => matchSiteForEquipment(equipments[0]));

  const siteEquipments = useMemo(() => {
    const list = siteName.trim()
      ? equipments.filter((eq) => doesEquipmentMatchSite(eq, siteName))
      : equipments;
    return [...list].sort((a, b) => a.code.localeCompare(b.code, 'fr'));
  }, [equipments, siteName]);

  const [equipmentId, setEquipmentId] = useState<number>(() => {
    const initialSite = matchSiteForEquipment(equipments[0]);
    const initialList = equipments.filter((eq) => doesEquipmentMatchSite(eq, initialSite));
    const sorted = [...initialList].sort((a, b) => a.code.localeCompare(b.code, 'fr'));
    return sorted[0]?.id ?? equipments[0]?.id ?? 0;
  });
  const [equipmentGroup, setEquipmentGroup] = useState<'videosurveillance' | 'access_control'>('videosurveillance');
  const [technicianId, setTechnicianId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<'corrective' | 'preventive'>('corrective');
  const [priority, setPriority] = useState<'urgent' | 'high' | 'normal' | 'low'>('normal');
  const [status, setStatus] = useState<InterventionStatus>('planned');
  const [scheduledDate, setScheduledDate] = useState(new Date().toISOString().slice(0, 10));
  const [startDate, setStartDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endDate, setEndDate] = useState('');
  const [endTime, setEndTime] = useState('');
  const [interventionCategory, setInterventionCategory] = useState<'videosurveillance' | 'access_control' | 'other'>(
    'videosurveillance'
  );
  const [interventionCategoryOther, setInterventionCategoryOther] = useState('');
  const [documents, setDocuments] = useState<CorrectivePvDocuments>({
    autorisation_travail: true,
    fi: false,
    pth: false,
    fpr: false,
    analyse_risques_hauteur: false,
    fiche_recul_hauteur: false,
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  function normalizeHhMm(raw: string): string | null | 'invalid' {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const match = /^(\d{1,2})[:h/](\d{2})$/i.exec(trimmed);
    if (!match) return 'invalid';
    const hh = Number(match[1]);
    const mm = Number(match[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return 'invalid';
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }

  function handleSiteChange(nextSite: string) {
    setSiteName(nextSite);
    const nextList = nextSite.trim()
      ? equipments
          .filter((eq) => doesEquipmentMatchSite(eq, nextSite))
          .sort((a, b) => a.code.localeCompare(b.code, 'fr'))
      : [...equipments].sort((a, b) => a.code.localeCompare(b.code, 'fr'));
    if (!nextList.some((eq) => eq.id === equipmentId)) {
      setEquipmentId(nextList[0]?.id ?? 0);
    }
  }

  function handleEquipmentChange(nextId: number) {
    setEquipmentId(nextId);
  }

  function resolveEquipmentIdForGroup(group: 'videosurveillance' | 'access_control'): number {
    const keywords =
      group === 'access_control'
        ? ['badge', 'utl', 'accès', 'acces', 'interphone', 'tambour', 'portail', 'barrière', 'barriere']
        : ['cam', 'nvr', 'dss', 'genetec', 'hik', 'acic', 'vidéo', 'video', 'mur'];
    const pool = siteEquipments.length > 0 ? siteEquipments : equipments;
    const matched = pool.find((eq) => {
      const hay = `${eq.name} ${eq.category}`.toLowerCase();
      return keywords.some((kw) => hay.includes(kw));
    });
    return matched?.id ?? pool[0]?.id ?? equipments[0]?.id ?? 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const normStartTime = normalizeHhMm(startTime);
    if (normStartTime === 'invalid') {
      setError('Heure de début invalide. Utilisez le format hh:mm (ex. 08:30).');
      return;
    }
    const normEndTime = normalizeHhMm(endTime);
    if (normEndTime === 'invalid') {
      setError('Heure de fin invalide. Utilisez le format hh:mm (ex. 16:00).');
      return;
    }

    const effectiveStartDate = startDate || (normStartTime ? scheduledDate : '');
    const effectiveEndDate = endDate || (normEndTime ? effectiveStartDate || scheduledDate : '');

    if (effectiveStartDate && effectiveEndDate && effectiveEndDate < effectiveStartDate) {
      setError('La date de fin doit être postérieure ou égale à la date de début.');
      return;
    }

    const startedAtPayload = effectiveStartDate
      ? normStartTime
        ? `${effectiveStartDate} ${normStartTime}:00`
        : effectiveStartDate
      : null;
    const completedAtPayload = effectiveEndDate
      ? normEndTime
        ? `${effectiveEndDate} ${normEndTime}:00`
        : effectiveEndDate
      : null;

    if (
      startedAtPayload &&
      completedAtPayload &&
      startedAtPayload.length > 10 &&
      completedAtPayload.length > 10 &&
      completedAtPayload < startedAtPayload
    ) {
      setError('L’heure de fin doit être postérieure ou égale à l’heure de début.');
      return;
    }

    const targetEquipmentId =
      type === 'preventive' ? resolveEquipmentIdForGroup(equipmentGroup) : equipmentId;

    setError('');
    setSaving(true);
    try {
      await api.createIntervention({
        equipment_id: targetEquipmentId,
        technician_id: technicianId ? Number(technicianId) : null,
        site_name: siteName.trim(),
        title,
        description,
        type,
        priority,
        status,
        scheduled_date: scheduledDate,
        started_at: startedAtPayload,
        completed_at: completedAtPayload,
        corrective_pv:
          type === 'corrective'
            ? {
                intervention_category: interventionCategory,
                intervention_category_other:
                  interventionCategory === 'other' ? interventionCategoryOther.trim() : '',
                documents,
              }
            : undefined,
        preventive_n2:
          type === 'preventive'
            ? {
                equipment_group: equipmentGroup,
                nature_header: 'Nettoyage et contrôle des :',
                nature_items:
                  equipmentGroup === 'access_control'
                    ? [...ACCESS_CONTROL_NATURE_ITEMS]
                    : [...VIDEOSURVEILLANCE_NATURE_ITEMS],
              }
            : undefined,
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la création');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell title="Nouvel ordre d’intervention" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Nom du Site</label>
          <select
            required
            value={siteName}
            onChange={(e) => handleSiteChange(e.target.value)}
            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
          >
            <option value="">Sélectionner un site...</option>
            {SITE_OPTIONS.map((site) => {
              const val = formatSiteLabel(site);
              return (
                <option key={site.code} value={val}>
                  {site.code} — {site.label}
                </option>
              );
            })}
          </select>
        </div>

        {type === 'preventive' ? (
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Groupe d’équipements</label>
            <select
              required
              value={equipmentGroup}
              onChange={(e) => setEquipmentGroup(e.target.value as 'videosurveillance' | 'access_control')}
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="videosurveillance">Vidéosurveillance</option>
              <option value="access_control">Contrôle d’accès</option>
            </select>
          </div>
        ) : (
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Équipement concerné ({siteEquipments.length})
            </label>
            <select
              required
              value={equipmentId || ''}
              onChange={(e) => handleEquipmentChange(Number(e.target.value))}
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
            >
              {siteEquipments.length === 0 ? (
                <option value="">Aucun équipement sur ce site</option>
              ) : (
                siteEquipments.map((eq) => (
                  <option key={eq.id} value={eq.id}>
                    {eq.code} — {eq.name}
                    {eq.model ? ` (${eq.model})` : ''}
                  </option>
                ))
              )}
            </select>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Intitulé de l’intervention</label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ex. Remplacement capteur fin de course axe X"
            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as 'corrective' | 'preventive')}
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="corrective">Corrective</option>
              <option value="preventive">Préventive</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Priorité</label>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as 'urgent' | 'high' | 'normal' | 'low')}
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="urgent">Urgente (arrêt machine)</option>
              <option value="high">Haute</option>
              <option value="normal">Normale</option>
              <option value="low">Basse</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Statut</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as InterventionStatus)}
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="planned">Planifiée</option>
              <option value="in_progress">En cours</option>
              <option value="completed">Clôturée</option>
              <option value="cancelled">Annulée</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Technicien assigné</label>
            <select
              value={technicianId}
              onChange={(e) => setTechnicianId(e.target.value)}
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="">Non assigné</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} · {ROLE_LABELS[u.role]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Date planifiée</label>
            <input
              type="date"
              required
              value={scheduledDate}
              onChange={(e) => setScheduledDate(e.target.value)}
              className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Date début (Date &amp; hh:mm)
            </label>
            <div className="grid grid-cols-5 gap-1.5">
              <input
                type="date"
                aria-label="Date de début"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="col-span-3 h-10 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                aria-label="Heure de début (hh:mm)"
                inputMode="numeric"
                maxLength={5}
                placeholder="hh:mm"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="col-span-2 h-10 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-center"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Date fin (Date &amp; hh:mm)
            </label>
            <div className="grid grid-cols-5 gap-1.5">
              <input
                type="date"
                aria-label="Date de fin"
                min={startDate || undefined}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="col-span-3 h-10 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              />
              <input
                type="text"
                aria-label="Heure de fin (hh:mm)"
                inputMode="numeric"
                maxLength={5}
                placeholder="hh:mm"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="col-span-2 h-10 px-2.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-center"
              />
            </div>
          </div>
        </div>

        {type === 'corrective' && (
          <div className="space-y-3">
            <div>
              <span className="block text-xs font-medium text-slate-700 mb-1.5">
                Type de maintenance (PV Corrective N2)
              </span>
              <div className="space-y-2 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      ['videosurveillance', 'Maintenance de la vidéosurveillance'],
                      ['access_control', 'Maintenance de contrôle d’accès'],
                      ['other', 'Maintenance réseau / systèmes (Autre)'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={interventionCategory === key}
                        onChange={() => setInterventionCategory(key)}
                        className="accent-blue-700"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
                {interventionCategory === 'other' && (
                  <input
                    type="text"
                    value={interventionCategoryOther}
                    onChange={(e) => setInterventionCategoryOther(e.target.value)}
                    placeholder="Préciser le type de maintenance (optionnel)"
                    className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                )}
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-700 mb-1.5">
                Documentations jointes (PV Corrective N2)
              </span>
              <div className="grid grid-cols-2 gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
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
                  <label key={key} className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={documents[key]}
                      onChange={(e) => setDocuments({ ...documents, [key]: e.target.checked })}
                      className="accent-blue-700"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Consignes / Symptômes</label>
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Détails techniques, consignes de consignation..."
            className="w-full p-3 text-sm bg-white border border-slate-300 rounded-lg"
          />
        </div>

        {error && <div className="p-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">{error}</div>}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={saving || (type === 'corrective' ? !equipmentId : equipments.length === 0)}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Création...' : 'Créer l’ordre'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

const LEVEL1_EQUIPMENTS = [
  'Portail',
  'Barrière',
  'Portails coulissant/Battant',
  'Fil Barbelé',
  "Poste d'accueil",
] as const;

export function NewLevel1InterventionModal({
  equipments,
  users,
  onClose,
  onSaved,
}: {
  equipments: Equipment[];
  users: User[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [selectedNames, setSelectedNames] = useState<string[]>([...LEVEL1_EQUIPMENTS]);
  const [title, setTitle] = useState('Maintenance préventive 1er niveau · Contrôle périmètre & accès');
  const [location, setLocation] = useState('Y22 - CALCINATION');
  const [unitCode, setUnitCode] = useState('MIG/S/Y');
  const [ticketNumber, setTicketNumber] = useState('');
  const [technicianId, setTechnicianId] = useState<string>('');
  const [priority, setPriority] = useState<'urgent' | 'high' | 'normal' | 'low'>('normal');
  const [status, setStatus] = useState<InterventionStatus>('planned');
  const [scheduledDate, setScheduledDate] = useState(new Date().toISOString().slice(0, 10));
  const [arrivalTime, setArrivalTime] = useState('09h00');
  const [endTime, setEndTime] = useState('11h30');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  function toggleEquipment(name: string) {
    setSelectedNames((prev) => (prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]));
  }

  function findEquipmentIdByName(name: string): number {
    const norm = (s: string) =>
      s
        .trim()
        .toLowerCase()
        .replace(/[’‘]/g, "'")
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ');
    const target = norm(name);
    const exact = equipments.find((eq) => norm(eq.name) === target);
    if (exact) return exact.id;
    const partial = equipments.find((eq) => norm(eq.name).includes(target) || target.includes(norm(eq.name)));
    return partial?.id ?? equipments[0]?.id ?? 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (selectedNames.length === 0) {
      setError('Sélectionnez au moins un équipement 1er niveau.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const selectedAssignee = users.find((u) => String(u.id) === technicianId);
      const basePv: Omit<PreventiveN1Data, 'equipments_list'> = {
        unit_code: unitCode.trim() || 'MIG/S/Y',
        ticket_number: ticketNumber.trim(),
        location: location.trim() || 'Calcination',
        technician_name: selectedAssignee?.name ?? '',
        intervention_date: formatDateFr(scheduledDate),
        arrival_time: arrivalTime.trim() || '09h00',
        end_time: endTime.trim() || '11h30',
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

      const primaryEqId = findEquipmentIdByName(selectedNames[0]);
      if (!primaryEqId) {
        throw new Error('Aucun équipement disponible dans le parc');
      }
      await api.createIntervention({
        equipment_id: primaryEqId,
        technician_id: technicianId ? Number(technicianId) : null,
        site_name: location.trim(),
        title: title.trim(),
        description: `Ronde préventive 1er niveau (${location.trim() || 'Y22 - CALCINATION'}). Équipements contrôlés : ${selectedNames.join(', ')}.`,
        type: 'preventive',
        priority,
        status,
        scheduled_date: scheduledDate,
        preventive_n1: {
          ...basePv,
          equipments_list: [...selectedNames],
        },
      });

      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la création');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell title="Nouvelle intervention 1er niveau" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-2.5 text-xs text-emerald-900">
          <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
          <div>
            Sélectionnez les équipements de périmètre et d’accès à inclure dans la fiche préventive 1er niveau.
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-medium text-slate-700">
              Équipements 1er niveau concernés ({selectedNames.length}/5)
            </label>
            <button
              type="button"
              onClick={() =>
                setSelectedNames(selectedNames.length === LEVEL1_EQUIPMENTS.length ? [] : [...LEVEL1_EQUIPMENTS])
              }
              className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
            >
              {selectedNames.length === LEVEL1_EQUIPMENTS.length ? 'Tout décocher' : 'Tout sélectionner'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {LEVEL1_EQUIPMENTS.map((name) => {
              const checked = selectedNames.includes(name);
              return (
                <label
                  key={name}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                    checked
                      ? 'bg-emerald-50/70 border-emerald-300 text-slate-900 font-medium'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleEquipment(name)}
                    className="accent-emerald-700"
                  />
                  <span>{name}</span>
                </label>
              );
            })}
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Intitulé de l’intervention</label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
          />
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nom du Site</label>
            <select
              required
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg"
            >
              {SITE_OPTIONS.map((site) => {
                const val = formatSiteLabel(site);
                return (
                  <option key={site.code} value={val}>
                    {site.code} — {site.label}
                  </option>
                );
              })}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Entité</label>
            <input
              type="text"
              value={unitCode}
              onChange={(e) => setUnitCode(e.target.value)}
              className="w-full h-10 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">N° Ticket (opt.)</label>
            <input
              type="text"
              value={ticketNumber}
              onChange={(e) => setTicketNumber(e.target.value)}
              placeholder="Ex. 09-03 N1"
              className="w-full h-10 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Intervenant assigné</label>
            <select
              value={technicianId}
              onChange={(e) => setTechnicianId(e.target.value)}
              className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="">Non assigné</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} · {ROLE_LABELS[u.role]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Priorité</label>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as 'urgent' | 'high' | 'normal' | 'low')}
              className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="normal">Normale</option>
              <option value="high">Haute</option>
              <option value="low">Basse</option>
              <option value="urgent">Urgente</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Statut</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as InterventionStatus)}
              className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="planned">Planifiée</option>
              <option value="in_progress">En cours</option>
              <option value="completed">Clôturée</option>
              <option value="cancelled">Annulée</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Date prévue</label>
            <input
              type="date"
              required
              value={scheduledDate}
              onChange={(e) => setScheduledDate(e.target.value)}
              className="w-full h-10 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Heure arrivée</label>
            <input
              type="text"
              value={arrivalTime}
              onChange={(e) => setArrivalTime(e.target.value)}
              className="w-full h-10 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Heure fin</label>
            <input
              type="text"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className="w-full h-10 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        {error && <div className="p-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">{error}</div>}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={saving || selectedNames.length === 0}
            className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Création...' : 'Créer l’intervention N1'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function NewEquipmentModal({
  existingCategories = [],
  onClose,
  onSaved,
}: {
  existingCategories?: string[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [code, setCode] = useState('');
  const [barcode, setBarcode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Vidéosurveillance');
  const [location, setLocation] = useState(() => formatSiteLabel(SITE_OPTIONS[0]));
  const [manufacturer, setManufacturer] = useState('');
  const [model, setModel] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [criticality, setCriticality] = useState<'high' | 'medium' | 'low'>('medium');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const categorySuggestions = Array.from(
    new Set([
      'Vidéosurveillance',
      'Contrôle d’accès',
      'Interphonie',
      'Réseau & Radio',
      'Serveurs & VM',
      'Énergie & Coffrets',
      'Postes & Supervision',
      ...existingCategories.filter((c) => c.trim().length > 0),
    ])
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await api.createEquipment({
        code,
        barcode: barcode || undefined,
        name,
        category: category.trim() || 'Général',
        location,
        manufacturer,
        model,
        serial_number: serialNumber,
        criticality,
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la création');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell title="Ajouter un équipement au parc" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Code interne (Name)</label>
            <input
              type="text"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="C10-CM-21"
              className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Code-barres EAN-13 (opt.)</label>
            <input
              type="text"
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              placeholder="Auto-généré si vide"
              className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Type / Désignation</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Cam Fixe, Switch, UTL, Onduleur..."
            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="new-eq-category" className="block text-xs font-medium text-slate-700 mb-1">
              Catégorie (modifiable)
            </label>
            <input
              id="new-eq-category"
              type="text"
              required
              list="equipment-category-options"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Saisir ou choisir..."
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
            />
            <datalist id="equipment-category-options">
              {categorySuggestions.map((cat) => (
                <option key={cat} value={cat} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Criticité</label>
            <select
              value={criticality}
              onChange={(e) => setCriticality(e.target.value as 'high' | 'medium' | 'low')}
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="high">Critique</option>
              <option value="medium">Standard</option>
              <option value="low">Secondaire</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Site</label>
          <select
            required
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
          >
            {SITE_OPTIONS.map((site) => {
              const val = formatSiteLabel(site);
              return (
                <option key={site.code} value={val}>
                  {val}
                </option>
              );
            })}
          </select>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Constructeur</label>
            <input
              type="text"
              value={manufacturer}
              onChange={(e) => setManufacturer(e.target.value)}
              className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Modèle</label>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">N° série</label>
            <input
              type="text"
              value={serialNumber}
              onChange={(e) => setSerialNumber(e.target.value)}
              className="w-full h-10 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        {error && <div className="p-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">{error}</div>}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Enregistrement...' : 'Enregistrer'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function NewStockModal({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Mécanique');
  const [locationBin, setLocationBin] = useState('');
  const [quantity, setQuantity] = useState(5);
  const [minThreshold, setMinThreshold] = useState(3);
  const [supplier, setSupplier] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await api.createStock({
        sku,
        name,
        category,
        location_bin: locationBin,
        quantity,
        min_threshold: minThreshold,
        supplier,
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de l’ajout');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell title="Nouvelle référence en stock" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Référence SKU</label>
            <input
              type="text"
              required
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              placeholder="PCE-VNN-DN32"
              className="w-full h-10 px-3 text-sm font-mono bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Catégorie</label>
            <input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Désignation</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Emplacement magasin</label>
            <input
              type="text"
              value={locationBin}
              onChange={(e) => setLocationBin(e.target.value)}
              placeholder="Allée B · Casier 08"
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Fournisseur</label>
            <input
              type="text"
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              placeholder="Rexel Pro"
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Quantité initiale</label>
            <input
              type="number"
              min={0}
              value={quantity}
              onChange={(e) => setQuantity(Number(e.target.value))}
              className="w-full h-10 px-3 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Seuil alerte</label>
            <input
              type="number"
              min={1}
              value={minThreshold}
              onChange={(e) => setMinThreshold(Number(e.target.value))}
              className="w-full h-10 px-3 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        {error && <div className="p-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">{error}</div>}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Ajout...' : 'Ajouter au stock'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function NewPlanModal({
  equipments,
  users,
  onClose,
  onSaved,
}: {
  equipments: Equipment[];
  users: User[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [equipmentId, setEquipmentId] = useState<number>(equipments[0]?.id ?? 0);
  const [technicianId, setTechnicianId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [frequencyDays, setFrequencyDays] = useState(30);
  const [nextDueDate, setNextDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [checklistText, setChecklistText] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const technicians = users.filter((u) => u.role === 'technician');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await api.createPlan({
        equipment_id: equipmentId,
        assigned_technician_id: technicianId ? Number(technicianId) : null,
        title,
        frequency_days: frequencyDays,
        next_due_date: nextDueDate,
        checklist: checklistText
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean),
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la création');
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalShell title="Nouveau plan de maintenance préventive" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Équipement</label>
          <select
            value={equipmentId}
            onChange={(e) => setEquipmentId(Number(e.target.value))}
            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
          >
            {equipments.map((eq) => (
              <option key={eq.id} value={eq.id}>
                {eq.code} · {eq.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Intitulé de la gamme</label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ex. Contrôle trimestriel sécurité & lubrification"
            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
          />
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Périodicité (jours)</label>
            <input
              type="number"
              min={1}
              value={frequencyDays}
              onChange={(e) => setFrequencyDays(Number(e.target.value))}
              className="w-full h-10 px-3 text-sm font-mono tabular-nums border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Prochaine échéance</label>
            <input
              type="date"
              value={nextDueDate}
              onChange={(e) => setNextDueDate(e.target.value)}
              className="w-full h-10 px-2.5 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Technicien</label>
            <select
              value={technicianId}
              onChange={(e) => setTechnicianId(e.target.value)}
              className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="">À affecter</option>
              {technicians.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Points de contrôle (1 par ligne)
          </label>
          <textarea
            rows={3}
            value={checklistText}
            onChange={(e) => setChecklistText(e.target.value)}
            placeholder={'Vérifier niveau huile\nContrôler serrage bornes\nNettoyer filtres'}
            className="w-full p-3 text-sm bg-white border border-slate-300 rounded-lg"
          />
        </div>

        {error && <div className="p-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">{error}</div>}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Enregistrement...' : 'Créer le plan'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function InterventionDetailModal({
  intervention,
  onClose,
  onOpenCorrectivePv,
  onOpenPreventiveN1,
  onOpenPreventiveN2,
}: {
  intervention: Intervention;
  onClose: () => void;
  onOpenCorrectivePv?: (interventionId: number) => void;
  onOpenPreventiveN1?: (interventionId: number) => void;
  onOpenPreventiveN2?: (interventionId: number) => void;
}) {
  const stMeta = INTERVENTION_STATUS_META[intervention.status];
  const prioMeta = PRIORITY_META[intervention.priority];

  return (
    <ModalShell title={`Ordre ${intervention.reference}`} onClose={onClose}>
      <div className="space-y-4">
        <div>
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="font-mono text-slate-700">
              {intervention.type === 'preventive' && intervention.preventive_n2?.equipment_group
                ? `Groupe d’équipements : ${
                    intervention.preventive_n2.equipment_group === 'access_control'
                      ? 'Contrôle d’accès'
                      : 'Vidéosurveillance'
                  }`
                : `${intervention.equipment_code} · ${intervention.equipment_name}`}
            </span>
            <span className={prioMeta.textClass}>{prioMeta.label}</span>
          </div>
          <h3 className="mt-1 font-display text-lg font-semibold text-slate-900">
            {intervention.title}
          </h3>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className={`inline-block w-2 h-2 rounded-xs ${stMeta.markClass}`} />
            <span className={`font-medium ${stMeta.textClass}`}>{stMeta.label}</span>
            <span>·</span>
            <span>{INTERVENTION_TYPE_LABELS[intervention.type]}</span>
            <span>·</span>
            <span>Technicien : {intervention.technician_name || 'Non assigné'}</span>
            {(intervention.site_name || intervention.equipment_location) && (
              <>
                <span>·</span>
                <span>Site : {intervention.site_name || intervention.equipment_location}</span>
              </>
            )}
            <span>·</span>
            <span className="font-mono tabular-nums">{formatMinutes(intervention.duration_minutes)}</span>
          </div>
        </div>

        {intervention.description && (
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
            {intervention.description}
          </div>
        )}

        <div>
          <div className="text-xs font-semibold text-slate-700 mb-1">Compte-rendu technicien</div>
          <p className="text-sm text-slate-800 bg-white border border-slate-200 rounded-lg p-3">
            {intervention.report_notes || 'Aucun rapport saisi pour le moment.'}
          </p>
        </div>

        {intervention.parts_used.length > 0 && (
          <div>
            <div className="text-xs font-semibold text-slate-700 mb-1.5">Pièces consommées</div>
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
              {intervention.parts_used.map((pu) => (
                <div key={pu.part_id} className="px-3 py-2 flex items-center justify-between text-xs">
                  <span>
                    <span className="font-mono text-slate-500">{pu.sku}</span> · {pu.part_name}
                  </span>
                  <span className="font-mono font-semibold tabular-nums">×{pu.quantity}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {intervention.proof_photos.length > 0 && (
          <div>
            <div className="text-xs font-semibold text-slate-700 mb-1.5">
              Photos de preuve ({intervention.proof_photos.length})
            </div>
            <div className="grid grid-cols-3 gap-2">
              {intervention.proof_photos.map((url, idx) => (
                <img
                  key={url + idx}
                  src={url}
                  alt={`Preuve ${idx + 1}`}
                  referrerPolicy="no-referrer"
                  className="w-full aspect-square object-cover rounded-lg border border-slate-200"
                />
              ))}
            </div>
          </div>
        )}

        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-3">
            <span>Planifiée : {formatDateFr(intervention.scheduled_date)}</span>
            <span>Début : {formatDateTimeFr(intervention.started_at)}</span>
            <span>Fin : {formatDateTimeFr(intervention.completed_at)}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenPreventiveN1 && (
              <button
                type="button"
                onClick={() => onOpenPreventiveN1(intervention.id)}
                className="px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                Préventif 1er Niveau
              </button>
            )}
            {onOpenPreventiveN2 && (
              <button
                type="button"
                onClick={() => onOpenPreventiveN2(intervention.id)}
                className="px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                PV Préventive N2
              </button>
            )}
            {onOpenCorrectivePv && (
              <button
                type="button"
                onClick={() => onOpenCorrectivePv(intervention.id)}
                className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                PV Corrective N2
              </button>
            )}
          </div>
        </div>
      </div>
    </ModalShell>
  );
}

export function BarcodeLabelModal({
  equipment,
  onClose,
}: {
  equipment: Equipment;
  onClose: () => void;
}) {
  // Deterministic visual barcode bars derived from equipment.barcode digits
  const digits = equipment.barcode.split('');
  return (
    <ModalShell title={`Étiquette code-barres · ${equipment.code}`} onClose={onClose}>
      <div className="border border-slate-300 rounded-xl p-6 bg-white text-center space-y-3">
        <div className="flex items-center justify-center gap-2 text-xs text-slate-500">
          <QrCode className="w-4 h-4 text-slate-700" />
          <span>Identification terminal mobile Maintenance OCP GANTOUR</span>
        </div>
        <div className="font-display text-base font-bold text-slate-900">{equipment.name}</div>
        <div className="text-xs text-slate-500">{equipment.location}</div>

        <div className="py-4 px-6 bg-slate-50 border border-slate-200 rounded-lg inline-flex flex-col items-center">
          <div className="flex items-stretch h-14 gap-[2px]" aria-hidden="true">
            {digits.map((d, idx) => {
              const w = ((Number(d) || 3) % 3) + 1;
              return (
                <div key={idx} className="flex gap-[2px]">
                  <div className="bg-slate-900" style={{ width: `${w * 2}px` }} />
                  <div className="bg-transparent" style={{ width: '2px' }} />
                </div>
              );
            })}
          </div>
          <div className="mt-2 font-mono text-sm tracking-[0.25em] font-semibold text-slate-900">
            {equipment.barcode}
          </div>
        </div>

        <p className="text-xs text-slate-500">
          Scannez ce code depuis l’onglet Scanner du Terminal Mobile Technicien.
        </p>
      </div>
    </ModalShell>
  );
}

export function EditUserModal({
  targetUser,
  currentUser,
  onClose,
  onSaved,
  onCurrentUserUpdated,
}: {
  targetUser: User;
  currentUser: User;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onCurrentUserUpdated?: (updated: User) => void;
}) {
  const [name, setName] = useState(targetUser.name);
  const [email, setEmail] = useState(targetUser.email);
  const [role, setRole] = useState<UserRole>(targetUser.role);
  const [specialty, setSpecialty] = useState(targetUser.specialty);
  const [password, setPassword] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const isSelf = targetUser.id === currentUser.id;
  const canAssignAdmin = currentUser.role === 'admin';
  const canDelete = !isSelf && (targetUser.role !== 'admin' || currentUser.role === 'admin');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (password && password.length < 8) {
      setError('Le nouveau mot de passe doit contenir au moins 8 caractères.');
      return;
    }

    setSaving(true);
    try {
      const payload: {
        name: string;
        email: string;
        role: UserRole;
        specialty: string;
        password?: string;
      } = {
        name: name.trim(),
        email: email.trim(),
        role,
        specialty: specialty.trim() || 'Maintenance générale',
      };
      if (password) {
        payload.password = password;
      }

      const res = await api.updateUser(targetUser.id, payload);
      if (res.user.id === currentUser.id) {
        onCurrentUserUpdated?.(res.user);
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la mise à jour');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    setError('');
    setDeleting(true);
    try {
      await api.deleteUser(targetUser.id);
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la suppression');
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <ModalShell title={`Modifier le compte · ${targetUser.name}`} onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Nom complet</label>
          <input
            type="text"
            required
            minLength={2}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Adresse e-mail</label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Rôle</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="technician">Technicien</option>
              <option value="manager">Responsable</option>
              {(canAssignAdmin || targetUser.role === 'admin') && (
                <option value="admin" disabled={!canAssignAdmin}>
                  Administrateur
                </option>
              )}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Spécialité</label>
            <input
              type="text"
              value={specialty}
              onChange={(e) => setSpecialty(e.target.value)}
              placeholder="Maintenance générale"
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">
            Nouveau mot de passe (optionnel, 8 car. min.)
          </label>
          <input
            type="password"
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Laisser vide pour conserver l’actuel"
            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
          />
        </div>

        {error && (
          <div className="p-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">{error}</div>
        )}

        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            {canDelete && !confirmDelete && (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="px-3 py-2 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Supprimer
              </button>
            )}
            {canDelete && confirmDelete && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleDelete()}
                  className="px-3 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-50 cursor-pointer"
                >
                  {deleting ? 'Suppression...' : 'Confirmer'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-2.5 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                >
                  Non
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Enregistrement...' : 'Enregistrer'}
            </button>
          </div>
        </div>
      </form>
    </ModalShell>
  );
}

