import { QrCode, X } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import {
  INTERVENTION_STATUS_META,
  INTERVENTION_TYPE_LABELS,
  PRIORITY_META,
  formatDateFr,
  formatMinutes,
} from '../lib/format.ts';
import type { Equipment, Intervention, User } from '../types/gmao.ts';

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
  const [equipmentId, setEquipmentId] = useState<number>(equipments[0]?.id ?? 0);
  const [technicianId, setTechnicianId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<'corrective' | 'preventive' | 'inspection'>('corrective');
  const [priority, setPriority] = useState<'urgent' | 'high' | 'normal' | 'low'>('normal');
  const [scheduledDate, setScheduledDate] = useState(new Date().toISOString().slice(0, 10));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const technicians = users.filter((u) => u.role === 'technician');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await api.createIntervention({
        equipment_id: equipmentId,
        technician_id: technicianId ? Number(technicianId) : null,
        title,
        description,
        type,
        priority,
        scheduled_date: scheduledDate,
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
          <label className="block text-xs font-medium text-slate-700 mb-1">Équipement concerné</label>
          <select
            required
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

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as 'corrective' | 'preventive' | 'inspection')}
              className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="corrective">Corrective</option>
              <option value="preventive">Préventive</option>
              <option value="inspection">Inspection</option>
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
              {technicians.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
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
            disabled={saving || !equipmentId}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Création...' : 'Créer l’ordre'}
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
  const [category, setCategory] = useState('Usinage');
  const [location, setLocation] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [model, setModel] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [criticality, setCriticality] = useState<'high' | 'medium' | 'low'>('medium');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const categorySuggestions = Array.from(
    new Set([
      'Usinage',
      'Pneumatique',
      'CVC / Froid',
      'Robotique',
      'Électrique',
      'Hydraulique',
      'Convoyage',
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
            <label className="block text-xs font-medium text-slate-700 mb-1">Code interne</label>
            <input
              type="text"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="EQ-PRE-07"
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
          <label className="block text-xs font-medium text-slate-700 mb-1">Désignation</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Presse hydraulique 200T"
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
          <label className="block text-xs font-medium text-slate-700 mb-1">Localisation atelier</label>
          <input
            type="text"
            required
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Atelier B · Travée 4"
            className="w-full h-10 px-3 text-sm bg-white border border-slate-300 rounded-lg"
          />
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
  const [unitCost, setUnitCost] = useState(25);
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
        unit_cost: unitCost,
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

        <div className="grid grid-cols-3 gap-3">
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
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Coût unit. (€)</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={unitCost}
              onChange={(e) => setUnitCost(Number(e.target.value))}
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
}: {
  intervention: Intervention;
  onClose: () => void;
}) {
  const stMeta = INTERVENTION_STATUS_META[intervention.status];
  const prioMeta = PRIORITY_META[intervention.priority];

  return (
    <ModalShell title={`Ordre ${intervention.reference}`} onClose={onClose}>
      <div className="space-y-4">
        <div>
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="font-mono text-slate-700">
              {intervention.equipment_code} · {intervention.equipment_name}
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

        <div className="pt-2 border-t border-slate-100 flex justify-between text-xs text-slate-500">
          <span>Planifiée : {formatDateFr(intervention.scheduled_date)}</span>
          <span>Clôturée : {formatDateFr(intervention.completed_at)}</span>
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
          <span>Identification terminal mobile OptiMaint</span>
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
