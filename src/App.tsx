import React, { useEffect, useMemo, useState } from "react";
import {
  Building,
  CalendarRange,
  Cloud,
  CreditCard,
  Download,
  Landmark,
  LayoutDashboard,
  LineChart,
  LogOut,
  Menu,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  UserCheck,
  Wallet,
  X,
} from "lucide-react";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import { Toaster, toast } from "sonner";
import { WealthProvider, useWealth } from "./contexts/WealthContext";
import { LoginGate } from "./components/LoginGate";
import { DashboardView } from "./components/DashboardView";
import { CreditCardsView } from "./components/CreditCardsView";
import { InvestmentsHubView } from "./components/InvestmentsHubView";
import { DebtsLoansView } from "./components/DebtsLoansView";
import { TransactionsAccountsView } from "./components/TransactionsAccountsView";
import { BudgetCashflowView } from "./components/BudgetCashflowView";
import { RentalsGoalsView } from "./components/RentalsGoalsView";
import { SettingsVaultView } from "./components/SettingsVaultView";
import {
  clearActiveSession,
  getActiveSessionUser,
  type AuthenticatedUser,
} from "./lib/auth";
import {
  enrichVariableAssets,
  evaluateFixedIncomeAsset,
  summarizeDebt,
} from "./lib/finance-engine";
import { brl } from "./lib/format";
import type { NavSectionId } from "./types/wealth";

const NAV_ITEMS: {
  id: NavSectionId;
  label: string;
  shortLabel: string;
  badgeText?: string;
  icon: React.ReactNode;
}[] = [
  {
    id: "dashboard",
    label: "Visão Geral",
    shortLabel: "Início",
    icon: <LayoutDashboard className="size-4" />,
  },
  {
    id: "cartoes",
    label: "Cartões & Faturas",
    shortLabel: "Cartões",
    badgeText: "Faturas",
    icon: <CreditCard className="size-4" />,
  },
  {
    id: "investimentos",
    label: "Investimentos & B3",
    shortLabel: "Investir",
    badgeText: "Planilha",
    icon: <TrendingUp className="size-4" />,
  },
  {
    id: "lancamentos",
    label: "Caixa & Contas",
    shortLabel: "Caixa",
    icon: <Wallet className="size-4" />,
  },
  {
    id: "dividas",
    label: "Financiamentos",
    shortLabel: "Dívidas",
    badgeText: "Baixas",
    icon: <Landmark className="size-4" />,
  },
  {
    id: "orcamento",
    label: "Orçamento & Folha",
    shortLabel: "Orçamento",
    icon: <CalendarRange className="size-4" />,
  },
  {
    id: "fluxo",
    label: "Fluxo Projetado 12M",
    shortLabel: "Fluxo 12M",
    icon: <LineChart className="size-4" />,
  },
  {
    id: "alugueis",
    label: "Aluguéis & FCI",
    shortLabel: "Aluguéis",
    icon: <Building className="size-4" />,
  },
  {
    id: "metas",
    label: "Metas Patrimoniais",
    shortLabel: "Metas",
    icon: <Target className="size-4" />,
  },
  {
    id: "config",
    label: "Planilha & Cofre AES",
    shortLabel: "Ajustes",
    icon: <Settings className="size-4" />,
  },
];

const MOBILE_PRIMARY_TABS: NavSectionId[] = [
  "dashboard",
  "cartoes",
  "investimentos",
  "lancamentos",
];

