import {
  AlertTriangle,
  BarChart3,
  CalendarClock,
  ClipboardList,
  Download,
  LayoutDashboard,
  LogOut,
  Package,
  Plus,
  QrCode,
  Search,
  Smartphone,
  Trash2,
  Users,
  Wrench,
} from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api.ts';
import {
  CRITICALITY_LABELS,
  EQUIPMENT_STATUS_META,
  INTERVENTION_STATUS_META,
  INTERVENTION_TYPE_LABELS,
  PRIORITY_META,
  ROLE_LABELS,
  formatCurrency,
  formatDateFr,
  formatMinutes,
} from '../lib/format.ts';
import type {
  Equipment,
  EquipmentStatus,
  GmaoStats,
  Intervention,
  MaintenancePlan,
  SparePart,
  User,
} from '../types/gmao.ts';
import {
  BarcodeLabelModal,
  InterventionDetailModal,
  NewEquipmentModal,
  NewInterventionModal,
  NewPlanModal,
  NewStockModal,
} from './DesktopModals.tsx';
import { EquipmentThumb } from './EquipmentThumb.tsx';

type SectionId =
  | 'dashboard'
  | 'equipments'
  | 'interventions'
  | 'stock'
  | 'planning'
  | 'reports'
  | 'team';

const SECTION_LABELS: Record<SectionId, string> = {
  dashboard: 'Tableau de bord',
  equipments: 'Parc d’équipements',
  interventions: 'Interventions',
  stock: 'Stocks & Pièces',
  planning: 'Planning préventif',
  reports: 'Rapports & Statistiques',
  team: 'Équipe & Accès',
};

interface DesktopWorkspaceProps {
  user: User;
  users: User[];
  equipments: Equipment[];
  interventions: Intervention[];
  parts: SparePart[];
  plans: MaintenancePlan[];
  stats: GmaoStats | null;
  onRefresh: () => Promise<void>;
  onSwitchToMobile: () => void;
  onLogout: () => void;
}

