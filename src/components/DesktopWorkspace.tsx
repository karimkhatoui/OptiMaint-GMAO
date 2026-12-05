import {
  AlertTriangle,
  BarChart3,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Gauge,
  LayoutDashboard,
  LogOut,
  Package,
  Pencil,
  Plus,
  QrCode,
  Search,
  Smartphone,
  Trash2,
  Users,
  Wrench,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../lib/api.ts';
import {
  CRITICALITY_LABELS,
  EQUIPMENT_STATUS_META,
  INTERVENTION_STATUS_META,
  INTERVENTION_TYPE_LABELS,
  PRIORITY_META,
  ROLE_LABELS,
  SITE_OPTIONS,
  formatDateFr,
  formatMinutes,
  formatSiteLabel,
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
  EditUserModal,
  InterventionDetailModal,
  NewEquipmentModal,
  NewInterventionModal,
  NewLevel1InterventionModal,
  NewPlanModal,
  NewStockModal,
} from './DesktopModals.tsx';
import { EquipmentThumb } from './EquipmentThumb.tsx';
import { KpiPanel } from './KpiPanel.tsx';
import { PlanningPanel } from './PlanningPanel.tsx';
import { ReportsPanel, type ReportTab } from './ReportsPanel.tsx';

type SectionId =
  | 'dashboard'
  | 'equipments'
  | 'interventions'
  | 'stock'
  | 'planning'
  | 'kpi'
  | 'reports'
  | 'team';

const SECTION_LABELS: Record<SectionId, string> = {
  dashboard: 'Tableau de bord',
  equipments: 'Parc d’équipements',
  interventions: 'Interventions',
  stock: 'Stocks & Pièces',
  planning: 'Planning préventif',
  kpi: 'KPI Maintenance',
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
  onCurrentUserUpdated?: (updated: User) => void;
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
  onCurrentUserUpdated,
  onSwitchToMobile,
  onLogout,
}: DesktopWorkspaceProps) {
  const [section, setSection] = useState<SectionId>('dashboard');

  // Filters
  const [eqSearch, setEqSearch] = useState('');
  const [eqStatusFilter, setEqStatusFilter] = useState<string>('all');
  const [eqSiteFilter, setEqSiteFilter] = useState<string>('all');
  const [eqTypeFilter, setEqTypeFilter] = useState<string>('all');
  const [showAllTypeButtons, setShowAllTypeButtons] = useState(false);
  const [eqViewMode, setEqViewMode] = useState<'table' | 'cards'>('table');
  const [expandedSites, setExpandedSites] = useState<Record<string, boolean>>({ C10: true });
  const [intStatusFilter, setIntStatusFilter] = useState<string>('all');
  const [lowStockOnly, setLowStockOnly] = useState(false);

  // Modals
  const [showNewInt, setShowNewInt] = useState(false);
  const [showNewLevel1, setShowNewLevel1] = useState(false);
  const [showNewEq, setShowNewEq] = useState(false);
  const [showNewStock, setShowNewStock] = useState(false);
  const [showNewPlan, setShowNewPlan] = useState(false);
  const [selectedInt, setSelectedInt] = useState<Intervention | null>(null);
  const [barcodeEq, setBarcodeEq] = useState<Equipment | null>(null);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [requestedReportTab, setRequestedReportTab] = useState<ReportTab | null>(null);
  const [requestedReportIntId, setRequestedReportIntId] = useState<number | null>(null);

  // Team creation form
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPass, setNewUserPass] = useState('');
  const [newUserRole, setNewUserRole] = useState<'technician' | 'manager'>('technician');
  const [newUserSpec, setNewUserSpec] = useState('');
  const [teamMsg, setTeamMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const isManager = user.role === 'admin' || user.role === 'manager';

  const extractSiteCode = (eq: Equipment): string => {
    const loc = (eq.location || '').trim();
    const matched = SITE_OPTIONS.find(
      (s) =>
        loc.toUpperCase().startsWith(s.code.toUpperCase()) ||
        eq.code.toUpperCase().startsWith(`${s.code.toUpperCase()}-`)
    );
    return matched ? matched.code : loc || 'AUTRE';
  };

  const normalizeTypeKey = (name: string): string => name.trim().toLowerCase();

  const siteCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const eq of equipments) {
      const sc = extractSiteCode(eq);
      counts.set(sc, (counts.get(sc) ?? 0) + 1);
    }
    return counts;
  }, [equipments]);

  const typeOptions = useMemo(() => {
    const globalVariantCounts = new Map<string, Map<string, number>>();
    for (const eq of equipments) {
      const raw = (eq.name || '').trim();
      if (!raw) continue;
      const key = raw.toLowerCase();
      if (!globalVariantCounts.has(key)) globalVariantCounts.set(key, new Map());
      const vm = globalVariantCounts.get(key)!;
      vm.set(raw, (vm.get(raw) ?? 0) + 1);
    }

    const siteScoped =
      eqSiteFilter === 'all'
        ? equipments
        : equipments.filter((eq) => extractSiteCode(eq) === eqSiteFilter);

    const activeCounts = new Map<string, number>();
    for (const eq of siteScoped) {
      const key = normalizeTypeKey(eq.name || '');
      if (!key) continue;
      activeCounts.set(key, (activeCounts.get(key) ?? 0) + 1);
    }

    const list: Array<{ key: string; label: string; count: number }> = [];
    for (const [key, variants] of globalVariantCounts.entries()) {
      let bestLabel = key;
      let bestHits = -1;
      for (const [variant, hits] of variants.entries()) {
        if (hits > bestHits) {
          bestHits = hits;
          bestLabel = variant;
        }
      }
      list.push({
        key,
        label: bestLabel,
        count: activeCounts.get(key) ?? 0,
      });
    }

    return list.sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.label.localeCompare(b.label, 'fr');
    });
  }, [equipments, eqSiteFilter]);

  const siteScopedCount = useMemo(() => {
    if (eqSiteFilter === 'all') return equipments.length;
    return siteCounts.get(eqSiteFilter) ?? 0;
  }, [equipments.length, eqSiteFilter, siteCounts]);

  const filteredEquipments = equipments.filter((eq) => {
    const matchesStatus = eqStatusFilter === 'all' || eq.status === eqStatusFilter;
    const siteCode = extractSiteCode(eq);
    const matchesSite = eqSiteFilter === 'all' || siteCode === eqSiteFilter;
    const matchesType = eqTypeFilter === 'all' || normalizeTypeKey(eq.name || '') === eqTypeFilter;
    const q = eqSearch.trim().toLowerCase();
    const matchesQ =
      !q ||
      eq.name.toLowerCase().includes(q) ||
      eq.code.toLowerCase().includes(q) ||
      eq.barcode.toLowerCase().includes(q) ||
      eq.location.toLowerCase().includes(q) ||
      eq.model.toLowerCase().includes(q) ||
      eq.serial_number.toLowerCase().includes(q) ||
      eq.manufacturer.toLowerCase().includes(q);
    return matchesStatus && matchesSite && matchesType && matchesQ;
  });

  const equipmentsBySite = useMemo(() => {
    const map = new Map<string, { siteCode: string; label: string; items: Equipment[] }>();
    for (const s of SITE_OPTIONS) {
      map.set(s.code, { siteCode: s.code, label: formatSiteLabel(s), items: [] });
    }
    for (const eq of filteredEquipments) {
      const sc = extractSiteCode(eq);
      let group = map.get(sc);
      if (!group) {
        group = { siteCode: sc, label: eq.location || sc, items: [] };
        map.set(sc, group);
      }
      group.items.push(eq);
    }
    return Array.from(map.values()).filter((g) => g.items.length > 0);
  }, [filteredEquipments]);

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

  async function handleTriggerPlan(planId: number, scheduledDate?: string, siteName?: string) {
    await api.triggerPlan(planId, scheduledDate, siteName);
    await onRefresh();
    setSection('interventions');
  }

  async function handleTriggerCategory(
    category: 'CA' | 'VS' | 'VSI',
    planIds: number[],
    scheduledDate?: string,
    siteName?: string
  ) {
    await api.triggerPlanningCategory({
      category,
      plan_ids: planIds,
      scheduled_date: scheduledDate,
      site_name: siteName,
    });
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

  const navItems: Array<{ id: SectionId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard },
    { id: 'equipments', label: 'Équipements', icon: Wrench },
    { id: 'interventions', label: 'Interventions', icon: ClipboardList },
    { id: 'stock', label: 'Stocks & Pièces', icon: Package },
    { id: 'planning', label: 'Planning', icon: CalendarClock },
    { id: 'kpi', label: 'KPI Maintenance', icon: Gauge },
    { id: 'reports', label: 'Rapports', icon: BarChart3 },
    { id: 'team', label: 'Équipe & Accès', icon: Users },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* 256px Fixed Desktop Sidebar */}
      <aside className="hidden md:flex print:hidden w-64 shrink-0 bg-white border-r border-slate-200 flex-col justify-between sticky top-0 h-screen">
        <div>
          <div className="h-14 px-4 border-b border-slate-200 flex items-center gap-2.5">
            <img
              src="/assets/logo_ocp_gantour.svg"
              alt="Logo OCP"
              className="w-9 h-9 object-contain shrink-0"
            />
            <span className="font-display text-[13px] font-bold tracking-tight text-slate-900 leading-tight">
              Maintenance OCP GANTOUR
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
        <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8 sticky top-0 z-20 print:hidden">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-400 whitespace-nowrap">Maintenance OCP GANTOUR</span>
            <span className="text-slate-300">/</span>
            <span className="font-medium text-slate-900 truncate">{SECTION_LABELS[section]}</span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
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
              {/* 3 KPI Strip */}
              <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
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
                      placeholder="Rechercher code, type, modèle, N° série..."
                      className="w-full h-9 pl-9 pr-3 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <select
                    aria-label="Filtrer par type"
                    value={eqTypeFilter}
                    onChange={(e) => setEqTypeFilter(e.target.value)}
                    className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-700"
                  >
                    <option value="all">Tous les types ({siteScopedCount})</option>
                    {typeOptions.map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.label} ({t.count})
                      </option>
                    ))}
                  </select>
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

                  <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setEqViewMode('table')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        eqViewMode === 'table' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Tableau
                    </button>
                    <button
                      type="button"
                      onClick={() => setEqViewMode('cards')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        eqViewMode === 'cards' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Cartes
                    </button>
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

              {/* Site & Type Filter Bar */}
              <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-3">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700">
                      Filtrer par site ({filteredEquipments.length} / {equipments.length} équipements)
                    </span>
                    <div className="flex items-center gap-2">
                      {(eqSiteFilter !== 'all' ||
                        eqTypeFilter !== 'all' ||
                        eqStatusFilter !== 'all' ||
                        eqSearch.trim().length > 0) && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEqSiteFilter('all');
                              setEqTypeFilter('all');
                              setEqStatusFilter('all');
                              setEqSearch('');
                            }}
                            className="text-[11px] font-medium text-rose-700 hover:underline cursor-pointer"
                          >
                            Réinitialiser
                          </button>
                          {eqSiteFilter === 'all' && equipmentsBySite.length > 1 && (
                            <span className="text-slate-300">·</span>
                          )}
                        </>
                      )}
                      {eqSiteFilter === 'all' && equipmentsBySite.length > 1 && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const allOpen: Record<string, boolean> = {};
                              for (const g of equipmentsBySite) allOpen[g.siteCode] = true;
                              setExpandedSites(allOpen);
                            }}
                            className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                          >
                            Tout déplier
                          </button>
                          <span className="text-slate-300">·</span>
                          <button
                            type="button"
                            onClick={() => setExpandedSites({})}
                            className="text-[11px] font-medium text-slate-600 hover:underline cursor-pointer"
                          >
                            Tout replier
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEqSiteFilter('all')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer tabular-nums ${
                        eqSiteFilter === 'all'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Tous ({equipments.length})
                    </button>
                    {SITE_OPTIONS.map((site) => {
                      const count = siteCounts.get(site.code) ?? 0;
                      const active = eqSiteFilter === site.code;
                      return (
                        <button
                          key={site.code}
                          type="button"
                          title={site.label}
                          onClick={() => {
                            setEqSiteFilter(site.code);
                            setExpandedSites((prev) => ({ ...prev, [site.code]: true }));
                          }}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer tabular-nums ${
                            active
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <span className="font-mono">{site.code}</span>
                          <span className={active ? 'ml-1 text-blue-100' : 'ml-1 text-slate-400'}>({count})</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Type Filter Bar */}
                {(() => {
                  const availableTypes = typeOptions.filter(
                    (t) => t.count > 0 || t.key === eqTypeFilter
                  );
                  const visibleTypes =
                    showAllTypeButtons || availableTypes.length <= 14
                      ? availableTypes
                      : availableTypes.slice(0, 12);
                  return (
                    <div className="pt-2.5 border-t border-slate-100 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-700">
                          Filtrer par type ({availableTypes.length} types)
                        </span>
                        {availableTypes.length > 14 && (
                          <button
                            type="button"
                            onClick={() => setShowAllTypeButtons((v) => !v)}
                            className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                          >
                            {showAllTypeButtons
                              ? 'Afficher les principaux'
                              : `Voir tous les types (${availableTypes.length})`}
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEqTypeFilter('all')}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer tabular-nums ${
                            eqTypeFilter === 'all'
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          Tous ({siteScopedCount})
                        </button>
                        {visibleTypes.map((t) => {
                          const active = eqTypeFilter === t.key;
                          return (
                            <button
                              key={t.key}
                              type="button"
                              onClick={() => setEqTypeFilter(t.key)}
                              className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer tabular-nums ${
                                active
                                  ? 'bg-blue-700 text-white border-blue-700'
                                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                              }`}
                            >
                              <span>{t.label}</span>
                              <span className={active ? 'ml-1 text-blue-100' : 'ml-1 text-slate-400'}>
                                ({t.count})
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Site-Grouped Equipments */}
              {equipmentsBySite.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-500">
                  Aucun équipement ne correspond à vos filtres.
                </div>
              ) : (
                <div className="space-y-3">
                  {equipmentsBySite.map((group) => {
                    const autoExpand =
                      eqSiteFilter !== 'all' ||
                      eqTypeFilter !== 'all' ||
                      eqSearch.trim().length > 0 ||
                      eqStatusFilter !== 'all';
                    const isOpen = autoExpand || Boolean(expandedSites[group.siteCode]);
                    const brkCount = group.items.filter((e) => e.status === 'breakdown').length;
                    const maintCount = group.items.filter((e) => e.status === 'maintenance').length;
                    return (
                      <div key={group.siteCode} className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedSites((prev) => ({
                              ...prev,
                              [group.siteCode]: !isOpen,
                            }))
                          }
                          className="w-full px-4 py-3 bg-slate-50/80 hover:bg-slate-100/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {isOpen ? (
                              <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                            ) : (
                              <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                            )}
                            <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-slate-900 text-white shrink-0">
                              {group.siteCode}
                            </span>
                            <span className="font-display text-sm font-semibold text-slate-900 truncate">
                              {group.label}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 text-xs tabular-nums shrink-0">
                            {brkCount > 0 && (
                              <span className="text-red-700 font-semibold">{brkCount} en panne</span>
                            )}
                            {maintCount > 0 && (
                              <span className="text-amber-700 font-semibold">{maintCount} en maint.</span>
                            )}
                            <span className="font-mono font-medium text-slate-600">
                              {group.items.length} équipement(s)
                            </span>
                          </div>
                        </button>

                        {isOpen && eqViewMode === 'table' && (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                              <thead>
                                <tr className="border-b border-slate-200 text-[11px] font-medium text-slate-500 bg-slate-50/40">
                                  <th className="py-2.5 px-3">Code (Name)</th>
                                  <th className="py-2.5 px-3">Type</th>
                                  <th className="py-2.5 px-3">Catégorie</th>
                                  <th className="py-2.5 px-3">Référence</th>
                                  <th className="py-2.5 px-3">N° Série</th>
                                  <th className="py-2.5 px-3">Constructeur</th>
                                  <th className="py-2.5 px-3">État</th>
                                  <th className="py-2.5 px-3 text-right">Actions</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 text-xs">
                                {group.items.map((eq) => (
                                  <tr key={eq.id} className="hover:bg-slate-50">
                                    <td className="py-2 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                                      {eq.code}
                                    </td>
                                    <td className="py-2 px-3 font-medium text-slate-800">{eq.name}</td>
                                    <td className="py-2 px-3 text-slate-600 whitespace-nowrap">{eq.category}</td>
                                    <td className="py-2 px-3 font-mono text-[11px] text-slate-700">{eq.model}</td>
                                    <td className="py-2 px-3 font-mono text-[11px] text-slate-500">
                                      {eq.serial_number}
                                    </td>
                                    <td className="py-2 px-3 text-slate-600 whitespace-nowrap">{eq.manufacturer}</td>
                                    <td className="py-2 px-3">
                                      <select
                                        aria-label={`Statut ${eq.code}`}
                                        value={eq.status}
                                        onChange={(e) =>
                                          void handleEqStatusChange(eq.id, e.target.value as EquipmentStatus)
                                        }
                                        className="h-7 px-2 text-[11px] bg-white border border-slate-300 rounded-md"
                                      >
                                        <option value="operational">Opérationnel</option>
                                        <option value="maintenance">En maintenance</option>
                                        <option value="breakdown">En panne</option>
                                        <option value="retired">Hors service</option>
                                      </select>
                                    </td>
                                    <td className="py-2 px-3 text-right whitespace-nowrap">
                                      <div className="inline-flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => setBarcodeEq(eq)}
                                          title="Voir étiquette code-barres"
                                          className="h-7 px-2 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded inline-flex items-center gap-1 cursor-pointer"
                                        >
                                          <QrCode className="w-3 h-3" />
                                          Code
                                        </button>
                                        {isManager && (
                                          <button
                                            type="button"
                                            onClick={() => void handleDeleteEquipment(eq.id)}
                                            title="Supprimer l'équipement"
                                            aria-label={`Supprimer ${eq.code}`}
                                            className="h-7 w-7 text-slate-500 hover:text-red-700 bg-white border border-slate-300 rounded inline-flex items-center justify-center cursor-pointer"
                                          >
                                            <Trash2 className="w-3 h-3" />
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {isOpen && eqViewMode === 'cards' && (
                          <div className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                            {group.items.map((eq) => {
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
                                      className="w-full h-28 border-b border-slate-200"
                                    />
                                    <div className="p-4 space-y-2">
                                      <div className="flex items-center justify-between text-xs text-slate-500">
                                        <span className="font-mono font-semibold text-slate-800">{eq.code}</span>
                                        <span className={`font-medium ${st.textClass}`}>{st.label}</span>
                                      </div>

                                      <h3 className="font-display text-sm font-semibold text-slate-900 leading-snug">
                                        {eq.name}
                                      </h3>

                                      <div className="text-xs text-slate-600">
                                        {eq.category} · {eq.model}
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
                                        <div className="col-span-2 font-mono text-[11px] text-slate-500 truncate">
                                          EAN : {eq.barcode} · N° {eq.serial_number}
                                        </div>
                                      </div>
                                    </div>
                                  </div>

                                  <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
                                    <select
                                      aria-label={`Statut ${eq.code}`}
                                      value={eq.status}
                                      onChange={(e) =>
                                        void handleEqStatusChange(eq.id, e.target.value as EquipmentStatus)
                                      }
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
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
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

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewLevel1(true)}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Créer une Intervention 1er niveau
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewInt(true)}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Créer une Intervention 2ème niveau
                  </button>
                </div>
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
                              {item.type === 'preventive' && item.preventive_n2?.equipment_group ? (
                                <>
                                  <div className="font-medium text-slate-800">
                                    {item.title.toUpperCase().includes('VSI')
                                      ? 'VSI Semestriel'
                                      : item.preventive_n2.equipment_group === 'access_control'
                                        ? 'Contrôle d’accès'
                                        : 'Vidéosurveillance'}
                                  </div>
                                  <div className="text-slate-500 truncate max-w-[180px]">Groupe d’équipements</div>
                                </>
                              ) : (
                                <>
                                  <div className="font-mono text-slate-700">{item.equipment_code}</div>
                                  <div className="text-slate-500 truncate max-w-[180px]">{item.equipment_name}</div>
                                </>
                              )}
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
                                {users.map((u) => (
                                  <option key={u.id} value={u.id}>
                                    {u.name} · {ROLE_LABELS[u.role]}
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
            <PlanningPanel
              plans={plans}
              equipments={equipments}
              users={users}
              isManager={isManager}
              onNewPlan={() => setShowNewPlan(true)}
              onTriggerPlan={handleTriggerPlan}
              onTriggerCategory={handleTriggerCategory}
              onRefresh={onRefresh}
            />
          )}

          {/* 5B. KPI MAINTENANCE */}
          {section === 'kpi' && (
            <KpiPanel
              equipments={equipments}
              interventions={interventions}
              parts={parts}
              plans={plans}
              users={users}
              stats={stats}
            />
          )}

          {/* 6. REPORTS */}
          {section === 'reports' && stats && (
            <ReportsPanel
              stats={stats}
              interventions={interventions}
              parts={parts}
              users={users}
              onRefresh={onRefresh}
              requestedTab={requestedReportTab}
              requestedInterventionId={requestedReportIntId}
              onConsumeRequest={() => {
                setRequestedReportTab(null);
                setRequestedReportIntId(null);
              }}
            />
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
                  {users.map((u) => {
                    const canEditUser = isManager && (u.role !== 'admin' || user.role === 'admin');
                    return (
                      <div key={u.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                            <span className="truncate">{u.name}</span>
                            {u.id === user.id && (
                              <span className="text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
                                Vous
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500">
                            {ROLE_LABELS[u.role]} · {u.specialty}
                          </div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <div className="font-mono text-xs text-slate-500 hidden sm:block">{u.email}</div>
                          {canEditUser && (
                            <button
                              type="button"
                              onClick={() => setEditingUser(u)}
                              className="h-8 px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md inline-flex items-center gap-1.5 cursor-pointer"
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
      {showNewLevel1 && (
        <NewLevel1InterventionModal
          equipments={equipments}
          users={users}
          onClose={() => setShowNewLevel1(false)}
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
      {selectedInt && (
        <InterventionDetailModal
          intervention={selectedInt}
          onClose={() => setSelectedInt(null)}
          onOpenPreventiveN1={(intId) => {
            setSelectedInt(null);
            setRequestedReportTab('pv_preventive_n1');
            setRequestedReportIntId(intId);
            setSection('reports');
          }}
          onOpenPreventiveN2={(intId) => {
            setSelectedInt(null);
            setRequestedReportTab('pv_preventive_n2');
            setRequestedReportIntId(intId);
            setSection('reports');
          }}
          onOpenCorrectivePv={(intId) => {
            setSelectedInt(null);
            setRequestedReportTab('pv_corrective');
            setRequestedReportIntId(intId);
            setSection('reports');
          }}
        />
      )}
      {barcodeEq && <BarcodeLabelModal equipment={barcodeEq} onClose={() => setBarcodeEq(null)} />}
      {editingUser && (
        <EditUserModal
          targetUser={editingUser}
          currentUser={user}
          onClose={() => setEditingUser(null)}
          onSaved={onRefresh}
          onCurrentUserUpdated={onCurrentUserUpdated}
        />
      )}
    </div>
  );
}
