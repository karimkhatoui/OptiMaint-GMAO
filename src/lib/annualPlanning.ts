import { SITE_OPTIONS, formatSiteLabel } from './format.ts';

export type AnnualTaskType = 'Vidéosurveillance' | 'Contrôle d’accès' | 'VSI';
export type AnnualPeriodicity = 'Mensuel' | 'BIMensuel' | 'Semestriel';
export type AnnualScheduleSlot =
  | 'VS_M_SITE_SPLIT' // 1.1-1.4: 1x/month per site (VS_1 J1..J5 & VS_2 J1..J5)
  | 'CA_M_CAIC' // 2.1-2.4: 1x/month on CA sites (CA_1 J1..J5)
  | 'CA_M_SITE_SPLIT' // 3.5-3.10: 1x/month per site (CA_1 J1..J5 & CA_2 J1..J5)
  | 'CA_M_PCS' // 3.11: 1x/month at PCS / Délivrance des badges-YOUSS (CA_1 J1)
  | 'CA_BI' // 2.5-2.8 & 3.1-3.4: 1x every 15 days on CA sites, Badges-YOUSS & PCS-YOUSS (every CA week)
  | 'SEMI_ANNUAL'; // 4.1-4.2: VSI Semestriel (2x/year: S1 in June, S2 in December)

export type WeeklyDiscipline = 'videosurveillance' | 'access_control';
export type CycleKey = 'VS_1' | 'CA_1' | 'VS_2' | 'CA_2';

export interface AnnualTaskSpec {
  taskCode: string;
  taskType: AnnualTaskType;
  sectionIndex: 1 | 2 | 3 | 4;
  periodicity: AnnualPeriodicity;
  description: string;
  scheduleSlot: AnnualScheduleSlot;
  equipmentCode: string;
  siteScope: string;
}

export interface SiteDayAssignment {
  dayIndex: 1 | 2 | 3 | 4 | 5;
  dayLabel: string;
  primarySites: string;
  secondarySites?: string;
  badgesNote?: string;
  taskCodes: string[];
  resolvedSiteLabel: string;
}

export interface CycleBlockSpec {
  key: CycleKey;
  title: string;
  subtitle: string;
  discipline: WeeklyDiscipline;
  days: SiteDayAssignment[];
}

export interface YearWeekInfo {
  weekNumber: number; // 1..52
  code: string; // S1..S52
  monthIndex: number; // 0..11
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  shortDate: string; // DD/MM
  rangeLabel: string; // DD/MM–DD/MM
  discipline: WeeklyDiscipline; // Odd = Vidéosurveillance, Even = Contrôle d'accès
  disciplineShort: 'VS' | 'CA';
  disciplineLabel: 'Vidéosurveillance' | 'Contrôle d’accès';
  cycleKey: CycleKey;
  cycleLabel: string;
}

export const MONTH_FULL_LABELS = [
  'Janvier',
  'Février',
  'Mars',
  'Avril',
  'Mai',
  'Juin',
  'Juillet',
  'Août',
  'Septembre',
  'Octobre',
  'Novembre',
  'Décembre',
] as const;

export const MONTH_SHORT_LABELS = [
  'Jan',
  'Fév',
  'Mar',
  'Avr',
  'Mai',
  'Jun',
  'Jul',
  'Aoû',
  'Sep',
  'Oct',
  'Nov',
  'Déc',
] as const;

export const WEEKDAY_NAMES = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi'] as const;
export const WEEKDAY_SHORT = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven'] as const;
export const FULL_WEEK_NAMES = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'] as const;
export const FULL_WEEK_SHORT = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'] as const;

const SITE_BY_CODE = new Map<string, string>(
  SITE_OPTIONS.map((s) => [s.code.toUpperCase(), formatSiteLabel(s)])
);

