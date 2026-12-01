import type {
  Equipment,
  GmaoStats,
  Intervention,
  MaintenancePlan,
  SparePart,
  User,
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
    title: string;
    description: string;
    type: string;
    priority: string;
    scheduled_date: string;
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

  triggerPlan: (id: number) =>
    apiFetch<{ interventionId: number }>(`/api/planning/${id}/trigger`, {
      method: 'POST',
    }),

  getStats: () => apiFetch<GmaoStats>('/api/reports/stats'),
};
