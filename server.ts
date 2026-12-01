import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import {
  bootstrapWorkspace,
  db,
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
  return {
    id: row.id,
    reference: row.reference,
    equipment_id: row.equipment_id,
    equipment_code: row.equipment_code,
    equipment_name: row.equipment_name,
    equipment_location: row.equipment_location,
    equipment_barcode: row.equipment_barcode,
    equipment_image: row.equipment_image,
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
    created_at: row.created_at,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '6mb' }));

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'OptiMaint GMAO API' });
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
                e.barcode as equipment_barcode, e.image_url as equipment_image, u.name as technician_name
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
             e.barcode as equipment_barcode, e.image_url as equipment_image, u.name as technician_name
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
    const { equipment_id, technician_id, title, description, type, priority, scheduled_date } = req.body ?? {};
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
    const techId = technician_id ? Number(technician_id) : null;
    const sched = typeof scheduled_date === 'string' && scheduled_date.trim() ? scheduled_date.trim() : new Date().toISOString().slice(0, 10);

    const countRow = db.prepare('SELECT COUNT(*) as c FROM interventions').get() as { c: number };
    const reference = `INT-2026-${String(countRow.c + 35).padStart(3, '0')}`;

    const info = db
      .prepare(
        `INSERT INTO interventions (reference, equipment_id, technician_id, title, description, type, priority, status, scheduled_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'planned', ?)`
      )
      .run(reference, eqId, techId, title.trim(), typeof description === 'string' ? description.trim() : '', validType, validPriority, sched);

    if (validPriority === 'urgent' && validType === 'corrective') {
      db.prepare("UPDATE equipments SET status = 'breakdown' WHERE id = ?").run(eqId);
    }

    const created = db
      .prepare(
        `SELECT i.*, e.code as equipment_code, e.name as equipment_name, e.location as equipment_location,
                e.barcode as equipment_barcode, e.image_url as equipment_image, u.name as technician_name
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

    const { status, technician_id, report_notes, duration_minutes, proof_photos, add_part } = req.body ?? {};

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
             duration_minutes = ?, report_notes = ?, proof_photos_json = ?, parts_used_json = ?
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
                e.barcode as equipment_barcode, e.image_url as equipment_image, u.name as technician_name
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
         ORDER BY p.next_due_date ASC`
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

  app.post('/api/planning/:id/trigger', requireAuth, requireManager, (req, res) => {
    const id = Number(req.params.id);
    const plan = db.prepare('SELECT * FROM maintenance_plans WHERE id = ?').get(id) as
      | {
          id: number;
          equipment_id: number;
          assigned_technician_id: number | null;
          title: string;
          frequency_days: number;
          checklist_json: string;
        }
      | undefined;

    if (!plan) {
      res.status(404).json({ error: 'Plan de maintenance introuvable' });
      return;
    }

    const tx = db.transaction(() => {
      const today = new Date();
      const todayStr = today.toISOString().slice(0, 10);
      const nextDate = new Date(today.getTime() + plan.frequency_days * 86400000).toISOString().slice(0, 10);

      const countRow = db.prepare('SELECT COUNT(*) as c FROM interventions').get() as { c: number };
      const reference = `INT-2026-${String(countRow.c + 35).padStart(3, '0')}`;
      const checklist = safeJsonParse<string[]>(plan.checklist_json, []);
      const desc =
        checklist.length > 0
          ? `Maintenance préventive planifiée. Points de contrôle : ${checklist.join(' · ')}`
          : 'Maintenance préventive générée depuis le planning.';

      const info = db
        .prepare(
          `INSERT INTO interventions (reference, equipment_id, technician_id, title, description, type, priority, status, scheduled_date)
           VALUES (?, ?, ?, ?, ?, 'preventive', 'normal', 'planned', ?)`
        )
        .run(reference, plan.equipment_id, plan.assigned_technician_id, plan.title, desc, todayStr);

      db.prepare('UPDATE maintenance_plans SET last_executed_date = ?, next_due_date = ? WHERE id = ?').run(
        todayStr,
        nextDate,
        plan.id
      );

      return Number(info.lastInsertRowid);
    });

    const interventionId = tx();
    res.status(201).json({ interventionId });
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
      server: { middlewareMode: true },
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OptiMaint GMAO server listening on http://localhost:${PORT}`);
  });
}

startServer();
