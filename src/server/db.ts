import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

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

    // Seed 6 industrial equipments
    const insertEquip = db.prepare(`
      INSERT INTO equipments (code, barcode, name, category, location, manufacturer, model, serial_number, status, criticality, image_url, installed_at, last_maintenance_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const eq1 = Number(
      insertEquip.run(
        'EQ-CNC-01',
        '3760012450018',
        'Centre d’usinage 5 axes DMU 60',
        'Usinage',
        'Atelier A · Travée 2',
        'DMG Mori',
        'DMU 60 eVo',
        'SN-DMG-88412',
        'operational',
        'high',
        '/src/assets/images/equip_cnc_lathe_1796127062034.jpg',
        '2022-03-14',
        '2026-11-12'
      ).lastInsertRowid
    );

    const eq2 = Number(
      insertEquip.run(
        'EQ-CMP-02',
        '3760012450025',
        'Compresseur à vis GA 75 VSD+',
        'Pneumatique',
        'Salle des Utilités · Nord',
        'Atlas Copco',
        'GA 75 VSD+',
        'SN-AC-41095',
        'maintenance',
        'high',
        '/src/assets/images/equip_compressor_1796127061905.jpg',
        '2021-07-08',
        '2026-10-20'
      ).lastInsertRowid
    );

    const eq3 = Number(
      insertEquip.run(
        'EQ-CVC-03',
        '3760012450032',
        'Groupe froid eau glacée Trane',
        'CVC / Froid',
        'Toiture Technique · Zone B',
        'Trane',
        'RTHD Evo 450',
        'SN-TR-20934',
        'breakdown',
        'high',
        '/src/assets/images/equip_hvac_chiller_1796127063138.jpg',
        '2020-05-19',
        '2026-09-02'
      ).lastInsertRowid
    );

    const eq4 = Number(
      insertEquip.run(
        'EQ-ROB-04',
        '3760012450049',
        'Cellule robotisée KR 16 & Convoyeur',
        'Robotique',
        'Ligne Assemblage 1',
        'KUKA',
        'KR 16 R1610',
        'SN-KK-77301',
        'operational',
        'high',
        '/src/assets/images/equip_conveyor_robot_1796127063273.jpg',
        '2023-01-22',
        '2026-11-18'
      ).lastInsertRowid
    );

    const eq5 = Number(
      insertEquip.run(
        'EQ-TGBT-05',
        '3760012450056',
        'Armoire TGBT Principale 630A',
        'Électrique',
        'Local TGBT · Sous-station',
        'Schneider Electric',
        'PrismaSeT P',
        'SN-SE-55210',
        'operational',
        'medium',
        null,
        '2021-11-03',
        '2026-11-05'
      ).lastInsertRowid
    );

    const eq6 = Number(
      insertEquip.run(
        'EQ-POMP-06',
        '3760012450063',
        'Station de pompage hydraulique HP',
        'Pneumatique',
        'Atelier B · Presse 4',
        'Bosch Rexroth',
        'CytroBox 15kW',
        'SN-BR-19402',
        'operational',
        'medium',
        null,
        '2024-02-11',
        '2026-10-30'
      ).lastInsertRowid
    );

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

    // Seed 8 interventions across planned, in_progress, completed
    const insertInt = db.prepare(`
      INSERT INTO interventions (
        reference, equipment_id, technician_id, title, description, type, priority, status,
        scheduled_date, started_at, completed_at, duration_minutes, report_notes, proof_photos_json, parts_used_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertInt.run(
      'INT-2026-041',
      eq3,
      tech2Id,
      'Défaut haute pression circuit frigorifique B',
      'Arrêt sécurité HP sur groupe froid Trane. Contrôle condenseur, pressostat HP et charge fluide.',
      'corrective',
      'urgent',
      'in_progress',
      '2026-12-01',
      '2026-12-01 08:15:00',
      null,
      45,
      'Encrassement sévère batterie condenseur détecté. Nettoyage haute pression en cours avant réarmement.',
      '[]',
      '[]'
    );

    insertInt.run(
      'INT-2026-042',
      eq2,
      tech2Id,
      'Vidange huile et remplacement séparateur 4000h',
      'Maintenance préventive périodique 4000h compresseur GA 75 VSD+.',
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
      'Contrôle géométrie broche et jeux axe Z',
      'Vérification faux-rond cône HSK-A63 et lubrification glissières linéaires.',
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
      'Calibration zéro axes A1-A6 et graissage réducteurs',
      'Recalibrage suite micro-collision préhenseur poste 2.',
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
      eq1,
      tech1Id,
      'Remplacement roulement pompe arrosage HP',
      'Bruit anormal détecté lors du cycle d’usinage lot 412.',
      'corrective',
      'high',
      'completed',
      '2026-11-24',
      '2026-11-24 09:00:00',
      '2026-11-24 10:50:00',
      110,
      'Roulement 6205 remplacé, test étanchéité 40 bar OK sans vibration.',
      '[]',
      JSON.stringify([{ part_id: p1, part_name: 'Roulement à billes SKF 6205-2RS', sku: 'PCE-RLT-6205', quantity: 2 }])
    );

    insertInt.run(
      'INT-2026-037',
      eq5,
      tech1Id,
      'Thermographie infrarouge TGBT 630A',
      'Campagne réglementaire annuelle d’inspection thermographique des jeux de barres.',
      'inspection',
      'normal',
      'completed',
      '2026-11-18',
      '2026-11-18 14:00:00',
      '2026-11-18 15:15:00',
      75,
      'Aucun point chaud critique relevé (max 41°C sur départ Q4). Resserrage couple vérifié.',
      '[]',
      '[]'
    );

    insertInt.run(
      'INT-2026-036',
      eq2,
      tech2Id,
      'Changement cartouche filtre huile intermédiaire',
      'Maintenance préventive 2000h sur circuit de lubrification.',
      'preventive',
      'normal',
      'completed',
      '2026-10-20',
      '2026-10-20 10:30:00',
      '2026-10-20 11:25:00',
      55,
      'Cartouche remplacée, appoint huile effectué, pression nominale 7.2 bar.',
      '[]',
      JSON.stringify([{ part_id: p2, part_name: 'Cartouche filtre huile compresseur', sku: 'PCE-FLT-1622', quantity: 1 }])
    );

    insertInt.run(
      'INT-2026-035',
      eq6,
      tech1Id,
      'Purge circuit hydraulique & contrôle accumulateur',
      'Contrôle pression azote et niveau réservoir hydraulique.',
      'preventive',
      'low',
      'completed',
      '2026-10-30',
      '2026-10-30 08:00:00',
      '2026-10-30 09:05:00',
      65,
      'Pression précharge accumulateur vérifiée à 90 bar. RAS.',
      '[]',
      '[]'
    );

    // Seed 4 preventive maintenance plans
    const insertPlan = db.prepare(`
      INSERT INTO maintenance_plans (equipment_id, assigned_technician_id, title, frequency_days, next_due_date, last_executed_date, checklist_json, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    `);

    insertPlan.run(
      eq1,
      tech1Id,
      'Inspection mensuelle broche & niveau lubrifiant CNC',
      30,
      '2026-12-12',
      '2026-11-12',
      JSON.stringify(['Contrôle niveau centrale de graissage', 'Nettoyage filtres armoire électrique', 'Vérification pression air d’étanchéité broche'])
    );

    insertPlan.run(
      eq2,
      tech2Id,
      'Entretien trimestriel compresseur GA 75 VSD+',
      90,
      '2026-12-01',
      '2026-09-02',
      JSON.stringify(['Remplacement filtre huile & séparateur', 'Contrôle tension courroie/accouplement', 'Purge condensats et test soupape sécurité'])
    );

    insertPlan.run(
      eq3,
      tech2Id,
      'Contrôle semestriel étanchéité fluide frigorigène',
      180,
      '2026-11-28',
      '2026-06-01',
      JSON.stringify(['Détection fuite électronique sur raccords', 'Nettoyage condenseur à ailettes', 'Relevé ΔT évaporateur'])
    );

    insertPlan.run(
      eq4,
      tech1Id,
      'Vérification préventive cellule robotisée KUKA',
      60,
      '2026-12-18',
      '2026-10-18',
      JSON.stringify(['Test arrêt d’urgence et barrières immatérielles', 'Inspection faisceau dress-pack', 'Contrôle jeu préhenseur pneumatique'])
    );

    syncAttachedEquipmentsInternal();

    return { adminId };
  });

  return tx();
}

