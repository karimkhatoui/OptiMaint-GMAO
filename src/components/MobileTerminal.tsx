import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardList,
  LogOut,
  Monitor,
  Package,
  Play,
  Plus,
  QrCode,
  Search,
  User as UserIcon,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import {
  EQUIPMENT_STATUS_META,
  INTERVENTION_STATUS_META,
  INTERVENTION_TYPE_LABELS,
  PRIORITY_META,
  ROLE_LABELS,
  formatDateFr,
  formatMinutes,
} from '../lib/format.ts';
import type { Equipment, Intervention, SparePart, User } from '../types/gmao.ts';
import { EquipmentThumb } from './EquipmentThumb.tsx';

interface MobileTerminalProps {
  user: User;
  interventions: Intervention[];
  equipments: Equipment[];
  parts: SparePart[];
  onRefresh: () => Promise<void>;
  onSwitchToDesktop?: () => void;
  onLogout: () => void;
}

type MobileTab = 'tasks' | 'scanner' | 'stock' | 'profile';

async function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Lecture du fichier impossible'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Image invalide'));
      img.onload = () => {
        const maxDim = 1280;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas indisponible'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function MobileTerminal({
  user,
  interventions,
  equipments,
  parts,
  onRefresh,
  onSwitchToDesktop,
  onLogout,
}: MobileTerminalProps) {
  const [activeTab, setActiveTab] = useState<MobileTab>('tasks');
  const [taskFilter, setTaskFilter] = useState<'active' | 'completed'>('active');
  const [selectedTask, setSelectedTask] = useState<Intervention | null>(null);

  // Report drawer state
  const [reportNotes, setReportNotes] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [proofPhotos, setProofPhotos] = useState<string[]>([]);
  const [selectedPartId, setSelectedPartId] = useState<number | ''>('');
  const [selectedPartQty, setSelectedPartQty] = useState(1);
  const [savingReport, setSavingReport] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Barcode scanner state
  const [barcodeInput, setBarcodeInput] = useState('');
  const [scannedResult, setScannedResult] = useState<{
    equipment: Equipment;
    interventions: Intervention[];
  } | null>(null);
  const [scanError, setScanError] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStatus, setCameraStatus] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Anomaly reporting from scanned equipment
  const [anomalyTitle, setAnomalyTitle] = useState('');
  const [anomalyPriority, setAnomalyPriority] = useState<'urgent' | 'high' | 'normal'>('high');
  const [creatingAnomaly, setCreatingAnomaly] = useState(false);

  // Stock search
  const [stockSearch, setStockSearch] = useState('');

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  function openReportEditor(item: Intervention) {
    setSelectedTask(item);
    setReportNotes(item.report_notes || '');
    setDurationMinutes(item.duration_minutes > 0 ? item.duration_minutes : 45);
    setProofPhotos(item.proof_photos || []);
    setSelectedPartId('');
    setSelectedPartQty(1);
    setFeedbackMsg(null);
  }

  async function handleStartIntervention(item: Intervention) {
    try {
      await api.updateIntervention(item.id, {
        status: 'in_progress',
        technician_id: item.technician_id ?? user.id,
      });
      await onRefresh();
    } catch (err) {
      setFeedbackMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Impossible de démarrer l’intervention',
      });
    }
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPhoto(true);
    setFeedbackMsg(null);
    try {
      const compressed = await compressImageToDataUrl(file);
      const { url } = await api.uploadProofPhoto(compressed);
      setProofPhotos((prev) => [...prev, url]);
    } catch (err) {
      setFeedbackMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Échec de l’envoi de la photo',
      });
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  }

  async function handleConsumePart() {
    if (!selectedTask || !selectedPartId) return;
    setSavingReport(true);
    setFeedbackMsg(null);
    try {
      const res = await api.updateIntervention(selectedTask.id, {
        add_part: { part_id: Number(selectedPartId), quantity: selectedPartQty },
      });
      setSelectedTask(res.intervention);
      setSelectedPartId('');
      setSelectedPartQty(1);
      await onRefresh();
      setFeedbackMsg({ type: 'ok', text: 'Pièce sortie du stock et imputée à l’intervention.' });
    } catch (err) {
      setFeedbackMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Impossible d’imputer cette pièce',
      });
    } finally {
      setSavingReport(false);
    }
  }

  async function handleSaveReport(closeOrder: boolean) {
    if (!selectedTask) return;
    setSavingReport(true);
    setFeedbackMsg(null);
    try {
      await api.updateIntervention(selectedTask.id, {
        status: closeOrder ? 'completed' : 'in_progress',
        technician_id: selectedTask.technician_id ?? user.id,
        report_notes: reportNotes,
        duration_minutes: durationMinutes,
        proof_photos: proofPhotos,
      });
      await onRefresh();
      setSelectedTask(null);
    } catch (err) {
      setFeedbackMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Échec de l’enregistrement',
      });
    } finally {
      setSavingReport(false);
    }
  }

  async function runBarcodeLookup(code: string) {
    const clean = code.trim();
    if (!clean) return;
    setScanError('');
    try {
      const res = await api.lookupBarcode(clean);
      setScannedResult(res);
      setBarcodeInput(clean);
    } catch (err) {
      setScannedResult(null);
      setScanError(err instanceof Error ? err.message : 'Code-barres non reconnu');
    }
  }

  async function startCameraScan() {
    setScanError('');
    setCameraStatus('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanError('Caméra non prise en charge sur ce navigateur. Utilisez la saisie ou les étiquettes test.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const DetectorCtor = (window as unknown as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => {
          detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
        };
      }).BarcodeDetector;

      if (!DetectorCtor) {
        setCameraStatus('Caméra active. Saisissez ou sélectionnez le code-barres ci-dessous.');
        return;
      }

      const detector = new DetectorCtor({ formats: ['ean_13', 'code_128', 'qr_code'] });
      setCameraStatus('Pointez un code-barres EAN-13 ou QR équipement...');

      const scanLoop = async () => {
        if (!streamRef.current || !videoRef.current) return;
        try {
          const codes = await detector.detect(videoRef.current);
          if (codes.length > 0 && codes[0].rawValue) {
            stopCameraScan();
            await runBarcodeLookup(codes[0].rawValue);
            return;
          }
        } catch {
          // continue loop
        }
        if (streamRef.current) {
          requestAnimationFrame(() => {
            void scanLoop();
          });
        }
      };
      void scanLoop();
    } catch {
      setScanError('Accès caméra refusé ou indisponible. Saisissez le code manuellement ci-dessous.');
      setCameraActive(false);
    }
  }

  function stopCameraScan() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
    setCameraStatus('');
  }

  async function handleReportAnomaly(e: React.FormEvent) {
    e.preventDefault();
    if (!scannedResult || !anomalyTitle.trim()) return;
    setCreatingAnomaly(true);
    try {
      await api.createIntervention({
        equipment_id: scannedResult.equipment.id,
        technician_id: user.id,
        title: anomalyTitle.trim(),
        description: `Signalement terrain via scan code-barres ${scannedResult.equipment.barcode}`,
        type: 'corrective',
        priority: anomalyPriority,
        scheduled_date: new Date().toISOString().slice(0, 10),
      });
      setAnomalyTitle('');
      await onRefresh();
      await runBarcodeLookup(scannedResult.equipment.barcode);
    } finally {
      setCreatingAnomaly(false);
    }
  }

  const assignedTasks = interventions.filter((i) => {
    const isMine = user.role !== 'technician' || i.technician_id === user.id || i.technician_id === null;
    if (!isMine) return false;
    if (taskFilter === 'active') return i.status === 'planned' || i.status === 'in_progress';
    return i.status === 'completed';
  });

  const filteredParts = parts.filter(
    (p) =>
      p.name.toLowerCase().includes(stockSearch.toLowerCase()) ||
      p.sku.toLowerCase().includes(stockSearch.toLowerCase()) ||
      p.location_bin.toLowerCase().includes(stockSearch.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-24 lg:pb-10">
      {/* Compact Sticky Top Bar (52px, <= 15% cap combined with bottom bar on mobile) */}
      <header className="sticky top-0 z-30 h-[52px] bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-blue-700 flex items-center justify-center shrink-0">
            <Wrench className="w-4 h-4 text-white" strokeWidth={1.75} />
          </div>
          <span className="font-display text-base font-bold text-slate-900 truncate">
            OptiMaint Terrain
          </span>
        </div>

        {/* Desktop horizontal tab switcher */}
        <nav className="hidden lg:flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {[
            { id: 'tasks' as const, label: 'Mes interventions' },
            { id: 'scanner' as const, label: 'Scan code-barres' },
            { id: 'stock' as const, label: 'Magasin pièces' },
            { id: 'profile' as const, label: 'Profil technicien' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          {onSwitchToDesktop && (
            <button
              type="button"
              onClick={onSwitchToDesktop}
              className="min-h-[40px] px-3 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Monitor className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Station Bureau</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('scanner')}
            aria-label="Ouvrir le scanner"
            className="lg:hidden min-h-[40px] min-w-[40px] rounded-lg bg-blue-700 text-white flex items-center justify-center cursor-pointer"
          >
            <QrCode className="w-4 h-4" />
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 lg:px-8 pt-5">
        {/* TAB 1: INTERVENTIONS */}
        {activeTab === 'tasks' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className={selectedTask ? 'lg:col-span-7 space-y-4' : 'lg:col-span-12 space-y-4'}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="font-display text-xl font-semibold text-slate-900">
                    Interventions assignées
                  </h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {user.name} · {user.specialty}
                  </p>
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setTaskFilter('active')}
                    className={`min-h-[38px] px-3.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      taskFilter === 'active'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    À traiter ({interventions.filter((i) => i.status === 'planned' || i.status === 'in_progress').length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTaskFilter('completed')}
                    className={`min-h-[38px] px-3.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      taskFilter === 'completed'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Clôturées
                  </button>
                </div>
              </div>

              {assignedTasks.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
                  <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                  <p className="mt-3 text-sm font-medium text-slate-900">
                    Aucune intervention dans cette file
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Scannez un équipement pour déclarer une anomalie ou consultez les ordres clôturés.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {assignedTasks.map((item) => {
                    const stMeta = INTERVENTION_STATUS_META[item.status];
                    const prioMeta = PRIORITY_META[item.priority];
                    const isSelected = selectedTask?.id === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`bg-white border rounded-2xl p-4 flex flex-col justify-between transition-colors ${
                          isSelected ? 'border-blue-700 ring-1 ring-blue-700' : 'border-slate-200'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                            <span className="font-mono text-slate-700">{item.reference}</span>
                            <span className={prioMeta.textClass}>{prioMeta.label}</span>
                          </div>

                          <h2 className="mt-2 font-display text-base font-semibold text-slate-900 leading-snug">
                            {item.title}
                          </h2>

                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                            <span className="font-mono text-slate-800">{item.equipment_code}</span>
                            <span aria-hidden="true">·</span>
                            <span>{item.equipment_name}</span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500">{item.equipment_location}</p>

                          <div className="mt-3 flex items-center gap-2 text-xs">
                            <span className={`inline-block w-2 h-2 rounded-xs ${stMeta.markClass}`} />
                            <span className={`font-medium ${stMeta.textClass}`}>{stMeta.label}</span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="text-slate-500">{INTERVENTION_TYPE_LABELS[item.type]}</span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="font-mono tabular-nums text-slate-600">
                              {formatDateFr(item.scheduled_date)}
                            </span>
                          </div>
                        </div>

                        {/* Tactile 48px actions in thumb reach */}
                        <div className="mt-4 pt-3 border-t border-slate-100 flex items-center gap-2.5">
                          {item.status === 'planned' && (
                            <button
                              type="button"
                              onClick={() => void handleStartIntervention(item)}
                              className="flex-1 min-h-[46px] px-4 rounded-xl bg-slate-900 text-white text-sm font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer"
                            >
                              <Play className="w-4 h-4" />
                              Démarrer
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openReportEditor(item)}
                            className={`flex-1 min-h-[46px] px-4 rounded-xl text-sm font-medium flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer ${
                              item.status === 'completed'
                                ? 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                                : 'bg-blue-700 text-white hover:bg-blue-800'
                            }`}
                          >
                            <ClipboardList className="w-4 h-4" />
                            {item.status === 'completed' ? 'Voir rapport' : 'Rapport & preuves'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Report Sheet (Bottom sheet on mobile, right column panel on lg) */}
            {selectedTask && (
              <div className="fixed inset-0 z-50 lg:static lg:inset-auto lg:z-auto lg:col-span-5 flex items-end lg:block bg-black/50 lg:bg-transparent backdrop-blur-xs lg:backdrop-blur-none">
                <div className="w-full max-h-[90vh] lg:max-h-none overflow-y-auto bg-white rounded-t-3xl lg:rounded-2xl border border-slate-200 p-5 pb-28 lg:pb-5 shadow-xl lg:shadow-none">
                  <div className="w-10 h-1.5 bg-slate-300 rounded-full mx-auto mb-3 lg:hidden" />

                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-mono text-slate-500">
                        {selectedTask.reference} · {selectedTask.equipment_code}
                      </div>
                      <h3 className="mt-1 font-display text-lg font-semibold text-slate-900">
                        {selectedTask.title}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedTask(null)}
                      aria-label="Fermer le rapport"
                      className="min-h-[44px] min-w-[44px] rounded-xl bg-slate-100 flex items-center justify-center text-slate-600 cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  {selectedTask.description && (
                    <p className="mt-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-3">
                      {selectedTask.description}
                    </p>
                  )}

                  {/* Duration */}
                  <div className="mt-4">
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Temps d’intervention (minutes)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        value={durationMinutes}
                        onChange={(e) => setDurationMinutes(Math.max(0, Number(e.target.value)))}
                        disabled={selectedTask.status === 'completed'}
                        className="w-28 h-11 px-3 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-xl"
                      />
                      {selectedTask.status !== 'completed' &&
                        [15, 30, 60].map((inc) => (
                          <button
                            key={inc}
                            type="button"
                            onClick={() => setDurationMinutes((d) => d + inc)}
                            className="min-h-[44px] px-3 text-xs font-mono font-medium bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
                          >
                            +{inc}m
                          </button>
                        ))}
                    </div>
                  </div>

                  {/* Report Notes */}
                  <div className="mt-4">
                    <label htmlFor="report-notes" className="block text-xs font-medium text-slate-700 mb-1.5">
                      Compte-rendu d’intervention
                    </label>
                    <textarea
                      id="report-notes"
                      rows={4}
                      value={reportNotes}
                      onChange={(e) => setReportNotes(e.target.value)}
                      disabled={selectedTask.status === 'completed'}
                      placeholder="Diagnostic effectué, réglages, essais de remise en service..."
                      className="w-full p-3 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-700"
                    />
                  </div>

                  {/* Spare parts consumption */}
                  <div className="mt-4 pt-4 border-t border-slate-200">
                    <div className="text-xs font-medium text-slate-700 mb-2">
                      Pièces détachées consommées
                    </div>
                    {selectedTask.parts_used.length > 0 && (
                      <ul className="mb-3 space-y-1.5">
                        {selectedTask.parts_used.map((pu) => (
                          <li
                            key={pu.part_id}
                            className="flex items-center justify-between text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2"
                          >
                            <span>
                              <span className="font-mono text-slate-500">{pu.sku}</span> · {pu.part_name}
                            </span>
                            <span className="font-mono font-semibold tabular-nums">×{pu.quantity}</span>
                          </li>
                        ))}
                      </ul>
                    )}

                    {selectedTask.status !== 'completed' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={selectedPartId}
                          onChange={(e) => setSelectedPartId(e.target.value ? Number(e.target.value) : '')}
                          className="flex-1 min-w-[160px] h-11 px-3 text-xs bg-white border border-slate-300 rounded-xl"
                        >
                          <option value="">Sélectionner une pièce...</option>
                          {parts
                            .filter((p) => p.quantity > 0)
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.sku} · {p.name} ({p.quantity} dispo)
                              </option>
                            ))}
                        </select>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={selectedPartQty}
                          onChange={(e) => setSelectedPartQty(Math.max(1, Number(e.target.value)))}
                          className="w-16 h-11 px-2 text-center text-sm font-mono tabular-nums border border-slate-300 rounded-xl"
                        />
                        <button
                          type="button"
                          disabled={!selectedPartId || savingReport}
                          onClick={() => void handleConsumePart()}
                          className="min-h-[44px] px-3.5 rounded-xl bg-slate-900 text-white text-xs font-medium disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="w-4 h-4" />
                          Imputer
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Proof Photos */}
                  <div className="mt-4 pt-4 border-t border-slate-200">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-medium text-slate-700">
                        Photos de preuve ({proofPhotos.length})
                      </span>
                      {selectedTask.status !== 'completed' && (
                        <label className="min-h-[44px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-800 inline-flex items-center gap-2 cursor-pointer">
                          <Camera className="w-4 h-4 text-blue-700" />
                          <span>{uploadingPhoto ? 'Envoi...' : 'Prendre / ajouter photo'}</span>
                          <input
                            type="file"
                            accept="image/*"
                            capture="environment"
                            onChange={(e) => void handlePhotoUpload(e)}
                            disabled={uploadingPhoto}
                            className="hidden"
                          />
                        </label>
                      )}
                    </div>

                    {proofPhotos.length > 0 ? (
                      <div className="grid grid-cols-3 gap-2">
                        {proofPhotos.map((url, idx) => (
                          <div key={url + idx} className="relative rounded-xl overflow-hidden border border-slate-200 aspect-square bg-slate-100">
                            <img
                              src={url}
                              alt={`Preuve intervention ${idx + 1}`}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                            {selectedTask.status !== 'completed' && (
                              <button
                                type="button"
                                onClick={() => setProofPhotos((prev) => prev.filter((_, i) => i !== idx))}
                                aria-label="Supprimer photo"
                                className="absolute top-1 right-1 w-7 h-7 rounded-full bg-slate-900/75 text-white flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">Aucune photo jointe pour le moment.</p>
                    )}
                  </div>

                  {feedbackMsg && (
                    <div
                      className={`mt-4 p-3 rounded-xl text-xs font-medium border ${
                        feedbackMsg.type === 'ok'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-red-50 text-red-700 border-red-200'
                      }`}
                    >
                      {feedbackMsg.text}
                    </div>
                  )}

                  {selectedTask.status !== 'completed' && (
                    <div className="mt-5 grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={savingReport}
                        onClick={() => void handleSaveReport(false)}
                        className="min-h-[48px] px-4 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-medium active:scale-[0.98] transition-transform cursor-pointer"
                      >
                        Sauvegarder
                      </button>
                      <button
                        type="button"
                        disabled={savingReport}
                        onClick={() => void handleSaveReport(true)}
                        className="min-h-[48px] px-4 rounded-xl bg-blue-700 text-white text-sm font-medium active:scale-[0.98] transition-transform cursor-pointer"
                      >
                        Clôturer l’OT
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: BARCODE SCANNER */}
        {activeTab === 'scanner' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div>
                <h1 className="font-display text-xl font-semibold text-slate-900">
                  Scan équipement (code-barres)
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  Identifiez immédiatement une machine par caméra EAN-13/QR ou saisie directe.
                </p>
              </div>

              {cameraActive ? (
                <div className="space-y-3">
                  <div className="relative rounded-2xl overflow-hidden bg-slate-900 aspect-4/3 border border-slate-200">
                    <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                    <div className="absolute inset-8 border-2 border-blue-400/80 rounded-xl pointer-events-none" />
                  </div>
                  {cameraStatus && <p className="text-xs text-slate-600">{cameraStatus}</p>}
                  <button
                    type="button"
                    onClick={stopCameraScan}
                    className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-medium cursor-pointer"
                  >
                    Arrêter la caméra
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void startCameraScan()}
                  className="w-full min-h-[52px] rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-sm font-medium flex items-center justify-center gap-2.5 active:scale-[0.98] transition-transform cursor-pointer"
                >
                  <Camera className="w-5 h-5" />
                  Activer le lecteur caméra
                </button>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runBarcodeLookup(barcodeInput);
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  placeholder="Code-barres ou code (ex. 3760012450018)"
                  className="flex-1 h-12 px-3.5 text-sm font-mono bg-white border border-slate-300 rounded-xl"
                />
                <button
                  type="submit"
                  className="min-h-[48px] px-4 rounded-xl bg-slate-900 text-white text-sm font-medium cursor-pointer"
                >
                  Lire
                </button>
              </form>

              <div>
                <p className="text-xs font-medium text-slate-600 mb-2">
                  Étiquettes atelier (accès rapide)
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {equipments.slice(0, 4).map((eq) => (
                    <button
                      key={eq.id}
                      type="button"
                      onClick={() => void runBarcodeLookup(eq.barcode)}
                      className="min-h-[44px] px-3 py-2 text-left bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-xl cursor-pointer"
                    >
                      <div className="font-mono text-xs font-semibold text-slate-900">{eq.code}</div>
                      <div className="font-mono text-[11px] text-slate-500 truncate">{eq.barcode}</div>
                    </button>
                  ))}
                </div>
              </div>

              {scanError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                  {scanError}
                </div>
              )}
            </div>

            <div className="lg:col-span-7">
              {scannedResult ? (
                <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
                  <div className="grid grid-cols-1 sm:grid-cols-12">
                    <div className="sm:col-span-5">
                      <EquipmentThumb
                        src={scannedResult.equipment.image_url}
                        alt={scannedResult.equipment.name}
                        code={scannedResult.equipment.code}
                        className="w-full h-52 sm:h-full"
                      />
                    </div>
                    <div className="sm:col-span-7 p-5 space-y-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-semibold text-slate-700">
                          {scannedResult.equipment.code} · {scannedResult.equipment.barcode}
                        </span>
                        <span className={EQUIPMENT_STATUS_META[scannedResult.equipment.status].textClass}>
                          {EQUIPMENT_STATUS_META[scannedResult.equipment.status].label}
                        </span>
                      </div>

                      <h2 className="font-display text-lg font-semibold text-slate-900">
                        {scannedResult.equipment.name}
                      </h2>

                      <dl className="grid grid-cols-2 gap-y-2 text-xs">
                        <div>
                          <dt className="text-slate-500">Emplacement</dt>
                          <dd className="font-medium text-slate-900">{scannedResult.equipment.location}</dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Constructeur / Modèle</dt>
                          <dd className="font-medium text-slate-900">
                            {scannedResult.equipment.manufacturer} {scannedResult.equipment.model}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">N° de série</dt>
                          <dd className="font-mono text-slate-800">{scannedResult.equipment.serial_number}</dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Dernière maintenance</dt>
                          <dd className="font-mono text-slate-800">
                            {formatDateFr(scannedResult.equipment.last_maintenance_at)}
                          </dd>
                        </div>
                      </dl>

                      <form onSubmit={(e) => void handleReportAnomaly(e)} className="pt-3 border-t border-slate-100 space-y-2.5">
                        <div className="text-xs font-medium text-slate-800">Déclarer une anomalie sur cet équipement</div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            required
                            value={anomalyTitle}
                            onChange={(e) => setAnomalyTitle(e.target.value)}
                            placeholder="Symptôme constaté..."
                            className="flex-1 h-11 px-3 text-xs border border-slate-300 rounded-xl"
                          />
                          <select
                            value={anomalyPriority}
                            onChange={(e) => setAnomalyPriority(e.target.value as 'urgent' | 'high' | 'normal')}
                            className="h-11 px-2.5 text-xs border border-slate-300 rounded-xl bg-white"
                          >
                            <option value="urgent">Urgente</option>
                            <option value="high">Haute</option>
                            <option value="normal">Normale</option>
                          </select>
                        </div>
                        <button
                          type="submit"
                          disabled={creatingAnomaly}
                          className="w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-xs font-medium flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <AlertTriangle className="w-4 h-4" />
                          Créer un ordre d’intervention
                        </button>
                      </form>
                    </div>
                  </div>

                  <div className="border-t border-slate-200 p-5">
                    <h3 className="text-xs font-semibold text-slate-700 mb-3">
                      Historique récent ({scannedResult.interventions.length})
                    </h3>
                    {scannedResult.interventions.length === 0 ? (
                      <p className="text-xs text-slate-500">Aucune intervention enregistrée.</p>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {scannedResult.interventions.map((intv) => (
                          <div key={intv.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <div className="font-medium text-slate-900 truncate">{intv.title}</div>
                              <div className="text-slate-500">
                                <span className="font-mono">{intv.reference}</span> · {formatDateFr(intv.scheduled_date)} ·{' '}
                                {formatMinutes(intv.duration_minutes)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                openReportEditor(intv);
                                setActiveTab('tasks');
                              }}
                              className="min-h-[38px] px-3 rounded-lg bg-slate-100 hover:bg-slate-200 font-medium text-slate-800 shrink-0 cursor-pointer"
                            >
                              Ouvrir
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-slate-500">
                  <QrCode className="w-10 h-10 text-slate-300 mx-auto" />
                  <p className="mt-3 text-sm font-medium text-slate-800">
                    En attente de lecture code-barres
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Scannez une plaque machine ou choisissez une étiquette atelier pour consulter sa fiche technique et ses ordres ouverts.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: STOCK QUICK VIEW */}
        {activeTab === 'stock' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-xl font-semibold text-slate-900">
                  Magasin pièces détachées
                </h1>
                <p className="text-xs text-slate-500">Consultation rapide des emplacements et disponibilités</p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                <input
                  type="text"
                  value={stockSearch}
                  onChange={(e) => setStockSearch(e.target.value)}
                  placeholder="SKU, désignation, allée..."
                  className="w-full h-11 pl-10 pr-3.5 text-sm bg-white border border-slate-300 rounded-xl"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredParts.map((part) => {
                const isLow = part.quantity <= part.min_threshold;
                return (
                  <div key={part.id} className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="font-mono text-xs text-slate-500">{part.sku}</div>
                      <div className="mt-1 text-sm font-semibold text-slate-900 truncate">{part.name}</div>
                      <div className="mt-1 text-xs text-slate-500">{part.location_bin}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`font-mono text-lg font-bold tabular-nums ${
                          isLow ? 'text-red-700' : 'text-slate-900'
                        }`}
                      >
                        {part.quantity}
                      </div>
                      <div className={`text-[11px] font-medium ${isLow ? 'text-red-700' : 'text-slate-500'}`}>
                        {isLow ? `Seuil ${part.min_threshold} · Critique` : `Seuil ${part.min_threshold}`}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 4: PROFILE */}
        {activeTab === 'profile' && (
          <div className="max-w-xl mx-auto bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-2xl bg-slate-900 text-white flex items-center justify-center font-display text-lg font-bold">
                {user.name
                  .split(' ')
                  .map((w) => w[0])
                  .join('')
                  .slice(0, 2)}
              </div>
              <div>
                <h1 className="font-display text-lg font-semibold text-slate-900">{user.name}</h1>
                <p className="text-xs text-slate-500">
                  {ROLE_LABELS[user.role]} · {user.specialty}
                </p>
                <p className="font-mono text-xs text-slate-500 mt-0.5">{user.email}</p>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-2.5">
              {onSwitchToDesktop && (
                <button
                  type="button"
                  onClick={onSwitchToDesktop}
                  className="w-full min-h-[48px] px-4 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Monitor className="w-4 h-4" />
                  Ouvrir l’interface Station Bureau
                </button>
              )}
              <button
                type="button"
                onClick={onLogout}
                className="w-full min-h-[48px] px-4 rounded-xl bg-slate-900 text-white text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Déconnexion
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation Bar (64px height, thumb-zone reach) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe">
        <div className="grid grid-cols-4 h-16 items-center">
          {[
            { id: 'tasks' as const, label: 'Interventions', icon: ClipboardList },
            { id: 'scanner' as const, label: 'Scanner', icon: QrCode },
            { id: 'stock' as const, label: 'Stock', icon: Package },
            { id: 'profile' as const, label: 'Profil', icon: UserIcon },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`h-full flex flex-col items-center justify-center gap-1 cursor-pointer ${
                  active ? 'text-blue-700' : 'text-slate-500'
                }`}
              >
                <Icon className="w-[22px] h-[22px]" strokeWidth={active ? 2.25 : 1.75} />
                <span className="text-[11px] font-medium tracking-tight leading-none">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
