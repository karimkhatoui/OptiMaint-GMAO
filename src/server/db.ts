import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ANNUAL_PLANNING_TASKS } from '../lib/annualPlanning.ts';
import { SITE_EQUIPMENTS } from './siteEquipments.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const TEMPLATES_DIR = path.resolve(DATA_DIR, 'templates');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}
if (!fs.existsSync(TEMPLATES_DIR)) {
  fs.mkdirSync(TEMPLATES_DIR, { recursive: true });
}

export const db = new Database(path.join(DATA_DIR, 'optimaint.db'));

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// 5 core relational tables: users, equipments, interventions, spare_parts, maintenance_plans
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'manager', 'technician')),
    specialty TEXT NOT NULL DEFAULT 'Maintenance générale',
    avatar_url TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS equipments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    barcode TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    location TEXT NOT NULL,
    manufacturer TEXT NOT NULL,
    model TEXT NOT NULL,
    serial_number TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('operational', 'maintenance', 'breakdown', 'retired')) DEFAULT 'operational',
    criticality TEXT NOT NULL CHECK(criticality IN ('high', 'medium', 'low')) DEFAULT 'medium',
    image_url TEXT,
    installed_at TEXT NOT NULL,
    last_maintenance_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS interventions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reference TEXT NOT NULL UNIQUE,
    equipment_id INTEGER NOT NULL REFERENCES equipments(id) ON DELETE CASCADE,
    technician_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    site_name TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL CHECK(type IN ('corrective', 'preventive', 'inspection')) DEFAULT 'corrective',
    priority TEXT NOT NULL CHECK(priority IN ('urgent', 'high', 'normal', 'low')) DEFAULT 'normal',
    status TEXT NOT NULL CHECK(status IN ('planned', 'in_progress', 'completed', 'cancelled')) DEFAULT 'planned',
    scheduled_date TEXT NOT NULL,
    started_at TEXT,
    completed_at TEXT,
    duration_minutes INTEGER NOT NULL DEFAULT 0,
    report_notes TEXT NOT NULL DEFAULT '',
    proof_photos_json TEXT NOT NULL DEFAULT '[]',
    parts_used_json TEXT NOT NULL DEFAULT '[]',
    corrective_pv_json TEXT NOT NULL DEFAULT '{}',
    preventive_n1_json TEXT NOT NULL DEFAULT '{}',
    preventive_n2_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS spare_parts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sku TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    location_bin TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 0,
    min_threshold INTEGER NOT NULL DEFAULT 5,
    unit_cost REAL NOT NULL DEFAULT 0,
    supplier TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS maintenance_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    equipment_id INTEGER NOT NULL REFERENCES equipments(id) ON DELETE CASCADE,
    assigned_technician_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    frequency_days INTEGER NOT NULL DEFAULT 30,
    next_due_date TEXT NOT NULL,
    last_executed_date TEXT,
    checklist_json TEXT NOT NULL DEFAULT '[]',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Idempotent column migration for existing SQLite databases
const interventionColumns = db.prepare('PRAGMA table_info(interventions)').all() as Array<{ name: string }>;
if (!interventionColumns.some((c) => c.name === 'corrective_pv_json')) {
  db.exec("ALTER TABLE interventions ADD COLUMN corrective_pv_json TEXT NOT NULL DEFAULT '{}'");
}
if (!interventionColumns.some((c) => c.name === 'preventive_n1_json')) {
  db.exec("ALTER TABLE interventions ADD COLUMN preventive_n1_json TEXT NOT NULL DEFAULT '{}'");
}
if (!interventionColumns.some((c) => c.name === 'preventive_n2_json')) {
  db.exec("ALTER TABLE interventions ADD COLUMN preventive_n2_json TEXT NOT NULL DEFAULT '{}'");
}
if (!interventionColumns.some((c) => c.name === 'site_name')) {
  db.exec("ALTER TABLE interventions ADD COLUMN site_name TEXT NOT NULL DEFAULT ''");
}

