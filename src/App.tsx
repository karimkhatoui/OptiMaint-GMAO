import { useCallback, useEffect, useState } from 'react';
import { AuthGate } from './components/AuthGate.tsx';
import { DesktopWorkspace } from './components/DesktopWorkspace.tsx';
import { MobileTerminal } from './components/MobileTerminal.tsx';
import { api, setAuthToken } from './lib/api.ts';
import type {
  Equipment,
  GmaoStats,
  Intervention,
  MaintenancePlan,
  SparePart,
  User,
} from './types/gmao.ts';

export default function App() {
  const [bootLoading, setBootLoading] = useState(true);
  const [initialized, setInitialized] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [viewMode, setViewMode] = useState<'desktop' | 'mobile'>('desktop');

  const [users, setUsers] = useState<User[]>([]);
  const [equipments, setEquipments] = useState<Equipment[]>([]);
  const [interventions, setInterventions] = useState<Intervention[]>([]);
  const [parts, setParts] = useState<SparePart[]>([]);
  const [plans, setPlans] = useState<MaintenancePlan[]>([]);
  const [stats, setStats] = useState<GmaoStats | null>(null);
  const [dataError, setDataError] = useState('');

  useEffect(() => {
    let active = true;
    api
      .bootstrapStatus()
      .then((res) => {
        if (active) setInitialized(res.initialized);
      })
      .catch(() => {
        if (active) setInitialized(false);
      })
      .finally(() => {
        if (active) setBootLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshData = useCallback(async () => {
    if (!user) return;
    setDataError('');
    try {
      const [uRes, eqRes, intRes, stRes, plRes, rptRes] = await Promise.all([
        api.getUsers(),
        api.getEquipments(),
        api.getInterventions(),
        api.getStock(),
        api.getPlanning(),
        api.getStats(),
      ]);
      setUsers(uRes.users);
      setEquipments(eqRes.equipments);
      setInterventions(intRes.interventions);
      setParts(stRes.parts);
      setPlans(plRes.plans);
      setStats(rptRes);
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Erreur de chargement des données GMAO');
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      void refreshData();
    }
  }, [user, refreshData]);

  function handleAuthenticated(authedUser: User) {
    setInitialized(true);
    setUser(authedUser);
    const isNarrowScreen = typeof window !== 'undefined' && window.innerWidth < 768;
    if (authedUser.role === 'technician' || isNarrowScreen) {
      setViewMode('mobile');
    } else {
      setViewMode('desktop');
    }
  }

  function handleLogout() {
    setAuthToken(null);
    setUser(null);
    setUsers([]);
    setEquipments([]);
    setInterventions([]);
    setParts([]);
    setPlans([]);
    setStats(null);
  }

  if (bootLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-sm font-medium text-slate-600">Chargement de Maintenance OCP GANTOUR...</div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate initialized={initialized} onAuthenticated={handleAuthenticated} />;
  }

  if (dataError) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h1 className="font-display text-base font-semibold text-slate-900">Erreur de synchronisation</h1>
          <p className="text-sm text-red-700">{dataError}</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void refreshData()}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg cursor-pointer"
            >
              Réessayer
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
            >
              Déconnexion
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (viewMode === 'mobile' || user.role === 'technician') {
    return (
      <MobileTerminal
        user={user}
        interventions={interventions}
        equipments={equipments}
        parts={parts}
        onRefresh={refreshData}
        onSwitchToDesktop={
          user.role === 'admin' || user.role === 'manager'
            ? () => setViewMode('desktop')
            : undefined
        }
        onLogout={handleLogout}
      />
    );
  }

  return (
    <DesktopWorkspace
      user={user}
      users={users}
      equipments={equipments}
      interventions={interventions}
      parts={parts}
      plans={plans}
      stats={stats}
      onRefresh={refreshData}
      onCurrentUserUpdated={(updatedUser) => setUser(updatedUser)}
      onSwitchToMobile={() => setViewMode('mobile')}
      onLogout={handleLogout}
    />
  );
}
