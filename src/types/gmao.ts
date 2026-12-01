export type UserRole = 'admin' | 'manager' | 'technician';

export interface User {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  specialty: string;
  avatar_url: string | null;
  created_at: string;
}

export type EquipmentStatus = 'operational' | 'maintenance' | 'breakdown' | 'retired';
export type Criticality = 'high' | 'medium' | 'low';

export interface Equipment {
  id: number;
  code: string;
  barcode: string;
  name: string;
  category: string;
  location: string;
  manufacturer: string;
  model: string;
  serial_number: string;
  status: EquipmentStatus;
  criticality: Criticality;
  image_url: string | null;
  installed_at: string;
  last_maintenance_at: string | null;
  created_at: string;
}

export type InterventionType = 'corrective' | 'preventive' | 'inspection';
export type InterventionPriority = 'urgent' | 'high' | 'normal' | 'low';
export type InterventionStatus = 'planned' | 'in_progress' | 'completed' | 'cancelled';

export interface PartUsage {
  part_id: number;
  part_name: string;
  sku: string;
  quantity: number;
}

export interface Intervention {
  id: number;
  reference: string;
  equipment_id: number;
  equipment_code?: string;
  equipment_name?: string;
  equipment_location?: string;
  equipment_barcode?: string;
  equipment_image?: string | null;
  technician_id: number | null;
  technician_name?: string | null;
  title: string;
  description: string;
  type: InterventionType;
  priority: InterventionPriority;
  status: InterventionStatus;
  scheduled_date: string;
  started_at: string | null;
  completed_at: string | null;
  duration_minutes: number;
  report_notes: string;
  proof_photos: string[];
  parts_used: PartUsage[];
  created_at: string;
}

export interface SparePart {
  id: number;
  sku: string;
  name: string;
  category: string;
  location_bin: string;
  quantity: number;
  min_threshold: number;
  unit_cost: number;
  supplier: string;
  updated_at: string;
}

export interface MaintenancePlan {
  id: number;
  equipment_id: number;
  equipment_code?: string;
  equipment_name?: string;
  equipment_location?: string;
  assigned_technician_id: number | null;
  technician_name?: string | null;
  title: string;
  frequency_days: number;
  next_due_date: string;
  last_executed_date: string | null;
  checklist: string[];
  active: boolean;
  created_at: string;
}

export interface GmaoStats {
  kpis: {
    totalEquipments: number;
    operationalEquipments: number;
    availabilityRate: number;
    openInterventions: number;
    urgentInterventions: number;
    completedThisMonth: number;
    mttrMinutes: number;
    lowStockCount: number;
    totalStockValue: number;
    preventiveShare: number;
  };
  byStatus: Array<{ status: string; count: number }>;
  byType: Array<{ type: string; count: number }>;
  monthlyActivity: Array<{ month: string; preventive: number; corrective: number; inspection: number }>;
  technicianWorkload: Array<{ name: string; active: number; completed: number; avgMinutes: number }>;
  criticalAlerts: Array<{
    id: number;
    kind: 'breakdown' | 'stock' | 'overdue_plan';
    title: string;
    detail: string;
  }>;
}