const planColumns = db.prepare('PRAGMA table_info(maintenance_plans)').all() as Array<{ name: string }>;
if (!planColumns.some((c) => c.name === 'task_code')) {
  db.exec("ALTER TABLE maintenance_plans ADD COLUMN task_code TEXT NOT NULL DEFAULT ''");
}
if (!planColumns.some((c) => c.name === 'task_type')) {
  db.exec("ALTER TABLE maintenance_plans ADD COLUMN task_type TEXT NOT NULL DEFAULT ''");
}
if (!planColumns.some((c) => c.name === 'periodicity')) {
  db.exec("ALTER TABLE maintenance_plans ADD COLUMN periodicity TEXT NOT NULL DEFAULT ''");
}
if (!planColumns.some((c) => c.name === 'schedule_slot')) {
  db.exec("ALTER TABLE maintenance_plans ADD COLUMN schedule_slot TEXT NOT NULL DEFAULT ''");
}
if (!planColumns.some((c) => c.name === 'is_custom_edited')) {
  db.exec('ALTER TABLE maintenance_plans ADD COLUMN is_custom_edited INTEGER NOT NULL DEFAULT 0');
}

db.exec(`
  CREATE TABLE IF NOT EXISTS planning_day_overrides (
    year INTEGER NOT NULL,
    week_number INTEGER NOT NULL,
    day_index INTEGER NOT NULL,
    task_code TEXT NOT NULL,
    site_code TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (year, week_number, day_index, task_code)
  );

  CREATE TABLE IF NOT EXISTS planning_cycle_overrides (
    cycle_key TEXT NOT NULL,
    day_index INTEGER NOT NULL,
    primary_sites TEXT NOT NULL,
    secondary_sites TEXT NOT NULL DEFAULT '',
    badges_note TEXT NOT NULL DEFAULT '',
    task_codes_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (cycle_key, day_index)
  );

  CREATE TABLE IF NOT EXISTS app_migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

export function getUploadsDir(): string {
  return UPLOADS_DIR;
}

export function getTemplatesDir(): string {
  return TEMPLATES_DIR;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function isBootstrapped(): boolean {
  const row = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
  return row.count > 0;
}

export function bootstrapWorkspace(params: {
  adminName: string;
  adminEmail: string;
  adminPassword: string;
  seedSampleData: boolean;
}): { adminId: number } {
  const tx = db.transaction(() => {
    const existing = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
    if (existing.count > 0) {
      throw new Error('ALREADY_INITIALIZED');
    }

    const adminHash = hashPassword(params.adminPassword);
    const adminRes = db
      .prepare(
        `INSERT INTO users (name, email, password_hash, role, specialty, avatar_url)
         VALUES (?, ?, ?, 'admin', 'Direction Maintenance', ?)`
      )
      .run(
        params.adminName.trim(),
        params.adminEmail.trim().toLowerCase(),
        adminHash,
        '/src/assets/images/avatar_tech_lead_1796127062868.jpg'
      );

    const adminId = Number(adminRes.lastInsertRowid);

    if (!params.seedSampleData) {
      return { adminId };
    }

    // Create 2 technician accounts sharing the initial setup password chosen by the admin
    const tech1Res = db
      .prepare(
        `INSERT INTO users (name, email, password_hash, role, specialty)
         VALUES (?, ?, ?, 'technician', ?)`
      )
      .run('Marc Lefèvre', 'marc.lefevre@optimaint.fr', hashPassword(params.adminPassword), 'Électromécanique & CNC');

    const tech2Res = db
      .prepare(
        `INSERT INTO users (name, email, password_hash, role, specialty)
         VALUES (?, ?, ?, 'technician', ?)`
      )
      .run('Nadia Benali', 'nadia.benali@optimaint.fr', hashPassword(params.adminPassword), 'CVC, Froid & Pneumatique');

    const tech1Id = Number(tech1Res.lastInsertRowid);
    const tech2Id = Number(tech2Res.lastInsertRowid);

    // Seed real site equipments from equipements.pdf first
    syncSiteEquipmentsInternal();

    const lookupEqId = (code: string): number => {
      const row = db.prepare('SELECT id FROM equipments WHERE UPPER(code) = ?').get(code.toUpperCase()) as
        | { id: number }
        | undefined;
      if (row) return row.id;
      const first = db.prepare('SELECT id FROM equipments ORDER BY id ASC LIMIT 1').get() as { id: number };
      return first.id;
    };

    const eq1 = lookupEqId('C10-CM-01');
    const eq2 = lookupEqId('Y23-SV-11');
    const eq3 = lookupEqId('Y23-ALIM1');
    const eq4 = lookupEqId('Y22-CM-71');
    const eq5 = lookupEqId('Y23-LC-01');
    const eq6 = lookupEqId('Y23-SW-01');

    // Seed 8 spare parts (including low stock items to trigger alerts)
    const insertPart = db.prepare(`
      INSERT INTO spare_parts (sku, name, category, location_bin, quantity, min_threshold, unit_cost, supplier)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const p1 = Number(
      insertPart.run('PCE-RLT-6205', 'Roulement à billes SKF 6205-2RS', 'Mécanique', 'Allée A · Casier 04', 3, 6, 24.5, 'SKF France').lastInsertRowid
    );
    const p2 = Number(
      insertPart.run('PCE-FLT-1622', 'Cartouche filtre huile compresseur', 'Filtration', 'Allée B · Casier 12', 2, 4, 68.0, 'Atlas Copco').lastInsertRowid
    );
    insertPart.run('PCE-CPR-9901', 'Capteur pression différentielle 0-16 bar', 'Instrumentation', 'Allée C · Casier 02', 1, 3, 145.0, 'Endress+Hauser');
    insertPart.run('PCE-CNT-LC1D', 'Contacteur tétrapolaire 40A 24V DC', 'Électrique', 'Allée D · Casier 09', 14, 5, 52.0, 'Rexel Pro');
    insertPart.run('PCE-CRR-HTD8', 'Courroie synchrone HTD 8M-1120', 'Transmission', 'Allée A · Casier 18', 7, 4, 39.9, 'Optibelt');
    insertPart.run('PCE-JNT-VIT4', 'Kit joints toriques Viton DN50', 'Étanchéité', 'Allée B · Casier 03', 18, 8, 19.5, 'Parker Hannifin');
    insertPart.run('PCE-FUS-63A', 'Fusible industriel aM 63A 500V (lot)', 'Électrique', 'Allée D · Casier 01', 10, 4, 28.0, 'Sonepar');
    insertPart.run('PCE-HUI-460', 'Huile synthétique compresseur Roto-Inject 20L', 'Lubrifiants', 'Zone Fûts · Rack 2', 3, 3, 215.0, 'TotalEnergies');

    // Seed sample interventions referencing site equipments
    const insertInt = db.prepare(`
      INSERT INTO interventions (
        reference, equipment_id, technician_id, site_name, title, description, type, priority, status,
        scheduled_date, started_at, completed_at, duration_minutes, report_notes, proof_photos_json, parts_used_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertInt.run(
      'INT-2026-041',
      eq3,
      tech2Id,
      'Y23 - LAVERIE + SECHAGE + DECHARGEMENT',
      'Alarme batterie onduleur Y23-ALIM1',
      'Contrôle autonomie et tension bus continu sur onduleur NeTYS RT 1800W.',
      'corrective',
      'urgent',
      'in_progress',
      '2026-12-01',
      '2026-12-01 08:15:00',
      null,
      45,
      'Vérification des modules batteries et test de bascule en cours.',
      '[]',
      '[]'
    );

    insertInt.run(
      'INT-2026-042',
      eq2,
      tech2Id,
      'Y23 - LAVERIE + SECHAGE + DECHARGEMENT',
      'Contrôle serveur GENETEC Y23-SV-11',
      'Vérification disques d’enregistrement, flux caméras et synchronisation NTP.',
      'preventive',
      'high',
      'planned',
      '2026-12-01',
      null,
      null,
      0,
      '',
      '[]',
      '[]'
    );

    insertInt.run(
      'INT-2026-043',
      eq1,
      tech1Id,
      'C10 - RECETTE 6',
      'Contrôle optique et motorisation Cam PTZ C10-CM-01',
      'Vérification preset PTZ, nettoyage bulle et contrôle alimentation PoE.',
      'inspection',
      'normal',
      'planned',
      '2026-12-02',
      null,
      null,
      0,
      '',
      '[]',
      '[]'
    );

    insertInt.run(
      'INT-2026-044',
      eq4,
      tech1Id,
      'Y22 - CALCINATION',
      'Recalibrage caméra thermique Y22-CM-71',
      'Nettoyage optique germanium et recalibration zone de détection thermique.',
      'corrective',
      'high',
      'planned',
      '2026-12-02',
      null,
      null,
      0,
      '',
      '[]',
      '[]'
    );

    insertInt.run(
      'INT-2026-038',
      eq5,
      tech1Id,
      'Y23 - LAVERIE + SECHAGE + DECHARGEMENT',
      'Remplacement lecteur badge BioLite Net Y23-LC-01',
      'Défaut lecture RFID détecté au contrôle d’accès.',
      'corrective',
      'high',
      'completed',
      '2026-11-24',
      '2026-11-24 09:00:00',
      '2026-11-24 10:50:00',
      110,
      'Lecteur contrôlé, connectique RS485 sécurisée et test badge OK.',
      '[]',
      JSON.stringify([{ part_id: p1, part_name: 'Roulement à billes SKF 6205-2RS', sku: 'PCE-RLT-6205', quantity: 1 }])
    );

    insertInt.run(
      'INT-2026-037',
      eq6,
      tech1Id,
      'Y23 - LAVERIE + SECHAGE + DECHARGEMENT',
      'Inspection Switch Agrégation Y23-SW-01',
      'Contrôle ports SFP fibre optique, redondance et ventilation baie.',
      'inspection',
      'normal',
      'completed',
      '2026-11-18',
      '2026-11-18 14:00:00',
      '2026-11-18 15:15:00',
      75,
      'Liens optiques nominaux, température interne 34°C.',
      '[]',
      JSON.stringify([{ part_id: p2, part_name: 'Cartouche filtre huile compresseur', sku: 'PCE-FLT-1622', quantity: 1 }])
    );

    syncAnnualPlanningTasksInternal();

    return { adminId };
  });

  return tx();
}

const SITE_EQUIPMENTS_MIGRATION_KEY = 'site_equipments_pdf_v1';

function pickReplacementCodeForLegacy(legacyCode: string, legacyName: string, legacyCategory: string): string {
  const hay = `${legacyCode} ${legacyName} ${legacyCategory}`.toLowerCase();
  if (hay.includes('thermique') || hay.includes('cam-05')) return 'Y23-CM-71';
  if (hay.includes('ptz') || hay.includes('cam-03') || hay.includes('cam-04')) return 'Y23-CM-01';
  if (hay.includes('cam') || hay.includes('hik')) return 'Y23-CM-11';
  if (hay.includes('coffret') || hay.includes('cof')) return 'Y23-BJ-72';
  if (hay.includes('utl') || hay.includes('tambour')) return 'Y23-UT-01';
  if (hay.includes('portatif')) return 'Y23-LC-34';
  if (hay.includes('gestion de badge') || hay.includes('imprimante')) return 'Y23-PC-31';
  if (hay.includes('badge') || hay.includes('lecteur')) return 'Y23-LC-01';
  if (hay.includes('master interphon')) return 'Y23-IC-51';
  if (hay.includes('interphon')) return 'Y23-IC-01';
  if (hay.includes('planar') || hay.includes('matrice')) return 'Y23-SV-110';
  if (hay.includes("mur d'image") || hay.includes('pst-03')) return 'Y23-PC-50';
  if (hay.includes('superviseur') || hay.includes('pst-05')) return 'Y23-PC-40';
  if (hay.includes('opérateur') || hay.includes('pst-04')) return 'Y23-PC-10';
  if (hay.includes('administrateur') || hay.includes('pst-01')) return 'Y23-PC-70';
  if (hay.includes('prysm')) return 'Y23-SV-21';
  if (hay.includes('genetec') || hay.includes('nvr')) return 'Y23-SV-11';
  if (hay.includes('acic')) return 'Y23-SV-01';
  if (hay.includes('dss')) return 'Y23-SV-61';
  if (hay.includes('switch agr') || hay.includes('swi-02')) return 'Y23-SW-01';
  if (hay.includes('cœur') || hay.includes('coeur') || hay.includes('res-01')) return 'Y23-RT-252';
  if (hay.includes('switch')) return 'C10-SW-03';
  if (hay.includes('onduleur') || hay.includes('ond-01')) return 'Y23-ALIM1';
  if (hay.includes('antenne')) return 'C10-AN-01';
  return 'C10-CM-01';
}

function syncSiteEquipmentsInternal(): void {
  const migrationDone = db
    .prepare('SELECT 1 FROM app_migrations WHERE name = ?')
    .get(SITE_EQUIPMENTS_MIGRATION_KEY);
  if (migrationDone) {
    return;
  }

  const pdfCodes = new Set(SITE_EQUIPMENTS.map((e) => e.code.toUpperCase()));
  const existingLegacy = db
    .prepare('SELECT id, code, barcode, name, category FROM equipments')
    .all() as Array<{ id: number; code: string; barcode: string; name: string; category: string }>;

  // Release any barcode collisions from legacy equipments that will be removed
  const clearLegacyBarcode = db.prepare('UPDATE equipments SET barcode = ? WHERE id = ?');
  for (const row of existingLegacy) {
    if (!pdfCodes.has(row.code.trim().toUpperCase())) {
      clearLegacyBarcode.run(`LEGACY-${row.id}-${row.barcode}`, row.id);
    }
  }

  const upsertEquip = db.prepare(`
    INSERT INTO equipments (
      code, barcode, name, category, location, manufacturer, model, serial_number,
      status, criticality, image_url, installed_at, last_maintenance_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'operational', ?, NULL, '2025-01-15', NULL)
    ON CONFLICT(code) DO UPDATE SET
      barcode = excluded.barcode,
      name = excluded.name,
      category = excluded.category,
      location = excluded.location,
      manufacturer = excluded.manufacturer,
      model = excluded.model,
      serial_number = excluded.serial_number,
      criticality = excluded.criticality
  `);

  for (const eq of SITE_EQUIPMENTS) {
    upsertEquip.run(
      eq.code,
      eq.barcode,
      eq.name,
      eq.category,
      eq.location,
      eq.manufacturer,
      eq.model,
      eq.serialNumber,
      eq.criticality
    );
  }

  // Build map from UPPER(code) -> new equipment id
  const idByCode = new Map<string, number>();
  for (const r of db.prepare('SELECT id, code FROM equipments').all() as Array<{ id: number; code: string }>) {
    idByCode.set(r.code.trim().toUpperCase(), r.id);
  }

  const fallbackNewId = idByCode.get('C10-CM-01') ?? Array.from(idByCode.values())[0];

  // Remap interventions and maintenance_plans pointing to legacy equipments before deleting them
  if (fallbackNewId) {
    const remapInterventions = db.prepare('UPDATE interventions SET equipment_id = ? WHERE equipment_id = ?');
    const remapPlans = db.prepare('UPDATE maintenance_plans SET equipment_id = ? WHERE equipment_id = ?');
    const deleteLegacy = db.prepare('DELETE FROM equipments WHERE id = ?');

    for (const row of existingLegacy) {
      if (pdfCodes.has(row.code.trim().toUpperCase())) continue;
      const targetCode = pickReplacementCodeForLegacy(row.code, row.name, row.category);
      const targetId = idByCode.get(targetCode.toUpperCase()) ?? fallbackNewId;
      remapInterventions.run(targetId, row.id);
      remapPlans.run(targetId, row.id);
      deleteLegacy.run(row.id);
    }
  }

  db.prepare('INSERT INTO app_migrations (name) VALUES (?)').run(SITE_EQUIPMENTS_MIGRATION_KEY);
}

function syncAnnualPlanningTasksInternal(): void {
  const equipmentRows = db.prepare('SELECT id, code FROM equipments ORDER BY id ASC').all() as Array<{
    id: number;
    code: string;
  }>;
  if (equipmentRows.length === 0) return;

  const eqIdByCode = new Map<string, number>();
  for (const row of equipmentRows) {
    eqIdByCode.set(row.code.trim().toUpperCase(), row.id);
  }
  const fallbackEqId = equipmentRows[0].id;

  const existingByCode = new Map<string, number>();
  for (const r of db
    .prepare("SELECT id, task_code FROM maintenance_plans WHERE task_code != ''")
    .all() as Array<{ id: number; task_code: string }>) {
    existingByCode.set(r.task_code.trim(), r.id);
  }

  const defaultDueForSlot = (slot: string): { freq: number; due: string } => {
    switch (slot) {
      case 'VS_M_SITE_SPLIT':
      case 'VS_M_PCS':
        return { freq: 30, due: '2026-12-03' };
      case 'CA_M_CAIC':
      case 'CA_M_SITE_SPLIT':
      case 'CA_M_PCS':
        return { freq: 30, due: '2026-12-10' };
      case 'VS_BI':
        return { freq: 15, due: '2026-12-03' };
      case 'CA_BI':
        return { freq: 15, due: '2026-12-10' };
      case 'SEMI_ANNUAL':
        return { freq: 180, due: '2026-12-03' };
      default:
        return { freq: 30, due: '2026-12-03' };
    }
  };

  const insertPlan = db.prepare(`
    INSERT INTO maintenance_plans (
      equipment_id, assigned_technician_id, title, frequency_days, next_due_date, last_executed_date,
      checklist_json, active, task_code, task_type, periodicity, schedule_slot
    ) VALUES (?, NULL, ?, ?, ?, NULL, ?, 1, ?, ?, ?, ?)
  `);

  const updatePlan = db.prepare(`
    UPDATE maintenance_plans
    SET equipment_id = ?, title = ?, frequency_days = ?, checklist_json = ?,
        task_type = ?, periodicity = ?, schedule_slot = ?
    WHERE id = ? AND COALESCE(is_custom_edited, 0) = 0
  `);

  for (const task of ANNUAL_PLANNING_TASKS) {
    const eqId = eqIdByCode.get(task.equipmentCode.toUpperCase()) ?? fallbackEqId;
    const { freq, due } = defaultDueForSlot(task.scheduleSlot);
    const title = `${task.taskCode} · ${task.description}`;
    const checklist = [
      `Type : ${task.taskType}`,
      `Périodicité : ${task.periodicity}`,
      `Sites : ${task.siteScope}`,
      task.description,
    ];
    const existingId = existingByCode.get(task.taskCode);
    if (existingId) {
      updatePlan.run(
        eqId,
        title,
        freq,
        JSON.stringify(checklist),
        task.taskType,
        task.periodicity,
        task.scheduleSlot,
        existingId
      );
    } else {
      insertPlan.run(
        eqId,
        title,
        freq,
        due,
        JSON.stringify(checklist),
        task.taskCode,
        task.taskType,
        task.periodicity,
        task.scheduleSlot
      );
    }
  }
}

const syncAttachedEquipmentsTx = db.transaction(() => {
  syncSiteEquipmentsInternal();
  syncAnnualPlanningTasksInternal();
});

syncAttachedEquipmentsTx();