function MainWorkspace({
  user,
  onLogout,
}: {
  user: AuthenticatedUser;
  onLogout: () => void;
}) {
  const {
    state,
    isSyncingSheet,
    lastSavedAt,
    syncWithGoogleSheet,
    pushStateToSheetCloud,
    pullStateFromSheetCloud,
  } = useWealth();
  const [activeTab, setActiveTab] = useState<NavSectionId>("dashboard");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const netWorthSummary = useMemo(() => {
    const cash =
      state.accounts.reduce((s, a) => s + (Number(a.openingBalance) || 0), 0) +
      state.transactions
        .filter((t) => t.status === "realized")
        .reduce((s, t) => s + (t.kind === "income" ? Number(t.amount) : -Number(t.amount)), 0);

    const varMarket = enrichVariableAssets(state.variableAssets, state.dividends).reduce(
      (s, a) => s + a.marketValue,
      0,
    );
    const fixedNet = state.fixedIncome.reduce(
      (s, f) => s + evaluateFixedIncomeAsset(f, state.settings).netToday,
      0,
    );
    const fundsNet = state.funds.reduce((s, f) => s + (Number(f.currentValue) || 0), 0);
    const debtPrincipal = state.debts
      .map(summarizeDebt)
      .reduce((s, d) => s + d.outstandingPrincipal, 0);

    const totalInvestments = varMarket + fixedNet + fundsNet;
    const netWorth = cash + totalInvestments - debtPrincipal;

    return {
      netWorth,
      totalInvestments,
      debtPrincipal,
    };
  }, [state]);

  const activeNavObj = NAV_ITEMS.find((i) => i.id === activeTab) ?? NAV_ITEMS[0]!;
  const isSecondaryActive = !MOBILE_PRIMARY_TABS.includes(activeTab);

  const selectTab = (id: NavSectionId) => {
    setActiveTab(id);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#F8FAFC] text-slate-900 lg:flex-row">
      {/* =====================================================================
          TOPBAR MOBILE CLEAN (Visível apenas em celulares / telas menores)
         ===================================================================== */}
      <header className="pt-safe sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 backdrop-blur-md lg:hidden">
        <div className="flex items-center justify-between px-4 py-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/app-icon.png"
              alt="Patrimônio Hub"
              className="size-8 shrink-0 rounded-xl border border-slate-200 object-cover shadow-2xs"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate font-serif text-sm font-bold text-slate-900">
                  Patrimônio Hub
                </h1>
                <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold text-slate-600">
                  {activeNavObj.shortLabel}
                </span>
              </div>
              <p className="font-mono text-xs font-bold text-slate-800 tabular-nums">
                {brl(netWorthSummary.netWorth)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={syncWithGoogleSheet}
              disabled={isSyncingSheet}
              title="Atualizar cotações GOOGLEFINANCE"
              className="flex size-9 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 active:bg-slate-100"
            >
              <RefreshCw className={`size-4 ${isSyncingSheet ? "animate-spin" : ""}`} />
            </button>
            <button
              onClick={() => selectTab("config")}
              title="Planilha, Sincronização & Cofre"
              className={`flex size-9 items-center justify-center rounded-xl border transition ${
                activeTab === "config"
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-200 bg-slate-50 text-slate-700 active:bg-slate-100"
              }`}
            >
              <Settings className="size-4" />
            </button>
          </div>
        </div>
      </header>

      {/* =====================================================================
          SIDEBAR DESKTOP (Visível em telas grandes lg+)
         ===================================================================== */}
      <aside className="hidden w-72 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        {/* Brand Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-3">
            <img
              src="/app-icon.png"
              alt="Patrimônio Hub"
              className="size-9 rounded-xl border border-slate-200 object-cover shadow-xs"
            />
            <div>
              <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
                Controle Pessoal
              </span>
              <h1 className="font-serif text-base font-bold leading-tight text-slate-900">
                Patrimônio Hub
              </h1>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
            <ShieldCheck className="size-3" /> {lastSavedAt}
          </span>
        </div>

        {/* Usuário Autenticado */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/60 px-5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <UserCheck className="size-3.5 shrink-0 text-emerald-700" />
            <div className="truncate">
              <p className="truncate text-xs font-semibold text-slate-800">
                {user.displayName}
              </p>
              <p className="truncate font-mono text-[10px] text-slate-500">
                @{user.username}
              </p>
            </div>
          </div>
          <button
            onClick={onLogout}
            title="Bloquear e sair da sessão"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
          >
            <LogOut className="size-3" />
            Sair
          </button>
        </div>

        {/* Resumo Patrimonial Rápido */}
        <div className="border-b border-slate-200 bg-slate-50/80 px-5 py-3.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Patrimônio Líquido Consolidado
          </span>
          <p className="mt-0.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
            {brl(netWorthSummary.netWorth)}
          </p>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
            <span>Ativos: {brl(netWorthSummary.totalInvestments)}</span>
            <span>Dívidas: {brl(netWorthSummary.debtPrincipal)}</span>
          </div>
        </div>

        {/* Menu de Navegação Desktop */}
        <nav className="flex flex-1 flex-col gap-1.5 overflow-y-auto p-3">
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => selectTab(item.id)}
                className={`flex items-center justify-between gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-xs font-medium transition ${
                  isActive
                    ? "bg-slate-900 font-semibold text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {item.badgeText && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[9px] font-semibold uppercase ${
                      isActive ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {item.badgeText}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Rodapé da Sidebar com Status de Indexadores & Sync */}
        <div className="border-t border-slate-200 p-4">
          <div className="mb-3 grid grid-cols-3 gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-center font-mono text-[11px]">
            <div>
              <span className="block text-[9px] text-slate-500">CDI</span>
              <span className="font-bold text-slate-800">{state.settings.cdiAnnual}%</span>
            </div>
            <div>
              <span className="block text-[9px] text-slate-500">SELIC</span>
              <span className="font-bold text-emerald-700">{state.settings.selicAnnual}%</span>
            </div>
            <div>
              <span className="block text-[9px] text-slate-500">IPCA</span>
              <span className="font-bold text-sky-700">{state.settings.ipcaAnnual}%</span>
            </div>
          </div>
          <button
            onClick={syncWithGoogleSheet}
            disabled={isSyncingSheet}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-2xs transition hover:border-slate-300 hover:bg-slate-50"
          >
            <RefreshCw className={`size-3.5 ${isSyncingSheet ? "animate-spin" : ""}`} />
            Sincronizar Planilha (Enviar &amp; Ler)
          </button>
        </div>
      </aside>

      {/* =====================================================================
          CONTEÚDO PRINCIPAL (Com espaçamento inferior seguro p/ Bottom Nav Mobile)
         ===================================================================== */}
      <main className="flex-1 overflow-y-auto px-3.5 pb-24 pt-4 sm:px-8 sm:pt-6 lg:py-8">
        <div className="mx-auto max-w-7xl">
          {activeTab === "dashboard" && <DashboardView onNavigate={selectTab} />}
          {activeTab === "cartoes" && <CreditCardsView />}
          {activeTab === "investimentos" && <InvestmentsHubView />}
          {activeTab === "dividas" && <DebtsLoansView />}
          {activeTab === "lancamentos" && <TransactionsAccountsView />}
          {activeTab === "orcamento" && <BudgetCashflowView key="orc" initialMode="orcamento" />}
          {activeTab === "fluxo" && <BudgetCashflowView key="flx" initialMode="fluxo" />}
          {activeTab === "alugueis" && <RentalsGoalsView key="alg" initialMode="alugueis" />}
          {activeTab === "metas" && <RentalsGoalsView key="mts" initialMode="metas" />}
          {activeTab === "config" && <SettingsVaultView />}
        </div>
      </main>

      {/* =====================================================================
          BARRA DE NAVEGAÇÃO INFERIOR ERGONÔMICA (MOBILE BOTTOM NAV)
         ===================================================================== */}
      <nav className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-slate-200/95 bg-white/95 backdrop-blur-md lg:hidden">
        <div className="grid grid-cols-5 px-1.5 py-1">
          {MOBILE_PRIMARY_TABS.map((tabId) => {
            const item = NAV_ITEMS.find((x) => x.id === tabId)!;
            const isActive = activeTab === tabId && !mobileMenuOpen;
            return (
              <button
                key={tabId}
                onClick={() => selectTab(tabId)}
                className={`flex flex-col items-center justify-center gap-1 rounded-xl py-1.5 transition ${
                  isActive ? "text-slate-900" : "text-slate-400 hover:text-slate-600"
                }`}
              >
                <span
                  className={`flex h-7 w-11 items-center justify-center rounded-full transition ${
                    isActive ? "bg-slate-900 text-white shadow-2xs" : ""
                  }`}
                >
                  {item.icon}
                </span>
                <span
                  className={`text-[10px] leading-none ${
                    isActive ? "font-bold text-slate-900" : "font-medium"
                  }`}
                >
                  {item.shortLabel}
                </span>
              </button>
            );
          })}

          {/* Botão Mais / Gaveta de Módulos */}
          <button
            onClick={() => setMobileMenuOpen((v) => !v)}
            className={`flex flex-col items-center justify-center gap-1 rounded-xl py-1.5 transition ${
              mobileMenuOpen || isSecondaryActive
                ? "text-slate-900"
                : "text-slate-400 hover:text-slate-600"
            }`}
          >
            <span
              className={`flex h-7 w-11 items-center justify-center rounded-full transition ${
                mobileMenuOpen || isSecondaryActive
                  ? "bg-slate-900 text-white shadow-2xs"
                  : ""
              }`}
            >
              {mobileMenuOpen ? <X className="size-4" /> : <Menu className="size-4" />}
            </span>
            <span
              className={`text-[10px] leading-none ${
                mobileMenuOpen || isSecondaryActive ? "font-bold text-slate-900" : "font-medium"
              }`}
            >
              Mais
            </span>
          </button>
        </div>
      </nav>

      {/* =====================================================================
          GAVETA INFERIOR MOBILE (BOTTOM SHEET DE TODOS OS MÓDULOS + SYNC)
         ===================================================================== */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end bg-slate-900/40 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="pb-safe max-h-[85vh] overflow-y-auto rounded-t-3xl border-t border-slate-200 bg-white px-5 pb-8 pt-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200" />

            {/* Perfil + Sincronização Rápida PC <-> Celular */}
            <div className="mb-4 flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="min-w-0">
                <p className="truncate text-xs font-bold text-slate-900">{user.displayName}</p>
                <p className="font-mono text-[11px] text-slate-500">
                  @{user.username} · Salvo às {lastSavedAt}
                </p>
              </div>
              <button
                onClick={onLogout}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 active:bg-rose-50"
              >
                <LogOut className="size-3.5" />
                Sair
              </button>
            </div>

            {/* Sincronização 1-Toque com a Planilha Google */}
            <div className="mb-4 grid grid-cols-2 gap-2">
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  pushStateToSheetCloud();
                }}
                disabled={isSyncingSheet}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white shadow-2xs active:bg-emerald-700 disabled:opacity-50"
              >
                <Cloud className="size-3.5" />
                Salvar na Planilha
              </button>
              <button
                onClick={() => {
                  setMobileMenuOpen(false);
                  pullStateFromSheetCloud();
                }}
                disabled={isSyncingSheet}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800 active:bg-slate-100 disabled:opacity-50"
              >
                <Download className="size-3.5" />
                Baixar da Planilha
              </button>
            </div>

            <p className="mb-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Todos os Módulos
            </p>
            <div className="grid grid-cols-2 gap-2">
              {NAV_ITEMS.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => selectTab(item.id)}
                    className={`flex items-center gap-2.5 rounded-xl border p-3 text-left text-xs font-medium transition ${
                      isActive
                        ? "border-slate-900 bg-slate-900 font-semibold text-white"
                        : "border-slate-200 bg-slate-50/70 text-slate-700 active:bg-slate-100"
                    }`}
                  >
                    <span className="shrink-0">{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [authUser, setAuthUser] = useState<AuthenticatedUser | null>(() =>
    getActiveSessionUser(),
  );

  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      StatusBar.setStyle({ style: Style.Light }).catch(() => {});
      StatusBar.setBackgroundColor({ color: "#FFFFFF" }).catch(() => {});
    }
  }, []);

  const handleLogout = () => {
    clearActiveSession();
    setAuthUser(null);
    toast.info("Sessão encerrada com segurança.");
  };

  return (
    <>
      {!authUser ? (
        <LoginGate
          onAuthenticated={(user) => {
            setAuthUser(user);
            toast.success(`Bem-vindo, ${user.displayName}!`);
          }}
        />
      ) : (
        <WealthProvider>
          <MainWorkspace user={authUser} onLogout={handleLogout} />
        </WealthProvider>
      )}
      <Toaster richColors position="top-center" theme="light" />
    </>
  );
}