export function DesktopWorkspace({
  user,
  users,
  equipments,
  interventions,
  parts,
  plans,
  stats,
  onRefresh,
  onSwitchToMobile,
  onLogout,
}: DesktopWorkspaceProps) {
  const [section, setSection] = useState<SectionId>('dashboard');

  // Filters
  const [eqSearch, setEqSearch] = useState('');
  const [eqStatusFilter, setEqStatusFilter] = useState<string>('all');
  const [intStatusFilter, setIntStatusFilter] = useState<string>('all');
  const [lowStockOnly, setLowStockOnly] = useState(false);

  // Modals
  const [showNewInt, setShowNewInt] = useState(false);
  const [showNewEq, setShowNewEq] = useState(false);
  const [showNewStock, setShowNewStock] = useState(false);
  const [showNewPlan, setShowNewPlan] = useState(false);
  const [selectedInt, setSelectedInt] = useState<Intervention | null>(null);
  const [barcodeEq, setBarcodeEq] = useState<Equipment | null>(null);

  // Team creation form
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPass, setNewUserPass] = useState('');
  const [newUserRole, setNewUserRole] = useState<'technician' | 'manager'>('technician');
  const [newUserSpec, setNewUserSpec] = useState('');
  const [teamMsg, setTeamMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const isManager = user.role === 'admin' || user.role === 'manager';
  const technicians = users.filter((u) => u.role === 'technician');

  const filteredEquipments = equipments.filter((eq) => {
    const matchesStatus = eqStatusFilter === 'all' || eq.status === eqStatusFilter;
    const q = eqSearch.trim().toLowerCase();
    const matchesQ =
      !q ||
      eq.name.toLowerCase().includes(q) ||
      eq.code.toLowerCase().includes(q) ||
      eq.barcode.toLowerCase().includes(q) ||
      eq.location.toLowerCase().includes(q);
    return matchesStatus && matchesQ;
  });

  const filteredInterventions = interventions.filter((i) => {
    if (intStatusFilter === 'all') return true;
    return i.status === intStatusFilter;
  });

  const filteredParts = parts.filter((p) => (lowStockOnly ? p.quantity <= p.min_threshold : true));

  async function handleEqStatusChange(id: number, status: EquipmentStatus) {
    await api.updateEquipment(id, { status });
    await onRefresh();
  }

  async function handleDeleteEquipment(id: number) {
    await api.deleteEquipment(id);
    await onRefresh();
  }

  async function handleAssignTech(interventionId: number, techIdStr: string) {
    await api.updateIntervention(interventionId, {
      technician_id: techIdStr ? Number(techIdStr) : null,
    });
    await onRefresh();
  }

  async function handleIntStatusChange(interventionId: number, status: string) {
    await api.updateIntervention(interventionId, { status });
    await onRefresh();
  }

  async function handleStockDelta(partId: number, delta: number) {
    await api.updateStock(partId, { delta });
    await onRefresh();
  }

  async function handleTriggerPlan(planId: number) {
    await api.triggerPlan(planId);
    await onRefresh();
    setSection('interventions');
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setTeamMsg(null);
    try {
      await api.createUser({
        name: newUserName,
        email: newUserEmail,
        password: newUserPass,
        role: newUserRole,
        specialty: newUserSpec || 'Maintenance générale',
      });
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPass('');
      setNewUserSpec('');
      setTeamMsg({ type: 'ok', text: 'Compte utilisateur créé avec succès.' });
      await onRefresh();
    } catch (err) {
      setTeamMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erreur lors de la création',
      });
    }
  }

  function handleExportCsv() {
    const headers = ['Reference', 'Equipement', 'Titre', 'Type', 'Priorite', 'Statut', 'Date', 'Duree_min', 'Technicien'];
    const rows = interventions.map((i) => [
      i.reference,
      `${i.equipment_code ?? ''} ${i.equipment_name ?? ''}`.trim(),
      i.title.replace(/"/g, '""'),
      INTERVENTION_TYPE_LABELS[i.type],
      PRIORITY_META[i.priority].label,
      INTERVENTION_STATUS_META[i.status].label,
      i.scheduled_date,
      String(i.duration_minutes),
      i.technician_name || 'Non assigne',
    ]);
    const csv = [headers.join(';'), ...rows.map((r) => r.map((c) => `"${c}"`).join(';'))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `optimaint_interventions_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const navItems: Array<{ id: SectionId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard },
    { id: 'equipments', label: 'Équipements', icon: Wrench },
    { id: 'interventions', label: 'Interventions', icon: ClipboardList },
    { id: 'stock', label: 'Stocks & Pièces', icon: Package },
    { id: 'planning', label: 'Planning', icon: CalendarClock },
    { id: 'reports', label: 'Rapports', icon: BarChart3 },
    { id: 'team', label: 'Équipe & Accès', icon: Users },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* 256px Fixed Desktop Sidebar */}
      <aside className="hidden md:flex w-64 shrink-0 bg-white border-r border-slate-200 flex-col justify-between sticky top-0 h-screen">
        <div>
          <div className="h-14 px-5 border-b border-slate-200 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-700 flex items-center justify-center shrink-0">
              <Wrench className="w-4 h-4 text-white" strokeWidth={1.75} />
            </div>
            <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              OptiMaint GMAO
            </span>
          </div>

          <nav className="p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`w-full h-10 px-3 rounded-lg text-sm font-medium flex items-center gap-3 transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-3 border-t border-slate-200 space-y-2">
          <button
            type="button"
            onClick={onSwitchToMobile}
            className="w-full h-10 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-medium flex items-center gap-2.5 whitespace-nowrap cursor-pointer"
          >
            <Smartphone className="w-4 h-4 text-blue-700 shrink-0" />
            <span>Terminal Mobile</span>
          </button>

          <div className="px-2 py-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 truncate">{user.name}</div>
              <div className="text-[11px] text-slate-500 truncate">{ROLE_LABELS[user.role]}</div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="Déconnexion"
              aria-label="Déconnexion"
              className="w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb on left, 1 primary CTA on right */}
        <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8 sticky top-0 z-20">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-400 whitespace-nowrap">OptiMaint</span>
            <span className="text-slate-300">/</span>
            <span className="font-medium text-slate-900 truncate">{SECTION_LABELS[section]}</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onSwitchToMobile}
              className="md:hidden px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              Mobile
            </button>
            <button
              type="button"
              onClick={() => setShowNewInt(true)}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nouvel ordre</span>
            </button>
          </div>
        </header>

        <main className="p-6 max-w-[1440px] w-full mx-auto space-y-6">
          {/* 1. DASHBOARD */}
          {section === 'dashboard' && stats && (
            <>
              {/* 4 KPI Strip */}
              <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500">Disponibilité du parc</div>
                  <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                    {stats.kpis.availabilityRate}%
                  </div>
                  <div className="mt-1 text-xs text-slate-500 tabular-nums">
                    {stats.kpis.operationalEquipments} / {stats.kpis.totalEquipments} équipements nominaux
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500">Interventions ouvertes</div>
                  <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                    {stats.kpis.openInterventions}
                  </div>
                  <div className="mt-1 text-xs text-red-700 font-medium tabular-nums">
                    {stats.kpis.urgentInterventions} urgence(s) en cours
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500">MTTR moyen</div>
                  <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                    {formatMinutes(stats.kpis.mttrMinutes)}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 tabular-nums">
                    Part préventif : {stats.kpis.preventiveShare}%
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs font-medium text-slate-500">Alertes stock critique</div>
                  <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                    {stats.kpis.lowStockCount}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 tabular-nums">
                    Valorisation : {formatCurrency(stats.kpis.totalStockValue)}
                  </div>
                </div>
              </section>

              {/* Middle Split: Monthly Activity + Critical Alerts */}
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      Activité de maintenance mensuelle
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Répartition Préventive, Corrective et Inspections (4 derniers mois)
                    </p>
                  </div>

                  <div className="mt-6 grid grid-cols-4 gap-4 items-end h-44 pt-4 border-b border-slate-100 pb-3">
                    {stats.monthlyActivity.map((m) => {
                      const maxTotal = Math.max(
                        1,
                        ...stats.monthlyActivity.map((x) => x.preventive + x.corrective + x.inspection)
                      );
                      const pH = Math.round((m.preventive / maxTotal) * 120);
                      const cH = Math.round((m.corrective / maxTotal) * 120);
                      const iH = Math.round((m.inspection / maxTotal) * 120);
                      return (
                        <div key={m.month} className="flex flex-col items-center gap-2">
                          <div className="w-full max-w-[56px] flex flex-col justify-end gap-0.5 h-32">
                            {iH > 0 && (
                              <div
                                className="w-full bg-slate-400 rounded-t-xs"
                                style={{ height: `${Math.max(6, iH)}px` }}
                                title={`Inspections : ${m.inspection}`}
                              />
                            )}
                            {cH > 0 && (
                              <div
                                className="w-full bg-amber-600"
                                style={{ height: `${Math.max(6, cH)}px` }}
                                title={`Correctives : ${m.corrective}`}
                              />
                            )}
                            {pH > 0 && (
                              <div
                                className="w-full bg-blue-700 rounded-b-xs"
                                style={{ height: `${Math.max(6, pH)}px` }}
                                title={`Préventives : ${m.preventive}`}
                              />
                            )}
                          </div>
                          <div className="text-xs font-medium text-slate-700">{m.month}</div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-5 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 bg-blue-700 rounded-xs" /> Préventive
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 bg-amber-600 rounded-xs" /> Corrective
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 bg-slate-400 rounded-xs" /> Inspection
                    </span>
                  </div>
                </div>

                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      Alertes prioritaires
                    </h2>
                    <span className="font-mono text-xs text-slate-500 tabular-nums">
                      {stats.criticalAlerts.length} alerte(s)
                    </span>
                  </div>

                  <div className="mt-4 divide-y divide-slate-100 flex-1">
                    {stats.criticalAlerts.length === 0 ? (
                      <p className="py-8 text-xs text-slate-500 text-center">
                        Aucune alerte critique active.
                      </p>
                    ) : (
                      stats.criticalAlerts.slice(0, 6).map((al, idx) => (
                        <div key={`${al.kind}-${al.id}-${idx}`} className="py-3 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                              <AlertTriangle
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  al.kind === 'breakdown' ? 'text-red-600' : 'text-amber-600'
                                }`}
                              />
                              <span className="truncate">{al.title}</span>
                            </div>
                            <div className="mt-0.5 text-xs text-slate-500 truncate">{al.detail}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setSection(
                                al.kind === 'stock'
                                  ? 'stock'
                                  : al.kind === 'overdue_plan'
                                    ? 'planning'
                                    : 'interventions'
                              )
                            }
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md shrink-0 cursor-pointer"
                          >
                            Traiter
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </section>

              {/* Recent Active Interventions Table */}
              <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Ordres d’intervention en cours et planifiés
                  </h2>
                  <button
                    type="button"
                    onClick={() => setSection('interventions')}
                    className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                  >
                    Tout afficher
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                        <th className="py-2.5 px-4">Référence</th>
                        <th className="py-2.5 px-4">Équipement</th>
                        <th className="py-2.5 px-4">Intervention</th>
                        <th className="py-2.5 px-4">Priorité</th>
                        <th className="py-2.5 px-4">Technicien</th>
                        <th className="py-2.5 px-4">Statut</th>
                        <th className="py-2.5 px-4 text-right">Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {interventions
                        .filter((i) => i.status === 'in_progress' || i.status === 'planned')
                        .slice(0, 6)
                        .map((item) => {
                          const st = INTERVENTION_STATUS_META[item.status];
                          const pr = PRIORITY_META[item.priority];
                          return (
                            <tr
                              key={item.id}
                              onClick={() => setSelectedInt(item)}
                              className="hover:bg-slate-50 transition-colors cursor-pointer"
                            >
                              <td className="py-2.5 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                                {item.reference}
                              </td>
                              <td className="py-2.5 px-4 text-xs">
                                <span className="font-mono text-slate-600">{item.equipment_code}</span>
                                <span className="text-slate-400"> · </span>
                                <span className="text-slate-800 font-medium">{item.equipment_name}</span>
                              </td>
                              <td className="py-2.5 px-4 text-xs font-medium text-slate-900 max-w-xs truncate">
                                {item.title}
                              </td>
                              <td className={`py-2.5 px-4 text-xs ${pr.textClass}`}>{pr.label}</td>
                              <td className="py-2.5 px-4 text-xs text-slate-700">
                                {item.technician_name || 'Non assigné'}
                              </td>
                              <td className={`py-2.5 px-4 text-xs font-medium ${st.textClass}`}>{st.label}</td>
                              <td className="py-2.5 px-4 text-xs font-mono tabular-nums text-right text-slate-600">
                                {formatDateFr(item.scheduled_date)}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {/* 2. EQUIPMENTS */}
          {section === 'equipments' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-72">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={eqSearch}
                      onChange={(e) => setEqSearch(e.target.value)}
                      placeholder="Rechercher code, nom, code-barres..."
                      className="w-full h-9 pl-9 pr-3 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                    {[
                      { id: 'all', label: 'Tous' },
                      { id: 'operational', label: 'Opérationnels' },
                      { id: 'maintenance', label: 'Maintenance' },
                      { id: 'breakdown', label: 'En panne' },
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setEqStatusFilter(f.id)}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          eqStatusFilter === f.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {isManager && (
                  <button
                    type="button"
                    onClick={() => setShowNewEq(true)}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Ajouter un équipement
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {filteredEquipments.map((eq) => {
                  const st = EQUIPMENT_STATUS_META[eq.status];
                  return (
                    <div
                      key={eq.id}
                      className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col justify-between"
                    >
                      <div>
                        <EquipmentThumb
                          src={eq.image_url}
                          alt={eq.name}
                          code={eq.code}
                          className="w-full h-44 border-b border-slate-200"
                        />
                        <div className="p-4 space-y-2.5">
                          <div className="flex items-center justify-between text-xs text-slate-500">
                            <span className="font-mono font-semibold text-slate-800">{eq.code}</span>
                            <span className={`font-medium ${st.textClass}`}>{st.label}</span>
                          </div>

                          <h3 className="font-display text-base font-semibold text-slate-900 leading-snug">
                            {eq.name}
                          </h3>

                          <div className="text-xs text-slate-600">
                            {eq.category} · {eq.location}
                          </div>

                          <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
                            <div>
                              <span className="text-slate-400">Constructeur : </span>
                              <span className="text-slate-700">{eq.manufacturer}</span>
                            </div>
                            <div>
                              <span className="text-slate-400">Criticité : </span>
                              <span className="text-slate-700">{CRITICALITY_LABELS[eq.criticality]}</span>
                            </div>
                            <div className="col-span-2 font-mono text-[11px] text-slate-500">
                              EAN : {eq.barcode} · N° {eq.serial_number}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
                        <select
                          aria-label={`Statut ${eq.code}`}
                          value={eq.status}
                          onChange={(e) => void handleEqStatusChange(eq.id, e.target.value as EquipmentStatus)}
                          className="h-8 px-2 text-xs bg-white border border-slate-300 rounded-md"
                        >
                          <option value="operational">Opérationnel</option>
                          <option value="maintenance">En maintenance</option>
                          <option value="breakdown">En panne</option>
                          <option value="retired">Hors service</option>
                        </select>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setBarcodeEq(eq)}
                            title="Voir étiquette code-barres"
                            className="h-8 px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md inline-flex items-center gap-1 cursor-pointer"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            Étiquette
                          </button>
                          {isManager && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteEquipment(eq.id)}
                              title="Supprimer l'équipement"
                              aria-label={`Supprimer ${eq.code}`}
                              className="h-8 w-8 text-slate-500 hover:text-red-700 bg-white border border-slate-300 rounded-md inline-flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 3. INTERVENTIONS */}
          {section === 'interventions' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                  {[
                    { id: 'all', label: 'Toutes' },
                    { id: 'planned', label: 'Planifiées' },
                    { id: 'in_progress', label: 'En cours' },
                    { id: 'completed', label: 'Clôturées' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setIntStatusFilter(f.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        intStatusFilter === f.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setShowNewInt(true)}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Créer une intervention
                </button>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                        <th className="py-3 px-4">Réf.</th>
                        <th className="py-3 px-4">Équipement</th>
                        <th className="py-3 px-4">Intitulé</th>
                        <th className="py-3 px-4">Type</th>
                        <th className="py-3 px-4">Priorité</th>
                        <th className="py-3 px-4">Technicien</th>
                        <th className="py-3 px-4">Statut</th>
                        <th className="py-3 px-4 text-right">Durée</th>
                        <th className="py-3 px-4 text-right">Détails</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {filteredInterventions.map((item) => {
                        const pr = PRIORITY_META[item.priority];
                        return (
                          <tr key={item.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">{item.reference}</td>
                            <td className="py-2.5 px-4">
                              <div className="font-mono text-slate-700">{item.equipment_code}</div>
                              <div className="text-slate-500 truncate max-w-[180px]">{item.equipment_name}</div>
                            </td>
                            <td className="py-2.5 px-4 font-medium text-slate-900 max-w-[240px] truncate">
                              {item.title}
                            </td>
                            <td className="py-2.5 px-4 text-slate-600">{INTERVENTION_TYPE_LABELS[item.type]}</td>
                            <td className={`py-2.5 px-4 ${pr.textClass}`}>{pr.label}</td>
                            <td className="py-2.5 px-4">
                              <select
                                value={item.technician_id ?? ''}
                                onChange={(e) => void handleAssignTech(item.id, e.target.value)}
                                className="h-8 px-2 text-xs bg-white border border-slate-300 rounded-md"
                              >
                                <option value="">Non assigné</option>
                                {technicians.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2.5 px-4">
                              <select
                                value={item.status}
                                onChange={(e) => void handleIntStatusChange(item.id, e.target.value)}
                                className="h-8 px-2 text-xs bg-white border border-slate-300 rounded-md"
                              >
                                <option value="planned">Planifiée</option>
                                <option value="in_progress">En cours</option>
                                <option value="completed">Clôturée</option>
                                <option value="cancelled">Annulée</option>
                              </select>
                            </td>
                            <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-600">
                              {formatMinutes(item.duration_minutes)}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => setSelectedInt(item)}
                                className="px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
                              >
                                Rapport
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {/* 4. STOCK */}
          {section === 'stock' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setLowStockOnly(!lowStockOnly)}
                    className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                      lowStockOnly
                        ? 'bg-red-50 text-red-700 border-red-200'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {lowStockOnly ? 'Alertes critiques uniquement' : 'Afficher uniquement les alertes'}
                  </button>
                  <span className="text-xs text-slate-500 tabular-nums">
                    {parts.filter((p) => p.quantity <= p.min_threshold).length} référence(s) sous seuil minimum
                  </span>
                </div>

                {isManager && (
                  <button
                    type="button"
                    onClick={() => setShowNewStock(true)}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Nouvelle référence
                  </button>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                        <th className="py-3 px-4">SKU</th>
                        <th className="py-3 px-4">Désignation</th>
                        <th className="py-3 px-4">Emplacement</th>
                        <th className="py-3 px-4">Fournisseur</th>
                        <th className="py-3 px-4 text-right">Stock</th>
                        <th className="py-3 px-4 text-right">Seuil</th>
                        <th className="py-3 px-4 text-right">Coût unit.</th>
                        <th className="py-3 px-4 text-right">Ajustement</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {filteredParts.map((part) => {
                        const isLow = part.quantity <= part.min_threshold;
                        return (
                          <tr key={part.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">{part.sku}</td>
                            <td className="py-2.5 px-4">
                              <div className="font-medium text-slate-900">{part.name}</div>
                              <div className="text-[11px] text-slate-500">{part.category}</div>
                            </td>
                            <td className="py-2.5 px-4 text-slate-600">{part.location_bin}</td>
                            <td className="py-2.5 px-4 text-slate-600">{part.supplier}</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                              <span className={isLow ? 'text-red-700' : 'text-slate-900'}>{part.quantity}</span>
                              {isLow && <span className="ml-1.5 text-[11px] font-sans text-red-700">Critique</span>}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                              {part.min_threshold}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                              {formatCurrency(part.unit_cost)}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleStockDelta(part.id, -1)}
                                  className="px-2 py-1 text-xs font-mono border border-slate-300 bg-white hover:bg-slate-100 rounded cursor-pointer"
                                >
                                  -1
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleStockDelta(part.id, 1)}
                                  className="px-2 py-1 text-xs font-mono border border-slate-300 bg-white hover:bg-slate-100 rounded cursor-pointer"
                                >
                                  +1
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleStockDelta(part.id, 5)}
                                  className="px-2 py-1 text-xs font-mono bg-slate-900 text-white hover:bg-slate-800 rounded cursor-pointer"
                                >
                                  +5
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {/* 5. PLANNING */}
          {section === 'planning' && (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Gammes de maintenance préventive
                  </h2>
                  <p className="text-xs text-slate-500">
                    Déclenchez les ordres d’intervention préventifs à échéance
                  </p>
                </div>

                {isManager && (
                  <button
                    type="button"
                    onClick={() => setShowNewPlan(true)}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Nouveau plan
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {plans.map((plan) => {
                  const isDue = plan.next_due_date <= '2026-12-01';
                  return (
                    <div key={plan.id} className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
                      <div>
                        <div className="flex items-center justify-between text-xs text-slate-500">
                          <span className="font-mono font-semibold text-slate-800">
                            {plan.equipment_code} · Tous les {plan.frequency_days} jours
                          </span>
                          <span className={isDue ? 'text-amber-700 font-semibold' : 'text-slate-600'}>
                            Échéance : {formatDateFr(plan.next_due_date)}
                          </span>
                        </div>
                        <h3 className="mt-1.5 font-display text-base font-semibold text-slate-900">
                          {plan.title}
                        </h3>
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
                            onClick={() => void handleTriggerPlan(plan.id)}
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
            </section>
          )}

          {/* 6. REPORTS */}
          {section === 'reports' && stats && (
            <section className="space-y-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Rapports & indicateurs de performance
                  </h2>
                  <p className="text-xs text-slate-500">
                    Synthèse analytique calculée en temps réel depuis la base SQLite
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Exporter CSV
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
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

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="text-xs text-slate-500">Valeur totale du magasin</div>
                  <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                    {formatCurrency(stats.kpis.totalStockValue)}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {parts.length} références suivies en stock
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
            </section>
          )}

          {/* 7. TEAM & ACCESS */}
          {section === 'team' && (
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200">
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Comptes utilisateurs & techniciens ({users.length})
                  </h2>
                </div>
                <div className="divide-y divide-slate-100">
                  {users.map((u) => (
                    <div key={u.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-sm font-semibold text-slate-900">{u.name}</div>
                        <div className="text-xs text-slate-500">
                          {ROLE_LABELS[u.role]} · {u.specialty}
                        </div>
                      </div>
                      <div className="font-mono text-xs text-slate-500">{u.email}</div>
                    </div>
                  ))}
                </div>
              </div>

              {isManager && (
                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
                  <h3 className="font-display text-base font-semibold text-slate-900">
                    Créer un accès technicien ou responsable
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Les techniciens se connectent directement sur leur terminal mobile avec cet e-mail.
                  </p>

                  <form onSubmit={(e) => void handleCreateUser(e)} className="mt-4 space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Nom complet</label>
                      <input
                        type="text"
                        required
                        value={newUserName}
                        onChange={(e) => setNewUserName(e.target.value)}
                        className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">E-mail</label>
                      <input
                        type="email"
                        required
                        value={newUserEmail}
                        onChange={(e) => setNewUserEmail(e.target.value)}
                        className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">Rôle</label>
                        <select
                          value={newUserRole}
                          onChange={(e) => setNewUserRole(e.target.value as 'technician' | 'manager')}
                          className="w-full h-10 px-2.5 text-sm bg-white border border-slate-300 rounded-lg"
                        >
                          <option value="technician">Technicien</option>
                          <option value="manager">Responsable</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">Spécialité</label>
                        <input
                          type="text"
                          value={newUserSpec}
                          onChange={(e) => setNewUserSpec(e.target.value)}
                          placeholder="Électromécanique"
                          className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Mot de passe (8 car. min.)
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={newUserPass}
                        onChange={(e) => setNewUserPass(e.target.value)}
                        className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>

                    {teamMsg && (
                      <div
                        className={`p-2.5 text-xs rounded-lg border ${
                          teamMsg.type === 'ok'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-red-50 text-red-700 border-red-200'
                        }`}
                      >
                        {teamMsg.text}
                      </div>
                    )}

                    <button
                      type="submit"
                      className="w-full h-10 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                    >
                      Créer le compte
                    </button>
                  </form>
                </div>
              )}
            </section>
          )}
        </main>
      </div>

      {/* Modals */}
      {showNewInt && (
        <NewInterventionModal
          equipments={equipments}
          users={users}
          onClose={() => setShowNewInt(false)}
          onSaved={onRefresh}
        />
      )}
      {showNewEq && (
        <NewEquipmentModal
          existingCategories={equipments.map((e) => e.category)}
          onClose={() => setShowNewEq(false)}
          onSaved={onRefresh}
        />
      )}
      {showNewStock && <NewStockModal onClose={() => setShowNewStock(false)} onSaved={onRefresh} />}
      {showNewPlan && (
        <NewPlanModal
          equipments={equipments}
          users={users}
          onClose={() => setShowNewPlan(false)}
          onSaved={onRefresh}
        />
      )}
      {selectedInt && <InterventionDetailModal intervention={selectedInt} onClose={() => setSelectedInt(null)} />}
      {barcodeEq && <BarcodeLabelModal equipment={barcodeEq} onClose={() => setBarcodeEq(null)} />}
    </div>
  );
}