interface SeedEquipmentDef {
  code: string;
  barcode: string;
  name: string;
  category: string;
  location: string;
  manufacturer: string;
  model: string;
  serialNumber: string;
  criticality: 'high' | 'medium' | 'low';
}

const PARK_EQUIPMENTS: SeedEquipmentDef[] = [
  { code: 'EQ-ANT-01', barcode: '3760012460001', name: 'Antenne', category: 'Réseau & Radio', location: 'Mât Technique · Extérieur', manufacturer: 'Cisco / Ubiquiti', model: 'ANT-EXT-5G', serialNumber: 'SN-ANT-1001', criticality: 'medium' },
  { code: 'EQ-ANT-02', barcode: '3760012460002', name: 'Antenne Bus', category: 'Réseau & Radio', location: 'Quai & Dépôt Bus', manufacturer: 'Siretta', model: 'ANT-MOB-MIMO', serialNumber: 'SN-ANT-1002', criticality: 'medium' },
  { code: 'EQ-CAM-01', barcode: '3760012460003', name: 'Cam Fixe', category: 'Vidéosurveillance', location: 'Zone Exploitation · Générale', manufacturer: 'Hikvision', model: 'DS-2CD2T47G2', serialNumber: 'SN-CAM-1003', criticality: 'medium' },
  { code: 'EQ-CAM-02', barcode: '3760012460004', name: 'Cam Fixe -1,13', category: 'Vidéosurveillance', location: 'Sous-sol · Niveau -1,13', manufacturer: 'Hikvision', model: 'DS-2CD2143G2', serialNumber: 'SN-CAM-1004', criticality: 'medium' },
  { code: 'EQ-CAM-03', barcode: '3760012460005', name: 'Cam PTZ', category: 'Vidéosurveillance', location: 'Parvis & Accès Principal', manufacturer: 'Hikvision', model: 'DS-2DF8425IX', serialNumber: 'SN-CAM-1005', criticality: 'high' },
  { code: 'EQ-CAM-04', barcode: '3760012460006', name: 'Cam PTZ -1,47', category: 'Vidéosurveillance', location: 'Sous-sol · Niveau -1,47', manufacturer: 'Hikvision', model: 'DS-2DF8225IH', serialNumber: 'SN-CAM-1006', criticality: 'medium' },
  { code: 'EQ-CAM-05', barcode: '3760012460007', name: 'Cam Thermique', category: 'Vidéosurveillance', location: 'Périmètre Sensible', manufacturer: 'Hikvision', model: 'DS-2TD2636B', serialNumber: 'SN-CAM-1007', criticality: 'high' },
  { code: 'EQ-RES-01', barcode: '3760012460008', name: 'Cœur de réseau', category: 'Réseau & Radio', location: 'Baie Serveurs · Salle IT', manufacturer: 'Cisco', model: 'Catalyst 9500', serialNumber: 'SN-RES-1008', criticality: 'high' },
  { code: 'EQ-COF-01', barcode: '3760012460009', name: 'Coffret', category: 'Énergie & Coffrets', location: 'Locaux Techniques', manufacturer: 'Legrand', model: 'Coffret Terrain IP66', serialNumber: 'SN-COF-1009', criticality: 'medium' },
  { code: 'EQ-DSS-01', barcode: '3760012460010', name: 'DSS-DigitalSurveillanceSystem', category: 'Vidéosurveillance', location: 'Salle Serveurs · Rack A', manufacturer: 'Dahua / DSS', model: 'DSS Pro', serialNumber: 'SN-DSS-1010', criticality: 'high' },
  { code: 'EQ-INT-01', barcode: '3760012460011', name: 'Interphone', category: 'Interphonie', location: 'Points d’accès & Bornes', manufacturer: 'Commend', model: 'WS 200V IP', serialNumber: 'SN-INT-1011', criticality: 'medium' },
  { code: 'EQ-BAD-01', barcode: '3760012460012', name: 'Lecteur Badge', category: 'Contrôle d’accès', location: 'Portes & Portiques', manufacturer: 'STid', model: 'Architect Blue', serialNumber: 'SN-BAD-1012', criticality: 'medium' },
  { code: 'EQ-BAD-02', barcode: '3760012460013', name: 'Lecteur Badge Portatif', category: 'Contrôle d’accès', location: 'Sûreté & Contrôle Mobile', manufacturer: 'Coppernic', model: 'C-One² RFID', serialNumber: 'SN-BAD-1013', criticality: 'low' },
  { code: 'EQ-VM-01', barcode: '3760012460014', name: 'Machine Virtuelle Conf Reseau / DSS-DigitalSurveillanceSystem', category: 'Serveurs & VM', location: 'Cluster Hyperviseur · Rack A', manufacturer: 'VMware', model: 'VM vSphere', serialNumber: 'SN-VM-1014', criticality: 'high' },
  { code: 'EQ-VM-02', barcode: '3760012460015', name: 'Machine Virtuelle Poste Distant', category: 'Serveurs & VM', location: 'Cluster Hyperviseur · Rack A', manufacturer: 'VMware', model: 'VM VDI Distant', serialNumber: 'SN-VM-1015', criticality: 'high' },
  { code: 'EQ-INT-02', barcode: '3760012460016', name: 'Master Interphonie', category: 'Interphonie', location: 'PCC · Pupitre Exploitation', manufacturer: 'Commend', model: 'EE 980A', serialNumber: 'SN-INT-1016', criticality: 'high' },
  { code: 'EQ-MAT-01', barcode: '3760012460017', name: 'Matrice PLANAR G2', category: 'Postes & Supervision', location: 'PCC · Mur d’images', manufacturer: 'Planar', model: 'Clarity Matrix G2', serialNumber: 'SN-MAT-1017', criticality: 'high' },
  { code: 'EQ-MOD-01', barcode: '3760012460018', name: 'Modem Wifi Bus', category: 'Réseau & Radio', location: 'Parc Véhicules / Bus', manufacturer: 'Sierra Wireless', model: 'AirLink MP70', serialNumber: 'SN-MOD-1018', criticality: 'medium' },
  { code: 'EQ-NVR-01', barcode: '3760012460019', name: 'NVR Hikvision', category: 'Vidéosurveillance', location: 'Baie Vidéo · Salle IT', manufacturer: 'Hikvision', model: 'DS-9664NI-M8', serialNumber: 'SN-NVR-1019', criticality: 'high' },
  { code: 'EQ-OND-01', barcode: '3760012460020', name: 'Onduleur', category: 'Énergie & Coffrets', location: 'Local Onduleurs & Baies', manufacturer: 'APC / Eaton', model: 'Smart-UPS SRT 10kVA', serialNumber: 'SN-OND-1020', criticality: 'high' },
  { code: 'EQ-PC-01', barcode: '3760012460021', name: 'PC KHATOUI', category: 'Postes & Supervision', location: 'Bureaux Techniques', manufacturer: 'Dell', model: 'OptiPlex 7010', serialNumber: 'SN-PC-1021', criticality: 'medium' },
  { code: 'EQ-PC-02', barcode: '3760012460022', name: 'PC Rouyett', category: 'Postes & Supervision', location: 'Bureaux Techniques', manufacturer: 'Dell', model: 'OptiPlex 7010', serialNumber: 'SN-PC-1022', criticality: 'medium' },
  { code: 'EQ-BAD-03', barcode: '3760012460023', name: 'Poste Gestion de Badge', category: 'Contrôle d’accès', location: 'Accueil & Sûreté', manufacturer: 'HP', model: 'EliteDesk 800', serialNumber: 'SN-PST-1023', criticality: 'medium' },
  { code: 'EQ-PST-01', barcode: '3760012460024', name: 'Poste Administrateur', category: 'Postes & Supervision', location: 'PCC · Salle Technique', manufacturer: 'HP', model: 'Z2 Workstation', serialNumber: 'SN-PST-1024', criticality: 'high' },
  { code: 'EQ-PST-02', barcode: '3760012460025', name: 'Poste distant', category: 'Postes & Supervision', location: 'Station Distante', manufacturer: 'Dell', model: 'Precision 3460', serialNumber: 'SN-PST-1025', criticality: 'medium' },
  { code: 'EQ-PST-03', barcode: '3760012460026', name: "Poste mur d'image", category: 'Postes & Supervision', location: 'PCC · Pupitre Central', manufacturer: 'HP', model: 'Z4 G5 Workstation', serialNumber: 'SN-PST-1026', criticality: 'high' },
  { code: 'EQ-PST-04', barcode: '3760012460027', name: 'Poste Opérateur', category: 'Postes & Supervision', location: 'PCC · Exploitation', manufacturer: 'HP', model: 'Z2 G9 Workstation', serialNumber: 'SN-PST-1027', criticality: 'high' },
  { code: 'EQ-PST-05', barcode: '3760012460028', name: 'Poste Superviseur', category: 'Postes & Supervision', location: 'PCC · Supervision', manufacturer: 'HP', model: 'Z2 G9 Workstation', serialNumber: 'SN-PST-1028', criticality: 'high' },
  { code: 'EQ-SRV-01', barcode: '3760012460029', name: 'Server ACIC', category: 'Serveurs & VM', location: 'Baie Serveurs · Rack B', manufacturer: 'ACIC / Dell', model: 'PowerEdge R650', serialNumber: 'SN-SRV-1029', criticality: 'high' },
  { code: 'EQ-SRV-02', barcode: '3760012460030', name: 'Server DNS', category: 'Serveurs & VM', location: 'Baie Serveurs · Rack A', manufacturer: 'Dell', model: 'PowerEdge R450', serialNumber: 'SN-SRV-1030', criticality: 'high' },
  { code: 'EQ-SRV-03', barcode: '3760012460031', name: 'Server GENETEC', category: 'Serveurs & VM', location: 'Baie Serveurs · Rack B', manufacturer: 'Genetec', model: 'Streamvault SV-2040E', serialNumber: 'SN-SRV-1031', criticality: 'high' },
  { code: 'EQ-SRV-04', barcode: '3760012460032', name: 'Server Hikcentral', category: 'Serveurs & VM', location: 'Baie Serveurs · Rack B', manufacturer: 'Hikvision', model: 'HikCentral Pro', serialNumber: 'SN-SRV-1032', criticality: 'high' },
  { code: 'EQ-SRV-05', barcode: '3760012460033', name: 'Server Interphonie', category: 'Serveurs & VM', location: 'Baie Serveurs · Rack A', manufacturer: 'Commend', model: 'VirtuoSIS', serialNumber: 'SN-SRV-1033', criticality: 'high' },
  { code: 'EQ-SRV-06', barcode: '3760012460034', name: 'Server PRYSM', category: 'Serveurs & VM', location: 'Baie Serveurs · Rack A', manufacturer: 'Prysm', model: 'AppVision PSIM', serialNumber: 'SN-SRV-1034', criticality: 'high' },
  { code: 'EQ-SRV-07', barcode: '3760012460035', name: 'Server SMS', category: 'Serveurs & VM', location: 'Baie Serveurs · Rack A', manufacturer: 'Dell', model: 'Passerelle SMS Pro', serialNumber: 'SN-SRV-1035', criticality: 'medium' },
  { code: 'EQ-SRV-08', barcode: '3760012460036', name: 'Server VIGIDEV', category: 'Serveurs & VM', location: 'Baie Serveurs · Rack B', manufacturer: 'Vigidev', model: 'VigiServer Core', serialNumber: 'SN-SRV-1036', criticality: 'high' },
  { code: 'EQ-SWI-01', barcode: '3760012460037', name: 'Switch', category: 'Réseau & Radio', location: 'Baies de Brassage', manufacturer: 'Cisco', model: 'Catalyst 9200L', serialNumber: 'SN-SWI-1037', criticality: 'medium' },
  { code: 'EQ-SWI-02', barcode: '3760012460038', name: 'Switch Agrégation', category: 'Réseau & Radio', location: 'Baie Principale · Salle IT', manufacturer: 'Cisco', model: 'Catalyst 9300X', serialNumber: 'SN-SWI-1038', criticality: 'high' },
  { code: 'EQ-UTL-01', barcode: '3760012460039', name: 'UTL', category: 'Contrôle d’accès', location: 'Locaux Techniques · Zones', manufacturer: 'Til / Nedap', model: 'Unité Traitement Local', serialNumber: 'SN-UTL-1039', criticality: 'high' },
  { code: 'EQ-WEB-01', barcode: '3760012460040', name: 'WEB SERVICE', category: 'Serveurs & VM', location: 'Cluster Hyperviseur · DMZ', manufacturer: 'Linux / Nginx', model: 'API Web Service', serialNumber: 'SN-WEB-1040', criticality: 'high' },
  { code: 'EQ-N1-01', barcode: '3760012460041', name: 'Portail', category: 'Périmètre & Accès N1', location: 'Calcination · Accès Site', manufacturer: 'Standard Industriel', model: 'Portail Sécurité', serialNumber: 'SN-N1-1041', criticality: 'medium' },
  { code: 'EQ-N1-02', barcode: '3760012460042', name: 'Barrière', category: 'Périmètre & Accès N1', location: 'Calcination · Contrôle Accès', manufacturer: 'FAAC / CAME', model: 'Barrière Levante Auto', serialNumber: 'SN-N1-1042', criticality: 'medium' },
  { code: 'EQ-N1-03', barcode: '3760012460043', name: 'Portails coulissant/Battant', category: 'Périmètre & Accès N1', location: 'Calcination · Périmètre', manufacturer: 'Standard Industriel', model: 'Motorisation Coulissant/Battant', serialNumber: 'SN-N1-1043', criticality: 'medium' },
  { code: 'EQ-N1-04', barcode: '3760012460044', name: 'Fil Barbelé', category: 'Périmètre & Accès N1', location: 'Calcination · Clôture Périmétrique', manufacturer: 'Sécurité Périmètre', model: 'Concertina / Barbelé', serialNumber: 'SN-N1-1044', criticality: 'low' },
  { code: 'EQ-N1-05', barcode: '3760012460045', name: "Poste d'accueil", category: 'Périmètre & Accès N1', location: 'Calcination · Entrée Principale', manufacturer: 'Modulaire Sécurité', model: 'Poste Garde / Accueil', serialNumber: 'SN-N1-1045', criticality: 'medium' },
];

function normalizeEquipmentKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function syncAttachedEquipmentsInternal(): void {
  const existingRows = db.prepare('SELECT code, barcode, name FROM equipments').all() as Array<{
    code: string;
    barcode: string;
    name: string;
  }>;

  const existingCodes = new Set(existingRows.map((r) => r.code.trim().toUpperCase()));
  const existingBarcodes = new Set(existingRows.map((r) => r.barcode.trim()));
  const existingNames = new Set(existingRows.map((r) => normalizeEquipmentKey(r.name)));

  const insertEquip = db.prepare(`
    INSERT INTO equipments (
      code, barcode, name, category, location, manufacturer, model, serial_number,
      status, criticality, image_url, installed_at, last_maintenance_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'operational', ?, NULL, '2025-01-15', NULL)
  `);

  for (const eq of PARK_EQUIPMENTS) {
    if (
      existingCodes.has(eq.code.toUpperCase()) ||
      existingBarcodes.has(eq.barcode) ||
      existingNames.has(normalizeEquipmentKey(eq.name))
    ) {
      continue;
    }
    insertEquip.run(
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
    existingCodes.add(eq.code.toUpperCase());
    existingBarcodes.add(eq.barcode);
    existingNames.add(normalizeEquipmentKey(eq.name));
  }
}

const syncAttachedEquipmentsTx = db.transaction(() => {
  syncAttachedEquipmentsInternal();
});

syncAttachedEquipmentsTx();