export function resolveSiteDisplay(codeExpr: string): string {
  const tokens = codeExpr
    .replace(/['"]/g, '')
    .split(/[/,]/)
    .map((t) => t.trim())
    .filter(Boolean);
  const resolved = tokens
    .map((tok) => SITE_BY_CODE.get(tok.toUpperCase()) ?? tok)
    .filter(Boolean);
  return resolved.length > 0 ? resolved.join(' / ') : codeExpr;
}

// Exact 4 blocks x 5 days site schedule from sites_9a5c3d19.pdf
export const MONTHLY_SITE_CYCLES: CycleBlockSpec[] = [
  {
    key: 'VS_1',
    title: 'Semaine 1 · 5 jours VS',
    subtitle: 'Vidéosurveillance (Zone 1)',
    discipline: 'videosurveillance',
    days: [
      {
        dayIndex: 1,
        dayLabel: 'Lundi',
        primarySites: 'Y17',
        taskCodes: ['1.1', '1.2', '1.3', '1.4'],
        resolvedSiteLabel: resolveSiteDisplay('Y17'),
      },
      {
        dayIndex: 2,
        dayLabel: 'Mardi',
        primarySites: 'Y18/Y19',
        taskCodes: ['1.1', '1.2', '1.3', '1.4'],
        resolvedSiteLabel: resolveSiteDisplay('Y18/Y19'),
      },
      {
        dayIndex: 3,
        dayLabel: 'Mercredi',
        primarySites: 'Y20/Y21',
        taskCodes: ['1.1', '1.2', '1.3', '1.4'],
        resolvedSiteLabel: resolveSiteDisplay('Y20/Y21'),
      },
      {
        dayIndex: 4,
        dayLabel: 'Jeudi',
        primarySites: 'Y22/Y24',
        taskCodes: ['1.1', '1.2', '1.3', '1.4'],
        resolvedSiteLabel: resolveSiteDisplay('Y22/Y24'),
      },
      {
        dayIndex: 5,
        dayLabel: 'Vendredi',
        primarySites: 'Y23',
        taskCodes: ['1.1', '1.2', '1.3', '1.4'],
        resolvedSiteLabel: resolveSiteDisplay('Y23'),
      },
    ],
  },
  {
    key: 'CA_1',
    title: 'Semaine 2 · 5 jours CA',
    subtitle: 'Contrôle d’accès · Sites CA (15j) · PCS/Badges',
    discipline: 'access_control',
    days: [
      {
        dayIndex: 1,
        dayLabel: 'Lundi',
        primarySites: 'C10/M11',
        secondarySites: 'Y23',
        badgesNote: 'PCS / Délivrance des badges-YOUSS',
        taskCodes: ['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '3.5', '3.6', '3.7', '3.8', '3.9', '3.10', '3.11'],
        resolvedSiteLabel: `${resolveSiteDisplay('C10/M11')} · ${resolveSiteDisplay('Y23')} · PCS / Badges`,
      },
      {
        dayIndex: 2,
        dayLabel: 'Mardi',
        primarySites: 'Y23',
        secondarySites: 'Y22/Y17',
        badgesNote: 'Délivrance des badges-YOUSS · PCS-YOUSS',
        taskCodes: ['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '2.8', '3.1', '3.2', '3.3', '3.4', '3.5', '3.6', '3.7', '3.8', '3.9', '3.10'],
        resolvedSiteLabel: `${resolveSiteDisplay('Y23')} · Badges & PCS-YOUSS · ${resolveSiteDisplay('Y22/Y17')}`,
      },
      {
        dayIndex: 3,
        dayLabel: 'Mercredi',
        primarySites: 'Y14/Y16/Y17',
        secondarySites: 'Y15',
        taskCodes: ['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '3.5', '3.6', '3.7', '3.8', '3.9', '3.10'],
        resolvedSiteLabel: `${resolveSiteDisplay('Y14/Y16/Y17')} · ${resolveSiteDisplay('Y15')}`,
      },
      {
        dayIndex: 4,
        dayLabel: 'Jeudi',
        primarySites: 'Y13/Y15',
        secondarySites: 'Y22',
        taskCodes: ['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '3.5', '3.6', '3.7', '3.8', '3.9', '3.10'],
        resolvedSiteLabel: `${resolveSiteDisplay('Y13/Y15')} · ${resolveSiteDisplay('Y22')}`,
      },
      {
        dayIndex: 5,
        dayLabel: 'Vendredi',
        primarySites: 'Y22/Y25/Y26',
        secondarySites: 'Y18/Y19',
        taskCodes: ['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '3.5', '3.6', '3.7', '3.8', '3.9', '3.10'],
        resolvedSiteLabel: `${resolveSiteDisplay('Y22/Y25/Y26')} · ${resolveSiteDisplay('Y18/Y19')}`,
      },
    ],
  },
  {
    key: 'VS_2',
    title: 'Semaine 3 · 5 jours VS',
    subtitle: 'Vidéosurveillance (Zone 2)',
    discipline: 'videosurveillance',
    days: [
      {
        dayIndex: 1,
        dayLabel: 'Lundi',
        primarySites: 'Y25',
        taskCodes: ['1.1', '1.2', '1.3', '1.4'],
        resolvedSiteLabel: resolveSiteDisplay('Y25'),
      },
      {
        dayIndex: 2,
        dayLabel: 'Mardi',
        primarySites: 'Y26',
        taskCodes: ['1.1', '1.2', '1.3', '1.4'],
        resolvedSiteLabel: resolveSiteDisplay('Y26'),
      },
      {
        dayIndex: 3,
        dayLabel: 'Mercredi',
        primarySites: 'Y27/H28',
        taskCodes: ['1.1', '1.2', '1.3', '1.4'],
        resolvedSiteLabel: resolveSiteDisplay('Y27/H28'),
      },
      {
        dayIndex: 4,
        dayLabel: 'Jeudi',
        primarySites: 'Y13',
        taskCodes: ['1.1', '1.2', '1.3', '1.4'],
        resolvedSiteLabel: resolveSiteDisplay('Y13'),
      },
      {
        dayIndex: 5,
        dayLabel: 'Vendredi',
        primarySites: 'Y14/Y16',
        taskCodes: ['1.1', '1.2', '1.3', '1.4'],
        resolvedSiteLabel: resolveSiteDisplay('Y14/Y16'),
      },
    ],
  },
  {
    key: 'CA_2',
    title: 'Semaine 4 · 5 jours CA',
    subtitle: 'Contrôle d’accès · Sites CA (15j) · PCS/Badges (15j)',
    discipline: 'access_control',
    days: [
      {
        dayIndex: 1,
        dayLabel: 'Lundi',
        primarySites: 'C10/M11',
        secondarySites: 'Y20/Y21/H28',
        taskCodes: ['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '3.5', '3.6', '3.7', '3.8', '3.9', '3.10'],
        resolvedSiteLabel: `${resolveSiteDisplay('C10/M11')} · ${resolveSiteDisplay('Y20/Y21/H28')}`,
      },
      {
        dayIndex: 2,
        dayLabel: 'Mardi',
        primarySites: 'Y23',
        secondarySites: 'Y26',
        badgesNote: 'Délivrance des badges-YOUSS · PCS-YOUSS',
        taskCodes: ['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '2.8', '3.1', '3.2', '3.3', '3.4', '3.5', '3.6', '3.7', '3.8', '3.9', '3.10'],
        resolvedSiteLabel: `${resolveSiteDisplay('Y23')} · Badges & PCS-YOUSS · ${resolveSiteDisplay('Y26')}`,
      },
      {
        dayIndex: 3,
        dayLabel: 'Mercredi',
        primarySites: 'Y14/Y16/Y17',
        secondarySites: 'Y25',
        taskCodes: ['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '3.5', '3.6', '3.7', '3.8', '3.9', '3.10'],
        resolvedSiteLabel: `${resolveSiteDisplay('Y14/Y16/Y17')} · ${resolveSiteDisplay('Y25')}`,
      },
      {
        dayIndex: 4,
        dayLabel: 'Jeudi',
        primarySites: 'Y13/Y15',
        secondarySites: 'C10',
        taskCodes: ['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '3.5', '3.6', '3.7', '3.8', '3.9', '3.10'],
        resolvedSiteLabel: `${resolveSiteDisplay('Y13/Y15')} · ${resolveSiteDisplay('C10')}`,
      },
      {
        dayIndex: 5,
        dayLabel: 'Vendredi',
        primarySites: 'Y22/Y25/Y26',
        secondarySites: 'M11',
        taskCodes: ['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '3.5', '3.6', '3.7', '3.8', '3.9', '3.10'],
        resolvedSiteLabel: `${resolveSiteDisplay('Y22/Y25/Y26')} · ${resolveSiteDisplay('M11')}`,
      },
    ],
  },
];

// Exact 25 tasks from TYPES_e934950a.pdf with VSI set to Semestriel and daily sites from sites_9a5c3d19.pdf
export const ANNUAL_PLANNING_TASKS: AnnualTaskSpec[] = [
  // Section 1: Vidéosurveillance (Terrain) - Mensuel
  {
    taskCode: '1.1',
    taskType: 'Vidéosurveillance',
    sectionIndex: 1,
    periodicity: 'Mensuel',
    description: 'Caméras thermiques fixes',
    scheduleSlot: 'VS_M_SITE_SPLIT',
    equipmentCode: 'Y23-CM-71',
    siteScope: 'S1: Y17..Y23 · S3: Y25..Y14/Y16',
  },
  {
    taskCode: '1.2',
    taskType: 'Vidéosurveillance',
    sectionIndex: 1,
    periodicity: 'Mensuel',
    description: 'Caméras Fixes HD Accès et installations',
    scheduleSlot: 'VS_M_SITE_SPLIT',
    equipmentCode: 'Y23-CM-11',
    siteScope: 'S1: Y17..Y23 · S3: Y25..Y14/Y16',
  },
  {
    taskCode: '1.3',
    taskType: 'Vidéosurveillance',
    sectionIndex: 1,
    periodicity: 'Mensuel',
    description: 'Caméras PTZ visibles',
    scheduleSlot: 'VS_M_SITE_SPLIT',
    equipmentCode: 'Y23-CM-01',
    siteScope: 'S1: Y17..Y23 · S3: Y25..Y14/Y16',
  },
  {
    taskCode: '1.4',
    taskType: 'Vidéosurveillance',
    sectionIndex: 1,
    periodicity: 'Mensuel',
    description: 'Coffret terrain + protections, encodeur, convertisseurs',
    scheduleSlot: 'VS_M_SITE_SPLIT',
    equipmentCode: 'Y23-BJ-72',
    siteScope: 'S1: Y17..Y23 · S3: Y25..Y14/Y16',
  },

  // Section 2: Contrôle d'accès - Mensuel (2.1-2.4) & BIMensuel (2.5-2.8)
  {
    taskCode: '2.1',
    taskType: 'Contrôle d’accès',
    sectionIndex: 2,
    periodicity: 'Mensuel',
    description: 'Tambours rotatifs piétons',
    scheduleSlot: 'CA_M_CAIC',
    equipmentCode: 'Y23-UT-01',
    siteScope: 'S2: C10/M11, Y23, Y14/Y16/Y17, Y13/Y15, Y22/Y25/Y26',
  },
  {
    taskCode: '2.2',
    taskType: 'Contrôle d’accès',
    sectionIndex: 2,
    periodicity: 'Mensuel',
    description: 'Lecteur de carte piéton',
    scheduleSlot: 'CA_M_CAIC',
    equipmentCode: 'Y23-LC-01',
    siteScope: 'S2: C10/M11, Y23, Y14/Y16/Y17, Y13/Y15, Y22/Y25/Y26',
  },
  {
    taskCode: '2.3',
    taskType: 'Contrôle d’accès',
    sectionIndex: 2,
    periodicity: 'Mensuel',
    description: 'Lecteur de carte véhicule',
    scheduleSlot: 'CA_M_CAIC',
    equipmentCode: 'Y23-LC-02',
    siteScope: 'S2: C10/M11, Y23, Y14/Y16/Y17, Y13/Y15, Y22/Y25/Y26',
  },
  {
    taskCode: '2.4',
    taskType: 'Contrôle d’accès',
    sectionIndex: 2,
    periodicity: 'Mensuel',
    description: 'Lecteur de carte portatif (secours)',
    scheduleSlot: 'CA_M_CAIC',
    equipmentCode: 'Y23-LC-34',
    siteScope: 'S2: C10/M11, Y23, Y14/Y16/Y17, Y13/Y15, Y22/Y25/Y26',
  },
  {
    taskCode: '2.5',
    taskType: 'Contrôle d’accès',
    sectionIndex: 2,
    periodicity: 'BIMensuel',
    description: 'Interphones',
    scheduleSlot: 'CA_BI',
    equipmentCode: 'Y23-IC-01',
    siteScope: 'C10/M11, Y23, Y14/Y16/Y17, Y13/Y15, Y22/Y25/Y26',
  },
  {
    taskCode: '2.6',
    taskType: 'Contrôle d’accès',
    sectionIndex: 2,
    periodicity: 'BIMensuel',
    description: 'Électronique associée',
    scheduleSlot: 'CA_BI',
    equipmentCode: 'Y23-UT-02',
    siteScope: 'C10/M11, Y23, Y14/Y16/Y17, Y13/Y15, Y22/Y25/Y26',
  },
  {
    taskCode: '2.7',
    taskType: 'Contrôle d’accès',
    sectionIndex: 2,
    periodicity: 'BIMensuel',
    description: 'Accessoires verrouillage et commande',
    scheduleSlot: 'CA_BI',
    equipmentCode: 'Y23-UT-03',
    siteScope: 'C10/M11, Y23, Y14/Y16/Y17, Y13/Y15, Y22/Y25/Y26',
  },
  {
    taskCode: '2.8',
    taskType: 'Contrôle d’accès',
    sectionIndex: 2,
    periodicity: 'BIMensuel',
    description: 'Imprimantes de carte',
    scheduleSlot: 'CA_BI',
    equipmentCode: 'Y23-PC-31',
    siteScope: 'S2 & S4 J2 · Délivrance des badges-YOUSS',
  },

  // Section 3: Vidéosurveillance (PCS & Salle Technique) - BIMensuel (3.1-3.4) & Mensuel (3.5-3.11)
  {
    taskCode: '3.1',
    taskType: 'Vidéosurveillance',
    sectionIndex: 3,
    periodicity: 'BIMensuel',
    description: 'Mur d’écrans (PCS)',
    scheduleSlot: 'CA_BI',
    equipmentCode: 'Y23-SV-110',
    siteScope: 'S2 & S4 J2 · PCS-YOUSS',
  },
  {
    taskCode: '3.2',
    taskType: 'Vidéosurveillance',
    sectionIndex: 3,
    periodicity: 'BIMensuel',
    description: 'Écrans tactiles',
    scheduleSlot: 'CA_BI',
    equipmentCode: 'Y23-PC-50',
    siteScope: 'S2 & S4 J2 · PCS-YOUSS',
  },
  {
    taskCode: '3.3',
    taskType: 'Vidéosurveillance',
    sectionIndex: 3,
    periodicity: 'BIMensuel',
    description: 'Station opérateur',
    scheduleSlot: 'CA_BI',
    equipmentCode: 'Y23-PC-10',
    siteScope: 'S2 & S4 J2 · PCS-YOUSS',
  },
  {
    taskCode: '3.4',
    taskType: 'Vidéosurveillance',
    sectionIndex: 3,
    periodicity: 'BIMensuel',
    description: 'Station superviseur',
    scheduleSlot: 'CA_BI',
    equipmentCode: 'Y23-PC-40',
    siteScope: 'S2 & S4 J2 · PCS-YOUSS',
  },
  {
    taskCode: '3.5',
    taskType: 'Vidéosurveillance',
    sectionIndex: 3,
    periodicity: 'Mensuel',
    description: "Serveurs d'applications",
    scheduleSlot: 'CA_M_SITE_SPLIT',
    equipmentCode: 'Y23-SV-21',
    siteScope: 'S2: Y23..Y18/Y19 · S4: Y20..M11',
  },
  {
    taskCode: '3.6',
    taskType: 'Vidéosurveillance',
    sectionIndex: 3,
    periodicity: 'Mensuel',
    description: "Serveurs d'enregistrement",
    scheduleSlot: 'CA_M_SITE_SPLIT',
    equipmentCode: 'Y23-SV-11',
    siteScope: 'S2: Y23..Y18/Y19 · S4: Y20..M11',
  },
  {
    taskCode: '3.7',
    taskType: 'Vidéosurveillance',
    sectionIndex: 3,
    periodicity: 'Mensuel',
    description: 'Serveurs (secours)',
    scheduleSlot: 'CA_M_SITE_SPLIT',
    equipmentCode: 'Y23-SV-12',
    siteScope: 'S2: Y23..Y18/Y19 · S4: Y20..M11',
  },
  {
    taskCode: '3.8',
    taskType: 'Vidéosurveillance',
    sectionIndex: 3,
    periodicity: 'Mensuel',
    description: 'Commutateur principal',
    scheduleSlot: 'CA_M_SITE_SPLIT',
    equipmentCode: 'Y23-SW-01',
    siteScope: 'S2: Y23..Y18/Y19 · S4: Y20..M11',
  },
  {
    taskCode: '3.9',
    taskType: 'Vidéosurveillance',
    sectionIndex: 3,
    periodicity: 'Mensuel',
    description: 'Onduleurs salle technique',
    scheduleSlot: 'CA_M_SITE_SPLIT',
    equipmentCode: 'Y23-ALIM1',
    siteScope: 'S2: Y23..Y18/Y19 · S4: Y20..M11',
  },
  {
    taskCode: '3.10',
    taskType: 'Vidéosurveillance',
    sectionIndex: 3,
    periodicity: 'Mensuel',
    description: 'Baie local technique',
    scheduleSlot: 'CA_M_SITE_SPLIT',
    equipmentCode: 'Y23-RT-252',
    siteScope: 'S2: Y23..Y18/Y19 · S4: Y20..M11',
  },
  {
    taskCode: '3.11',
    taskType: 'Vidéosurveillance',
    sectionIndex: 3,
    periodicity: 'Mensuel',
    description: 'Mobilier de bureau',
    scheduleSlot: 'CA_M_PCS',
    equipmentCode: 'Y23-PC-70',
    siteScope: 'S2 J1 · PCS / Délivrance badges',
  },

  // Section 4: VSI - Semestriel (2x/an)
  {
    taskCode: '4.1',
    taskType: 'VSI',
    sectionIndex: 4,
    periodicity: 'Semestriel',
    description:
      'Réalisation des essais fonctionnels qui consistent dans la provocation des alarmes afin de vérifier le bon fonctionnement du système.',
    scheduleSlot: 'SEMI_ANNUAL',
    equipmentCode: 'Y23-SV-61',
    siteScope: 'PCS-YOUSS · Tous sites (Juin & Déc.)',
  },
  {
    taskCode: '4.2',
    taskType: 'VSI',
    sectionIndex: 4,
    periodicity: 'Semestriel',
    description:
      "Inspection visuelle sur un moniteur du PCS pour vérifier que le champ visualisé, la netteté de l'image sont corrects et correction les zones d’intrusions.",
    scheduleSlot: 'SEMI_ANNUAL',
    equipmentCode: 'Y23-PC-20',
    siteScope: 'PCS-YOUSS (Juin & Déc.)',
  },
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatUtcIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function formatShortDdMm(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`;
}

/**
 * Generates 52 weeks (S1..S52) where EVERY week starts on Monday (Lundi) and ends on Friday (Vendredi),
 * alternating:
 * Odd weeks = 5 jours VS (VS_1 first in month, VS_2 second in month)
 * Even weeks = 5 jours CA (CA_1 first in month, CA_2 second in month)
 */
export function getYearWeeks(year: number): YearWeekInfo[] {
  const jan1Ms = Date.UTC(year, 0, 1);
  const jan1Day = new Date(jan1Ms).getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const daysUntilFirstMonday = (8 - jan1Day) % 7;
  const firstMondayMs = jan1Ms + daysUntilFirstMonday * 86400000;

  const rawWeeks: Array<{
    weekNumber: number;
    monthIndex: number;
    startDate: string;
    endDate: string;
    shortDate: string;
    rangeLabel: string;
    isOdd: boolean;
  }> = [];

  for (let w = 1; w <= 52; w += 1) {
    const startMs = firstMondayMs + (w - 1) * 7 * 86400000; // Always Lundi
    const endMs = startMs + 4 * 86400000; // Always Vendredi
    const startDateObj = new Date(startMs);
    rawWeeks.push({
      weekNumber: w,
      monthIndex: startDateObj.getUTCMonth(),
      startDate: formatUtcIso(startMs),
      endDate: formatUtcIso(endMs),
      shortDate: formatShortDdMm(startMs),
      rangeLabel: `Lun ${formatShortDdMm(startMs)}–Ven ${formatShortDdMm(endMs)}`,
      isOdd: w % 2 === 1,
    });
  }

  const oddCountInMonth = new Array<number>(12).fill(0);
  const evenCountInMonth = new Array<number>(12).fill(0);

  return rawWeeks.map((rw) => {
    let cycleKey: CycleKey;
    let cycleLabel: string;
    if (rw.isOdd) {
      oddCountInMonth[rw.monthIndex] += 1;
      const idx = oddCountInMonth[rw.monthIndex];
      cycleKey = idx === 2 ? 'VS_2' : 'VS_1';
      cycleLabel = cycleKey === 'VS_1' ? '5j VS (Sem. 1)' : '5j VS (Sem. 3)';
    } else {
      evenCountInMonth[rw.monthIndex] += 1;
      const idx = evenCountInMonth[rw.monthIndex];
      cycleKey = idx === 2 ? 'CA_2' : 'CA_1';
      cycleLabel = cycleKey === 'CA_1' ? '5j CA (Sem. 2)' : '5j CA (Sem. 4)';
    }

    return {
      weekNumber: rw.weekNumber,
      code: `S${rw.weekNumber}`,
      monthIndex: rw.monthIndex,
      startDate: rw.startDate,
      endDate: rw.endDate,
      shortDate: rw.shortDate,
      rangeLabel: rw.rangeLabel,
      discipline: rw.isOdd ? 'videosurveillance' : 'access_control',
      disciplineShort: rw.isOdd ? 'VS' : 'CA',
      disciplineLabel: rw.isOdd ? 'Vidéosurveillance' : 'Contrôle d’accès',
      cycleKey,
      cycleLabel,
    };
  });
}

export function getMonthWeekSlots(weeks: YearWeekInfo[]): Array<{
  monthIndex: number;
  label: string;
  shortLabel: string;
  weeks: YearWeekInfo[];
}> {
  return MONTH_FULL_LABELS.map((label, mIdx) => ({
    monthIndex: mIdx,
    label,
    shortLabel: MONTH_SHORT_LABELS[mIdx],
    weeks: weeks.filter((w) => w.monthIndex === mIdx),
  }));
}

/**
 * Computes which week numbers (1..52) a given scheduleSlot is active in.
 */
export function computeSlotWeekNumbers(slot: string, weeks: YearWeekInfo[]): Set<number> {
  const active = new Set<number>();

  // VSI Semestriel: 1x in Semester 1 (first VS week of June, monthIndex=5) and 1x in Semester 2 (first VS week of Dec, monthIndex=11)
  if (slot === 'SEMI_ANNUAL') {
    const junVs = weeks.find((w) => w.monthIndex === 5 && w.discipline === 'videosurveillance');
    const decVs = weeks.find((w) => w.monthIndex === 11 && w.discipline === 'videosurveillance');
    if (junVs) active.add(junVs.weekNumber);
    if (decVs) active.add(decVs.weekNumber);
    return active;
  }

  // BIMensuel (2.5-2.8 & 3.1-3.4): every CA week (every 14-15 days, matching Table 2 & Table 4 in sites_7656394b.pdf)
  if (slot === 'CA_BI' || slot === 'VS_BI' || slot === 'ODD_BI' || slot === 'EVEN_BI') {
    for (const w of weeks) {
      if (w.discipline === 'access_control') active.add(w.weekNumber);
    }
    return active;
  }

  // Monthly schedules across the 12 months
  for (let m = 0; m < 12; m += 1) {
    const monthWeeks = weeks.filter((w) => w.monthIndex === m);
    const vsWeeks = monthWeeks.filter((w) => w.discipline === 'videosurveillance');
    const caWeeks = monthWeeks.filter((w) => w.discipline === 'access_control');

    if (slot === 'VS_M_SITE_SPLIT' || slot === 'ODD_M2') {
      // Zone 1 in VS_1 (vsWeeks[0]), Zone 2 in VS_2 (vsWeeks[1]) — each site visited 1x/month
      if (vsWeeks[0]) active.add(vsWeeks[0].weekNumber);
      if (vsWeeks[1]) active.add(vsWeeks[1].weekNumber);
    } else if (slot === 'CA_M_SITE_SPLIT' || slot === 'EVEN_M1') {
      // Zone 1 in CA_1 (caWeeks[0]), Zone 2 in CA_2 (caWeeks[1]) — each site visited 1x/month
      if (caWeeks[0]) active.add(caWeeks[0].weekNumber);
      if (caWeeks[1]) active.add(caWeeks[1].weekNumber);
    } else if (slot === 'CA_M_CAIC' || slot === 'CA_M_PCS' || slot === 'VS_M_PCS' || slot === 'ODD_M1') {
      // 2.1-2.4 & 3.11: 1x/month in CA_1 (caWeeks[0])
      if (caWeeks[0]) active.add(caWeeks[0].weekNumber);
    }
  }

  return active;
}

export function getCycleBlockForWeek(week: YearWeekInfo): CycleBlockSpec {
  return (
    MONTHLY_SITE_CYCLES.find((c) => c.key === week.cycleKey) ?? MONTHLY_SITE_CYCLES[0]
  );
}

const VS_1_SITES: readonly string[] = ['Y17', 'Y18/Y19', 'Y20/Y21', 'Y22/Y24', 'Y23'];
const VS_2_SITES: readonly string[] = ['Y25', 'Y26', 'Y27/H28', 'Y13', 'Y14/Y16'];
const CA_1_MONTHLY_SITES: readonly string[] = ['Y23', 'Y22/Y17', 'Y15', 'Y22', 'Y18/Y19'];
const CA_2_MONTHLY_SITES: readonly string[] = ['Y20/Y21/H28', 'Y26', 'Y25', 'C10', 'M11'];
const CA_IC_BI_SITES: readonly string[] = [
  'C10/M11',
  'Y23',
  'Y14/Y16/Y17',
  'Y13/Y15',
  'Y22/Y25/Y26',
];

/**
 * Returns the exact site code dispatched to a given task on a specific week & day (1..7),
 * strictly matching sites_9a5c3d19.pdf. Returns '' for weekends (6, 7) or when not scheduled.
 */
export function getTaskSiteForWeekDay(
  taskCode: string,
  scheduleSlot: string,
  week: YearWeekInfo,
  dayIndex: 1 | 2 | 3 | 4 | 5 | 6 | 7,
  isActiveInWeek: boolean
): string {
  if (!isActiveInWeek || dayIndex > 5) return '';
  const idx = dayIndex - 1;

  if (scheduleSlot === 'SEMI_ANNUAL') {
    return dayIndex === 1 ? 'PCS-YOUSS' : '';
  }

  if (taskCode.startsWith('1.')) {
    return week.cycleKey === 'VS_2' ? VS_2_SITES[idx] : VS_1_SITES[idx];
  }

  if (taskCode === '2.8') {
    return dayIndex === 2 ? 'Badges-YOUSS' : '';
  }

  if (taskCode === '3.1' || taskCode === '3.2' || taskCode === '3.3' || taskCode === '3.4') {
    return dayIndex === 2 ? 'PCS-YOUSS' : '';
  }

  if (
    taskCode === '2.1' ||
    taskCode === '2.2' ||
    taskCode === '2.3' ||
    taskCode === '2.4' ||
    taskCode === '2.5' ||
    taskCode === '2.6' ||
    taskCode === '2.7'
  ) {
    return CA_IC_BI_SITES[idx];
  }

  if (taskCode === '3.11') {
    return week.cycleKey === 'CA_1' && dayIndex === 1 ? 'PCS / Badges-YOUSS' : '';
  }

  // 3.5-3.10 (Monthly per site across CA_1 & CA_2)
  return week.cycleKey === 'CA_2' ? CA_2_MONTHLY_SITES[idx] : CA_1_MONTHLY_SITES[idx];
}
