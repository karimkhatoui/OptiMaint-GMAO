import type {
  CorrectivePvData,
  Equipment,
  GmaoStats,
  Intervention,
  InterventionStatus,
  MaintenancePlan,
  PlanningCycleOverride,
  PlanningDayOverride,
  PlanningTemplate,
  PreventiveN1Data,
  PreventiveN2Data,
  SparePart,
  User,
  UserRole,
} from '../types/gmao.ts';

// Keep JWT token strictly in JS memory (never localStorage or sessionStorage)
let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Erreur serveur (${res.status})`);
  }
  return data as T;
}

export const api = {
  bootstrapStatus: () => apiFetch<{ initialized: boolean }>('/api/auth/bootstrap-status'),

  bootstrap: (payload: {
    name: string;
    email: string;
    password: string;
    seedSampleData: boolean;
  }) =>
    apiFetch<{ token: string; user: User }>('/api/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (email: string, password: string) =>
    apiFetch<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  me: () => apiFetch<{ user: User }>('/api/auth/me'),

  getUsers: () => apiFetch<{ users: User[] }>('/api/users'),

  createUser: (payload: {
    name: string;
    email: string;
    password: string;
    role: 'manager' | 'technician';
    specialty: string;
  }) =>
    apiFetch<{ user: User }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateUser: (
    id: number,
    payload: {
      name?: string;
      email?: string;
      role?: UserRole;
      specialty?: string;
      password?: string;
    }
  ) =>
    apiFetch<{ user: User }>(`/api/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteUser: (id: number) =>
    apiFetch<{ ok: boolean }>(`/api/users/${id}`, {
      method: 'DELETE',
    }),

  getEquipments: (params?: { q?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ equipments: Equipment[] }>(`/api/equipments${suffix}`);
  },

  lookupBarcode: (barcode: string) =>
    apiFetch<{ equipment: Equipment; interventions: Intervention[] }>(
      `/api/equipments/barcode/${encodeURIComponent(barcode)}`
    ),

  createEquipment: (payload: Partial<Equipment>) =>
    apiFetch<{ equipment: Equipment }>('/api/equipments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateEquipment: (id: number, payload: Partial<Equipment>) =>
    apiFetch<{ equipment: Equipment }>(`/api/equipments/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteEquipment: (id: number) =>
    apiFetch<{ ok: boolean }>(`/api/equipments/${id}`, {
      method: 'DELETE',
    }),

  getInterventions: (params?: { status?: string; mine?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.mine) qs.set('mine', 'true');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ interventions: Intervention[] }>(`/api/interventions${suffix}`);
  },

  createIntervention: (payload: {
    equipment_id: number;
    technician_id: number | null;
    site_name?: string;
    title: string;
    description: string;
    type: string;
    priority: string;
    status?: InterventionStatus;
    scheduled_date: string;
    started_at?: string | null;
    completed_at?: string | null;
    corrective_pv?: Partial<CorrectivePvData>;
    preventive_n1?: PreventiveN1Data;
    preventive_n2?: Partial<PreventiveN2Data>;
  }) =>
    apiFetch<{ intervention: Intervention }>('/api/interventions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateIntervention: (
    id: number,
    payload: {
      status?: string;
      technician_id?: number | null;
      report_notes?: string;
      duration_minutes?: number;
      proof_photos?: string[];
      add_part?: { part_id: number; quantity: number };
      corrective_pv?: CorrectivePvData;
      preventive_n1?: PreventiveN1Data;
      preventive_n2?: PreventiveN2Data;
    }
  ) =>
    apiFetch<{ intervention: Intervention }>(`/api/interventions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  uploadProofPhoto: (dataUrl: string) =>
    apiFetch<{ url: string }>('/api/uploads/proof', {
      method: 'POST',
      body: JSON.stringify({ dataUrl }),
    }),

  getStock: (lowOnly = false) =>
    apiFetch<{ parts: SparePart[] }>(`/api/stock${lowOnly ? '?lowOnly=true' : ''}`),

  createStock: (payload: Partial<SparePart>) =>
    apiFetch<{ part: SparePart }>('/api/stock', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateStock: (id: number, payload: { delta?: number; quantity?: number; min_threshold?: number }) =>
    apiFetch<{ part: SparePart }>(`/api/stock/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getPlanning: () => apiFetch<{ plans: MaintenancePlan[] }>('/api/planning'),

  createPlan: (payload: {
    equipment_id: number;
    assigned_technician_id: number | null;
    title: string;
    frequency_days: number;
    next_due_date: string;
    checklist: string[];
  }) =>
    apiFetch<{ plan: MaintenancePlan }>('/api/planning', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePlan: (
    id: number,
    payload: {
      equipment_id?: number;
      assigned_technician_id?: number | null;
      title?: string;
      frequency_days?: number;
      next_due_date?: string;
      checklist?: string[];
      task_type?: string;
      periodicity?: string;
      schedule_slot?: string;
      active?: boolean;
    }
  ) =>
    apiFetch<{ plan: MaintenancePlan }>(`/api/planning/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getPlanningCustomizations: () =>
    apiFetch<{
      dayOverrides: PlanningDayOverride[];
      cycleOverrides: PlanningCycleOverride[];
    }>('/api/planning/customizations'),

  savePlanningDayOverride: (payload: {
    year: number;
    week_number: number;
    day_index: 1 | 2 | 3 | 4 | 5;
    task_code: string;
    site_code: string;
    reset?: boolean;
  }) =>
    apiFetch<{ ok: boolean }>('/api/planning/day-override', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  savePlanningCycleOverride: (payload: {
    cycle_key: 'VS_1' | 'CA_1' | 'VS_2' | 'CA_2';
    day_index: 1 | 2 | 3 | 4 | 5;
    primary_sites: string;
    secondary_sites?: string;
    badges_note?: string;
    task_codes?: string[];
    reset?: boolean;
  }) =>
    apiFetch<{ ok: boolean }>('/api/planning/cycle-override', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  importPlanning: (
    rows: Array<{
      equipment_code: string;
      title: string;
      frequency_days: number;
      next_due_date: string;
      technician_name?: string;
      checklist?: string[];
    }>
  ) =>
    apiFetch<{ importedCount: number; skipped: Array<{ row: number; reason: string }> }>('/api/planning/import', {
      method: 'POST',
      body: JSON.stringify({ rows }),
    }),

  triggerPlan: (id: number, scheduled_date?: string, site_name?: string) =>
    apiFetch<{ interventionId: number }>(`/api/planning/${id}/trigger`, {
      method: 'POST',
      body: scheduled_date || site_name ? JSON.stringify({ scheduled_date, site_name }) : undefined,
    }),

  triggerPlanningWeek: (payload: {
    plan_ids: number[];
    scheduled_date: string;
    week_code: string;
    site_name?: string;
  }) =>
    apiFetch<{ createdCount: number; interventionIds: number[] }>('/api/planning/trigger-week', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  triggerPlanningCategory: (payload: {
    category: 'CA' | 'VS' | 'VSI';
    plan_ids: number[];
    scheduled_date?: string;
    site_name?: string;
  }) =>
    apiFetch<{ interventionId: number; reference: string; planCount: number }>('/api/planning/trigger-category', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getPlanningTemplates: () => apiFetch<{ templates: PlanningTemplate[] }>('/api/planning/templates'),

  uploadPlanningTemplate: (payload: {
    name: string;
    level: string;
    filename: string;
    base64Data: string;
    rowCount: number;
    columns: string[];
  }) =>
    apiFetch<{ template: PlanningTemplate }>('/api/planning/templates', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  downloadPlanningTemplate: async (id: string): Promise<ArrayBuffer> => {
    const headers = new Headers();
    if (authToken) {
      headers.set('Authorization', `Bearer ${authToken}`);
    }
    const res = await fetch(`/api/planning/templates/${encodeURIComponent(id)}/download`, {
      headers,
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error((errData as { error?: string }).error || 'Téléchargement impossible');
    }
    return res.arrayBuffer();
  },

  deletePlanningTemplate: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/planning/templates/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getStats: () => apiFetch<GmaoStats>('/api/reports/stats'),
};
