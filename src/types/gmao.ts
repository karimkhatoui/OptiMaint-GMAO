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

export interface CorrectivePvDocuments {
  autorisation_travail: boolean;
  fi: boolean;
  pth: boolean;
  fpr: boolean;
  analyse_risques_hauteur: boolean;
  fiche_recul_hauteur: boolean;
}

export interface CorrectivePvData {
  ticket_number: string;
  site: string;
  requester: string;
  request_date: string;
  request_time: string;
  responsible: string;
  intervention_date: string;
  intervention_time: string;
  intervention_category: 'videosurveillance' | 'access_control' | 'other' | '';
  intervention_category_other: string;
  equipment_denomination: string;
  equipment_serial: string;
  equipment_brand_model: string;
  malfunction_nature: string;
  safety_instructions: string;
  documents: CorrectivePvDocuments;
  state_on_arrival: string;
  failure_cause_type: 'voluntary_damage' | 'other' | '';
  failure_cause_detail: string;
  maintenance_chronology: string;
  verification_results: string;
  could_be_anticipated: 'yes' | 'no' | '';
  state_after_intervention: string;
  observations: string;
  gti: string;
  gtr: string;
  end_date: string;
  end_time: string;
  visa_edet: string;
  visa_ocp: string;
}

export interface PreventiveN1Data {
  unit_code: string;
  ticket_number: string;
  location: string;
  technician_name: string;
  intervention_date: string;
  arrival_time: string;
  end_time: string;
  equipments_list: string[];
  malfunction_nature: string;
  state_on_arrival: string;
  actions_chronology: string;
  inspection_results: string;
  corrective_work_needed: string;
  state_after_intervention: string;
  returned_to_contractor: string;
  observations: string;
  visa_ocp: string;
}

export interface PreventiveN2PartRow {
  quantity: string;
  designation: string;
  manufacturer: string;
  ref_sn: string;
  remark: string;
}

export interface PreventiveN2Data {
  equipment_group?: 'videosurveillance' | 'access_control';
  ticket_number: string;
  site: string;
  site_extra: string;
  intervention_date: string;
  start_time: string;
  end_time: string;
  nature_header: string;
  nature_items: string[];
  safety_instructions: string[];
  parts_rows: PreventiveN2PartRow[];
  results: string;
  visa_ocp: string;
  visa_edet: string;
}

export interface Intervention {
  id: number;
  reference: string;
  equipment_id: number;
  site_name?: string;
  equipment_code?: string;
  equipment_name?: string;
  equipment_location?: string;
  equipment_barcode?: string;
  equipment_image?: string | null;
  equipment_serial?: string;
  equipment_manufacturer?: string;
  equipment_model?: string;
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
  corrective_pv?: CorrectivePvData | null;
  preventive_n1?: PreventiveN1Data | null;
  preventive_n2?: PreventiveN2Data | null;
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
  task_code?: string;
  task_type?: string;
  periodicity?: string;
  schedule_slot?: string;
  created_at: string;
}

export interface PlanningTemplate {
  id: string;
  name: string;
  level: string;
  filename: string;
  row_count: number;
  columns: string[];
  created_at: string;
}

export interface PlanningDayOverride {
  year: number;
  week_number: number;
  day_index: 1 | 2 | 3 | 4 | 5;
  task_code: string;
  site_code: string;
}

export interface PlanningCycleOverride {
  cycle_key: 'VS_1' | 'CA_1' | 'VS_2' | 'CA_2';
  day_index: 1 | 2 | 3 | 4 | 5;
  primary_sites: string;
  secondary_sites: string;
  badges_note: string;
  task_codes: string[];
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
