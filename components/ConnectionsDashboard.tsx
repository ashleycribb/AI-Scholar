import React, { useState, useEffect, useCallback } from 'react';
import {
  BookMarked,
  CheckCircle2,
  Database,
  FolderGit2,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { UserSettings, User } from '../types';
import { checkS3ALrsHealth } from '../services/s3aBridgeService';

interface ConnectionsDashboardProps {
  isOpen: boolean;
  onClose: () => void;
  settings: UserSettings;
  onSave: (settings: UserSettings) => void;
  user: User | null;
  onOpenBridgesModal?: () => void;
  onOpenWorkspaceBridge?: () => void;
}

export const ConnectionsDashboard: React.FC<ConnectionsDashboardProps> = ({
  isOpen,
  onClose,
  settings,
  onSave,
  onOpenBridgesModal,
  onOpenWorkspaceBridge,
}) => {
  const [view, setView] = useState<'main' | 'preferences'>('main');

  // Live S3A LRS Server status (/api/xapi/about)
  const [lrsOnline, setLrsOnline] = useState<boolean | null>(null);
  const [lrsChecking, setLrsChecking] = useState<boolean>(false);
  const [lrsVersion, setLrsVersion] = useState<string>('');
  const [lrsEndpoint, setLrsEndpoint] = useState<string>('https://34.74.163.88.sslip.io/xapi');

  // Live GCP Verified Paper Registry status (/api/registry/alerts)
  const [registryStatus, setRegistryStatus] = useState<'checking' | 'gcp' | 'local' | 'offline'>('checking');
  const [registryAlertCount, setRegistryAlertCount] = useState<number>(0);

  const probeIntegrations = useCallback(async () => {
    setLrsChecking(true);
    setRegistryStatus('checking');

    try {
      const res = await checkS3ALrsHealth();
      setLrsOnline(res.online);
      if (res.endpoint) setLrsEndpoint(res.endpoint);
      const ver = res.about?.version;
      if (Array.isArray(ver) && ver[0]) {
        setLrsVersion(String(ver[0]));
      } else if (typeof ver === 'string') {
        setLrsVersion(ver);
      }
    } catch {
      setLrsOnline(false);
    } finally {
      setLrsChecking(false);
    }

    try {
      const regResp = await fetch('/api/registry/alerts', { method: 'GET', credentials: 'same-origin' });
      if (regResp.ok) {
        const data = (await regResp.json().catch(() => ({}))) as { alerts?: unknown[]; remote?: boolean };
        setRegistryAlertCount(Array.isArray(data.alerts) ? data.alerts.length : 0);
        setRegistryStatus(data.remote ? 'gcp' : 'local');
      } else {
        setRegistryStatus('offline');
      }
    } catch {
      setRegistryStatus('offline');
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      probeIntegrations();
    }
  }, [isOpen, probeIntegrations]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 animate-fade-in">
      <div className="bg-white rounded-2xl shadow-2xl border border-gray-200 w-full max-w-4xl h-[80vh] flex overflow-hidden">
        {/* Sidebar */}
        <aside className="w-60 bg-gray-50 border-r border-gray-200 p-6 flex flex-col justify-between shrink-0">
          <div>
            <div className="flex items-center gap-2 mb-8 px-2">
              <div className="w-6 h-6 bg-slate-900 rounded-md flex items-center justify-center text-white text-xs font-bold">
                S3
              </div>
              <span className="font-bold text-gray-900 tracking-tight">Scholar Connections</span>
            </div>
            <nav className="space-y-1">
              <button
                onClick={() => setView('main')}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold transition-all ${
                  view === 'main' ? 'bg-gray-200/70 text-gray-900' : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                <span>Connections</span>
              </button>
              <button
                onClick={() => setView('preferences')}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-semibold transition-all ${
                  view === 'preferences' ? 'bg-gray-200/70 text-gray-900' : 'text-gray-600 hover:bg-gray-100'
                }`}
              >
                <span>Preferences</span>
              </button>
            </nav>
          </div>
          <div className="text-[10px] text-gray-400 px-3">
            S3A Research Environment
          </div>
        </aside>

        {/* Main Content */}
        <main className="flex-grow flex flex-col bg-white overflow-hidden">
          <header className="px-8 py-5 border-b border-gray-100 flex items-center justify-between shrink-0">
            <h2 className="text-xl font-bold text-gray-900">
              {view === 'preferences' ? 'Workspace Preferences' : 'Active Integrations'}
            </h2>
            <div className="flex items-center gap-2">
              {view === 'main' && (
                <button
                  type="button"
                  onClick={probeIntegrations}
                  disabled={lrsChecking || registryStatus === 'checking'}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${lrsChecking ? 'animate-spin' : ''}`} />
                  <span>Refresh Status</span>
                </button>
              )}
              <button onClick={onClose} className="p-2 text-gray-400 hover:text-gray-600 rounded-full" aria-label="Close">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </header>

          <div className="flex-grow overflow-y-auto px-8 py-7 space-y-6">
            {view === 'main' ? (
              <div className="space-y-4">
                {/* 1. S3A LRS Server */}
                <div className="p-5 bg-slate-900 border border-slate-800 rounded-2xl text-white space-y-3">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center text-indigo-300 shrink-0">
                        <HardDrive className="w-5 h-5" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-white">S3A LRS Server</h4>
                        <p className="text-xs text-slate-400">
                          Hosted xAPI 1.0.3 Learning Record Store via <code className="font-mono text-slate-300">/api/xapi/about</code>
                        </p>
                      </div>
                    </div>

                    {lrsChecking ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-800 text-slate-300">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        Checking...
                      </span>
                    ) : lrsOnline ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Online {lrsVersion ? `(v${lrsVersion})` : ''}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30">
                        <XCircle className="w-3.5 h-3.5" />
                        Offline (Local Outbox Queued)
                      </span>
                    )}
                  </div>

                  <div className="px-3 py-2 rounded-lg bg-slate-800/80 border border-slate-700/80 font-mono text-[11px] text-slate-300 flex items-center justify-between gap-2">
                    <span className="truncate">{lrsEndpoint}</span>
                    <span className="text-[10px] text-slate-400 shrink-0">Proxy: /api/xapi/*</span>
                  </div>
                </div>

                {/* 2. GCP Verified Paper Registry */}
                <div className="p-5 bg-white border border-slate-200 rounded-2xl space-y-3 shadow-2xs">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
                        <ShieldCheck className="w-5 h-5" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-slate-900">GCP Verified Paper Registry</h4>
                        <p className="text-xs text-slate-500">
                          Read-through / write-through Record of Truth via <code className="font-mono text-slate-700">/api/registry/*</code>
                        </p>
                      </div>
                    </div>

                    {registryStatus === 'checking' ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-100 text-slate-600">
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        Checking...
                      </span>
                    ) : registryStatus === 'gcp' ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        GCP Registry Online
                      </span>
                    ) : registryStatus === 'local' ? (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                        <Database className="w-3.5 h-3.5" />
                        Local Cache Active
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                        <XCircle className="w-3.5 h-3.5" />
                        Unavailable
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed">
                    Verified papers skip redundant scholarly API and LLM token calls. Active retraction/version alerts: <strong>{registryAlertCount}</strong>.
                  </p>
                </div>

                {/* 3. Reference Manager & Obsidian Bridge */}
                <div className="p-5 bg-white border border-slate-200 rounded-2xl space-y-3 shadow-2xs">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-700 shrink-0">
                        <BookMarked className="w-5 h-5" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-slate-900">Reference Manager &amp; Obsidian Bridge</h4>
                        <p className="text-xs text-slate-500">
                          Zotero, Mendeley, EndNote (<code className="font-mono">.ris</code>, <code className="font-mono">.bib</code>, CSL-JSON) &amp; Obsidian <code className="font-mono">.md</code>/<code className="font-mono">.zip</code> vault verification
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    {onOpenBridgesModal && (
                      <button
                        type="button"
                        onClick={onOpenBridgesModal}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
                      >
                        <BookMarked className="w-3.5 h-3.5" />
                        <span>Open Bridges &amp; Sync Modal</span>
                      </button>
                    )}
                    {onOpenWorkspaceBridge && (
                      <button
                        type="button"
                        onClick={onOpenWorkspaceBridge}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-colors"
                      >
                        <FolderGit2 className="w-3.5 h-3.5" />
                        <span>Open Workspace Bridge Tab</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="max-w-2xl space-y-6 animate-fade-in">
                <div>
                  <h3 className="text-xs font-black text-gray-400 uppercase tracking-widest mb-2">Workspace Preferences</h3>
                  <p className="text-xs text-gray-500 font-semibold leading-relaxed">
                    Customize snapshot export behavior for your S3A research workspace.
                  </p>
                </div>

                <div className="bg-white border border-gray-200 rounded-2xl p-6 shadow-sm">
                  <div className="flex items-start justify-between gap-6">
                    <div className="space-y-1.5 flex-grow">
                      <span className="text-sm font-extrabold text-slate-900">Direct Snapshot Auto-Saving</span>
                      <p className="text-xs text-slate-500 leading-relaxed font-semibold">
                        Automatically download new `.s3a` snapshot packages when compiling workspace exports.
                      </p>
                    </div>
                    <div className="flex items-center shrink-0">
                      <button
                        onClick={() => onSave({ ...settings, autoSaveSnapshot: !settings.autoSaveSnapshot })}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          settings.autoSaveSnapshot ? 'bg-indigo-600' : 'bg-slate-200'
                        }`}
                        role="switch"
                        aria-checked={!!settings.autoSaveSnapshot}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                            settings.autoSaveSnapshot ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
};
