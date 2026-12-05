import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import {
  bootstrapWorkspace,
  db,
  getTemplatesDir,
  getUploadsDir,
  hashPassword,
  isBootstrapped,
  verifyPassword,
} from './src/server/db.ts';

const PORT = 3000;
const JWT_SECRET = process.env.JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

interface JwtPayload {
  sub: number;
  email: string;
  role: 'admin' | 'manager' | 'technician';
  name: string;
}

interface AuthedRequest extends Request {
  user?: JwtPayload;
}

function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '12h' });
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentification requise' });
    return;
  }
  const token = authHeader.slice(7).trim();
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as unknown as JwtPayload;
    if (!decoded || typeof decoded.sub !== 'number') {
      res.status(401).json({ error: 'Jeton invalide' });
      return;
    }
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Session expirée ou invalide' });
  }
}

function requireManager(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || (req.user.role !== 'admin' && req.user.role !== 'manager')) {
    res.status(403).json({ error: 'Accès réservé aux responsables maintenance' });
    return;
  }
  next();
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function formatInterventionRow(row: Record<string, unknown>) {
  const parsedPv = safeJsonParse<Record<string, unknown>>(row.corrective_pv_json as string, {});
  const correctivePv = parsedPv && Object.keys(parsedPv).length > 0 ? parsedPv : null;
  const parsedPrevN1 = safeJsonParse<Record<string, unknown>>(row.preventive_n1_json as string, {});
  const preventiveN1 =
    parsedPrevN1 && Object.keys(parsedPrevN1).length > 0
      ? {
          ...parsedPrevN1,
          technician_name: parsedPrevN1.technician_name || row.technician_name || '',
        }
      : null;
  const parsedPrevN2 = safeJsonParse<Record<string, unknown>>(row.preventive_n2_json as string, {});
  const preventiveN2 = parsedPrevN2 && Object.keys(parsedPrevN2).length > 0 ? parsedPrevN2 : null;

  return {
    id: row.id,
    reference: row.reference,
    equipment_id: row.equipment_id,
    site_name: (row.site_name as string) || '',
    equipment_code: row.equipment_code,
    equipment_name: row.equipment_name,
    equipment_location: row.equipment_location,
    equipment_barcode: row.equipment_barcode,
    equipment_image: row.equipment_image,
    equipment_serial: row.equipment_serial,
    equipment_manufacturer: row.equipment_manufacturer,
    equipment_model: row.equipment_model,
    technician_id: row.technician_id,
    technician_name: row.technician_name,
    title: row.title,
    description: row.description,
    type: row.type,
    priority: row.priority,
    status: row.status,
    scheduled_date: row.scheduled_date,
    started_at: row.started_at,
    completed_at: row.completed_at,
    duration_minutes: row.duration_minutes,
    report_notes: row.report_notes,
    proof_photos: safeJsonParse<string[]>(row.proof_photos_json as string, []),
    parts_used: safeJsonParse<Array<{ part_id: number; part_name: string; sku: string; quantity: number }>>(
      row.parts_used_json as string,
      []
    ),
    corrective_pv: correctivePv,
    preventive_n1: preventiveN1,
    preventive_n2: preventiveN2,
    created_at: row.created_at,
  };
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '6mb' }));

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'Maintenance OCP GANTOUR API' });
  });

  // --- Auth & Bootstrap ---
  app.get('/api/auth/bootstrap-status', (_req, res) => {
    res.json({ initialized: isBootstrapped() });
  });

  app.post('/api/auth/bootstrap', (req, res) => {
    if (isBootstrapped()) {
      res.status(409).json({ error: 'Le serveur GMAO est déjà initialisé' });
      return;
    }

    const { name, email, password, seedSampleData } = req.body ?? {};
    if (
      typeof name !== 'string' ||
      name.trim().length < 2 ||
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof password !== 'string' ||
      password.length < 8
    ) {
      res.status(400).json({
        error: 'Nom, adresse e-mail valide et mot de passe (8 caractères min.) requis',
      });
      return;
    }

    try {
      const { adminId } = bootstrapWorkspace({
        adminName: name,
        adminEmail: email,
        adminPassword: password,
        seedSampleData: seedSampleData !== false,
      });

      const user = db
        .prepare('SELECT id, name, email, role, specialty, avatar_url, created_at FROM users WHERE id = ?')
        .get(adminId) as {
        id: number;
        name: string;
        email: string;
        role: 'admin' | 'manager' | 'technician';
        specialty: string;
        avatar_url: string | null;
        created_at: string;
      };

      const token = signToken({
        sub: user.id,
        email: user.email,
        role: user.role,
        name: user.name,
      });

      res.status(201).json({ token, user });
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_INITIALIZED') {
        res.status(409).json({ error: 'Déjà initialisé' });
        return;
      }
      res.status(500).json({ error: 'Erreur lors de l’initialisation' });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      res.status(400).json({ error: 'Identifiants requis' });
      return;
    }

    const row = db
      .prepare('SELECT id, name, email, password_hash, role, specialty, avatar_url, created_at FROM users WHERE email = ?')
      .get(email.trim().toLowerCase()) as
      | {
          id: number;
          name: string;
          email: string;
          password_hash: string;
          role: 'admin' | 'manager' | 'technician';
          specialty: string;
          avatar_url: string | null;
          created_at: string;
        }
      | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      res.status(401).json({ error: 'E-mail ou mot de passe incorrect' });
      return;
    }

    const token = signToken({
      sub: row.id,
      email: row.email,
      role: row.role,
      name: row.name,
    });

    const { password_hash: _ignored, ...safeUser } = row;
    res.json({ token, user: safeUser });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = db
      .prepare('SELECT id, name, email, role, specialty, avatar_url, created_at FROM users WHERE id = ?')
      .get(req.user!.sub);
    if (!user) {
      res.status(404).json({ error: 'Utilisateur introuvable' });
      return;
    }
    res.json({ user });
  });

  // --- Users ---
  app.get('/api/users', requireAuth, (_req, res) => {
    const users = db
      .prepare('SELECT id, name, email, role, specialty, avatar_url, created_at FROM users ORDER BY role, name')
      .all();
    res.json({ users });
  });

  app.post('/api/users', requireAuth, requireManager, (req, res) => {
    const { name, email, password, role, specialty } = req.body ?? {};
    if (
      typeof name !== 'string' ||
      name.trim().length < 2 ||
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof password !== 'string' ||
      password.length < 8
    ) {
      res.status(400).json({ error: 'Nom, e-mail valide et mot de passe (8 caractères min.) requis' });
      return;
    }

    const validRole = role === 'manager' || role === 'technician' ? role : 'technician';
    const cleanEmail = email.trim().toLowerCase();
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existing) {
      res.status(409).json({ error: 'Un compte existe déjà avec cet e-mail' });
      return;
    }

    const info = db
      .prepare('INSERT INTO users (name, email, password_hash, role, specialty) VALUES (?, ?, ?, ?, ?)')
      .run(
        name.trim(),
        cleanEmail,
        hashPassword(password),
        validRole,
        typeof specialty === 'string' && specialty.trim() ? specialty.trim() : 'Maintenance générale'
      );

    const created = db
      .prepare('SELECT id, name, email, role, specialty, avatar_url, created_at FROM users WHERE id = ?')
      .get(info.lastInsertRowid);
    res.status(201).json({ user: created });
  });

  app.patch('/api/users/:id', requireAuth, requireManager, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Identifiant utilisateur invalide' });
      return;
    }

    const existing = db
      .prepare('SELECT id, name, email, role, specialty FROM users WHERE id = ?')
      .get(id) as
      | { id: number; name: string; email: string; role: 'admin' | 'manager' | 'technician'; specialty: string }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Compte utilisateur introuvable' });
      return;
    }

    if (existing.role === 'admin' && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'Seul un administrateur peut modifier un compte administrateur' });
      return;
    }

    const { name, email, role, specialty, password } = req.body ?? {};

    let nextName = existing.name;
    if (name !== undefined) {
      if (typeof name !== 'string' || name.trim().length < 2) {
        res.status(400).json({ error: 'Le nom complet doit contenir au moins 2 caractères' });
        return;
      }
      nextName = name.trim();
    }

    let nextEmail = existing.email;
    if (email !== undefined) {
      if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        res.status(400).json({ error: 'Adresse e-mail invalide' });
        return;
      }
      nextEmail = email.trim().toLowerCase();
      const duplicate = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(nextEmail, id);
      if (duplicate) {
        res.status(409).json({ error: 'Un autre compte utilise déjà cet e-mail' });
        return;
      }
    }

    let nextRole = existing.role;
    if (role !== undefined) {
      if (role !== 'admin' && role !== 'manager' && role !== 'technician') {
        res.status(400).json({ error: 'Rôle invalide' });
        return;
      }
      if (role === 'admin' && req.user!.role !== 'admin') {
        res.status(403).json({ error: 'Seul un administrateur peut attribuer le rôle administrateur' });
        return;
      }
      if (existing.role === 'admin' && role !== 'admin') {
        const adminCount = db
          .prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'")
          .get() as { c: number };
        if (adminCount.c <= 1) {
          res.status(400).json({ error: 'Impossible de rétrograder le dernier administrateur' });
          return;
        }
      }
      nextRole = role;
    }

    let nextSpecialty = existing.specialty;
    if (specialty !== undefined) {
      if (typeof specialty !== 'string') {
        res.status(400).json({ error: 'Spécialité invalide' });
        return;
      }
      nextSpecialty = specialty.trim() || 'Maintenance générale';
    }

    if (password !== undefined && password !== '') {
      if (typeof password !== 'string' || password.length < 8) {
        res.status(400).json({ error: 'Le nouveau mot de passe doit contenir au moins 8 caractères' });
        return;
      }
      db.prepare('UPDATE users SET name = ?, email = ?, role = ?, specialty = ?, password_hash = ? WHERE id = ?').run(
        nextName,
        nextEmail,
        nextRole,
        nextSpecialty,
        hashPassword(password),
        id
      );
    } else {
      db.prepare('UPDATE users SET name = ?, email = ?, role = ?, specialty = ? WHERE id = ?').run(
        nextName,
        nextEmail,
        nextRole,
        nextSpecialty,
        id
      );
    }

    const updated = db
      .prepare('SELECT id, name, email, role, specialty, avatar_url, created_at FROM users WHERE id = ?')
      .get(id);
    res.json({ user: updated });
  });

  app.delete('/api/users/:id', requireAuth, requireManager, (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Identifiant utilisateur invalide' });
      return;
    }

    if (id === req.user!.sub) {
      res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte connecté' });
      return;
    }

    const existing = db.prepare('SELECT id, role FROM users WHERE id = ?').get(id) as
      | { id: number; role: 'admin' | 'manager' | 'technician' }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Compte utilisateur introuvable' });
      return;
    }

    if (existing.role === 'admin') {
      if (req.user!.role !== 'admin') {
        res.status(403).json({ error: 'Seul un administrateur peut supprimer un compte administrateur' });
        return;
      }
      const adminCount = db
        .prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'")
        .get() as { c: number };
      if (adminCount.c <= 1) {
        res.status(400).json({ error: 'Impossible de supprimer le dernier administrateur' });
        return;
      }
    }

    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // --- Equipments ---
  app.get('/api/equipments', requireAuth, (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';

    let sql = 'SELECT * FROM equipments WHERE 1=1';
    const args: unknown[] = [];

    if (q) {
      sql += ' AND (LOWER(name) LIKE ? OR LOWER(code) LIKE ? OR LOWER(location) LIKE ? OR LOWER(barcode) LIKE ?)';
      const like = `%${q}%`;
      args.push(like, like, like, like);
    }
    if (status && ['operational', 'maintenance', 'breakdown', 'retired'].includes(status)) {
      sql += ' AND status = ?';
      args.push(status);
    }
    sql += ' ORDER BY id ASC';

    const equipments = db.prepare(sql).all(...args);
    res.json({ equipments });
  });

  app.get('/api/equipments/barcode/:barcode', requireAuth, (req, res) => {
    const barcode = String(req.params.barcode || '').trim();
    const equipment = db.prepare('SELECT * FROM equipments WHERE barcode = ? OR code = ?').get(barcode, barcode) as
      | { id: number }
      | undefined;

    if (!equipment) {
      res.status(404).json({ error: 'Aucun équipement correspondant à ce code-barres' });
      return;
    }

    const interventions = db
      .prepare(
        `SELECT i.*, e.code as equipment_code, e.name as equipment_name, e.location as equipment_location,
                e.barcode as equipment_barcode, e.image_url as equipment_image,
                e.serial_number as equipment_serial, e.manufacturer as equipment_manufacturer, e.model as equipment_model,
                u.name as technician_name
         FROM interventions i
         JOIN equipments e ON e.id = i.equipment_id
         LEFT JOIN users u ON u.id = i.technician_id
         WHERE i.equipment_id = ?
         ORDER BY i.id DESC LIMIT 10`
      )
      .all(equipment.id) as Record<string, unknown>[];

    res.json({
      equipment,
      interventions: interventions.map(formatInterventionRow),
    });
  });

  app.post('/api/equipments', requireAuth, requireManager, (req, res) => {
    const { code, barcode, name, category, location, manufacturer, model, serial_number, status, criticality, installed_at } =
      req.body ?? {};
    if (typeof code !== 'string' || typeof name !== 'string' || !code.trim() || !name.trim()) {
      res.status(400).json({ error: 'Code équipement et désignation requis' });
      return;
    }

    const cleanCode = code.trim().toUpperCase();
    const cleanBarcode =
      typeof barcode === 'string' && barcode.trim()
        ? barcode.trim()
        : `376001${String(Math.floor(1000000 + Math.random() * 8999999))}`;

    const validStatus = ['operational', 'maintenance', 'breakdown', 'retired'].includes(status) ? status : 'operational';
    const validCrit = ['high', 'medium', 'low'].includes(criticality) ? criticality : 'medium';

    try {
      const info = db
        .prepare(
          `INSERT INTO equipments (code, barcode, name, category, location, manufacturer, model, serial_number, status, criticality, installed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          cleanCode,
          cleanBarcode,
          name.trim(),
          typeof category === 'string' && category.trim() ? category.trim() : 'Général',
          typeof location === 'string' && location.trim() ? location.trim() : 'Atelier Principal',
          typeof manufacturer === 'string' && manufacturer.trim() ? manufacturer.trim() : 'Standard',
          typeof model === 'string' && model.trim() ? model.trim() : '-',
          typeof serial_number === 'string' && serial_number.trim() ? serial_number.trim() : '-',
          validStatus,
          validCrit,
          typeof installed_at === 'string' && installed_at.trim() ? installed_at.trim() : new Date().toISOString().slice(0, 10)
        );

      const created = db.prepare('SELECT * FROM equipments WHERE id = ?').get(info.lastInsertRowid);
      res.status(201).json({ equipment: created });
    } catch {
      res.status(409).json({ error: 'Ce code équipement ou code-barres existe déjà' });
    }
  });

  app.patch('/api/equipments/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM equipments WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Équipement introuvable' });
      return;
    }

    const { status, location, criticality, name, category } = req.body ?? {};
    const nextStatus = ['operational', 'maintenance', 'breakdown', 'retired'].includes(status) ? status : existing.status;
    const nextCrit = ['high', 'medium', 'low'].includes(criticality) ? criticality : existing.criticality;
    const nextLoc = typeof location === 'string' && location.trim() ? location.trim() : existing.location;
    const nextName = typeof name === 'string' && name.trim() ? name.trim() : existing.name;
    const nextCat = typeof category === 'string' && category.trim() ? category.trim() : existing.category;

    db.prepare('UPDATE equipments SET status = ?, location = ?, criticality = ?, name = ?, category = ? WHERE id = ?').run(
      nextStatus,
      nextLoc,
      nextCrit,
      nextName,
      nextCat,
      id
    );

    const updated = db.prepare('SELECT * FROM equipments WHERE id = ?').get(id);
    res.json({ equipment: updated });
  });

  app.delete('/api/equipments/:id', requireAuth, requireManager, (req, res) => {
    const id = Number(req.params.id);
    const result = db.prepare('DELETE FROM equipments WHERE id = ?').run(id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Équipement introuvable' });
      return;
    }
    res.json({ ok: true });
  });

  // --- Proof photo upload (safe disk storage with path confinement) ---
  app.post('/api/uploads/proof', requireAuth, (req, res) => {
    const { dataUrl } = req.body ?? {};
    if (typeof dataUrl !== 'string') {
      res.status(400).json({ error: 'Image requise' });
      return;
    }

    const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) {
      res.status(400).json({ error: 'Format image invalide (JPEG, PNG ou WebP uniquement)' });
      return;
    }

    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 3 * 1024 * 1024) {
      res.status(413).json({ error: 'Image trop volumineuse (3 Mo max)' });
      return;
    }

    const filename = `${crypto.randomUUID()}.${ext}`;
    const uploadsDir = getUploadsDir();
    const targetPath = path.resolve(uploadsDir, filename);
    if (!targetPath.startsWith(uploadsDir + path.sep)) {
      res.status(400).json({ error: 'Chemin de fichier invalide' });
      return;
    }

    fs.writeFileSync(targetPath, buffer);
    res.status(201).json({ url: `/api/proofs/${filename}` });
  });

  app.get('/api/proofs/:filename', (req, res) => {
    const filename = String(req.params.filename || '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i.test(filename)) {
      res.status(400).json({ error: 'Nom de fichier invalide' });
      return;
    }
    const uploadsDir = getUploadsDir();
    const resolvedPath = path.resolve(uploadsDir, filename);
    if (!resolvedPath.startsWith(uploadsDir + path.sep) || !fs.existsSync(resolvedPath)) {
      res.status(404).json({ error: 'Fichier introuvable' });
      return;
    }
    res.sendFile(resolvedPath);
  });

  // --- Interventions ---
  app.get('/api/interventions', requireAuth, (req: AuthedRequest, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const mine = req.query.mine === 'true';

    let sql = `
      SELECT i.*, e.code as equipment_code, e.name as equipment_name, e.location as equipment_location,
             e.barcode as equipment_barcode, e.image_url as equipment_image,
             e.serial_number as equipment_serial, e.manufacturer as equipment_manufacturer, e.model as equipment_model,
             u.name as technician_name
      FROM interventions i
      JOIN equipments e ON e.id = i.equipment_id
      LEFT JOIN users u ON u.id = i.technician_id
      WHERE 1=1
    `;
    const args: unknown[] = [];

    if (status && ['planned', 'in_progress', 'completed', 'cancelled'].includes(status)) {
      sql += ' AND i.status = ?';
      args.push(status);
    }
    if (mine) {
      sql += ' AND (i.technician_id = ? OR i.technician_id IS NULL)';
      args.push(req.user!.sub);
    }

    sql += ` ORDER BY
      CASE i.status WHEN 'in_progress' THEN 1 WHEN 'planned' THEN 2 WHEN 'completed' THEN 3 ELSE 4 END,
      CASE i.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 ELSE 4 END,
      i.scheduled_date ASC, i.id DESC`;

    const rows = db.prepare(sql).all(...args) as Record<string, unknown>[];
    res.json({ interventions: rows.map(formatInterventionRow) });
  });

  app.post('/api/interventions', requireAuth, (req, res) => {
    const {
      equipment_id,
      technician_id,
      site_name,
      title,
      description,
      type,
      priority,
      status,
      scheduled_date,
      started_at,
      completed_at,
      corrective_pv,
      preventive_n1,
      preventive_n2,
    } = req.body ?? {};
    const eqId = Number(equipment_id);
    if (!Number.isInteger(eqId) || typeof title !== 'string' || !title.trim()) {
      res.status(400).json({ error: 'Équipement et titre de l’intervention requis' });
      return;
    }

    const eq = db.prepare('SELECT id FROM equipments WHERE id = ?').get(eqId);
    if (!eq) {
      res.status(404).json({ error: 'Équipement introuvable' });
      return;
    }

    const validType = ['corrective', 'preventive', 'inspection'].includes(type) ? type : 'corrective';
    const validPriority = ['urgent', 'high', 'normal', 'low'].includes(priority) ? priority : 'normal';
    const validStatus = ['planned', 'in_progress', 'completed', 'cancelled'].includes(status) ? status : 'planned';
    const techId = technician_id ? Number(technician_id) : null;
    const sched = typeof scheduled_date === 'string' && scheduled_date.trim() ? scheduled_date.trim() : new Date().toISOString().slice(0, 10);

    const maxRow = db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM interventions').get() as { m: number };
    const reference = `INT-2026-${String(maxRow.m + 45).padStart(3, '0')}`;

    let preventiveN1Json = '{}';
    if (preventive_n1 && typeof preventive_n1 === 'object' && !Array.isArray(preventive_n1)) {
      const assignedTech = techId
        ? (db.prepare('SELECT name FROM users WHERE id = ?').get(techId) as { name: string } | undefined)?.name || ''
        : '';
      const rawPv = preventive_n1 as Record<string, unknown>;
      const pvObj = {
        ...rawPv,
        ticket_number:
          typeof rawPv.ticket_number === 'string' && rawPv.ticket_number.trim()
            ? rawPv.ticket_number.trim()
            : reference,
        technician_name:
          typeof rawPv.technician_name === 'string' && rawPv.technician_name.trim()
            ? rawPv.technician_name.trim()
            : assignedTech,
      };
      preventiveN1Json = JSON.stringify(pvObj);
    }

    let correctivePvJson = '{}';
    if (corrective_pv && typeof corrective_pv === 'object' && !Array.isArray(corrective_pv)) {
      const rawCorrective = corrective_pv as Record<string, unknown>;
      const rawDocs =
        rawCorrective.documents && typeof rawCorrective.documents === 'object' && !Array.isArray(rawCorrective.documents)
          ? (rawCorrective.documents as Record<string, unknown>)
          : null;
      const pvToStore: Record<string, unknown> = { ...rawCorrective };
      if (
        typeof rawCorrective.intervention_category === 'string' &&
        ['videosurveillance', 'access_control', 'other'].includes(rawCorrective.intervention_category)
      ) {
        pvToStore.intervention_category = rawCorrective.intervention_category;
      }
      if (typeof rawCorrective.intervention_category_other === 'string') {
        pvToStore.intervention_category_other = rawCorrective.intervention_category_other.trim();
      }
      if (rawDocs) {
        pvToStore.documents = {
          autorisation_travail: Boolean(rawDocs.autorisation_travail),
          fi: Boolean(rawDocs.fi),
          pth: Boolean(rawDocs.pth),
          fpr: Boolean(rawDocs.fpr),
          analyse_risques_hauteur: Boolean(rawDocs.analyse_risques_hauteur),
          fiche_recul_hauteur: Boolean(rawDocs.fiche_recul_hauteur),
        };
      }
      correctivePvJson = JSON.stringify(pvToStore);
    }

    let preventiveN2Json = '{}';
    let hasPreventiveN2Group = false;
    if (preventive_n2 && typeof preventive_n2 === 'object' && !Array.isArray(preventive_n2)) {
      const rawN2 = preventive_n2 as Record<string, unknown>;
      const n2ToStore: Record<string, unknown> = { ...rawN2 };
      if (
        typeof rawN2.equipment_group === 'string' &&
        ['videosurveillance', 'access_control'].includes(rawN2.equipment_group)
      ) {
        n2ToStore.equipment_group = rawN2.equipment_group;
        hasPreventiveN2Group = true;
      }
      if (typeof rawN2.nature_header === 'string') {
        n2ToStore.nature_header = rawN2.nature_header.trim();
      }
      if (Array.isArray(rawN2.nature_items)) {
        n2ToStore.nature_items = rawN2.nature_items.map((item) => String(item).trim()).filter(Boolean);
      }
      preventiveN2Json = JSON.stringify(n2ToStore);
    }

    const cleanSiteName = typeof site_name === 'string' ? site_name.trim() : '';

    const normalizeInterventionDate = (raw: unknown): string | null => {
      if (typeof raw !== 'string') return null;
      const trimmed = raw.trim();
      if (!trimmed) return null;
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
        return trimmed;
      }
      if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
        const normalized = trimmed.replace('T', ' ');
        return normalized.length === 16 ? `${normalized}:00` : normalized;
      }
      return null;
    };

    const cleanStartedAt = normalizeInterventionDate(started_at);
    const cleanCompletedAt = normalizeInterventionDate(completed_at);
    if (cleanStartedAt && cleanCompletedAt) {
      const sameOrAfter =
        cleanStartedAt.length > 10 && cleanCompletedAt.length > 10
          ? cleanCompletedAt >= cleanStartedAt
          : cleanCompletedAt.slice(0, 10) >= cleanStartedAt.slice(0, 10);
      if (!sameOrAfter) {
        res.status(400).json({ error: 'La date/heure de fin doit être postérieure ou égale à celle de début' });
        return;
      }
    }

    let finalStartedAt = cleanStartedAt;
    let finalCompletedAt = cleanCompletedAt;
    if (validStatus === 'in_progress' && !finalStartedAt) {
      finalStartedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
    }
    if (validStatus === 'completed' && !finalCompletedAt) {
      finalCompletedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
    }

    const info = db
      .prepare(
        `INSERT INTO interventions (reference, equipment_id, technician_id, site_name, title, description, type, priority, status, scheduled_date, started_at, completed_at, corrective_pv_json, preventive_n1_json, preventive_n2_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        reference,
        eqId,
        techId,
        cleanSiteName,
        title.trim(),
        typeof description === 'string' ? description.trim() : '',
        validType,
        validPriority,
        validStatus,
        sched,
        finalStartedAt,
        finalCompletedAt,
        correctivePvJson,
        preventiveN1Json,
        preventiveN2Json
      );

    if (!hasPreventiveN2Group) {
      if (validStatus === 'completed') {
        const eqDate = (finalCompletedAt || new Date().toISOString()).slice(0, 10);
        db.prepare("UPDATE equipments SET status = 'operational', last_maintenance_at = ? WHERE id = ?").run(
          eqDate,
          eqId
        );
      } else if (validPriority === 'urgent' && validType === 'corrective') {
        db.prepare("UPDATE equipments SET status = 'breakdown' WHERE id = ?").run(eqId);
      } else if (validStatus === 'in_progress') {
        db.prepare("UPDATE equipments SET status = 'maintenance' WHERE id = ? AND status = 'operational'").run(eqId);
      }
    }

    const created = db
      .prepare(
        `SELECT i.*, e.code as equipment_code, e.name as equipment_name, e.location as equipment_location,
                e.barcode as equipment_barcode, e.image_url as equipment_image,
                e.serial_number as equipment_serial, e.manufacturer as equipment_manufacturer, e.model as equipment_model,
                u.name as technician_name
         FROM interventions i
         JOIN equipments e ON e.id = i.equipment_id
         LEFT JOIN users u ON u.id = i.technician_id
         WHERE i.id = ?`
      )
      .get(info.lastInsertRowid) as Record<string, unknown>;

    res.status(201).json({ intervention: formatInterventionRow(created) });
  });

  app.patch('/api/interventions/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM interventions WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Intervention introuvable' });
      return;
    }

    const {
      status,
      technician_id,
      report_notes,
      duration_minutes,
      proof_photos,
      add_part,
      corrective_pv,
      preventive_n1,
      preventive_n2,
    } = req.body ?? {};

    const tx = db.transaction(() => {
      let nextStatus = existing.status as string;
      let startedAt = existing.started_at as string | null;
      let completedAt = existing.completed_at as string | null;

      if (typeof status === 'string' && ['planned', 'in_progress', 'completed', 'cancelled'].includes(status)) {
        nextStatus = status;
        if (status === 'in_progress' && !startedAt) {
          startedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
          db.prepare("UPDATE equipments SET status = 'maintenance' WHERE id = ? AND status = 'operational'").run(
            existing.equipment_id
          );
        }
        if (status === 'completed' && !completedAt) {
          completedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);
          const eqDate = new Date().toISOString().slice(0, 10);
          db.prepare("UPDATE equipments SET status = 'operational', last_maintenance_at = ? WHERE id = ?").run(
            eqDate,
            existing.equipment_id
          );
        }
      }

      const nextTechId =
        technician_id === null
          ? null
          : technician_id !== undefined
            ? Number(technician_id)
            : (existing.technician_id as number | null);

      const nextNotes = typeof report_notes === 'string' ? report_notes : (existing.report_notes as string);
      const nextDuration =
        typeof duration_minutes === 'number' && duration_minutes >= 0
          ? Math.round(duration_minutes)
          : (existing.duration_minutes as number);

      let photos = safeJsonParse<string[]>(existing.proof_photos_json as string, []);
      if (Array.isArray(proof_photos)) {
        photos = proof_photos.filter(
          (p): p is string => typeof p === 'string' && (p.startsWith('/api/proofs/') || p.startsWith('data:image/'))
        );
      }

      let nextCorrectivePvJson = (existing.corrective_pv_json as string) || '{}';
      if (corrective_pv && typeof corrective_pv === 'object' && !Array.isArray(corrective_pv)) {
        nextCorrectivePvJson = JSON.stringify(corrective_pv);
      }

      let nextPreventiveN1Json = (existing.preventive_n1_json as string) || '{}';
      if (preventive_n1 && typeof preventive_n1 === 'object' && !Array.isArray(preventive_n1)) {
        nextPreventiveN1Json = JSON.stringify(preventive_n1);
      } else if (technician_id !== undefined) {
        const parsedExistingPrevN1 = safeJsonParse<Record<string, unknown>>(nextPreventiveN1Json, {});
        if (parsedExistingPrevN1 && Object.keys(parsedExistingPrevN1).length > 0) {
          const nextTechName = nextTechId
            ? (db.prepare('SELECT name FROM users WHERE id = ?').get(nextTechId) as { name: string } | undefined)?.name || ''
            : '';
          nextPreventiveN1Json = JSON.stringify({
            ...parsedExistingPrevN1,
            technician_name: nextTechName,
          });
        }
      }

      let nextPreventiveN2Json = (existing.preventive_n2_json as string) || '{}';
      if (preventive_n2 && typeof preventive_n2 === 'object' && !Array.isArray(preventive_n2)) {
        nextPreventiveN2Json = JSON.stringify(preventive_n2);
      }

      const partsUsed = safeJsonParse<Array<{ part_id: number; part_name: string; sku: string; quantity: number }>>(
        existing.parts_used_json as string,
        []
      );

      if (add_part && typeof add_part.part_id === 'number' && typeof add_part.quantity === 'number' && add_part.quantity > 0) {
        const part = db.prepare('SELECT id, name, sku, quantity FROM spare_parts WHERE id = ?').get(add_part.part_id) as
          | { id: number; name: string; sku: string; quantity: number }
          | undefined;
        if (!part) {
          throw new Error('PART_NOT_FOUND');
        }
        const consumeQty = Math.min(part.quantity, Math.round(add_part.quantity));
        if (consumeQty <= 0) {
          throw new Error('OUT_OF_STOCK');
        }

        db.prepare("UPDATE spare_parts SET quantity = quantity - ?, updated_at = datetime('now') WHERE id = ?").run(
          consumeQty,
          part.id
        );

        const existingEntry = partsUsed.find((p) => p.part_id === part.id);
        if (existingEntry) {
          existingEntry.quantity += consumeQty;
        } else {
          partsUsed.push({
            part_id: part.id,
            part_name: part.name,
            sku: part.sku,
            quantity: consumeQty,
          });
        }
      }

      db.prepare(
        `UPDATE interventions
         SET status = ?, technician_id = ?, started_at = ?, completed_at = ?,
             duration_minutes = ?, report_notes = ?, proof_photos_json = ?, parts_used_json = ?,
             corrective_pv_json = ?, preventive_n1_json = ?, preventive_n2_json = ?
         WHERE id = ?`
      ).run(
        nextStatus,
        nextTechId,
        startedAt,
        completedAt,
        nextDuration,
        nextNotes,
        JSON.stringify(photos),
        JSON.stringify(partsUsed),
        nextCorrectivePvJson,
        nextPreventiveN1Json,
        nextPreventiveN2Json,
        id
      );
    });

    try {
      tx();
    } catch (err) {
      if (err instanceof Error && err.message === 'PART_NOT_FOUND') {
        res.status(404).json({ error: 'Pièce détachée introuvable' });
        return;
      }
      if (err instanceof Error && err.message === 'OUT_OF_STOCK') {
        res.status(400).json({ error: 'Stock épuisé pour cette référence' });
        return;
      }
      res.status(500).json({ error: 'Erreur lors de la mise à jour de l’intervention' });
      return;
    }

    const updated = db
      .prepare(
        `SELECT i.*, e.code as equipment_code, e.name as equipment_name, e.location as equipment_location,
                e.barcode as equipment_barcode, e.image_url as equipment_image,
                e.serial_number as equipment_serial, e.manufacturer as equipment_manufacturer, e.model as equipment_model,
                u.name as technician_name
         FROM interventions i
         JOIN equipments e ON e.id = i.equipment_id
         LEFT JOIN users u ON u.id = i.technician_id
         WHERE i.id = ?`
      )
      .get(id) as Record<string, unknown>;

    res.json({ intervention: formatInterventionRow(updated) });
  });

  // --- Stock & Spare Parts ---
  app.get('/api/stock', requireAuth, (req, res) => {
    const lowOnly = req.query.lowOnly === 'true';
    const sql = lowOnly
      ? 'SELECT * FROM spare_parts WHERE quantity <= min_threshold ORDER BY (quantity - min_threshold) ASC, name ASC'
      : 'SELECT * FROM spare_parts ORDER BY (CASE WHEN quantity <= min_threshold THEN 0 ELSE 1 END), name ASC';
    const parts = db.prepare(sql).all();
    res.json({ parts });
  });

  app.post('/api/stock', requireAuth, requireManager, (req, res) => {
    const { sku, name, category, location_bin, quantity, min_threshold, unit_cost, supplier } = req.body ?? {};
    if (typeof sku !== 'string' || typeof name !== 'string' || !sku.trim() || !name.trim()) {
      res.status(400).json({ error: 'Référence SKU et désignation requises' });
      return;
    }

    try {
      const info = db
        .prepare(
          `INSERT INTO spare_parts (sku, name, category, location_bin, quantity, min_threshold, unit_cost, supplier)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          sku.trim().toUpperCase(),
          name.trim(),
          typeof category === 'string' && category.trim() ? category.trim() : 'Mécanique',
          typeof location_bin === 'string' && location_bin.trim() ? location_bin.trim() : 'Magasin Central',
          Math.max(0, Math.round(Number(quantity) || 0)),
          Math.max(1, Math.round(Number(min_threshold) || 5)),
          Math.max(0, Number(unit_cost) || 0),
          typeof supplier === 'string' && supplier.trim() ? supplier.trim() : 'Fournisseur Standard'
        );

      const created = db.prepare('SELECT * FROM spare_parts WHERE id = ?').get(info.lastInsertRowid);
      res.status(201).json({ part: created });
    } catch {
      res.status(409).json({ error: 'Cette référence SKU existe déjà' });
    }
  });

  app.patch('/api/stock/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM spare_parts WHERE id = ?').get(id) as
      | { id: number; quantity: number; min_threshold: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Pièce introuvable' });
      return;
    }

    const { delta, quantity, min_threshold } = req.body ?? {};
    let nextQty = existing.quantity;
    if (typeof delta === 'number') {
      nextQty = Math.max(0, existing.quantity + Math.round(delta));
    } else if (typeof quantity === 'number') {
      nextQty = Math.max(0, Math.round(quantity));
    }

    const nextThreshold =
      typeof min_threshold === 'number' && min_threshold >= 0 ? Math.round(min_threshold) : existing.min_threshold;

    db.prepare("UPDATE spare_parts SET quantity = ?, min_threshold = ?, updated_at = datetime('now') WHERE id = ?").run(
      nextQty,
      nextThreshold,
      id
    );

    const updated = db.prepare('SELECT * FROM spare_parts WHERE id = ?').get(id);
    res.json({ part: updated });
  });

  // --- Planning (Preventive Maintenance Plans) ---
  app.get('/api/planning', requireAuth, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT p.*, e.code as equipment_code, e.name as equipment_name, e.location as equipment_location,
                u.name as technician_name
         FROM maintenance_plans p
         JOIN equipments e ON e.id = p.equipment_id
         LEFT JOIN users u ON u.id = p.assigned_technician_id
         ORDER BY
           CASE WHEN p.task_code != '' THEN 0 ELSE 1 END,
           CAST(SUBSTR(p.task_code, 1, INSTR(p.task_code || '.', '.') - 1) AS INTEGER),
           CAST(SUBSTR(p.task_code || '.0', INSTR(p.task_code || '.', '.') + 1) AS INTEGER),
           p.next_due_date ASC`
      )
      .all() as Record<string, unknown>[];

    const plans = rows.map((row) => ({
      id: row.id,
      equipment_id: row.equipment_id,
      equipment_code: row.equipment_code,
      equipment_name: row.equipment_name,
      equipment_location: row.equipment_location,
      assigned_technician_id: row.assigned_technician_id,
      technician_name: row.technician_name,
      title: row.title,
      frequency_days: row.frequency_days,
      next_due_date: row.next_due_date,
      last_executed_date: row.last_executed_date,
      checklist: safeJsonParse<string[]>(row.checklist_json as string, []),
      active: Boolean(row.active),
      task_code: (row.task_code as string) || '',
      task_type: (row.task_type as string) || '',
      periodicity: (row.periodicity as string) || '',
      schedule_slot: (row.schedule_slot as string) || '',
      created_at: row.created_at,
    }));

    res.json({ plans });
  });

  app.post('/api/planning', requireAuth, requireManager, (req, res) => {
    const { equipment_id, assigned_technician_id, title, frequency_days, next_due_date, checklist } = req.body ?? {};
    const eqId = Number(equipment_id);
    if (!Number.isInteger(eqId) || typeof title !== 'string' || !title.trim()) {
      res.status(400).json({ error: 'Équipement et intitulé du plan requis' });
      return;
    }

    const freq = Math.max(1, Math.round(Number(frequency_days) || 30));
    const due = typeof next_due_date === 'string' && next_due_date.trim() ? next_due_date.trim() : new Date().toISOString().slice(0, 10);
    const items = Array.isArray(checklist) ? checklist.filter((c): c is string => typeof c === 'string' && c.trim().length > 0) : [];

    const info = db
      .prepare(
        `INSERT INTO maintenance_plans (equipment_id, assigned_technician_id, title, frequency_days, next_due_date, checklist_json)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(eqId, assigned_technician_id ? Number(assigned_technician_id) : null, title.trim(), freq, due, JSON.stringify(items));

    const created = db.prepare('SELECT * FROM maintenance_plans WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).json({ plan: created });
  });

  app.patch('/api/planning/:id', requireAuth, requireManager, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Identifiant de plan invalide' });
      return;
    }

    const existing = db.prepare('SELECT * FROM maintenance_plans WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Plan de maintenance introuvable' });
      return;
    }

    const body = req.body ?? {};
    const nextEqId =
      body.equipment_id !== undefined && Number.isInteger(Number(body.equipment_id))
        ? Number(body.equipment_id)
        : Number(existing.equipment_id);
    const eqExists = db.prepare('SELECT id FROM equipments WHERE id = ?').get(nextEqId);
    if (!eqExists) {
      res.status(400).json({ error: 'Équipement sélectionné introuvable' });
      return;
    }

    const nextTechId =
      body.assigned_technician_id === null
        ? null
        : body.assigned_technician_id !== undefined && Number.isInteger(Number(body.assigned_technician_id))
          ? Number(body.assigned_technician_id)
          : (existing.assigned_technician_id as number | null);

    const nextTitle =
      typeof body.title === 'string' && body.title.trim() ? body.title.trim() : String(existing.title || '');
    const nextFreq =
      body.frequency_days !== undefined && Number.isFinite(Number(body.frequency_days))
        ? Math.max(1, Math.round(Number(body.frequency_days)))
        : Number(existing.frequency_days || 30);
    const nextDue =
      typeof body.next_due_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.next_due_date.trim())
        ? body.next_due_date.trim()
        : String(existing.next_due_date || '');
    const nextChecklistJson = Array.isArray(body.checklist)
      ? JSON.stringify(body.checklist.filter((c: unknown): c is string => typeof c === 'string' && c.trim().length > 0))
      : String(existing.checklist_json || '[]');
    const nextTaskType =
      typeof body.task_type === 'string' ? body.task_type.trim() : String(existing.task_type || '');
    const nextPeriodicity =
      typeof body.periodicity === 'string' ? body.periodicity.trim() : String(existing.periodicity || '');
    const nextScheduleSlot =
      typeof body.schedule_slot === 'string' ? body.schedule_slot.trim() : String(existing.schedule_slot || '');
    const nextActive = typeof body.active === 'boolean' ? (body.active ? 1 : 0) : Number(existing.active ?? 1);

    db.prepare(
      `UPDATE maintenance_plans
       SET equipment_id = ?, assigned_technician_id = ?, title = ?, frequency_days = ?, next_due_date = ?,
           checklist_json = ?, task_type = ?, periodicity = ?, schedule_slot = ?, active = ?, is_custom_edited = 1
       WHERE id = ?`
    ).run(
      nextEqId,
      nextTechId,
      nextTitle,
      nextFreq,
      nextDue,
      nextChecklistJson,
      nextTaskType,
      nextPeriodicity,
      nextScheduleSlot,
      nextActive,
      id
    );

    const updated = db
      .prepare(
        `SELECT p.*, e.code as equipment_code, e.name as equipment_name, e.location as equipment_location,
                u.name as technician_name
         FROM maintenance_plans p
         JOIN equipments e ON e.id = p.equipment_id
         LEFT JOIN users u ON u.id = p.assigned_technician_id
         WHERE p.id = ?`
      )
      .get(id) as Record<string, unknown>;

    res.json({
      plan: {
        id: updated.id,
        equipment_id: updated.equipment_id,
        equipment_code: updated.equipment_code,
        equipment_name: updated.equipment_name,
        equipment_location: updated.equipment_location,
        assigned_technician_id: updated.assigned_technician_id,
        technician_name: updated.technician_name,
        title: updated.title,
        frequency_days: updated.frequency_days,
        next_due_date: updated.next_due_date,
        last_executed_date: updated.last_executed_date,
        checklist: safeJsonParse<string[]>(updated.checklist_json as string, []),
        active: Boolean(updated.active),
        task_code: (updated.task_code as string) || '',
        task_type: (updated.task_type as string) || '',
        periodicity: (updated.periodicity as string) || '',
        schedule_slot: (updated.schedule_slot as string) || '',
        created_at: updated.created_at,
      },
    });
  });

  app.get('/api/planning/customizations', requireAuth, (_req, res) => {
    const dayOverrides = db
      .prepare('SELECT year, week_number, day_index, task_code, site_code FROM planning_day_overrides')
      .all();
    const cycleRows = db
      .prepare('SELECT cycle_key, day_index, primary_sites, secondary_sites, badges_note, task_codes_json FROM planning_cycle_overrides')
      .all() as Array<{
      cycle_key: string;
      day_index: number;
      primary_sites: string;
      secondary_sites: string;
      badges_note: string;
      task_codes_json: string;
    }>;

    const cycleOverrides = cycleRows.map((r) => ({
      cycle_key: r.cycle_key,
      day_index: r.day_index,
      primary_sites: r.primary_sites,
      secondary_sites: r.secondary_sites,
      badges_note: r.badges_note,
      task_codes: safeJsonParse<string[]>(r.task_codes_json, []),
    }));

    res.json({ dayOverrides, cycleOverrides });
  });

  app.put('/api/planning/day-override', requireAuth, requireManager, (req, res) => {
    const { year, week_number, day_index, task_code, site_code, reset } = req.body ?? {};
    const yr = Number(year);
    const wk = Number(week_number);
    const day = Number(day_index);
    const code = typeof task_code === 'string' ? task_code.trim() : '';
    const site = typeof site_code === 'string' ? site_code.trim() : '';

    if (!Number.isInteger(yr) || wk < 1 || wk > 53 || day < 1 || day > 5 || !code) {
      res.status(400).json({ error: 'Paramètres de cellule planning invalides' });
      return;
    }

    if (reset === true) {
      db.prepare(
        'DELETE FROM planning_day_overrides WHERE year = ? AND week_number = ? AND day_index = ? AND task_code = ?'
      ).run(yr, wk, day, code);
    } else {
      db.prepare(
        `INSERT INTO planning_day_overrides (year, week_number, day_index, task_code, site_code, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(year, week_number, day_index, task_code)
         DO UPDATE SET site_code = excluded.site_code, updated_at = datetime('now')`
      ).run(yr, wk, day, code, site);
    }

    res.json({ ok: true });
  });

  app.put('/api/planning/cycle-override', requireAuth, requireManager, (req, res) => {
    const { cycle_key, day_index, primary_sites, secondary_sites, badges_note, task_codes, reset } = req.body ?? {};
    const validCycles = new Set(['VS_1', 'CA_1', 'VS_2', 'CA_2']);
    const cKey = typeof cycle_key === 'string' ? cycle_key.trim() : '';
    const day = Number(day_index);

    if (!validCycles.has(cKey) || day < 1 || day > 5) {
      res.status(400).json({ error: 'Paramètres de rotation sites invalides' });
      return;
    }

    if (reset === true) {
      db.prepare('DELETE FROM planning_cycle_overrides WHERE cycle_key = ? AND day_index = ?').run(cKey, day);
    } else {
      const prim = typeof primary_sites === 'string' ? primary_sites.trim() : '';
      if (!prim) {
        res.status(400).json({ error: 'Site(s) principal(aux) requis' });
        return;
      }
      const sec = typeof secondary_sites === 'string' ? secondary_sites.trim() : '';
      const badge = typeof badges_note === 'string' ? badges_note.trim() : '';
      const codes = Array.isArray(task_codes)
        ? task_codes.filter((c: unknown): c is string => typeof c === 'string' && c.trim().length > 0)
        : [];

      db.prepare(
        `INSERT INTO planning_cycle_overrides (cycle_key, day_index, primary_sites, secondary_sites, badges_note, task_codes_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(cycle_key, day_index)
         DO UPDATE SET primary_sites = excluded.primary_sites,
                       secondary_sites = excluded.secondary_sites,
                       badges_note = excluded.badges_note,
                       task_codes_json = excluded.task_codes_json,
                       updated_at = datetime('now')`
      ).run(cKey, day, prim, sec, badge, JSON.stringify(codes));
    }

    res.json({ ok: true });
  });

  app.post('/api/planning/import', requireAuth, requireManager, (req, res) => {
    const { rows } = req.body ?? {};
    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ error: 'Aucune ligne de planning à importer' });
      return;
    }

    if (rows.length > 500) {
      res.status(400).json({ error: 'Maximum 500 lignes par import Excel' });
      return;
    }

    const normalizeName = (val: string) =>
      val
        .trim()
        .toLowerCase()
        .replace(/[’‘]/g, "'")
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ');

    const eqByCode = new Map<string, { id: number; name: string }>();
    const eqByName = new Map<string, { id: number; name: string }>();
    const allEqs = db.prepare('SELECT id, code, name FROM equipments').all() as Array<{
      id: number;
      code: string;
      name: string;
    }>;
    for (const eq of allEqs) {
      eqByCode.set(eq.code.trim().toUpperCase(), { id: eq.id, name: eq.name });
      eqByName.set(normalizeName(eq.name), { id: eq.id, name: eq.name });
    }

    const techByIdentity = new Map<string, number>();
    const allUsers = db.prepare('SELECT id, name, email FROM users').all() as Array<{
      id: number;
      name: string;
      email: string;
    }>;
    for (const u of allUsers) {
      techByIdentity.set(u.name.trim().toLowerCase(), u.id);
      techByIdentity.set(u.email.trim().toLowerCase(), u.id);
    }

    const insertStmt = db.prepare(
      `INSERT INTO maintenance_plans (equipment_id, assigned_technician_id, title, frequency_days, next_due_date, checklist_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    );

    const skipped: Array<{ row: number; reason: string }> = [];
    let importedCount = 0;

    const tx = db.transaction(() => {
      rows.forEach((rawRow: unknown, idx: number) => {
        if (!rawRow || typeof rawRow !== 'object') {
          skipped.push({ row: idx + 1, reason: 'Ligne invalide' });
          return;
        }
        const r = rawRow as Record<string, unknown>;
        const eqCode = typeof r.equipment_code === 'string' ? r.equipment_code.trim().toUpperCase() : '';
        const eqNameRaw = typeof r.equipment_name === 'string' ? r.equipment_name.trim() : '';

        const matchedEq =
          (eqCode ? eqByCode.get(eqCode) || eqByName.get(normalizeName(eqCode)) : undefined) ??
          (eqNameRaw ? eqByName.get(normalizeName(eqNameRaw)) || eqByCode.get(eqNameRaw.toUpperCase()) : undefined);

        if (!matchedEq) {
          skipped.push({
            row: idx + 1,
            reason: `Équipement introuvable (${eqNameRaw || eqCode || 'vide'})`,
          });
          return;
        }

        const rawTitle = typeof r.title === 'string' ? r.title.trim() : '';
        const title = rawTitle || `Maintenance préventive · ${matchedEq.name}`;

        const freqRaw = Number(r.frequency_days);
        const freq = Number.isFinite(freqRaw) && freqRaw >= 1 ? Math.round(freqRaw) : 30;
        const dueRaw = typeof r.next_due_date === 'string' ? r.next_due_date.trim() : '';
        const due = /^\d{4}-\d{2}-\d{2}$/.test(dueRaw) ? dueRaw : new Date().toISOString().slice(0, 10);

        const techKey = typeof r.technician_name === 'string' ? r.technician_name.trim().toLowerCase() : '';
        const techId = techKey ? (techByIdentity.get(techKey) ?? null) : null;

        const checklist = Array.isArray(r.checklist)
          ? r.checklist.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
          : [];

        insertStmt.run(matchedEq.id, techId, title, freq, due, JSON.stringify(checklist));
        importedCount += 1;
      });
    });

    tx();
    res.status(201).json({ importedCount, skipped });
  });

  // --- Planning Excel Templates ---
  function readTemplateIndex() {
    const indexPath = path.join(getTemplatesDir(), 'index.json');
    if (!fs.existsSync(indexPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeTemplateIndex(items: unknown[]) {
    const indexPath = path.join(getTemplatesDir(), 'index.json');
    fs.writeFileSync(indexPath, JSON.stringify(items, null, 2), 'utf8');
  }

  app.get('/api/planning/templates', requireAuth, (_req, res) => {
    res.json({ templates: readTemplateIndex() });
  });

  app.post('/api/planning/templates', requireAuth, requireManager, (req, res) => {
    const { name, level, filename, base64Data, rowCount, columns } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim() || typeof base64Data !== 'string' || !base64Data.trim()) {
      res.status(400).json({ error: 'Nom du modèle et fichier Excel (.xlsx) requis' });
      return;
    }

    const cleanB64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
    const buffer = Buffer.from(cleanB64, 'base64');
    if (buffer.length < 30 || buffer.length > 5 * 1024 * 1024) {
      res.status(400).json({ error: 'Taille du fichier Excel invalide (5 Mo max)' });
      return;
    }

    // Verify ZIP/XLSX magic header (PK\x03\x04)
    if (buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
      res.status(400).json({ error: 'Format invalide : veuillez fournir un fichier .xlsx valide' });
      return;
    }

    const id = crypto.randomUUID();
    const templatesDir = getTemplatesDir();
    const targetPath = path.resolve(templatesDir, `${id}.xlsx`);
    if (!targetPath.startsWith(templatesDir + path.sep)) {
      res.status(400).json({ error: 'Chemin de fichier invalide' });
      return;
    }

    fs.writeFileSync(targetPath, buffer);

    const safeFilename =
      typeof filename === 'string' && filename.trim()
        ? path.basename(filename.trim()).replace(/[^a-zA-Z0-9._-]/g, '_')
        : `${id}.xlsx`;

    const template = {
      id,
      name: name.trim(),
      level: typeof level === 'string' && level.trim() ? level.trim() : '2ème niveau',
      filename: safeFilename.endsWith('.xlsx') ? safeFilename : `${safeFilename}.xlsx`,
      row_count: typeof rowCount === 'number' && rowCount >= 0 ? Math.round(rowCount) : 0,
      columns: Array.isArray(columns)
        ? columns.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).slice(0, 30)
        : [],
      created_at: new Date().toISOString(),
    };

    const existing = readTemplateIndex();
    existing.unshift(template);
    writeTemplateIndex(existing);

    res.status(201).json({ template });
  });

  app.get('/api/planning/templates/:id/download', requireAuth, (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      res.status(400).json({ error: 'Identifiant de modèle invalide' });
      return;
    }

    const templatesDir = getTemplatesDir();
    const targetPath = path.resolve(templatesDir, `${id}.xlsx`);
    if (!targetPath.startsWith(templatesDir + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Modèle introuvable' });
      return;
    }

    const list = readTemplateIndex() as Array<{ id: string; filename?: string }>;
    const meta = list.find((t) => t.id === id);
    const downloadName = meta?.filename || 'modele_planning.xlsx';

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.sendFile(targetPath);
  });

  app.delete('/api/planning/templates/:id', requireAuth, requireManager, (req, res) => {
    const id = String(req.params.id || '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      res.status(400).json({ error: 'Identifiant de modèle invalide' });
      return;
    }

    const templatesDir = getTemplatesDir();
    const targetPath = path.resolve(templatesDir, `${id}.xlsx`);
    if (targetPath.startsWith(templatesDir + path.sep) && fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }

    const list = readTemplateIndex() as Array<{ id: string }>;
    writeTemplateIndex(list.filter((t) => t.id !== id));
    res.json({ ok: true });
  });

  function buildPlanInterventionN2Json(taskType: string, title: string, siteName?: string): string {
    if (taskType === 'Vidéosurveillance' || taskType === 'Contrôle d’accès') {
      const group = taskType === 'Contrôle d’accès' ? 'access_control' : 'videosurveillance';
      return JSON.stringify({
        equipment_group: group,
        site: siteName || '',
        nature_header: 'Nettoyage et contrôle des :',
        nature_items: [title],
      });
    }
    return '{}';
  }

  app.post('/api/planning/:id/trigger', requireAuth, requireManager, (req, res) => {
    const id = Number(req.params.id);
    const rawSched = typeof req.body?.scheduled_date === 'string' ? req.body.scheduled_date.trim() : '';
    const customScheduledDate = /^\d{4}-\d{2}-\d{2}$/.test(rawSched) ? rawSched : null;
    const customSiteName = typeof req.body?.site_name === 'string' ? req.body.site_name.trim() : '';

    const plan = db.prepare('SELECT * FROM maintenance_plans WHERE id = ?').get(id) as
      | {
          id: number;
          equipment_id: number;
          assigned_technician_id: number | null;
          title: string;
          frequency_days: number;
          checklist_json: string;
          task_type: string;
        }
      | undefined;

    if (!plan) {
      res.status(404).json({ error: 'Plan de maintenance introuvable' });
      return;
    }

    const tx = db.transaction(() => {
      const baseDate = customScheduledDate ? new Date(`${customScheduledDate}T00:00:00Z`) : new Date();
      const schedStr = customScheduledDate || baseDate.toISOString().slice(0, 10);
      const nextDate = new Date(baseDate.getTime() + plan.frequency_days * 86400000).toISOString().slice(0, 10);

      const maxRow = db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM interventions').get() as { m: number };
      const reference = `INT-2026-${String(maxRow.m + 45).padStart(3, '0')}`;
      const checklist = safeJsonParse<string[]>(plan.checklist_json, []);
      const desc =
        checklist.length > 0
          ? `Maintenance préventive planifiée. Points de contrôle : ${checklist.join(' · ')}`
          : 'Maintenance préventive générée depuis le planning.';
      const n2Json = buildPlanInterventionN2Json(plan.task_type || '', plan.title, customSiteName);

      const info = db
        .prepare(
          `INSERT INTO interventions (reference, equipment_id, technician_id, site_name, title, description, type, priority, status, scheduled_date, preventive_n2_json)
           VALUES (?, ?, ?, ?, ?, ?, 'preventive', 'normal', 'planned', ?, ?)`
        )
        .run(
          reference,
          plan.equipment_id,
          plan.assigned_technician_id,
          customSiteName,
          plan.title,
          desc,
          schedStr,
          n2Json
        );

      db.prepare('UPDATE maintenance_plans SET last_executed_date = ?, next_due_date = ? WHERE id = ?').run(
        schedStr,
        nextDate,
        plan.id
      );

      return Number(info.lastInsertRowid);
    });

    const interventionId = tx();
    res.status(201).json({ interventionId });
  });

  app.post('/api/planning/trigger-week', requireAuth, requireManager, (req, res) => {
    const { plan_ids, scheduled_date, week_code, site_name } = req.body ?? {};
    if (!Array.isArray(plan_ids) || plan_ids.length === 0) {
      res.status(400).json({ error: 'Aucune tâche sélectionnée pour cette semaine' });
      return;
    }
    const schedStr =
      typeof scheduled_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(scheduled_date.trim())
        ? scheduled_date.trim()
        : new Date().toISOString().slice(0, 10);
    const weekLabel = typeof week_code === 'string' && week_code.trim() ? week_code.trim() : '';
    const customSiteName = typeof site_name === 'string' ? site_name.trim() : '';
    const cleanIds = plan_ids.map((v) => Number(v)).filter((v) => Number.isInteger(v) && v > 0);

    if (cleanIds.length === 0) {
      res.status(400).json({ error: 'Identifiants de tâches invalides' });
      return;
    }

    const tx = db.transaction(() => {
      const createdIds: number[] = [];
      let maxId = (db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM interventions').get() as { m: number }).m;
      const baseDate = new Date(`${schedStr}T00:00:00Z`);

      const getPlan = db.prepare('SELECT * FROM maintenance_plans WHERE id = ?');
      const insertInt = db.prepare(
        `INSERT INTO interventions (reference, equipment_id, technician_id, site_name, title, description, type, priority, status, scheduled_date, preventive_n2_json)
         VALUES (?, ?, ?, ?, ?, ?, 'preventive', 'normal', 'planned', ?, ?)`
      );
      const updatePlan = db.prepare('UPDATE maintenance_plans SET last_executed_date = ?, next_due_date = ? WHERE id = ?');

      for (const pid of cleanIds) {
        const plan = getPlan.get(pid) as
          | {
              id: number;
              equipment_id: number;
              assigned_technician_id: number | null;
              title: string;
              frequency_days: number;
              checklist_json: string;
              task_type: string;
            }
          | undefined;
        if (!plan) continue;

        maxId += 1;
        const reference = `INT-2026-${String(maxId + 45).padStart(3, '0')}`;
        const checklist = safeJsonParse<string[]>(plan.checklist_json, []);
        const prefix = weekLabel ? `[${weekLabel}] ` : '';
        const desc =
          checklist.length > 0
            ? `${prefix}Maintenance préventive annuelle. Points de contrôle : ${checklist.join(' · ')}`
            : `${prefix}Maintenance préventive générée depuis le planning annuel.`;
        const n2Json = buildPlanInterventionN2Json(plan.task_type || '', plan.title, customSiteName);
        const titleWithWeek = weekLabel ? `${weekLabel} · ${plan.title}` : plan.title;

        const info = insertInt.run(
          reference,
          plan.equipment_id,
          plan.assigned_technician_id,
          customSiteName,
          titleWithWeek,
          desc,
          schedStr,
          n2Json
        );
        createdIds.push(Number(info.lastInsertRowid));

        const nextDate = new Date(baseDate.getTime() + plan.frequency_days * 86400000).toISOString().slice(0, 10);
        updatePlan.run(schedStr, nextDate, plan.id);
      }

      return createdIds;
    });

    const createdIds = tx();
    res.status(201).json({ createdCount: createdIds.length, interventionIds: createdIds });
  });

  app.post('/api/planning/trigger-category', requireAuth, requireManager, (req, res) => {
    const { category, plan_ids, scheduled_date, site_name } = req.body ?? {};
    if (category !== 'CA' && category !== 'VS' && category !== 'VSI') {
      res.status(400).json({ error: 'Catégorie de gamme invalide (CA, VS ou VSI attendu)' });
      return;
    }
    if (!Array.isArray(plan_ids) || plan_ids.length === 0) {
      res.status(400).json({ error: 'Aucune gamme disponible dans cette catégorie' });
      return;
    }

    const cleanIds = plan_ids.map((v) => Number(v)).filter((v) => Number.isInteger(v) && v > 0);
    if (cleanIds.length === 0) {
      res.status(400).json({ error: 'Identifiants de gammes invalides' });
      return;
    }

    const schedStr =
      typeof scheduled_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(scheduled_date.trim())
        ? scheduled_date.trim()
        : new Date().toISOString().slice(0, 10);
    const customSiteName = typeof site_name === 'string' ? site_name.trim() : '';

    const placeholders = cleanIds.map(() => '?').join(', ');
    const matchedPlans = db
      .prepare(`SELECT * FROM maintenance_plans WHERE id IN (${placeholders}) ORDER BY id ASC`)
      .all(...cleanIds) as Array<{
      id: number;
      equipment_id: number;
      assigned_technician_id: number | null;
      title: string;
      frequency_days: number;
      checklist_json: string;
      task_type: string;
      task_code: string;
    }>;

    if (matchedPlans.length === 0) {
      res.status(404).json({ error: 'Gammes introuvables en base' });
      return;
    }

    const tx = db.transaction(() => {
      const primaryPlan = matchedPlans[0];
      const assignedTechId =
        matchedPlans.find((p) => p.assigned_technician_id !== null)?.assigned_technician_id ?? null;

      const maxRow = db.prepare('SELECT COALESCE(MAX(id), 0) as m FROM interventions').get() as { m: number };
      const reference = `INT-2026-${String(maxRow.m + 45).padStart(3, '0')}`;

      const categoryLabel =
        category === 'CA'
          ? 'CA · Contrôle d’accès'
          : category === 'VS'
            ? 'VS · Vidéosurveillance'
            : 'VSI · Visite Semestrielle d’Inspection';

      const defaultSite =
        category === 'VSI'
          ? 'PCS-YOUSS (Tous sites)'
          : category === 'CA'
            ? 'Sites Contrôle d’accès'
            : 'Sites Vidéosurveillance';
      const finalSite = customSiteName || defaultSite;

      const title = `OT Gamme ${categoryLabel} (${matchedPlans.length} tâches)`;
      const descriptionLines = matchedPlans.map((p) => {
        const checklist = safeJsonParse<string[]>(p.checklist_json, []);
        return checklist.length > 0 ? `- ${p.title} : ${checklist.join(' · ')}` : `- ${p.title}`;
      });
      const description = `Ordre de travail regroupé pour la gamme ${categoryLabel} :\n${descriptionLines.join('\n')}`;

      const n2Json = JSON.stringify({
        equipment_group: category === 'CA' ? 'access_control' : 'videosurveillance',
        site: finalSite,
        nature_header:
          category === 'VSI'
            ? 'Contrôle VSI Semestriel (essais fonctionnels et moniteur PCS) :'
            : 'Nettoyage et contrôle des :',
        nature_items: matchedPlans.map((p) => p.title),
      });

      const info = db
        .prepare(
          `INSERT INTO interventions (reference, equipment_id, technician_id, site_name, title, description, type, priority, status, scheduled_date, preventive_n2_json)
           VALUES (?, ?, ?, ?, ?, ?, 'preventive', 'normal', 'planned', ?, ?)`
        )
        .run(
          reference,
          primaryPlan.equipment_id,
          assignedTechId,
          finalSite,
          title,
          description,
          schedStr,
          n2Json
        );

      const baseDate = new Date(`${schedStr}T00:00:00Z`);
      const updatePlan = db.prepare('UPDATE maintenance_plans SET last_executed_date = ?, next_due_date = ? WHERE id = ?');
      for (const p of matchedPlans) {
        const nextDate = new Date(baseDate.getTime() + p.frequency_days * 86400000).toISOString().slice(0, 10);
        updatePlan.run(schedStr, nextDate, p.id);
      }

      return {
        interventionId: Number(info.lastInsertRowid),
        reference,
        planCount: matchedPlans.length,
      };
    });

    const result = tx();
    res.status(201).json(result);
  });

  // --- Reports & KPIs ---
  app.get('/api/reports/stats', requireAuth, (_req, res) => {
    const equipments = db.prepare('SELECT status FROM equipments').all() as Array<{ status: string }>;
    const totalEquipments = equipments.length;
    const operationalEquipments = equipments.filter((e) => e.status === 'operational').length;
    const availabilityRate = totalEquipments > 0 ? Math.round((operationalEquipments / totalEquipments) * 1000) / 10 : 100;

    const interventions = db
      .prepare('SELECT status, type, priority, duration_minutes, scheduled_date FROM interventions')
      .all() as Array<{ status: string; type: string; priority: string; duration_minutes: number; scheduled_date: string }>;

    const openInterventions = interventions.filter((i) => i.status === 'planned' || i.status === 'in_progress').length;
    const urgentInterventions = interventions.filter(
      (i) => (i.status === 'planned' || i.status === 'in_progress') && i.priority === 'urgent'
    ).length;
    const completed = interventions.filter((i) => i.status === 'completed');
    const completedThisMonth = completed.length;
    const mttrMinutes =
      completed.length > 0
        ? Math.round(completed.reduce((acc, cur) => acc + (cur.duration_minutes || 0), 0) / completed.length)
        : 0;

    const preventiveCount = interventions.filter((i) => i.type === 'preventive').length;
    const preventiveShare = interventions.length > 0 ? Math.round((preventiveCount / interventions.length) * 100) : 0;

    const parts = db.prepare('SELECT id, sku, name, quantity, min_threshold, unit_cost FROM spare_parts').all() as Array<{
      id: number;
      sku: string;
      name: string;
      quantity: number;
      min_threshold: number;
      unit_cost: number;
    }>;

    const lowStockParts = parts.filter((p) => p.quantity <= p.min_threshold);
    const totalStockValue = Math.round(parts.reduce((acc, p) => acc + p.quantity * p.unit_cost, 0) * 100) / 100;

    const statusCounts = ['planned', 'in_progress', 'completed', 'cancelled'].map((st) => ({
      status: st,
      count: interventions.filter((i) => i.status === st).length,
    }));

    const typeCounts = ['corrective', 'preventive', 'inspection'].map((tp) => ({
      type: tp,
      count: interventions.filter((i) => i.type === tp).length,
    }));

    const monthlyMap: Record<string, { month: string; preventive: number; corrective: number; inspection: number }> = {
      '2026-09': { month: 'Sep', preventive: 3, corrective: 2, inspection: 1 },
      '2026-10': { month: 'Oct', preventive: 0, corrective: 0, inspection: 0 },
      '2026-11': { month: 'Nov', preventive: 0, corrective: 0, inspection: 0 },
      '2026-12': { month: 'Déc', preventive: 0, corrective: 0, inspection: 0 },
    };

    for (const item of interventions) {
      const ym = item.scheduled_date.slice(0, 7);
      if (monthlyMap[ym]) {
        if (item.type === 'preventive') monthlyMap[ym].preventive += 1;
        else if (item.type === 'corrective') monthlyMap[ym].corrective += 1;
        else monthlyMap[ym].inspection += 1;
      }
    }

    const techRows = db
      .prepare(
        `SELECT u.name,
                SUM(CASE WHEN i.status IN ('planned', 'in_progress') THEN 1 ELSE 0 END) as active,
                SUM(CASE WHEN i.status = 'completed' THEN 1 ELSE 0 END) as completed,
                COALESCE(ROUND(AVG(CASE WHEN i.status = 'completed' THEN i.duration_minutes END)), 0) as avgMinutes
         FROM users u
         LEFT JOIN interventions i ON i.technician_id = u.id
         WHERE u.role = 'technician'
         GROUP BY u.id`
      )
      .all();

    const breakdownEqs = db
      .prepare("SELECT id, code, name, location FROM equipments WHERE status = 'breakdown'")
      .all() as Array<{ id: number; code: string; name: string; location: string }>;

    const overduePlans = db
      .prepare(
        `SELECT p.id, p.title, p.next_due_date, e.code
         FROM maintenance_plans p
         JOIN equipments e ON e.id = p.equipment_id
         WHERE p.active = 1 AND p.next_due_date <= date('2026-12-01')`
      )
      .all() as Array<{ id: number; title: string; next_due_date: string; code: string }>;

    const criticalAlerts = [
      ...breakdownEqs.map((e) => ({
        id: e.id,
        kind: 'breakdown' as const,
        title: `Arrêt machine · ${e.code}`,
        detail: `${e.name} (${e.location})`,
      })),
      ...lowStockParts.map((p) => ({
        id: p.id,
        kind: 'stock' as const,
        title: `Stock critique · ${p.sku}`,
        detail: `${p.name} — ${p.quantity} restant(s) / seuil ${p.min_threshold}`,
      })),
      ...overduePlans.map((p) => ({
        id: p.id,
        kind: 'overdue_plan' as const,
        title: `Échéance préventive · ${p.code}`,
        detail: `${p.title} (prévue le ${p.next_due_date})`,
      })),
    ];

    res.json({
      kpis: {
        totalEquipments,
        operationalEquipments,
        availabilityRate,
        openInterventions,
        urgentInterventions,
        completedThisMonth,
        mttrMinutes,
        lowStockCount: lowStockParts.length,
        totalStockValue,
        preventiveShare,
      },
      byStatus: statusCounts,
      byType: typeCounts,
      monthlyActivity: Object.values(monthlyMap),
      technicianWorkload: techRows,
      criticalAlerts,
    });
  });

  // --- Vite / Static serving ---
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Maintenance OCP GANTOUR server listening on http://localhost:${PORT}`);
  });
}

startServer();
