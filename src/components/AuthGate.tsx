import { KeyRound, ShieldCheck, Wrench } from 'lucide-react';
import { useState } from 'react';
import { api, setAuthToken } from '../lib/api.ts';
import type { User } from '../types/gmao.ts';

interface AuthGateProps {
  initialized: boolean;
  onAuthenticated: (user: User) => void;
}

export function AuthGate({ initialized, onAuthenticated }: AuthGateProps) {
  const [isBootstrapMode, setIsBootstrapMode] = useState(!initialized);
  const [name, setName] = useState('Karim Khatoui');
  const [email, setEmail] = useState('karim.khatoui@optimaint.fr');
  const [password, setPassword] = useState('');
  const [seedSampleData, setSeedSampleData] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (isBootstrapMode) {
        const res = await api.bootstrap({
          name,
          email,
          password,
          seedSampleData,
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await api.login(email, password);
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de connexion');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center px-4 py-10 sm:px-6 lg:px-8">
      <div className="w-full max-w-4xl mx-auto grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Left industrial overview column */}
        <div className="lg:col-span-5 bg-slate-900 text-slate-100 p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5 text-white">
              <div className="w-9 h-9 rounded-lg bg-blue-700 flex items-center justify-center">
                <Wrench className="w-5 h-5 text-white" strokeWidth={1.75} />
              </div>
              <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap">
                OptiMaint GMAO
              </span>
            </div>

            <h1 className="mt-8 font-display text-2xl font-semibold text-white leading-snug text-balance">
              Pilotage maintenance & terminaux terrain unifiés
            </h1>
            <p className="mt-3 text-sm text-slate-300 leading-relaxed">
              Supervision complète depuis les postes de travail distants et exécution rapide sur terminaux mobiles techniciens.
            </p>
          </div>

          <div className="mt-10 pt-6 border-t border-slate-800 space-y-3 text-xs text-slate-300">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Base de données</span>
              <span className="font-mono text-slate-200">SQLite · 5 tables</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Authentification</span>
              <span className="font-mono text-slate-200">JWT Bearer</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Postes supportés</span>
              <span className="text-slate-200">Station Bureau & Mobile</span>
            </div>
          </div>
        </div>

        {/* Right authentication / first-run setup column */}
        <div className="lg:col-span-7 p-8 sm:p-10">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            {isBootstrapMode ? (
              <>
                <ShieldCheck className="w-4 h-4 text-blue-700" />
                <span>Première mise en service · Poste administrateur</span>
              </>
            ) : (
              <>
                <KeyRound className="w-4 h-4 text-blue-700" />
                <span>Accès sécurisé · Session JWT</span>
              </>
            )}
          </div>

          <h2 className="mt-2 font-display text-xl font-semibold text-slate-900">
            {isBootstrapMode ? 'Initialiser votre espace GMAO' : 'Connexion à votre espace'}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {isBootstrapMode
              ? 'Définissez le compte administrateur initial pour déverrouiller la base SQLite et les terminaux.'
              : 'Saisissez vos identifiants Responsable ou Technicien pour accéder aux opérations.'}
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {isBootstrapMode && (
              <div>
                <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Nom complet du responsable
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700 focus:border-blue-700"
                  placeholder="Ex. Karim Khatoui"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                Adresse e-mail professionnelle
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700 focus:border-blue-700"
                placeholder="nom@entreprise.fr"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                Mot de passe {isBootstrapMode ? '(8 caractères minimum)' : ''}
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={isBootstrapMode ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full h-11 px-3.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-700 focus:border-blue-700"
                placeholder="••••••••"
              />
            </div>

            {isBootstrapMode && (
              <label className="flex items-start gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={seedSampleData}
                  onChange={(e) => setSeedSampleData(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  Charger le parc industriel initial (6 équipements avec codes-barres, 8 interventions, 8 pièces en stock, 4 plans préventifs et 2 profils techniciens).
                </span>
              </label>
            )}

            {error && (
              <div role="alert" className="p-3 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 px-4 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {submitting
                ? 'Traitement en cours...'
                : isBootstrapMode
                  ? 'Activer la base SQLite et ouvrir le poste'
                  : 'Se connecter'}
            </button>

            {initialized && isBootstrapMode && (
              <button
                type="button"
                onClick={() => setIsBootstrapMode(false)}
                className="w-full text-xs text-slate-600 hover:text-slate-900 py-2"
              >
                Retour à la connexion
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
