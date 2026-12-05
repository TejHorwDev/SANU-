'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Film,
  Gift,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Music2,
  Palette,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  X,
} from 'lucide-react';

interface DashboardShellProps {
  title: string;
  subtitle: string;
  guildName: string;
  brandName: string;
  globalAccentHex: string;
  botOnline: boolean;
  uptimeSeconds?: number;
  username?: string;
  actions?: React.ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { href: '/', label: 'Overview', icon: LayoutDashboard },
  { href: '/appearance', label: 'Appearance & Routing', icon: Palette },
  { href: '/panels', label: 'Panels & Guides', icon: Layers },
  { href: '/shop', label: 'Shop & Showcase', icon: ShoppingBag },
  { href: '/giveaways', label: 'Giveaways', icon: Gift },
  { href: '/operations', label: 'Orders, Tickets & Reviews', icon: ShieldCheck },
  { href: '/music', label: 'Music Console', icon: Music2 },
  { href: '/media', label: 'Neon Media Vault', icon: Film },
  { href: '/migration', label: 'Sync & Migration', icon: ArrowLeftRight },
] as const;

function formatUptime(sec: number): string {
  if (!sec || sec <= 0) return '0m';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export default function DashboardShell({
  title,
  subtitle,
  guildName,
  brandName,
  globalAccentHex,
  botOnline,
  uptimeSeconds = 0,
  username = 'Admin',
  actions,
  onRefresh,
  refreshing = false,
  children,
}: DashboardShellProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [guilds, setGuilds] = useState<Array<{ id: string; name: string }>>([]);
  const [activeGuildId, setActiveGuildId] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/auth/guilds', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { activeGuildId?: string; guilds?: Array<{ id: string; name: string }> } | null) => {
        if (!active || !data) return;
        if (data.activeGuildId) setActiveGuildId(data.activeGuildId);
        if (Array.isArray(data.guilds)) setGuilds(data.guilds);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  async function handleGuildSwitch(nextGuildId: string) {
    if (!nextGuildId || nextGuildId === activeGuildId) return;
    const res = await fetch('/api/auth/switch-guild', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guildId: nextGuildId }),
    });
    if (res.ok) {
      window.location.reload();
    }
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  }

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-[#0c0e12] px-3 py-4">
      <div className="space-y-6">
        {/* Brand Block */}
        <div className="flex items-center justify-between px-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: globalAccentHex }}
                title={`Global line color ${globalAccentHex}`}
              />
              <span className="truncate text-sm font-semibold tracking-tight text-zinc-100">
                {brandName || 'SANU Console'}
              </span>
            </div>
            <p className="mt-0.5 truncate pl-4 text-[11px] text-zinc-500">{guildName}</p>
            {guilds.length > 1 && (
              <select
                value={activeGuildId}
                onChange={(e) => void handleGuildSwitch(e.target.value)}
                aria-label="Switch Discord server"
                className="mt-2 w-full rounded-md border border-white/10 bg-[#14171f] px-2 py-1 text-[11px] text-zinc-200 focus:outline-none"
              >
                {guilds.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-md p-1 text-zinc-400 hover:bg-white/5 lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
                  active
                    ? 'bg-[#171a22] text-zinc-100 border border-white/8'
                    : 'text-zinc-400 border border-transparent hover:bg-white/[0.03] hover:text-zinc-200'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Status + Account Footer */}
      <div className="space-y-3 border-t border-white/8 pt-3.5 px-1">
        <div className="rounded-lg border border-white/8 bg-[#111318] px-3 py-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-400">Bot Status</span>
            <span className="inline-flex items-center gap-1.5 font-medium text-zinc-200">
              <span
                className={`h-2 w-2 rounded-full ${
                  botOnline ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {botOnline ? 'Online' : 'Offline'}
            </span>
          </div>
          {botOnline && (
            <div className="mt-1 flex items-center justify-between text-[11px] text-zinc-500">
              <span>Uptime</span>
              <span className="font-mono">{formatUptime(uptimeSeconds)}</span>
            </div>
          )}
          <div className="mt-1 flex items-center justify-between text-[11px] text-zinc-500">
            <span>Line Color</span>
            <span className="inline-flex items-center gap-1.5 font-mono text-zinc-300">
              <span
                className="h-2.5 w-2.5 rounded-sm border border-white/15"
                style={{ backgroundColor: globalAccentHex }}
              />
              {globalAccentHex.toUpperCase()}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between px-1.5">
          <span className="truncate text-xs text-zinc-400">{username}</span>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#090a0d] text-zinc-100">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-white/8 lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-64 border-r border-white/10 bg-[#0c0e12]">
            {sidebarContent}
          </div>
          <div
            className="flex-1 bg-black/60"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-white/8 bg-[#090a0d]/95 px-4 py-3.5 backdrop-blur-sm sm:px-7">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-white/10 bg-[#111318] p-2 text-zinc-300 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight text-zinc-100 sm:text-lg">
                {title}
              </h1>
              <p className="truncate text-xs text-zinc-400">{subtitle}</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={refreshing}
                className="btn-secondary px-3 py-1.5 text-xs"
                title="Refresh state from Neon DB and SANU bot"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
                />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            )}
            {actions}
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-6 sm:px-7">
          {children}
        </main>
      </div>
    </div>
  );
}
