'use client';

/**
 * Global client state: reference data, filters, demo role, language and toasts.
 * Filters live in the URL (shareable links, deep links from alerts) and in React state.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { apiGet, apiPost, setActiveRole } from '@/lib/client';
import { LANGUAGES, translate, type Lang } from '@/lib/i18n';
import type { DemoRole } from '@/core/config';

export interface MetaBranch {
  branch_id: string;
  name: string;
  name_kz: string;
  city: string;
  city_zone: string;
  doctors: number;
  appointments: number;
}

export interface MetaSpecialty {
  code: string;
  name: string;
  name_kz: string;
  default_duration_minutes: number;
  doctors: number;
}

export interface MetaRole {
  code: DemoRole;
  label: string;
  short: string;
  description: string;
  permissions: string[];
}

export interface MetaResponse {
  platform: {
    name: string;
    tagline: string;
    network: string;
    version: string;
    api_version: string;
    anchor_date: string;
    demo_now: string;
    dataset_version: string;
    data_statement: string;
  };
  filters: {
    default_from: string;
    default_to: string;
    min_date: string;
    max_date: string;
    forecast_horizon_days: number;
    recommendation_horizon_days: number;
  };
  risk_thresholds: { medium: number; high: number };
  branches: MetaBranch[];
  specialties: MetaSpecialty[];
  roles: MetaRole[];
  current_role: DemoRole;
  reasons: {
    reject: Array<{ code: string; label: string }>;
    accept: Array<{ code: string; label: string }>;
  };
  capabilities: {
    ml_enabled: boolean;
    noshow_model: boolean;
    demand_model: boolean;
    seeding_allowed: boolean;
    database: string;
    counts: Record<string, number>;
  };
}

export interface Filters {
  branch: string;
  specialty: string;
  from: string;
  to: string;
}

export interface Toast {
  id: string;
  tone: 'success' | 'error' | 'info';
  title: string;
  description?: string;
}

interface AppContextValue {
  meta: MetaResponse | null;
  metaLoading: boolean;
  metaError: string | null;
  refreshMeta: () => void;
  filters: Filters;
  setFilters: (next: Partial<Filters>) => void;
  resetFilters: () => void;
  setPeriodDays: (days: number | 'all') => void;
  role: DemoRole;
  setRole: (role: DemoRole) => void;
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: string, fallback?: string) => string;
  toasts: Toast[];
  pushToast: (toast: Omit<Toast, 'id'>) => void;
  dismissToast: (id: string) => void;
  mlEnabled: boolean;
  canDo: (permission: string) => boolean;
  toggleMl: (enabled: boolean) => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

const DEFAULT_FILTERS: Filters = { branch: '', specialty: '', from: '', to: '' };
const STORAGE_KEY = 'medflow.prefs.v1';

function readInitialPrefs(): { role: DemoRole; lang: Lang } {
  if (typeof window === 'undefined') return { role: 'ops_director', lang: 'ru' };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { role: 'ops_director', lang: 'ru' };
    const parsed = JSON.parse(raw);
    return {
      role: (parsed.role as DemoRole) ?? 'ops_director',
      lang: (parsed.lang as Lang) ?? 'ru',
    };
  } catch {
    return { role: 'ops_director', lang: 'ru' };
  }
}

function readFiltersFromUrl(): Partial<Filters> {
  if (typeof window === 'undefined') return {};
  const params = new URLSearchParams(window.location.search);
  const branch = params.get('branch');
  const specialty = params.get('specialty');
  const from = params.get('from');
  const to = params.get('to');
  const result: Partial<Filters> = {};
  if (branch) result.branch = branch;
  if (specialty) result.specialty = specialty;
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) result.from = from;
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) result.to = to;
  return result;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [filters, setFiltersState] = useState<Filters>(DEFAULT_FILTERS);
  const [role, setRoleState] = useState<DemoRole>('ops_director');
  const [lang, setLangState] = useState<Lang>('ru');
  const [toasts, setToasts] = useState<Toast[]>([]);
  const initialized = useRef(false);

  const loadMeta = useCallback(() => {
    setMetaLoading(true);
    apiGet<MetaResponse>('/meta')
      .then((data) => {
        setMeta(data);
        setMetaError(null);
      })
      .catch((error) => setMetaError(error instanceof Error ? error.message : 'Ошибка загрузки метаданных'))
      .finally(() => setMetaLoading(false));
  }, []);

  useEffect(() => {
    const prefs = readInitialPrefs();
    setRoleState(prefs.role);
    setActiveRole(prefs.role);
    setLangState(prefs.lang);
    loadMeta();
  }, [loadMeta]);

  // Set filter defaults once metadata is available (URL params win).
  useEffect(() => {
    if (!meta || initialized.current) return;
    initialized.current = true;
    const fromUrl = readFiltersFromUrl();
    setFiltersState({
      branch: fromUrl.branch ?? '',
      specialty: fromUrl.specialty ?? '',
      from: fromUrl.from ?? meta.filters.default_from,
      to: fromUrl.to ?? meta.filters.default_to,
    });
  }, [meta]);

  const syncUrl = useCallback((next: Filters) => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (next.branch) params.set('branch', next.branch);
    else params.delete('branch');
    if (next.specialty) params.set('specialty', next.specialty);
    else params.delete('specialty');
    params.set('from', next.from);
    params.set('to', next.to);
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }, []);

  const setFilters = useCallback(
    (patch: Partial<Filters>) => {
      setFiltersState((current) => {
        const next = { ...current, ...patch };
        syncUrl(next);
        return next;
      });
    },
    [syncUrl],
  );

  const resetFilters = useCallback(() => {
    if (!meta) return;
    const next: Filters = {
      branch: '',
      specialty: '',
      from: meta.filters.default_from,
      to: meta.filters.default_to,
    };
    setFiltersState(next);
    syncUrl(next);
  }, [meta, syncUrl]);

  const setPeriodDays = useCallback(
    (days: number | 'all') => {
      if (!meta) return;
      const anchor = meta.platform.anchor_date;
      if (days === 'all') {
        setFilters({ from: meta.filters.min_date, to: anchor });
        return;
      }
      const from = new Date(`${anchor}T00:00:00Z`);
      from.setUTCDate(from.getUTCDate() - (days - 1));
      setFilters({ from: from.toISOString().slice(0, 10), to: anchor });
    },
    [meta, setFilters],
  );

  const setRole = useCallback((next: DemoRole) => {
    setRoleState(next);
    setActiveRole(next);
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...parsed, role: next }));
      document.cookie = `medflow_role=${next}; path=/; max-age=2592000; SameSite=Lax`;
    }
  }, []);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    if (typeof window !== 'undefined') {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...parsed, lang: next }));
      document.documentElement.lang = next === 'kz' ? 'kk' : 'ru';
    }
  }, []);

  const pushToast = useCallback((toast: Omit<Toast, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((current) => [...current, { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id));
    }, 6000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const toggleMl = useCallback(
    async (enabled: boolean) => {
      await apiPost('/admin/ml', { enabled });
      loadMeta();
    },
    [loadMeta],
  );

  const t = useCallback((key: string, fallback?: string) => translate(lang, key, fallback), [lang]);

  const canDo = useCallback(
    (permission: string) => Boolean(meta?.roles.find((item) => item.code === role)?.permissions.includes(permission)),
    [meta, role],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      meta,
      metaLoading,
      metaError,
      refreshMeta: loadMeta,
      filters,
      setFilters,
      resetFilters,
      setPeriodDays,
      role,
      setRole,
      lang,
      setLang,
      t,
      toasts,
      pushToast,
      dismissToast,
      mlEnabled: meta?.capabilities.ml_enabled ?? true,
      canDo,
      toggleMl,
    }),
    [
      meta,
      metaLoading,
      metaError,
      loadMeta,
      filters,
      setFilters,
      resetFilters,
      setPeriodDays,
      role,
      setRole,
      lang,
      setLang,
      t,
      toasts,
      pushToast,
      dismissToast,
      canDo,
      toggleMl,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used inside <AppProvider>');
  return context;
}

export function useLang(): { lang: Lang; setLang: (lang: Lang) => void; languages: typeof LANGUAGES } {
  const { lang, setLang } = useApp();
  return { lang, setLang, languages: LANGUAGES };
}
