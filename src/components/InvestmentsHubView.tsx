import React, { useMemo, useState } from "react";
import {
  Calendar,
  CheckCircle2,
  CloudUpload,
  Coins,
  Copy,
  ExternalLink,
  Globe,
  HandCoins,
  Info,
  Landmark,
  Layers,
  MinusCircle,
  Pencil,
  Plus,
  PlusCircle,
  RefreshCw,
  Repeat,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { useWealth } from "../contexts/WealthContext";
import {
  GOOGLE_APPS_SCRIPT_TEMPLATE,
  inferVariableAssetType,
} from "../lib/google-sheets";
import {
  brl,
  compactBrl,
  formatDate,
  MONTHS_FULL,
  MONTHS_SHORT,
  parseFlexibleNumber,
  pct,
  todayIso,
} from "../lib/format";
import {
  buildMonthlyAssetEvolution,
  buildUpcomingDividendsSchedule,
  buildWealthPerspective,
  computeStatsFromTrades,
  enrichVariableAssets,
  evaluateFixedIncomeAsset,
  isFixedTypeTaxExempt,
  simulateDividendSnowball,
  type EnrichedVariableAsset,
} from "../lib/finance-engine";
import {
  Badge,
  EmptyState,
  Modal,
  Panel,
  ProgressBar,
  SectionHeader,
  StatCard,
} from "./ui/WealthUI";
import type {
  FixedIncomeType,
  FixedRateType,
  InvestmentFund,
  VariableAssetType,
} from "../types/wealth";

type InvestSubTab = "overview" | "variable" | "evolution" | "dividends_map" | "fixed" | "magic";

const PIE_PALETTE = ["#334155", "#10B981", "#0284C7", "#6366F1", "#E11D48", "#D97706", "#64748B"];

function formatSharesQty(q: number): string {
  const num = Number(q) || 0;
  if (Math.abs(num - Math.round(num)) < 1e-6) {
    return Math.round(num).toLocaleString("pt-BR");
  }
  return num.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
}

export function InvestmentsHubView() {
  const {
    state,
    isSyncingSheet,
    sheetWriteReady,
    refreshSheetWriteStatus,
    updateSettings,
    upsertVariableAsset,
    removeVariableAsset,
    recordTrade,
    removeTrade,
    recordDividend,
    removeDividend,
    syncWithGoogleSheet,
    pushAllTickersToGoogleSheet,
    fetchDividendsPerShareFromWeb,
    upsertFixedIncome,
    removeFixedIncome,
    upsertFund,
    removeFund,
  } = useWealth();

  const [subTab, setSubTab] = useState<InvestSubTab>("overview");
  const [dividendYear, setDividendYear] = useState<number>(() => new Date().getFullYear());
  const [evolutionYear, setEvolutionYear] = useState<number>(() => new Date().getFullYear());
  const [evolutionTypeFilter, setEvolutionTypeFilter] = useState<"ALL" | "Ação" | "FII" | "BDR_ETF">("ALL");
  const [evolutionLayout, setEvolutionLayout] = useState<"compact" | "spreadsheet">("compact");
  const [evolutionChartTicker, setEvolutionChartTicker] = useState<string>("ALL");
  const [snowballHorizonMonths, setSnowballHorizonMonths] = useState<number>(12);
  const [snowballOnlyMagic, setSnowballOnlyMagic] = useState<boolean>(true);

  // Simulador de Perspectiva
  const [monthlyAporteSim, setMonthlyAporteSim] = useState(4500);
  const [yearsHorizonSim, setYearsHorizonSim] = useState(5);
  const [expectedAnnualRateSim, setExpectedAnnualRateSim] = useState(11.5);

  // Simulador "Onde Aportar" (Número Mágico)
  const [newContributionBudget, setNewContributionBudget] = useState(2500);

  // Modal de Ordem Rápida (Compra / Venda de Ação/FII)
  const [tradeModal, setTradeModal] = useState<{
    open: boolean;
    side: "buy" | "sell";
    ticker: string;
    assetType: VariableAssetType;
    price: string;
    quantity: string;
    fees: string;
    segment: string;
    pvp: string;
    tradeDate: string;
  }>({
    open: false,
    side: "buy",
    ticker: "",
    assetType: "Ação",
    price: "",
    quantity: "100",
    fees: "0",
    segment: "Geral B3",
    pvp: "1.00",
    tradeDate: todayIso(),
  });

  // Modal de Rendimento / Dividendo Rápido
  const [divModal, setDivModal] = useState<{
    open: boolean;
    ticker: string;
    type: "Dividendo" | "JCP" | "Rendimento FII" | "Bonificação";
    amount: string;
    perShare: string;
    payDate: string;
    notes: string;
  }>({
    open: false,
    ticker: "",
    type: "Dividendo",
    amount: "",
    perShare: "",
    payDate: todayIso(),
    notes: "",
  });

  // Modal de Cotações Manuais & Índices
  const [quotesModalOpen, setQuotesModalOpen] = useState(false);
  const [manualPrices, setManualPrices] = useState<Record<string, string>>({});
  const [manualRates, setManualRates] = useState({
    cdi: String(state.settings.cdiAnnual),
    selic: String(state.settings.selicAnnual),
    ipca: String(state.settings.ipcaAnnual),
  });

  // Formulário de Novo / Edição de Título de Renda Fixa / Tesouro
  const [editingFixedId, setEditingFixedId] = useState<string | null>(null);
  const [fixedForm, setFixedForm] = useState({
    title: "",
    institution: "Banco Pine",
    type: "CDB" as FixedIncomeType,
    rateType: "pre" as FixedRateType,
    rateValue: "15,15",
    principal: "",
    applicationDate: "2026-06-08",
    maturityDate: "2027-06-08",
    noMaturity: false,
  });

  // Formulário de Novo / Edição de Fundo
  const [editingFundId, setEditingFundId] = useState<string | null>(null);
  const [fundForm, setFundForm] = useState({
    name: "",
    institution: "",
    type: "Multimercado" as InvestmentFund["type"],
    investedAmount: "",
    currentValue: "",
  });

  // 1. Ativos de Renda Variável Enriquecidos
  const enrichedVariable = useMemo(
    () => enrichVariableAssets(state.variableAssets, state.dividends),
    [state.variableAssets, state.dividends],
  );

  const tradeStatsMap = useMemo(
    () => computeStatsFromTrades(state.trades),
    [state.trades],
  );

  // 2. Títulos de Renda Fixa Avaliados na Curva + IR Regressivo
  const evaluatedFixed = useMemo(
    () =>
      state.fixedIncome.map((asset) => ({
        asset,
        eval: evaluateFixedIncomeAsset(asset, state.settings),
      })),
    [state.fixedIncome, state.settings],
  );

  // 3. Consolidação Global da Carteira
  const globalTotals = useMemo(() => {
    const varInvested = enrichedVariable.reduce((s, a) => s + a.investedTotal, 0);
    const varMarket = enrichedVariable.reduce((s, a) => s + a.marketValue, 0);
    const varDividends = state.dividends.reduce((s, d) => s + (Number(d.amount) || 0), 0);
    const varMonthlyPassive = enrichedVariable.reduce(
      (s, a) => s + a.estimatedMonthlyPassiveIncome,
      0,
    );
    const realizedSalesPnl = Array.from(tradeStatsMap.values()).reduce(
      (s, t) => s + t.realizedPnl,
      0,
    );

    const fixedInvested = evaluatedFixed.reduce((s, f) => s + f.eval.principal, 0);
    const fixedNetToday = evaluatedFixed.reduce((s, f) => s + f.eval.netToday, 0);
    const fixedAtMaturity = evaluatedFixed.reduce((s, f) => s + f.eval.netAtMaturity, 0);

    const fundsInvested = state.funds.reduce((s, f) => s + (Number(f.investedAmount) || 0), 0);
    const fundsCurrent = state.funds.reduce((s, f) => s + (Number(f.currentValue) || 0), 0);

    const totalInvested = varInvested + fixedInvested + fundsInvested;
    const totalCurrentNet = varMarket + fixedNetToday + fundsCurrent;
    const capitalGainNet = totalCurrentNet - totalInvested;
    const totalProfitWithDividends =
      capitalGainNet + varDividends + realizedSalesPnl;
    const totalReturnPct =
      totalInvested > 0 ? (totalProfitWithDividends / totalInvested) * 100 : 0;

    return {
      varInvested,
      varMarket,
      varDividends,
      varMonthlyPassive,
      realizedSalesPnl,
      fixedInvested,
      fixedNetToday,
      fixedAtMaturity,
      fundsInvested,
      fundsCurrent,
      totalInvested,
      totalCurrentNet,
      capitalGainNet,
      totalProfitWithDividends,
      totalReturnPct,
    };
  }, [enrichedVariable, state.dividends, tradeStatsMap, evaluatedFixed, state.funds]);

  // 3.1 Demonstrativo Anual de Dividendos/JCP (Mês a Mês: Realizado vs. Expectativa)
  const [reinvestMagicInTable, setReinvestMagicInTable] = useState<boolean>(false);
  const annualDividendMatrix = useMemo(() => {
    const curDate = new Date();
    const curY = curDate.getFullYear();
    const curM = curDate.getMonth() + 1; // 1..12

    // Mapa por Ticker -> valores de 1..12 (realizado se já recebido ou mês passado; expectativa se mês futuro/atual sem lançamento)
    const rowsByTicker = enrichedVariable
      .filter((a) => a.quantity > 0 || a.dividendsReceived > 0)
      .map((asset) => {
        const ticker = asset.ticker.trim().toUpperCase();
        const monthlyExpected = asset.isMonthlyPayer
          ? asset.quantity * asset.lastDividendPerShare
          : 0;
        const canReinvest =
          reinvestMagicInTable &&
          asset.isMonthlyPayer &&
          asset.currentPrice > 0 &&
          asset.lastDividendPerShare > 0 &&
          asset.quantity > 0;
        let simShares = asset.quantity;
        let simCash = 0;
        // avança do mês atual até o ano exibido para carregar as cotas acumuladas
        const stepToYear = (y: number, m: number) => (y - curY) * 12 + (m - curM);
        if (canReinvest && dividendYear > curY) {
          for (let k = 0; k < stepToYear(dividendYear, 1); k++) {
            const payout = simShares * asset.lastDividendPerShare;
            if (simShares >= asset.magicNumber) {
              simCash += payout;
              const b = Math.floor(simCash / asset.currentPrice);
              simShares += b;
              simCash -= b * asset.currentPrice;
            }
          }
        }
        let extraSharesYear = 0;

        const months = Array.from({ length: 12 }, (_, idx) => {
          const m = idx + 1;
          const ymPrefix = `${dividendYear}-${String(m).padStart(2, "0")}`;
          const receivedInMonth = state.dividends
            .filter(
              (d) =>
                d.ticker.trim().toUpperCase() === ticker &&
                d.payDate.slice(0, 7) === ymPrefix,
            )
            .reduce((s, d) => s + (Number(d.amount) || 0), 0);

          const isFutureOrCurrentMonth =
            dividendYear > curY || (dividendYear === curY && m >= curM);

          const monthProjection = canReinvest
            ? simShares * asset.lastDividendPerShare
            : monthlyExpected;
          const projected =
            receivedInMonth === 0 && isFutureOrCurrentMonth ? monthProjection : 0;

          let bought = 0;
          if (canReinvest && isFutureOrCurrentMonth && simShares >= asset.magicNumber) {
            simCash += monthProjection;
            bought = Math.floor(simCash / asset.currentPrice);
            simShares += bought;
            simCash -= bought * asset.currentPrice;
            extraSharesYear += bought;
          }

          return {
            month: m,
            received: receivedInMonth,
            projected,
            bought,
            effective: receivedInMonth > 0 ? receivedInMonth : projected,
            isProjected: receivedInMonth === 0 && projected > 0,
          };
        });

        const totalReceivedYear = months.reduce((s, x) => s + x.received, 0);
        const totalExpectedYear = months.reduce((s, x) => s + x.effective, 0);

        return {
          asset,
          ticker,
          months,
          totalReceivedYear,
          totalExpectedYear,
          extraSharesYear,
        };
      });

    const monthlyTotals = Array.from({ length: 12 }, (_, idx) => {
      const m = idx + 1;
      const received = rowsByTicker.reduce((s, r) => s + (r.months[idx]?.received ?? 0), 0);
      const projected = rowsByTicker.reduce((s, r) => s + (r.months[idx]?.projected ?? 0), 0);
      return {
        month: m,
        label: MONTHS_SHORT[idx] || String(m),
        Recebido: Number(received.toFixed(2)),
        Expectativa: Number(projected.toFixed(2)),
        Total: Number((received + projected).toFixed(2)),
      };
    });

    const grandTotalReceived = monthlyTotals.reduce((s, m) => s + m.Recebido, 0);
    const grandTotalExpected = monthlyTotals.reduce((s, m) => s + m.Total, 0);

    return {
      rowsByTicker,
      monthlyTotals,
      grandTotalReceived,
      grandTotalExpected,
    };
  }, [enrichedVariable, state.dividends, dividendYear, reinvestMagicInTable]);

  // 3.2 Simulador de Reinvestimento Bola de Neve (Meses Posteriores)
  const snowballSimulation = useMemo(
    () =>
      simulateDividendSnowball(
        enrichedVariable,
        snowballHorizonMonths,
        snowballOnlyMagic,
      ),
    [enrichedVariable, snowballHorizonMonths, snowballOnlyMagic],
  );

  // 3.3 Quadro de Próximos Recebimentos & Tickers
  const upcomingSchedule = useMemo(
    () => buildUpcomingDividendsSchedule(enrichedVariable, state.dividends),
    [enrichedVariable, state.dividends],
  );

  // 3.3B Evolução Mensal das Ações (Cotas, Valor Médio, Proventos)
  const availableEvolutionYears = useMemo(() => {
    const curY = new Date().getFullYear();
    const set = new Set<number>([curY - 2, curY - 1, curY, curY + 1]);
    for (const tr of state.trades) {
      const y = Number(tr.tradeDate?.slice(0, 4));
      if (y >= 2000 && y <= 2100) set.add(y);
    }
    for (const d of state.dividends) {
      const y = Number(d.payDate?.slice(0, 4));
      if (y >= 2000 && y <= 2100) set.add(y);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [state.trades, state.dividends]);

  const assetEvolutionData = useMemo(() => {
    const matchesFilter = (type: VariableAssetType) => {
      if (evolutionTypeFilter === "ALL") return true;
      if (evolutionTypeFilter === "BDR_ETF") {
        return type === "BDR" || type === "ETF";
      }
      return type === evolutionTypeFilter;
    };

    const typeByTicker = new Map<string, VariableAssetType>();
    for (const a of state.variableAssets) {
      typeByTicker.set(a.ticker.trim().toUpperCase(), a.type);
    }

    const filteredAssets = state.variableAssets.filter((a) =>
      matchesFilter(a.type),
    );
    const filteredTrades = state.trades.filter((t) => {
      const tk = t.ticker.trim().toUpperCase();
      const tp = typeByTicker.get(tk) ?? t.assetType ?? inferVariableAssetType(tk);
      return matchesFilter(tp);
    });
    const filteredDividends = state.dividends.filter((d) => {
      const tk = d.ticker.trim().toUpperCase();
      const tp = typeByTicker.get(tk) ?? inferVariableAssetType(tk);
      return matchesFilter(tp);
    });

    return buildMonthlyAssetEvolution(
      filteredAssets,
      filteredTrades,
      filteredDividends,
      evolutionYear,
    );
  }, [
    state.variableAssets,
    state.trades,
    state.dividends,
    evolutionYear,
    evolutionTypeFilter,
  ]);

  const evolutionKpis = useMemo(() => {
    const activeIdx = assetEvolutionData.latestActiveMonthIndex;
    const totalSharesEnd =
      activeIdx >= 0 ? assetEvolutionData.monthlyTotals[activeIdx].totalShares : 0;
    const totalInvestedEnd =
      activeIdx >= 0 ? assetEvolutionData.monthlyTotals[activeIdx].totalInvestedCost : 0;
    const totalYearDeltaShares =
      Math.round(
        assetEvolutionData.rows.reduce((s, r) => s + r.yearDeltaShares, 0) * 1e6,
      ) / 1e6;

    const activeMonths = assetEvolutionData.monthlyTotals.filter(
      (m) => !m.isFuture && (m.totalShares > 0 || m.totalDividends > 0),
    ).length;
    const avgMonthlyDividends =
      activeMonths > 0
        ? assetEvolutionData.grandTotalDividendsYear / activeMonths
        : 0;

    let topGrowthRow = assetEvolutionData.rows[0] ?? null;
    for (const row of assetEvolutionData.rows) {
      if (!topGrowthRow) {
        topGrowthRow = row;
        continue;
      }
      if (row.yearDeltaShares > topGrowthRow.yearDeltaShares) {
        topGrowthRow = row;
      } else if (
        row.yearDeltaShares === topGrowthRow.yearDeltaShares &&
        row.totalDividendsYear > topGrowthRow.totalDividendsYear
      ) {
        topGrowthRow = row;
      }
    }

    return {
      totalSharesEnd,
      totalInvestedEnd,
      totalYearDeltaShares,
      avgMonthlyDividends,
      topGrowthRow,
      activeMonthName:
        activeIdx >= 0 ? MONTHS_FULL[activeIdx] || MONTHS_SHORT[activeIdx] : "—",
    };
  }, [assetEvolutionData]);

  const evolutionChartData = useMemo(() => {
    const selectedRow =
      evolutionChartTicker !== "ALL"
        ? assetEvolutionData.rows.find((r) => r.ticker === evolutionChartTicker) ?? null
        : null;

    const points = MONTHS_SHORT.map((shortName, idx) => {
      const fullName = MONTHS_FULL[idx] || shortName;
      if (selectedRow) {
        const cell = selectedRow.months[idx];
        return {
          label: shortName,
          fullLabel: fullName,
          Cotas: cell.shares,
          PrecoMedio: cell.averagePrice,
          CustoInvestido: cell.investedCost,
          Provento: cell.dividendReceived,
        };
      }
      const tot = assetEvolutionData.monthlyTotals[idx];
      return {
        label: shortName,
        fullLabel: fullName,
        Cotas: tot.totalShares,
        PrecoMedio:
          tot.totalShares > 0
            ? Number((tot.totalInvestedCost / tot.totalShares).toFixed(2))
            : 0,
        CustoInvestido: tot.totalInvestedCost,
        Provento: tot.totalDividends,
      };
    });

    return { selectedRow, points };
  }, [assetEvolutionData, evolutionChartTicker]);

  // 3.4 Ação de "Reinvestir os Proventos" nas próprias ações/FIIs que alcançaram o Número Mágico
  const magicReachedAssets = useMemo(
    () =>
      enrichedVariable.filter(
        (a) =>
          a.currentPrice > 0 &&
          ((a.magicNumber > 0 && a.quantity >= a.magicNumber) ||
            a.estimatedMonthlyPassiveIncome >= a.currentPrice),
      ),
    [enrichedVariable],
  );

  const handleReinvestMagicDividends = async (targetAsset?: EnrichedVariableAsset) => {
    const list = targetAsset ? [targetAsset] : magicReachedAssets;
    if (list.length === 0) {
      toast.info(
        "Nenhum ativo atingiu ainda o Número Mágico (provento mensal suficiente para comprar 1 nova cota sozinho).",
      );
      return;
    }

    let totalSharesBought = 0;
    const details: string[] = [];

    for (const asset of list) {
      const monthlyIncome =
        asset.estimatedMonthlyPassiveIncome > 0
          ? asset.estimatedMonthlyPassiveIncome
          : asset.dividendsReceived;
      const sharesToBuy =
        asset.currentPrice > 0 ? Math.max(1, Math.floor(monthlyIncome / asset.currentPrice)) : 0;

      if (sharesToBuy > 0) {
        await recordTrade({
          ticker: asset.ticker,
          assetType: asset.type,
          side: "buy",
          quantity: sharesToBuy,
          price: asset.currentPrice,
          fees: 0,
          tradeDate: todayIso(),
          segment: asset.segment,
          pvp: asset.pvp,
          notes: "Reinvestimento automático de proventos (Número Mágico)",
        });
        totalSharesBought += sharesToBuy;
        details.push(`${asset.ticker} (+${sharesToBuy} cota${sharesToBuy > 1 ? "s" : ""})`);
      }
    }

    if (totalSharesBought > 0) {
      toast.success(`Proventos reinvestidos com sucesso: ${details.join(", ")}!`);
    }
  };

  // 4. Perspectiva Multi-Anos (Simulador de Juros Compostos)
  const perspectiveData = useMemo(
    () =>
      buildWealthPerspective(
        globalTotals.totalCurrentNet,
        monthlyAporteSim,
        expectedAnnualRateSim,
        yearsHorizonSim,
      ),
    [globalTotals.totalCurrentNet, monthlyAporteSim, expectedAnnualRateSim, yearsHorizonSim],
  );

  // 5. Alocação por Classe e por Segmento
  const classAllocation = useMemo(() => {
    const acoes = enrichedVariable
      .filter((a) => a.type === "Ação")
      .reduce((s, a) => s + a.marketValue, 0);
    const fiis = enrichedVariable
      .filter((a) => a.type === "FII")
      .reduce((s, a) => s + a.marketValue, 0);
    const etfBdr = enrichedVariable
      .filter((a) => a.type !== "Ação" && a.type !== "FII")
      .reduce((s, a) => s + a.marketValue, 0);
    const tesouro = evaluatedFixed
      .filter((f) => f.asset.type.startsWith("Tesouro"))
      .reduce((s, f) => s + f.eval.netToday, 0);
    const rfPrivada = evaluatedFixed
      .filter((f) => !f.asset.type.startsWith("Tesouro"))
      .reduce((s, f) => s + f.eval.netToday, 0);

    return [
      { name: "Ações B3", value: Math.round(acoes) },
      { name: "Fundos Imobiliários (FIIs)", value: Math.round(fiis) },
      { name: "ETFs / Internacional", value: Math.round(etfBdr) },
      { name: "Tesouro Direto", value: Math.round(tesouro) },
      { name: "Renda Fixa Bancária (CDB/LCI/LCA)", value: Math.round(rfPrivada) },
      { name: "Fundos & Previdência", value: Math.round(globalTotals.fundsCurrent) },
    ].filter((x) => x.value > 0);
  }, [enrichedVariable, evaluatedFixed, globalTotals.fundsCurrent]);

  // 6. Recomendação "Onde Aportar" pelo Score (P/VP + DY + Número Mágico)
  const allocationPlan = useMemo(() => {
    const ranked = [...enrichedVariable]
      .filter((a) => a.currentPrice > 0)
      .sort((a, b) => b.buyScore - a.buyScore);

    let remaining = newContributionBudget;
    const suggestions: {
      ticker: string;
      sharesToBuy: number;
      cost: number;
      addedMonthlyIncome: number;
      score: number;
    }[] = [];

    for (const asset of ranked.slice(0, 5)) {
      const targetGap =
        asset.magicMissingShares > 0
          ? asset.magicMissingShares
          : asset.targetShares
            ? Math.max(1, asset.targetShares - asset.quantity)
            : 50;
      const maxAffordable = Math.floor(remaining / asset.currentPrice);
      const shares = Math.min(maxAffordable, targetGap);
      if (shares <= 0) continue;
      const cost = shares * asset.currentPrice;
      remaining -= cost;
      suggestions.push({
        ticker: asset.ticker,
        sharesToBuy: shares,
        cost,
        addedMonthlyIncome: shares * asset.lastDividendPerShare,
        score: asset.buyScore,
      });
    }

    return { suggestions, remaining };
  }, [enrichedVariable, newContributionBudget]);

  // Handlers de Modais
  const openQuickTrade = (
    side: "buy" | "sell",
    ticker = "",
    assetType: VariableAssetType = "Ação",
    currentPrice = 0,
    segment = "Geral B3",
    pvp: number | null = 1.0,
  ) => {
    setTradeModal({
      open: true,
      side,
      ticker,
      assetType,
      price: currentPrice > 0 ? String(currentPrice) : "",
      quantity: "10",
      fees: "0",
      segment,
      pvp: pvp ? String(pvp) : "1.00",
      tradeDate: todayIso(),
    });
  };

  const openQuickDividend = (ticker = "", typeHint: "Ação" | "FII" | string = "Ação") => {
    setDivModal({
      open: true,
      ticker,
      type: typeHint === "FII" ? "Rendimento FII" : "Dividendo",
      amount: "",
      perShare: "",
      payDate: todayIso(),
      notes: "",
    });
  };

  const handleConfirmTrade = async (e: React.FormEvent) => {
    e.preventDefault();
    const ticker = tradeModal.ticker.trim().toUpperCase();
    const qty = parseFlexibleNumber(tradeModal.quantity);
    const price = parseFlexibleNumber(tradeModal.price);
    const fees = parseFlexibleNumber(tradeModal.fees);
    const pvp = parseFlexibleNumber(tradeModal.pvp) || null;

    if (!ticker || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
      toast.error("Preencha Ticker, Quantidade e Preço válidos.");
      return;
    }

    await recordTrade({
      ticker,
      assetType: tradeModal.assetType,
      side: tradeModal.side,
      quantity: qty,
      price,
      fees,
      tradeDate: tradeModal.tradeDate,
      segment: tradeModal.segment,
      pvp,
    });

    setTradeModal((prev) => ({ ...prev, open: false }));
  };

  const handleConfirmDividend = (e: React.FormEvent) => {
    e.preventDefault();
    const ticker = divModal.ticker.trim().toUpperCase();
    const amount = parseFlexibleNumber(divModal.amount);
    const perShare = parseFlexibleNumber(divModal.perShare) || undefined;

    if (!ticker || !Number.isFinite(amount) || amount <= 0) {
      toast.error("Informe o Ticker e o valor total recebido.");
      return;
    }

    recordDividend({
      ticker,
      type: divModal.type,
      amount,
      perShare,
      payDate: divModal.payDate,
      notes: divModal.notes.trim() || undefined,
    });
    setDivModal((prev) => ({ ...prev, open: false }));
  };

  const handleSaveManualQuotes = (e: React.FormEvent) => {
    e.preventDefault();
    for (const asset of state.variableAssets) {
      const raw = manualPrices[asset.id];
      if (raw !== undefined) {
        const num = parseFlexibleNumber(raw);
        if (Number.isFinite(num) && num > 0) {
          upsertVariableAsset({ ...asset, currentPrice: num });
        }
      }
    }
    updateSettings({
      cdiAnnual: parseFlexibleNumber(manualRates.cdi) || state.settings.cdiAnnual,
      selicAnnual: parseFlexibleNumber(manualRates.selic) || state.settings.selicAnnual,
      ipcaAnnual: parseFlexibleNumber(manualRates.ipca) || state.settings.ipcaAnnual,
    });
    toast.success("Cotações e taxas CDI/SELIC/IPCA atualizadas!");
    setQuotesModalOpen(false);
  };

  const handleCreateFixedIncome = (e: React.FormEvent) => {
    e.preventDefault();
    const principal = parseFlexibleNumber(fixedForm.principal);
    const rateValue = parseFlexibleNumber(fixedForm.rateValue);
    if (!fixedForm.title.trim() || !Number.isFinite(principal) || principal <= 0) {
      toast.error("Informe o título e o valor aplicado.");
      return;
    }
    if (!Number.isFinite(rateValue) || rateValue <= 0) {
      toast.error("Informe uma taxa válida maior que zero (ex: 15,15).");
      return;
    }
    upsertFixedIncome({
      id: editingFixedId || undefined,
      title: fixedForm.title.trim(),
      institution: fixedForm.institution.trim() || "Corretora",
      type: fixedForm.type,
      rateType: fixedForm.rateType,
      rateValue,
      principal,
      applicationDate: fixedForm.applicationDate,
      maturityDate: fixedForm.noMaturity ? null : fixedForm.maturityDate,
      noMaturity: fixedForm.noMaturity,
      taxExempt: isFixedTypeTaxExempt(fixedForm.type),
      coupons: [],
    });
    toast.success(
      editingFixedId
        ? "Título de Renda Fixa atualizado com sucesso!"
        : "Título de Renda Fixa / Tesouro adicionado!",
    );
    setEditingFixedId(null);
    setFixedForm((prev) => ({ ...prev, title: "", principal: "" }));
  };

  const handleCreateFund = (e: React.FormEvent) => {
    e.preventDefault();
    const inv = parseFlexibleNumber(fundForm.investedAmount);
    const cur = parseFlexibleNumber(fundForm.currentValue) || inv;
    if (!fundForm.name.trim() || !Number.isFinite(inv) || inv <= 0) {
      toast.error("Informe o nome do fundo e o valor aplicado.");
      return;
    }
    upsertFund({
      id: editingFundId || undefined,
      name: fundForm.name.trim(),
      institution: fundForm.institution.trim() || "Corretora",
      type: fundForm.type,
      investedAmount: inv,
      currentValue: cur,
    });
    toast.success(
      editingFundId
        ? "Fundo atualizado no site e sincronizado com a planilha!"
        : "Fundo de investimento cadastrado!",
    );
    setEditingFundId(null);
    setFundForm({
      name: "",
      institution: "",
      type: "Multimercado",
      investedAmount: "",
      currentValue: "",
    });
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        eyebrow="Central de Ativos & Sincronização Bidirecional Google Sheets"
        title="Carteira de Investimentos & Perspectiva Patrimonial"
        subtitle="Ações, FIIs, BDRs, ETFs, Renda Fixa e Fundos — alimentando e lendo sua planilha Banco_Dados_FIN automaticamente"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => openQuickTrade("buy")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 text-white px-3.5 py-2 text-xs font-semibold text-white shadow transition hover:bg-slate-800"
            >
              <PlusCircle className="size-4" />
              Lançar Compra / Venda
            </button>
            <button
              onClick={() => openQuickDividend()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-500/25"
            >
              <HandCoins className="size-4" />
              Lançar Rendimento / Dividendo
            </button>
            <button
              onClick={syncWithGoogleSheet}
              disabled={isSyncingSheet}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition hover:bg-slate-100"
              title="Puxa cotações GOOGLEFINANCE, P/VP e ativos da planilha Banco_Dados_FIN"
            >
              <RefreshCw className={`size-3.5 ${isSyncingSheet ? "animate-spin" : ""}`} />
              Ler da Planilha
            </button>
            <button
              onClick={pushAllTickersToGoogleSheet}
              disabled={isSyncingSheet}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3.5 py-2 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-50"
              title="Envia todas as Ações, FIIs, BDRs, Fundos e Renda Fixa do site para alimentar a planilha Banco_Dados_FIN"
            >
              <CloudUpload className="size-3.5" />
              Alimentar Planilha
            </button>
            <button
              onClick={() => {
                const map: Record<string, string> = {};
                state.variableAssets.forEach((a) => {
                  map[a.id] = String(a.currentPrice);
                });
                setManualPrices(map);
                setManualRates({
                  cdi: String(state.settings.cdiAnnual),
                  selic: String(state.settings.selicAnnual),
                  ipca: String(state.settings.ipcaAnnual),
                });
                setQuotesModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <SlidersHorizontal className="size-3.5" />
              Cotações & CDI/SELIC
            </button>
          </div>
        }
      />

      {/* Aviso Inteligente caso a planilha Banco_Dados_FIN ainda esteja com o script antigo (somente leitura sem doPost) */}
      {sheetWriteReady === false && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 shadow-2xs">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <p className="text-xs font-bold text-slate-900">
                Ative a Gravação Automática na sua planilha <code className="font-mono">Banco_Dados_FIN</code> (1 vez só)
              </p>
              <p className="text-xs text-slate-600">
                As abas <strong className="text-slate-800">CARTEIRA</strong>, <strong className="text-slate-800">FUNDOS</strong>, <strong className="text-slate-800">RENDA_FIXA</strong>, <strong className="text-slate-800">ORDENS</strong> e <strong className="text-slate-800">PROVENTOS</strong> já estão criadas na sua planilha! Porém o código antigo em <em>Extensões &gt; Apps Script</em> só possui leitura (<code className="font-mono">doGet</code>). Copie o código v2.0 abaixo, cole no Apps Script da planilha e clique em <strong>Implantar &gt; Gerenciar implantações &gt; Editar (lápis) &gt; Nova versão &gt; Implantar</strong>.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(GOOGLE_APPS_SCRIPT_TEMPLATE);
                  toast.success("Código Apps Script v2.0 copiado! Cole em Extensões > Apps Script na planilha.");
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Copy className="size-3.5" />
                1. Copiar Código (doPost)
              </button>
              {state.settings.googleSpreadsheetUrl && (
                <a
                  href={state.settings.googleSpreadsheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                >
                  <ExternalLink className="size-3.5" />
                  2. Abrir Planilha
                </a>
              )}
              <button
                type="button"
                onClick={async () => {
                  await refreshSheetWriteStatus();
                  await pushAllTickersToGoogleSheet();
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <CheckCircle2 className="size-3.5" />
                3. Testar &amp; Alimentar Agora
              </button>
            </div>
          </div>
        </div>
      )}

      {/* KPIs Consolidados de Todos os Investimentos */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard
          label="Patrimônio Investido Atual"
          value={brl(globalTotals.totalCurrentNet)}
          tone="gold"
          hint={`Custo aplicado: ${brl(globalTotals.totalInvested)}`}
        />
        <StatCard
          label="Renda Variável (Ações/FIIs/ETFs)"
          value={brl(globalTotals.varMarket)}
          tone="default"
          hint={`${state.variableAssets.length} ativos · Variação cota: ${globalTotals.capitalGainNet >= 0 ? "+" : ""}${brl(globalTotals.capitalGainNet)}`}
        />
        <StatCard
          label="Renda Fixa & Tesouro (Líquido)"
          value={brl(globalTotals.fixedNetToday)}
          tone="sky"
          hint={`No vencimento: ${brl(globalTotals.fixedAtMaturity)}`}
        />
        <StatCard
          label="Proventos & Dividendos"
          value={brl(globalTotals.varDividends)}
          tone="positive"
          hint={`Renda passiva est.: ${brl(globalTotals.varMonthlyPassive)}/mês`}
        />
        <StatCard
          label="Resultado Real Total"
          value={brl(globalTotals.totalProfitWithDividends)}
          tone={globalTotals.totalProfitWithDividends >= 0 ? "positive" : "negative"}
          hint={`Cotas (${globalTotals.capitalGainNet >= 0 ? "+" : ""}${brl(globalTotals.capitalGainNet)}) + Proventos (${brl(globalTotals.varDividends)}) · ${pct(globalTotals.totalReturnPct)}`}
        />
      </div>

      {/* Sub-navegação interna da Central de Investimentos */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: "overview", label: "1. Visão Consolidada & Perspectiva" },
            { id: "variable", label: "2. Ações, FIIs, Ordens & Proventos" },
            { id: "evolution", label: "3. Evolução Mensal das Ações" },
            { id: "dividends_map", label: "4. Demonstrativo Anual & Calendário de Dividendos" },
            { id: "magic", label: "5. Número Mágico & Reinvestir Proventos" },
            { id: "fixed", label: "6. Renda Fixa, Tesouro & Fundos" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setSubTab(tab.id as InvestSubTab)}
              className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
                subTab === tab.id
                  ? "bg-slate-900 text-white shadow"
                  : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {state.settings.googleSpreadsheetUrl && (
          <a
            href={state.settings.googleSpreadsheetUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-800 hover:underline"
          >
            <ExternalLink className="size-3.5" />
            Abrir Planilha Google
          </a>
        )}
      </div>

      {/* =====================================================================
          ABA 1: VISÃO CONSOLIDADA & PERSPECTIVA PATRIMONIAL
         ===================================================================== */}
      {subTab === "overview" && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-3">
            {/* Simulador de Perspectiva Patrimonial */}
            <Panel
              title="Perspectiva de Crescimento Patrimonial (Juros Compostos)"
              subtitle="Projeção combinando sua carteira atual + aportes mensais em 3 cenários (Conservador, Base CDI/IPCA+ e Otimista)"
              className="lg:col-span-2"
            >
              <div className="mb-4 grid gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-3">
                <div>
                  <label className="block text-[11px] uppercase text-slate-500">
                    Aporte Mensal Planejado (R$)
                  </label>
                  <input
                    type="number"
                    step="250"
                    value={monthlyAporteSim}
                    onChange={(e) => setMonthlyAporteSim(Number(e.target.value) || 0)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] uppercase text-slate-500">
                    Rentabilidade Anual Base (%)
                  </label>
                  <input
                    type="number"
                    step="0.25"
                    value={expectedAnnualRateSim}
                    onChange={(e) => setExpectedAnnualRateSim(Number(e.target.value) || 10)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-[11px] uppercase text-slate-500">
                    Horizonte (Anos)
                  </label>
                  <select
                    value={yearsHorizonSim}
                    onChange={(e) => setYearsHorizonSim(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-900"
                  >
                    <option value={1}>1 Ano (12 meses)</option>
                    <option value={3}>3 Anos (36 meses)</option>
                    <option value={5}>5 Anos (60 meses)</option>
                    <option value={10}>10 Anos (120 meses)</option>
                    <option value={15}>15 Anos (180 meses)</option>
                  </select>
                </div>
              </div>

              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={perspectiveData}>
                    <defs>
                      <linearGradient id="gradBase" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#D4AF37" stopOpacity={0.45} />
                        <stop offset="100%" stopColor="#D4AF37" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="gradOpt" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#10B981" stopOpacity={0.25} />
                        <stop offset="100%" stopColor="#10B981" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="yearLabel" stroke="#64748b" fontSize={12} />
                    <YAxis
                      stroke="#64748b"
                      fontSize={12}
                      tickFormatter={(v) => compactBrl(Number(v))}
                    />
                    <Tooltip
                      formatter={(v: number) => brl(v)}
                      contentStyle={{
                        backgroundColor: "#ffffff",
                        borderColor: "#e2e8f0",
                        borderRadius: 12,
                      }}
                    />
                    <Legend />
                    <Area
                      type="monotone"
                      dataKey="totalInvestedCapital"
                      name="Capital Desembolsado"
                      stroke="#64748B"
                      strokeDasharray="4 4"
                      fill="transparent"
                    />
                    <Area
                      type="monotone"
                      dataKey="basePatrimony"
                      name="Cenário Base"
                      stroke="#D4AF37"
                      strokeWidth={2.5}
                      fill="url(#gradBase)"
                    />
                    <Area
                      type="monotone"
                      dataKey="optimisticPatrimony"
                      name="Cenário Otimista"
                      stroke="#10B981"
                      fill="url(#gradOpt)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {perspectiveData.length > 0 && (
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <span className="text-[11px] uppercase text-slate-500">
                      Patrimônio Base em {yearsHorizonSim} ano(s)
                    </span>
                    <p className="mt-1 font-mono text-lg font-bold text-slate-800 tabular-nums">
                      {brl(perspectiveData[perspectiveData.length - 1]?.basePatrimony)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <span className="text-[11px] uppercase text-slate-500">
                      Juros Compostos Ganhos
                    </span>
                    <p className="mt-1 font-mono text-lg font-bold text-emerald-700 tabular-nums">
                      +
                      {brl(
                        (perspectiveData[perspectiveData.length - 1]?.basePatrimony ?? 0) -
                          (perspectiveData[perspectiveData.length - 1]?.totalInvestedCapital ?? 0),
                      )}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <span className="text-[11px] uppercase text-slate-500">
                      Renda Passiva Mensal Estimada
                    </span>
                    <p className="mt-1 font-mono text-lg font-bold text-sky-700 tabular-nums">
                      {brl(
                        perspectiveData[perspectiveData.length - 1]?.estimatedMonthlyPassiveIncome,
                      )}
                      /mês
                    </p>
                  </div>
                </div>
              )}
            </Panel>

            {/* Alocação por Subclasse de Ativos */}
            <Panel
              title="Alocação por Classe de Ativo"
              subtitle="Equilíbrio entre Renda Variável, Tesouro Direto, Renda Fixa e Fundos"
            >
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={classAllocation}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={55}
                      outerRadius={88}
                      paddingAngle={2}
                    >
                      {classAllocation.map((entry, i) => (
                        <Cell key={entry.name} fill={PIE_PALETTE[i % PIE_PALETTE.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(v: number) => brl(v)}
                      contentStyle={{
                        backgroundColor: "#ffffff",
                        borderColor: "#e2e8f0",
                        borderRadius: 12,
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-3 space-y-2">
                {classAllocation.map((item, idx) => {
                  const share =
                    globalTotals.totalCurrentNet > 0
                      ? (item.value / globalTotals.totalCurrentNet) * 100
                      : 0;
                  return (
                    <div
                      key={item.name}
                      className="flex items-center justify-between text-xs text-slate-700"
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className="size-2.5 rounded-full"
                          style={{ backgroundColor: PIE_PALETTE[idx % PIE_PALETTE.length] }}
                        />
                        {item.name}
                      </span>
                      <span className="font-mono tabular-nums">
                        {brl(item.value)} ({pct(share, 1)})
                      </span>
                    </div>
                  );
                })}
              </div>
            </Panel>
          </div>
        </div>
      )}

      {/* =====================================================================
          ABA 2: RENDA VARIÁVEL (AÇÕES, FIIs, ORDENS & PROVENTOS + GOOGLEFINANCE)
         ===================================================================== */}
      {subTab === "variable" && (
        <div className="space-y-6">
          <Panel
            title="Posições de Renda Variável (Ações, FIIs, ETFs)"
            subtitle="Busque o dividendo por cota oficial na internet (sem depender de divisão pela quantidade atual) ou preencha no campo R$/Cota para projetar os próximos meses"
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => fetchDividendsPerShareFromWeb()}
                  disabled={isSyncingSheet}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Globe className={`size-3.5 ${isSyncingSheet ? "animate-spin" : ""}`} />
                  Buscar Dividendos/Cota (Internet B3)
                </button>
                <button
                  onClick={pushAllTickersToGoogleSheet}
                  disabled={isSyncingSheet}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-100"
                >
                  <CloudUpload className="size-3.5" />
                  Enviar Carteira p/ Planilha
                </button>
              </div>
            }
          >
            {enrichedVariable.length === 0 ? (
              <EmptyState
                title="Nenhum ativo de renda variável na carteira"
                description="Clique em 'Lançar Compra / Venda' ou sincronize com sua Planilha Google."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1080px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-[11px] uppercase tracking-wider text-slate-500">
                      <th className="pb-3 pr-3">Ativo / Segmento</th>
                      <th className="pb-3 pr-3 text-right">Qtde</th>
                      <th className="pb-3 pr-3 text-right">Preço Médio</th>
                      <th className="pb-3 pr-3 text-right">Cotação Hoje</th>
                      <th className="pb-3 pr-3 text-right">Saldo Total</th>
                      <th className="pb-3 pr-3 text-right">Div. R$/Cota (Próx. Mês)</th>
                      <th className="pb-3 pr-3 text-right">Proventos Recebidos</th>
                      <th className="pb-3 pr-3 text-right">Rentabilidade Real</th>
                      <th className="pb-3 text-center">Ações Rápidas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {enrichedVariable.map((inv) => {
                      const isPosDay = inv.dayChangePct >= 0;
                      const isPosTotal = inv.totalReturn >= 0;
                      return (
                        <tr key={inv.id} className="hover:bg-slate-50">
                          <td className="py-3.5 pr-3">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-slate-900">
                                {inv.ticker}
                              </span>
                              <Badge tone={inv.type === "FII" ? "sky" : "gold"}>{inv.type}</Badge>
                              {inv.pvp && (
                                <span className="font-mono text-[11px] text-slate-500">
                                  P/VP {inv.pvp.toFixed(2)}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                              <span>{inv.segment}</span>
                              <span>·</span>
                              <span
                                className={`inline-flex items-center gap-0.5 font-mono ${
                                  isPosDay ? "text-emerald-700" : "text-rose-700"
                                }`}
                              >
                                {isPosDay ? (
                                  <TrendingUp className="size-3" />
                                ) : (
                                  <TrendingDown className="size-3" />
                                )}
                                {inv.dayChangePct >= 0 ? "+" : ""}
                                {inv.dayChangePct.toFixed(2)}% hoje
                              </span>
                            </div>
                          </td>
                          <td className="py-3.5 pr-3 text-right font-mono text-slate-800 tabular-nums">
                            {inv.quantity}
                          </td>
                          <td className="py-3.5 pr-3 text-right font-mono text-slate-700 tabular-nums">
                            {brl(inv.averagePrice)}
                          </td>
                          <td className="py-3.5 pr-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                            {brl(inv.currentPrice)}
                          </td>
                          <td className="py-3.5 pr-3 text-right font-mono font-bold text-slate-800 tabular-nums">
                            {brl(inv.marketValue)}
                          </td>
                          <td className="py-3.5 pr-3 text-right">
                            <div className="inline-flex flex-col items-end">
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  placeholder="0,00"
                                  value={inv.lastDividendPerShare || ""}
                                  onChange={(e) => {
                                    const val = Number(e.target.value);
                                    const rawAsset = state.variableAssets.find(
                                      (a) => a.id === inv.id,
                                    );
                                    if (rawAsset && Number.isFinite(val)) {
                                      upsertVariableAsset({
                                        ...rawAsset,
                                        lastDividendPerShare: val,
                                      });
                                    }
                                  }}
                                  className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs font-semibold text-slate-900 focus:border-slate-900 focus:outline-none"
                                  title="Valor a receber por cota (para cálculo dos próximos meses)"
                                />
                                <button
                                  onClick={() => fetchDividendsPerShareFromWeb(inv.ticker)}
                                  title={`Buscar dividendo por cota de ${inv.ticker} na internet`}
                                  className="rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700"
                                >
                                  <Globe className="size-3.5" />
                                </button>
                              </div>
                              {inv.estimatedMonthlyPassiveIncome > 0 && (
                                <span className="mt-0.5 font-mono text-[10px] text-emerald-700 tabular-nums">
                                  Próx: {brl(inv.estimatedMonthlyPassiveIncome)}/mês
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 pr-3 text-right font-mono text-emerald-700 tabular-nums">
                            {inv.dividendsReceived > 0 ? `+ ${brl(inv.dividendsReceived)}` : "—"}
                          </td>
                          <td
                            className={`py-3.5 pr-3 text-right font-mono font-bold tabular-nums ${
                              isPosTotal ? "text-emerald-700" : "text-rose-700"
                            }`}
                          >
                            <div>
                              {isPosTotal ? "+" : ""}
                              {pct(inv.totalReturnPct)}
                            </div>
                            <div className="text-xs font-normal opacity-80">
                              {brl(inv.totalReturn)}
                            </div>
                          </td>
                          <td className="py-3.5 text-center">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                onClick={() =>
                                  openQuickTrade(
                                    "buy",
                                    inv.ticker,
                                    inv.type,
                                    inv.currentPrice,
                                    inv.segment,
                                    inv.pvp,
                                  )
                                }
                                title="Lançar Compra"
                                className="rounded-lg bg-slate-100 p-2 text-slate-700 transition hover:bg-sky-500 hover:text-white"
                              >
                                <PlusCircle className="size-4" />
                              </button>
                              <button
                                onClick={() =>
                                  openQuickTrade(
                                    "sell",
                                    inv.ticker,
                                    inv.type,
                                    inv.currentPrice,
                                    inv.segment,
                                    inv.pvp,
                                  )
                                }
                                title="Registrar Venda"
                                className="rounded-lg bg-slate-100 p-2 text-slate-700 transition hover:bg-rose-500 hover:text-white"
                              >
                                <MinusCircle className="size-4" />
                              </button>
                              <button
                                onClick={() => openQuickDividend(inv.ticker, inv.type)}
                                title="Lançar Dividendo / Rendimento"
                                className="rounded-lg bg-slate-100 p-2 text-slate-700 transition hover:bg-emerald-500 hover:text-white"
                              >
                                <HandCoins className="size-4" />
                              </button>
                              <button
                                onClick={() => removeVariableAsset(inv.id)}
                                title="Remover ativo"
                                className="rounded-lg bg-slate-100 p-2 text-slate-500 transition hover:bg-rose-500/20 hover:text-rose-700"
                              >
                                <Trash2 className="size-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          {/* Histórico de Ordens e Histórico de Proventos lado a lado */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel
              title="Histórico de Ordens (Compras & Vendas)"
              subtitle="Cálculo automático de preço médio e sincronização com a planilha"
            >
              {state.trades.length === 0 ? (
                <EmptyState title="Nenhuma ordem registrada" />
              ) : (
                <div className="max-h-80 overflow-y-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                        <th className="pb-2 pr-2">Data</th>
                        <th className="pb-2 pr-2">Ativo</th>
                        <th className="pb-2 pr-2">Tipo</th>
                        <th className="pb-2 pr-2 text-right">Qtd × Preço</th>
                        <th className="pb-2 pr-2 text-right">Total</th>
                        <th className="pb-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {state.trades.map((t) => (
                        <tr key={t.id}>
                          <td className="py-2.5 pr-2 font-mono text-xs text-slate-500">
                            {formatDate(t.tradeDate)}
                          </td>
                          <td className="py-2.5 pr-2 font-mono font-semibold text-slate-900">
                            {t.ticker}
                          </td>
                          <td className="py-2.5 pr-2">
                            <Badge tone={t.side === "buy" ? "positive" : "negative"}>
                              {t.side === "buy" ? "Compra" : "Venda"}
                            </Badge>
                          </td>
                          <td className="py-2.5 pr-2 text-right font-mono text-xs text-slate-700 tabular-nums">
                            {t.quantity} × {brl(t.price)}
                          </td>
                          <td className="py-2.5 pr-2 text-right font-mono font-semibold text-slate-900 tabular-nums">
                            {brl(t.quantity * t.price + t.fees)}
                          </td>
                          <td className="py-2.5 text-right">
                            <button
                              onClick={() => removeTrade(t.id)}
                              className="rounded p-1 text-slate-500 hover:text-rose-700"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <Panel
              title="Proventos & Dividendos Recebidos"
              subtitle={`Total acumulado na carteira: ${brl(globalTotals.varDividends)}`}
            >
              {state.dividends.length === 0 ? (
                <EmptyState title="Nenhum provento lançado" />
              ) : (
                <div className="max-h-80 overflow-y-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                        <th className="pb-2 pr-2">Data</th>
                        <th className="pb-2 pr-2">Ativo</th>
                        <th className="pb-2 pr-2">Evento</th>
                        <th className="pb-2 pr-2 text-right">Valor Recebido</th>
                        <th className="pb-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {state.dividends.map((d) => (
                        <tr key={d.id}>
                          <td className="py-2.5 pr-2 font-mono text-xs text-slate-500">
                            {formatDate(d.payDate)}
                          </td>
                          <td className="py-2.5 pr-2 font-mono font-semibold text-slate-900">
                            {d.ticker}
                          </td>
                          <td className="py-2.5 pr-2 text-xs text-slate-700">{d.type}</td>
                          <td className="py-2.5 pr-2 text-right font-mono font-bold text-emerald-700 tabular-nums">
                            + {brl(d.amount)}
                          </td>
                          <td className="py-2.5 text-right">
                            <button
                              onClick={() => removeDividend(d.id)}
                              className="rounded p-1 text-slate-500 hover:text-rose-700"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          </div>
        </div>
      )}

      {/* =====================================================================
          ABA 3: EVOLUÇÃO MENSAL DAS AÇÕES (COTAS, VALOR MÉDIO & PROVENTOS)
         ===================================================================== */}
      {subTab === "evolution" && (() => {
        const nowRef = new Date();
        const curY = nowRef.getFullYear();
        const curM = nowRef.getMonth() + 1;

        return (
          <div className="space-y-6">
            {/* Barra de Filtros e Controles */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: "ALL", label: "Todos os Ativos" },
                    { id: "Ação", label: "Só Ações" },
                    { id: "FII", label: "Só FIIs" },
                    { id: "BDR_ETF", label: "BDRs & ETFs" },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setEvolutionTypeFilter(f.id)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                      evolutionTypeFilter === f.id
                        ? "bg-slate-900 text-white shadow-xs"
                        : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5">
                  <button
                    type="button"
                    onClick={() => setEvolutionLayout("compact")}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      evolutionLayout === "compact"
                        ? "bg-white text-slate-900 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Visão Compacta (Mês a Mês)
                  </button>
                  <button
                    type="button"
                    onClick={() => setEvolutionLayout("spreadsheet")}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      evolutionLayout === "spreadsheet"
                        ? "bg-white text-slate-900 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Visão Planilha (3 Colunas/Mês)
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium text-slate-500">Ano:</span>
                  <select
                    value={evolutionYear}
                    onChange={(e) => setEvolutionYear(Number(e.target.value))}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs font-semibold text-slate-900"
                  >
                    {availableEvolutionYears.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => openQuickTrade("buy")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                >
                  <PlusCircle className="size-3.5" />
                  Lançar Compra / Venda
                </button>
              </div>
            </div>

            {/* 4 KPIs Executivos da Evolução Mensal */}
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard
                label={`Cotas Acumuladas (${evolutionYear})`}
                value={`${formatSharesQty(evolutionKpis.totalSharesEnd)} cotas`}
                tone="default"
                hint={`${evolutionKpis.totalYearDeltaShares >= 0 ? "+" : ""}${formatSharesQty(
                  evolutionKpis.totalYearDeltaShares,
                )} cotas via ordens em ${evolutionYear} (ref. ${evolutionKpis.activeMonthName})`}
              />
              <StatCard
                label="Custo Total Investido (PM)"
                value={brl(evolutionKpis.totalInvestedEnd)}
                tone="gold"
                hint={`${assetEvolutionData.rows.length} ativo(s) monitorado(s) na evolução de ${evolutionYear}`}
              />
              <StatCard
                label={`Proventos Recebidos (${evolutionYear})`}
                value={brl(assetEvolutionData.grandTotalDividendsYear)}
                tone="positive"
                hint={`Média mensal ativa: ${brl(evolutionKpis.avgMonthlyDividends)}/mês`}
              />
              <StatCard
                label={
                  evolutionKpis.topGrowthRow && evolutionKpis.topGrowthRow.yearDeltaShares > 0
                    ? "Maior Crescimento no Ano"
                    : "Destaque da Carteira no Ano"
                }
                value={evolutionKpis.topGrowthRow ? evolutionKpis.topGrowthRow.ticker : "—"}
                tone="sky"
                hint={
                  evolutionKpis.topGrowthRow
                    ? evolutionKpis.topGrowthRow.yearDeltaShares > 0
                      ? `+${formatSharesQty(
                          evolutionKpis.topGrowthRow.yearDeltaShares,
                        )} cotas · PM ${brl(evolutionKpis.topGrowthRow.endYearAveragePrice)}`
                      : `${formatSharesQty(
                          evolutionKpis.topGrowthRow.endYearShares,
                        )} cotas · Prov: ${brl(evolutionKpis.topGrowthRow.totalDividendsYear)}`
                    : "Sem movimentação registrada no ano"
                }
              />
            </div>

            {/* Matriz Mensal: Colunas com Nome do Mês x Linhas de Cada Ação */}
            <Panel
              title={`Evolução Mensal por Ativo (${evolutionYear}) — Cotas, Valor Médio e Proventos`}
              subtitle="Acompanhe mês a mês a evolução da quantidade de cotas (com ganho/compra no mês), preço médio ponderado e proventos efetivamente recebidos."
            >
              {assetEvolutionData.rows.length === 0 ? (
                <EmptyState
                  title={`Nenhuma posição, ordem ou provento registrado em ${evolutionYear} para este filtro`}
                  description="Lance suas compras ou vendas em 'Lançar Compra / Venda', altere o ano acima ou clique em 'Ler da Planilha' para importar sua carteira."
                  action={
                    <button
                      type="button"
                      onClick={() => openQuickTrade("buy")}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800"
                    >
                      <PlusCircle className="size-4" />
                      Lançar Primeira Compra
                    </button>
                  }
                />
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table
                    className={`w-full text-xs ${
                      evolutionLayout === "spreadsheet" ? "min-w-[2650px]" : "min-w-[1980px]"
                    }`}
                  >
                    <thead>
                      {evolutionLayout === "compact" ? (
                        <tr className="border-b border-slate-200 bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                          <th className="sticky left-0 z-20 min-w-[205px] border-r border-slate-200 bg-slate-50 px-3 py-3">
                            Ativo / Ação
                          </th>
                          {MONTHS_FULL.map((monthName, idx) => {
                            const m = idx + 1;
                            const isCurrent = evolutionYear === curY && m === curM;
                            return (
                              <th
                                key={monthName}
                                className={`min-w-[144px] border-l border-slate-200 px-2.5 py-3 text-right ${
                                  isCurrent ? "bg-sky-50 text-sky-900" : ""
                                }`}
                              >
                                {monthName}
                                {isCurrent && (
                                  <span className="ml-1 rounded bg-sky-200/70 px-1 py-0.5 text-[9px] font-bold text-sky-800">
                                    Atual
                                  </span>
                                )}
                              </th>
                            );
                          })}
                          <th className="min-w-[160px] border-l-2 border-slate-300 bg-slate-100/80 px-3 py-3 text-right text-slate-900">
                            Posição &amp; Proventos ({evolutionYear})
                          </th>
                        </tr>
                      ) : (
                        <>
                          <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-700">
                            <th
                              rowSpan={2}
                              className="sticky left-0 z-20 min-w-[205px] border-r border-slate-200 bg-slate-50 px-3 py-2.5 text-left align-middle"
                            >
                              Ativo / Ação
                            </th>
                            {MONTHS_FULL.map((monthName, idx) => {
                              const m = idx + 1;
                              const isCurrent = evolutionYear === curY && m === curM;
                              return (
                                <th
                                  key={monthName}
                                  colSpan={3}
                                  className={`border-l border-slate-200 px-2 py-2 text-center ${
                                    isCurrent ? "bg-sky-50 text-sky-900" : ""
                                  }`}
                                >
                                  {monthName}
                                  {isCurrent && (
                                    <span className="ml-1 rounded bg-sky-200/70 px-1 py-0.5 text-[9px] font-bold text-sky-800">
                                      Atual
                                    </span>
                                  )}
                                </th>
                              );
                            })}
                            <th
                              colSpan={3}
                              className="border-l-2 border-slate-300 bg-slate-100/80 px-2 py-2 text-center text-slate-900"
                            >
                              Resumo ({evolutionYear})
                            </th>
                          </tr>
                          <tr className="border-b border-slate-200 bg-slate-50/80 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            {MONTHS_FULL.map((monthName, idx) => {
                              const m = idx + 1;
                              const isCurrent = evolutionYear === curY && m === curM;
                              const colBg = isCurrent ? "bg-sky-50/60" : "";
                              return (
                                <React.Fragment key={`${monthName}-sub`}>
                                  <th className={`border-l border-slate-200 px-2 py-1.5 text-right ${colBg}`}>
                                    Cotas
                                  </th>
                                  <th className={`px-2 py-1.5 text-right ${colBg}`}>Valor Médio</th>
                                  <th className={`px-2 py-1.5 text-right text-emerald-700 ${colBg}`}>
                                    Provento
                                  </th>
                                </React.Fragment>
                              );
                            })}
                            <th className="border-l-2 border-slate-300 bg-slate-100/80 px-2 py-1.5 text-right">
                              Cotas
                            </th>
                            <th className="bg-slate-100/80 px-2 py-1.5 text-right">Valor Médio</th>
                            <th className="bg-slate-100/80 px-2 py-1.5 text-right text-emerald-700">
                              Prov. Ano
                            </th>
                          </tr>
                        </>
                      )}
                    </thead>

                    <tbody className="divide-y divide-slate-200 bg-white">
                      {assetEvolutionData.rows.map((row) => {
                        const badgeTone =
                          row.type === "FII"
                            ? "sky"
                            : row.type === "ETF" || row.type === "BDR"
                              ? "purple"
                              : "gold";
                        const isChartSelected = evolutionChartTicker === row.ticker;

                        return (
                          <tr
                            key={row.ticker}
                            className={`group transition-colors hover:bg-slate-50/80 ${
                              isChartSelected ? "bg-sky-50/30" : ""
                            }`}
                          >
                            {/* Coluna fixa à esquerda com Ticker, classe e atalhos rápidos */}
                            <td className="sticky left-0 z-10 border-r border-slate-200 bg-white px-3 py-2.5 group-hover:bg-slate-50">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEvolutionChartTicker((prev) =>
                                        prev === row.ticker ? "ALL" : row.ticker,
                                      )
                                    }
                                    title="Clique para destacar este ativo no gráfico abaixo"
                                    className="font-mono text-xs font-bold text-slate-900 hover:text-sky-700 hover:underline"
                                  >
                                    {row.ticker}
                                  </button>
                                  <Badge tone={badgeTone}>{row.type}</Badge>
                                </div>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openQuickTrade(
                                        "buy",
                                        row.ticker,
                                        row.type,
                                        row.currentPrice,
                                        row.segment,
                                      )
                                    }
                                    title={`Lançar compra de ${row.ticker}`}
                                    className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-600 transition hover:border-sky-300 hover:bg-sky-50 hover:text-sky-700"
                                  >
                                    <Plus className="size-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openQuickDividend(row.ticker, row.type)}
                                    title={`Lançar provento de ${row.ticker}`}
                                    className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-600 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700"
                                  >
                                    <HandCoins className="size-3" />
                                  </button>
                                </div>
                              </div>
                              <div className="mt-1 flex items-center justify-between gap-2 text-[10px]">
                                {row.yearDeltaShares > 0 ? (
                                  <span className="font-mono font-semibold text-emerald-700">
                                    +{formatSharesQty(row.yearDeltaShares)} cotas em {evolutionYear}
                                  </span>
                                ) : row.yearDeltaShares < 0 ? (
                                  <span className="font-mono font-semibold text-rose-700">
                                    {formatSharesQty(row.yearDeltaShares)} cotas em {evolutionYear}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">
                                    {formatSharesQty(row.endYearShares)} cotas no período
                                  </span>
                                )}
                              </div>
                            </td>

                            {evolutionLayout === "compact"
                              ? row.months.map((cell) => {
                                  const isCurrent =
                                    evolutionYear === curY && cell.month === curM;
                                  return (
                                    <td
                                      key={cell.ym}
                                      className={`border-l border-slate-100 px-2.5 py-2 align-top ${
                                        isCurrent ? "bg-sky-50/40" : ""
                                      }`}
                                    >
                                      {!cell.hasActivityOrPosition ? (
                                        <span className="block py-2 text-right font-mono text-slate-300">
                                          —
                                        </span>
                                      ) : (
                                        <div className="space-y-0.5 tabular-nums">
                                          <div className="flex items-center justify-between gap-1.5">
                                            <span className="text-[10px] text-slate-400">Cotas</span>
                                            <span className="inline-flex items-center gap-1 whitespace-nowrap font-mono font-bold text-slate-900">
                                              {formatSharesQty(cell.shares)}
                                              {cell.deltaShares > 0 && (
                                                <span className="rounded bg-emerald-50 px-1 py-0.2 text-[9px] font-semibold text-emerald-700">
                                                  +{formatSharesQty(cell.deltaShares)}
                                                </span>
                                              )}
                                              {cell.deltaShares < 0 && (
                                                <span className="rounded bg-rose-50 px-1 py-0.2 text-[9px] font-semibold text-rose-700">
                                                  {formatSharesQty(cell.deltaShares)}
                                                </span>
                                              )}
                                            </span>
                                          </div>
                                          <div className="flex items-center justify-between gap-1.5">
                                            <span className="text-[10px] text-slate-400">V. Médio</span>
                                            <span
                                              className="whitespace-nowrap font-mono text-[11px] text-slate-600"
                                              title={
                                                cell.deltaAveragePrice !== 0
                                                  ? `Variação no PM vs mês anterior: ${
                                                      cell.deltaAveragePrice > 0 ? "+" : ""
                                                    }${brl(cell.deltaAveragePrice)}`
                                                  : undefined
                                              }
                                            >
                                              {cell.shares > 0 ? brl(cell.averagePrice) : "—"}
                                            </span>
                                          </div>
                                          <div className="flex items-center justify-between gap-1.5">
                                            <span className="text-[10px] text-slate-400">Provento</span>
                                            <span
                                              className={`whitespace-nowrap font-mono text-[11px] ${
                                                cell.dividendReceived > 0
                                                  ? "font-semibold text-emerald-700"
                                                  : "text-slate-400"
                                              }`}
                                            >
                                              {cell.dividendReceived > 0
                                                ? `+ ${brl(cell.dividendReceived)}`
                                                : "R$ 0,00"}
                                            </span>
                                          </div>
                                        </div>
                                      )}
                                    </td>
                                  );
                                })
                              : row.months.map((cell) => {
                                  const isCurrent =
                                    evolutionYear === curY && cell.month === curM;
                                  const colBg = isCurrent ? "bg-sky-50/40" : "";
                                  if (!cell.hasActivityOrPosition) {
                                    return (
                                      <React.Fragment key={cell.ym}>
                                        <td
                                          className={`border-l border-slate-100 px-2 py-2.5 text-right font-mono text-slate-300 ${colBg}`}
                                        >
                                          —
                                        </td>
                                        <td
                                          className={`px-2 py-2.5 text-right font-mono text-slate-300 ${colBg}`}
                                        >
                                          —
                                        </td>
                                        <td
                                          className={`px-2 py-2.5 text-right font-mono text-slate-300 ${colBg}`}
                                        >
                                          —
                                        </td>
                                      </React.Fragment>
                                    );
                                  }
                                  return (
                                    <React.Fragment key={cell.ym}>
                                      <td
                                        className={`whitespace-nowrap border-l border-slate-100 px-2 py-2.5 text-right font-mono font-bold text-slate-900 tabular-nums ${colBg}`}
                                      >
                                        {formatSharesQty(cell.shares)}
                                        {cell.deltaShares > 0 && (
                                          <span className="ml-1 rounded bg-emerald-50 px-1 text-[9px] font-semibold text-emerald-700">
                                            +{formatSharesQty(cell.deltaShares)}
                                          </span>
                                        )}
                                        {cell.deltaShares < 0 && (
                                          <span className="ml-1 rounded bg-rose-50 px-1 text-[9px] font-semibold text-rose-700">
                                            {formatSharesQty(cell.deltaShares)}
                                          </span>
                                        )}
                                      </td>
                                      <td
                                        className={`whitespace-nowrap px-2 py-2.5 text-right font-mono text-slate-600 tabular-nums ${colBg}`}
                                      >
                                        {cell.shares > 0 ? brl(cell.averagePrice) : "—"}
                                      </td>
                                      <td
                                        className={`whitespace-nowrap px-2 py-2.5 text-right font-mono tabular-nums ${
                                          cell.dividendReceived > 0
                                            ? "font-semibold text-emerald-700"
                                            : "text-slate-400"
                                        } ${colBg}`}
                                      >
                                        {cell.dividendReceived > 0
                                          ? brl(cell.dividendReceived)
                                          : "R$ 0,00"}
                                      </td>
                                    </React.Fragment>
                                  );
                                })}

                            {/* Resumo à Direita */}
                            {evolutionLayout === "compact" ? (
                              <td className="border-l-2 border-slate-200 bg-slate-50/70 px-3 py-2 align-top tabular-nums">
                                <div className="space-y-0.5">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[10px] text-slate-500">Cotas</span>
                                    <span className="whitespace-nowrap font-mono font-bold text-slate-900">
                                      {formatSharesQty(row.endYearShares)}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[10px] text-slate-500">V. Médio</span>
                                    <span className="whitespace-nowrap font-mono text-[11px] font-medium text-slate-700">
                                      {row.endYearShares > 0
                                        ? brl(row.endYearAveragePrice)
                                        : "—"}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[10px] text-slate-500">Prov. Ano</span>
                                    <span className="whitespace-nowrap font-mono text-[11px] font-bold text-emerald-700">
                                      {brl(row.totalDividendsYear)}
                                    </span>
                                  </div>
                                </div>
                              </td>
                            ) : (
                              <>
                                <td className="whitespace-nowrap border-l-2 border-slate-200 bg-slate-50/70 px-2 py-2.5 text-right font-mono font-bold text-slate-900 tabular-nums">
                                  {formatSharesQty(row.endYearShares)}
                                </td>
                                <td className="whitespace-nowrap bg-slate-50/70 px-2 py-2.5 text-right font-mono font-medium text-slate-700 tabular-nums">
                                  {row.endYearShares > 0 ? brl(row.endYearAveragePrice) : "—"}
                                </td>
                                <td className="whitespace-nowrap bg-slate-50/70 px-2 py-2.5 text-right font-mono font-bold text-emerald-700 tabular-nums">
                                  {brl(row.totalDividendsYear)}
                                </td>
                              </>
                            )}
                          </tr>
                        );
                      })}

                      {/* Linha Consolidada Mensal */}
                      <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold">
                        <td className="sticky left-0 z-10 border-r border-slate-200 bg-slate-100 px-3 py-3 text-slate-900">
                          Total Mensal ({assetEvolutionData.rows.length} ativos)
                        </td>

                        {evolutionLayout === "compact"
                          ? assetEvolutionData.monthlyTotals.map((m) => (
                              <td
                                key={m.ym}
                                className="border-l border-slate-200 px-2.5 py-2.5 align-top tabular-nums"
                              >
                                {m.isFuture ? (
                                  <span className="block py-1 text-right font-mono text-slate-300">
                                    —
                                  </span>
                                ) : (
                                  <div className="space-y-0.5 text-[11px]">
                                    <div className="flex items-center justify-between gap-1.5">
                                      <span className="text-[10px] font-normal text-slate-500">
                                        Cotas
                                      </span>
                                      <span className="whitespace-nowrap font-mono font-bold text-slate-900">
                                        {formatSharesQty(m.totalShares)}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-1.5">
                                      <span className="text-[10px] font-normal text-slate-500">
                                        Custo PM
                                      </span>
                                      <span className="whitespace-nowrap font-mono text-slate-700">
                                        {brl(m.totalInvestedCost)}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-1.5">
                                      <span className="text-[10px] font-normal text-slate-500">
                                        Prov.
                                      </span>
                                      <span className="whitespace-nowrap font-mono font-bold text-emerald-700">
                                        {brl(m.totalDividends)}
                                      </span>
                                    </div>
                                  </div>
                                )}
                              </td>
                            ))
                          : assetEvolutionData.monthlyTotals.map((m) => (
                              <React.Fragment key={m.ym}>
                                <td className="whitespace-nowrap border-l border-slate-200 px-2 py-3 text-right font-mono text-slate-900 tabular-nums">
                                  {m.isFuture ? "—" : formatSharesQty(m.totalShares)}
                                </td>
                                <td className="whitespace-nowrap px-2 py-3 text-right font-mono text-[11px] text-slate-600 tabular-nums">
                                  {m.isFuture ? "—" : brl(m.totalInvestedCost)}
                                </td>
                                <td className="whitespace-nowrap px-2 py-3 text-right font-mono font-bold text-emerald-700 tabular-nums">
                                  {m.isFuture ? "—" : brl(m.totalDividends)}
                                </td>
                              </React.Fragment>
                            ))}

                        {evolutionLayout === "compact" ? (
                          <td className="border-l-2 border-slate-300 bg-slate-100 px-3 py-2.5 align-top tabular-nums">
                            <div className="space-y-0.5 text-[11px]">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-normal text-slate-500">Cotas</span>
                                <span className="whitespace-nowrap font-mono font-bold text-slate-900">
                                  {formatSharesQty(evolutionKpis.totalSharesEnd)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-normal text-slate-500">
                                  Custo PM
                                </span>
                                <span className="whitespace-nowrap font-mono text-slate-800">
                                  {brl(evolutionKpis.totalInvestedEnd)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-normal text-slate-500">
                                  Prov. Ano
                                </span>
                                <span className="whitespace-nowrap font-mono font-bold text-emerald-700">
                                  {brl(assetEvolutionData.grandTotalDividendsYear)}
                                </span>
                              </div>
                            </div>
                          </td>
                        ) : (
                          <>
                            <td className="whitespace-nowrap border-l-2 border-slate-300 bg-slate-100 px-2 py-3 text-right font-mono text-slate-900 tabular-nums">
                              {formatSharesQty(evolutionKpis.totalSharesEnd)}
                            </td>
                            <td className="whitespace-nowrap bg-slate-100 px-2 py-3 text-right font-mono text-slate-800 tabular-nums">
                              {brl(evolutionKpis.totalInvestedEnd)}
                            </td>
                            <td className="whitespace-nowrap bg-slate-100 px-2 py-3 text-right font-mono font-bold text-emerald-700 tabular-nums">
                              {brl(assetEvolutionData.grandTotalDividendsYear)}
                            </td>
                          </>
                        )}
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            {/* Gráfico Interativo de Crescimento Mensal */}
            {assetEvolutionData.rows.length > 0 && (
              <Panel
                title={
                  evolutionChartData.selectedRow
                    ? `Crescimento Mensal: ${evolutionChartData.selectedRow.ticker} (${evolutionYear})`
                    : `Crescimento Mensal Consolidado da Carteira (${evolutionYear})`
                }
                subtitle={
                  evolutionChartData.selectedRow
                    ? `Quantidade de cotas acumuladas e proventos recebidos mês a mês em ${evolutionChartData.selectedRow.ticker}`
                    : "Evolução mensal do capital investido pelo Preço Médio (Cotas × Valor Médio) e proventos recebidos no mês"
                }
                actions={
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500">Analisar ativo:</span>
                    <select
                      value={evolutionChartData.selectedRow ? evolutionChartTicker : "ALL"}
                      onChange={(e) => setEvolutionChartTicker(e.target.value)}
                      className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs font-semibold text-slate-900"
                    >
                      <option value="ALL">Carteira Filtrada (Consolidado)</option>
                      {assetEvolutionData.rows.map((r) => (
                        <option key={r.ticker} value={r.ticker}>
                          {r.ticker} ({formatSharesQty(r.endYearShares)} cotas)
                        </option>
                      ))}
                    </select>
                  </div>
                }
              >
                {evolutionChartData.selectedRow && (
                  <div className="mb-4 grid grid-cols-3 gap-3">
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                      <span className="text-[10px] font-semibold uppercase text-slate-500">
                        Cotas no Ano ({evolutionYear})
                      </span>
                      <p className="mt-0.5 font-mono text-base font-bold text-slate-900 tabular-nums">
                        {formatSharesQty(evolutionChartData.selectedRow.startYearShares)} →{" "}
                        {formatSharesQty(evolutionChartData.selectedRow.endYearShares)} cotas
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                      <span className="text-[10px] font-semibold uppercase text-slate-500">
                        Valor Médio Atual (PM)
                      </span>
                      <p className="mt-0.5 font-mono text-base font-bold text-slate-900 tabular-nums">
                        {brl(evolutionChartData.selectedRow.endYearAveragePrice)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                      <span className="text-[10px] font-semibold uppercase text-slate-500">
                        Proventos em {evolutionYear}
                      </span>
                      <p className="mt-0.5 font-mono text-base font-bold text-emerald-700 tabular-nums">
                        {brl(evolutionChartData.selectedRow.totalDividendsYear)}
                      </p>
                    </div>
                  </div>
                )}

                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={evolutionChartData.points}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="label" stroke="#64748b" fontSize={12} />
                      <YAxis
                        yAxisId="left"
                        stroke="#64748b"
                        fontSize={12}
                        tickFormatter={(v) => compactBrl(Number(v))}
                      />
                      <YAxis
                        yAxisId="right"
                        orientation="right"
                        stroke="#0284c7"
                        fontSize={12}
                        tickFormatter={(v) =>
                          evolutionChartData.selectedRow
                            ? `${formatSharesQty(Number(v))}c`
                            : compactBrl(Number(v))
                        }
                      />
                      <Tooltip
                        labelFormatter={(_, payload) =>
                          payload?.[0]?.payload?.fullLabel || ""
                        }
                        formatter={(value: number, name: string) =>
                          name.includes("Cotas")
                            ? [`${formatSharesQty(Number(value))} cotas`, name]
                            : [brl(Number(value)), name]
                        }
                        contentStyle={{
                          backgroundColor: "#ffffff",
                          borderColor: "#e2e8f0",
                          borderRadius: 12,
                        }}
                      />
                      <Legend />
                      <Bar
                        yAxisId="left"
                        dataKey="Provento"
                        name="Proventos Recebidos (R$)"
                        fill="#059669"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={42}
                      />
                      {evolutionChartData.selectedRow ? (
                        <Line
                          yAxisId="right"
                          type="monotone"
                          dataKey="Cotas"
                          name="Quantidade de Cotas"
                          stroke="#0284C7"
                          strokeWidth={2.5}
                          dot={{ r: 3.5 }}
                        />
                      ) : (
                        <Area
                          yAxisId="right"
                          type="monotone"
                          dataKey="CustoInvestido"
                          name="Capital Investido no PM (R$)"
                          stroke="#0F172A"
                          fill="#0F172A"
                          fillOpacity={0.08}
                          strokeWidth={2}
                        />
                      )}
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </Panel>
            )}
          </div>
        );
      })()}

      {/* =====================================================================
          ABA 6: RENDA FIXA, TESOURO DIRETO & FUNDOS (PADRÃO ANBIMA DU/252)
         ===================================================================== */}
      {subTab === "fixed" && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
            {/* Formulário de Novo / Edição de Título de Renda Fixa / Tesouro */}
            <Panel
              title={
                editingFixedId
                  ? "Editar Título (Renda Fixa / Tesouro)"
                  : "Novo Título (Renda Fixa / Tesouro)"
              }
              subtitle="Cálculo oficial ANBIMA (252 Dias Úteis) e tabela regressiva de IR"
            >
              <form onSubmit={handleCreateFixedIncome} className="space-y-3.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Nome do Título
                  </label>
                  <input
                    type="text"
                    placeholder="Ex.: CDB Banco Pine, Tesouro IPCA+ 2035"
                    value={fixedForm.title}
                    onChange={(e) => setFixedForm({ ...fixedForm, title: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Tipo</label>
                    <select
                      value={fixedForm.type}
                      onChange={(e) => {
                        const t = e.target.value as FixedIncomeType;
                        let rt = fixedForm.rateType;
                        let rv = fixedForm.rateValue;
                        if (t === "Tesouro IPCA+") {
                          rt = "ipcaMais";
                          if (rv === "100") rv = "6.40";
                        } else if (t === "Tesouro Selic") {
                          rt = "posSelic";
                          rv = "100";
                        } else if (t === "Tesouro Prefixado") {
                          rt = "pre";
                          if (rv === "100") rv = "14.50";
                        }
                        setFixedForm({ ...fixedForm, type: t, rateType: rt, rateValue: rv });
                      }}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      <option value="CDB">CDB</option>
                      <option value="Tesouro IPCA+">Tesouro IPCA+</option>
                      <option value="Tesouro Selic">Tesouro Selic</option>
                      <option value="Tesouro Prefixado">Tesouro Prefixado</option>
                      <option value="LCI">LCI (Isento IR)</option>
                      <option value="LCA">LCA (Isento IR)</option>
                      <option value="CRI">CRI (Isento IR)</option>
                      <option value="CRA">CRA (Isento IR)</option>
                      <option value="Debênture">Debênture</option>
                      <option value="Caixinha / Liquidez Diária">Caixinha / Liquidez Diária</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Instituição / Custódia
                    </label>
                    <input
                      type="text"
                      value={fixedForm.institution}
                      onChange={(e) =>
                        setFixedForm({ ...fixedForm, institution: e.target.value })
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Indexador
                    </label>
                    <select
                      value={fixedForm.rateType}
                      onChange={(e) => {
                        const newRt = e.target.value as FixedRateType;
                        let newRv = fixedForm.rateValue;
                        if (newRt === "pre" && (newRv === "100" || newRv === "6.40")) {
                          newRv = "15,15";
                        } else if (newRt === "posCDI" && newRv === "15,15") {
                          newRv = "100";
                        }
                        setFixedForm({
                          ...fixedForm,
                          rateType: newRt,
                          rateValue: newRv,
                        });
                      }}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      <option value="pre">Pré-fixado (% a.a.)</option>
                      <option value="posCDI">% do CDI</option>
                      <option value="posSelic">% da SELIC</option>
                      <option value="ipcaMais">IPCA + Taxa Fixa (%)</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Taxa ({fixedForm.rateType === "posCDI" ? "% CDI" : "% a.a."})
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder={fixedForm.rateType === "pre" ? "Ex: 15,15" : "Ex: 110"}
                      value={fixedForm.rateValue}
                      onChange={(e) => setFixedForm({ ...fixedForm, rateValue: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
                      required
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Valor Aplicado (R$)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="2015,00"
                    value={fixedForm.principal}
                    onChange={(e) => setFixedForm({ ...fixedForm, principal: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Data Aplicação
                    </label>
                    <input
                      type="date"
                      value={fixedForm.applicationDate}
                      onChange={(e) =>
                        setFixedForm({ ...fixedForm, applicationDate: e.target.value })
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Vencimento
                    </label>
                    <input
                      type="date"
                      disabled={fixedForm.noMaturity}
                      value={fixedForm.maturityDate}
                      onChange={(e) =>
                        setFixedForm({ ...fixedForm, maturityDate: e.target.value })
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 disabled:opacity-40"
                    />
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="flex-1 rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
                  >
                    {editingFixedId ? "Salvar Alterações" : "Adicionar Título"}
                  </button>
                  {editingFixedId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingFixedId(null);
                        setFixedForm({
                          title: "",
                          institution: "Corretora / Banco",
                          type: "CDB",
                          rateType: "pre",
                          rateValue: "15,15",
                          principal: "",
                          applicationDate: todayIso(),
                          maturityDate: "2027-06-08",
                          noMaturity: false,
                        });
                      }}
                      className="rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Cancelar
                    </button>
                  )}
                </div>
              </form>
            </Panel>

            {/* Lista de Títulos de Renda Fixa & Tesouro */}
            <Panel
              title="Títulos de Renda Fixa & Tesouro Direto (Padrão ANBIMA 252 Dias Úteis)"
              subtitle={`Indexadores hoje: CDI ${state.settings.cdiAnnual}% · SELIC ${state.settings.selicAnnual}% · IPCA ${state.settings.ipcaAnnual}%`}
            >
              {evaluatedFixed.length === 0 ? (
                <EmptyState title="Nenhum título de Renda Fixa cadastrado" />
              ) : (
                <div className="space-y-4">
                  {evaluatedFixed.map(({ asset, eval: ev }) => (
                    <div
                      key={asset.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/80 p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-semibold text-slate-900">{asset.title}</h3>
                            <Badge tone={ev.exempt ? "positive" : "sky"}>
                              {ev.exempt ? "Isento de IR" : `IR Hoje: ${ev.irRateTodayPct}%`}
                            </Badge>
                            <Badge tone="neutral">
                              {ev.businessDaysNow} dias úteis ({ev.daysNow} corridos)
                            </Badge>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {asset.institution} · {asset.type} · <strong>{ev.rateLabel}</strong>{" "}
                            (equiv. {pct(ev.annualRatePct)} a.a.)
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => {
                              setEditingFixedId(asset.id);
                              setFixedForm({
                                title: asset.title,
                                institution: asset.institution,
                                type: asset.type,
                                rateType: asset.rateType,
                                rateValue: String(asset.rateValue).replace(".", ","),
                                principal: String(asset.principal),
                                applicationDate: asset.applicationDate,
                                maturityDate: asset.maturityDate || todayIso(),
                                noMaturity: asset.noMaturity,
                              });
                            }}
                            title="Editar taxa ou dados do título"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <Pencil className="size-3.5" />
                            Editar
                          </button>
                          <button
                            onClick={() => removeFixedIncome(asset.id)}
                            className="rounded p-1.5 text-slate-500 hover:text-rose-700"
                            title="Excluir título"
                          >
                            <Trash2 className="size-4" />
                          </button>
                        </div>
                      </div>

                      {ev.elapsedPct !== null && (
                        <div className="mt-3">
                          <div className="mb-1 flex justify-between text-[11px] text-slate-500">
                            <span>Aplicado em {formatDate(asset.applicationDate)}</span>
                            <span>Vence em {formatDate(asset.maturityDate)}</span>
                          </div>
                          <ProgressBar pct={ev.elapsedPct} tone="sky" height="h-1.5" />
                        </div>
                      )}

                      {/* Detalhamento Completo Idêntico ao Extrato do Banco/Corretora */}
                      <div className="mt-3.5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                        <div className="rounded-lg border border-slate-200/80 bg-white p-2.5">
                          <span className="block text-[10px] font-semibold uppercase text-slate-500">
                            Valor Aplicado
                          </span>
                          <p className="mt-0.5 font-mono text-sm font-semibold text-slate-800 tabular-nums">
                            {brl(ev.principal)}
                          </p>
                        </div>
                        <div className="rounded-lg border border-slate-200/80 bg-white p-2.5">
                          <span className="block text-[10px] font-semibold uppercase text-slate-500">
                            Total Bruto Hoje
                          </span>
                          <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                            {brl(ev.grossToday)}
                          </p>
                          <span className="font-mono text-[10px] text-emerald-700">
                            subiu +{brl(ev.grossGainToday)}
                          </span>
                        </div>
                        <div className="rounded-lg border border-slate-200/80 bg-white p-2.5">
                          <span className="block text-[10px] font-semibold uppercase text-slate-500">
                            Imposto Resgate ({ev.irRateTodayPct}%)
                          </span>
                          <p className="mt-0.5 font-mono text-sm font-semibold text-rose-700 tabular-nums">
                            - {brl(ev.taxToday)}
                          </p>
                        </div>
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5">
                          <span className="block text-[10px] font-semibold uppercase text-emerald-800">
                            Valor Líquido Hoje
                          </span>
                          <p className="mt-0.5 font-mono text-sm font-bold text-emerald-700 tabular-nums">
                            {brl(ev.netToday)}
                          </p>
                        </div>
                        <div className="rounded-lg border border-slate-200/80 bg-white p-2.5">
                          <span className="block text-[10px] font-semibold uppercase text-slate-500">
                            Ganho Líquido Hoje
                          </span>
                          <p className="mt-0.5 font-mono text-sm font-semibold text-emerald-700 tabular-nums">
                            +{brl(ev.netGainToday)}
                          </p>
                          <span className="font-mono text-[10px] text-slate-500">
                            +{pct(ev.netGainTodayPct, 2)} líq.
                          </span>
                        </div>
                        <div className="rounded-lg border border-slate-200/80 bg-white p-2.5">
                          <span className="block text-[10px] font-semibold uppercase text-slate-500">
                            Líquido Vencimento
                          </span>
                          <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                            {brl(ev.netAtMaturity)}
                          </p>
                          <span className="font-mono text-[10px] text-slate-500">
                            Bruto: {brl(ev.grossAtMaturity)}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          {/* Fundos de Investimento & Previdência */}
          <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
            <Panel
              title={editingFundId ? "Editar / Novo Aporte em Fundo" : "Novo Fundo / Previdência"}
              subtitle="Multimercado, Renda Fixa, PGBL/VGBL, Ações, Cambial — alimenta a aba FUNDOS na planilha"
            >
              <form onSubmit={handleCreateFund} className="space-y-3.5">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Nome do Fundo
                  </label>
                  <input
                    type="text"
                    placeholder="Ex.: Kinea Atlas Multimercado"
                    value={fundForm.name}
                    onChange={(e) => setFundForm({ ...fundForm, name: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Classe</label>
                    <select
                      value={fundForm.type}
                      onChange={(e) =>
                        setFundForm({
                          ...fundForm,
                          type: e.target.value as InvestmentFund["type"],
                        })
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      <option value="Multimercado">Multimercado</option>
                      <option value="Renda Fixa">Renda Fixa</option>
                      <option value="Previdência (PGBL/VGBL)">Previdência (PGBL/VGBL)</option>
                      <option value="Ações">Fundo de Ações</option>
                      <option value="Cambial">Cambial / Ouro</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Instituição
                    </label>
                    <input
                      type="text"
                      value={fundForm.institution}
                      onChange={(e) => setFundForm({ ...fundForm, institution: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Valor Aplicado (R$)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={fundForm.investedAmount}
                      onChange={(e) =>
                        setFundForm({ ...fundForm, investedAmount: e.target.value })
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
                      required
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">
                      Saldo Atual (R$)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={fundForm.currentValue}
                      onChange={(e) => setFundForm({ ...fundForm, currentValue: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
                    />
                  </div>
                </div>
                <div className="flex gap-2">
                  {editingFundId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingFundId(null);
                        setFundForm({
                          name: "",
                          institution: "",
                          type: "Multimercado",
                          investedAmount: "",
                          currentValue: "",
                        });
                      }}
                      className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-medium text-slate-700"
                    >
                      Cancelar
                    </button>
                  )}
                  <button
                    type="submit"
                    className="flex-1 rounded-xl bg-slate-900 text-white py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
                  >
                    {editingFundId ? "Atualizar & Alimentar Planilha" : "Salvar Fundo & Alimentar Planilha"}
                  </button>
                </div>
              </form>
            </Panel>

            <Panel title="Fundos de Investimento & Previdência">
              <div className="grid gap-4 sm:grid-cols-2">
                {state.funds.map((f) => {
                  const gain = f.currentValue - f.investedAmount;
                  const gainPct = f.investedAmount > 0 ? (gain / f.investedAmount) * 100 : 0;
                  return (
                    <div
                      key={f.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/80 p-4"
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <h4 className="font-semibold text-slate-900">{f.name}</h4>
                          <p className="text-xs text-slate-500">
                            {f.type} · {f.institution}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingFundId(f.id);
                              setFundForm({
                                name: f.name,
                                institution: f.institution,
                                type: f.type,
                                investedAmount: String(f.investedAmount),
                                currentValue: String(f.currentValue),
                              });
                            }}
                            title="Editar ou somar novo aporte no fundo"
                            className="text-slate-500 hover:text-slate-900"
                          >
                            <Pencil className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeFund(f.id)}
                            className="text-slate-500 hover:text-rose-700"
                          >
                            <Trash2 className="size-4" />
                          </button>
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-3 gap-2">
                        <div>
                          <span className="text-[10px] uppercase text-slate-500">Investido</span>
                          <p className="font-mono text-xs text-slate-700 tabular-nums">
                            {brl(f.investedAmount)}
                          </p>
                        </div>
                        <div>
                          <span className="text-[10px] uppercase text-slate-500">Atual</span>
                          <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                            {brl(f.currentValue)}
                          </p>
                        </div>
                        <div>
                          <span className="text-[10px] uppercase text-slate-500">Resultado</span>
                          <p
                            className={`font-mono text-xs font-bold tabular-nums ${
                              gain >= 0 ? "text-emerald-700" : "text-rose-700"
                            }`}
                          >
                            {gain >= 0 ? "+" : ""}
                            {pct(gainPct, 1)}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Panel>
          </div>
        </div>
      )}

      {/* =====================================================================
          ABA 3.1: DEMONSTRATIVO ANUAL DE DIVIDENDOS (MÊS A MÊS) & PRÓXIMOS RECEBIMENTOS
         ===================================================================== */}
      {subTab === "dividends_map" && (
        <div className="space-y-6">
          {/* Card Explicativo: Diferença entre Proventos & Dividendos vs. Resultado Real Total */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-800">
                <Info className="size-5" />
              </div>
              <div className="space-y-1.5 text-xs text-slate-600">
                <h3 className="text-sm font-bold text-slate-900">
                  Entenda a Diferença: (a) Proventos &amp; Dividendos vs. (b) Resultado Real Total
                </h3>
                <p>
                  <strong>(a) Proventos &amp; Dividendos ({brl(globalTotals.varDividends)}):</strong>{" "}
                  É exclusivamente o <strong>dinheiro vivo que já caiu na sua conta</strong> (Dividendos, JCP e Rendimentos de FIIs). Ele é sempre positivo e nunca diminui se a bolsa oscilar.
                </p>
                <p>
                  <strong>(b) Resultado Real Total ({brl(globalTotals.totalProfitWithDividends)}):</strong>{" "}
                  É o seu <strong>Lucro Líquido Global</strong> somando as duas pontas:{" "}
                  <span className="font-mono font-semibold text-slate-800">
                    (Patrimônio Atual {brl(globalTotals.totalCurrentNet)} − Custo Aplicado{" "}
                    {brl(globalTotals.totalInvested)} ={" "}
                    {globalTotals.capitalGainNet >= 0 ? "+" : ""}
                    {brl(globalTotals.capitalGainNet)} de variação das cotas) +{" "}
                    {brl(globalTotals.varDividends)} de Proventos Recebidos
                  </span>
                  . Mesmo quando as cotações oscilam levemente abaixo do preço de compra, os seus proventos cobrem a diferença e mantêm sua carteira no lucro positivo!
                </p>
              </div>
            </div>
          </div>

          {/* Gráfico de Evolução Mensal (Realizado vs. Expectativa) + Quadro de Próximos Recebimentos */}
          <div className="grid gap-6 lg:grid-cols-3">
            <Panel
              title={`Evolução Mensal de Proventos (${dividendYear})`}
              subtitle="Comparativo mês a mês entre proventos já recebidos e expectativa projetada pelo valor por cota"
              className="lg:col-span-2"
              actions={
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500">Ano:</span>
                  <select
                    value={dividendYear}
                    onChange={(e) => setDividendYear(Number(e.target.value))}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs font-semibold text-slate-900"
                  >
                    {[dividendYear - 1, dividendYear, dividendYear + 1].map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>
              }
            >
              <div className="mb-4 grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <span className="text-[10px] font-semibold uppercase text-slate-500">
                    Recebido em {dividendYear}
                  </span>
                  <p className="mt-0.5 font-mono text-base font-bold text-emerald-700 tabular-nums">
                    {brl(annualDividendMatrix.grandTotalReceived)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <span className="text-[10px] font-semibold uppercase text-slate-500">
                    Expectativa Anual ({dividendYear})
                  </span>
                  <p className="mt-0.5 font-mono text-base font-bold text-slate-900 tabular-nums">
                    {brl(annualDividendMatrix.grandTotalExpected)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <span className="text-[10px] font-semibold uppercase text-slate-500">
                    Média Mensal Projetada
                  </span>
                  <p className="mt-0.5 font-mono text-base font-bold text-sky-700 tabular-nums">
                    {brl(annualDividendMatrix.grandTotalExpected / 12)}/mês
                  </p>
                </div>
              </div>

              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={annualDividendMatrix.monthlyTotals}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="label" stroke="#64748b" fontSize={12} />
                    <YAxis
                      stroke="#64748b"
                      fontSize={12}
                      tickFormatter={(v) => compactBrl(Number(v))}
                    />
                    <Tooltip
                      formatter={(v: number) => brl(v)}
                      contentStyle={{
                        backgroundColor: "#ffffff",
                        borderColor: "#e2e8f0",
                        borderRadius: 12,
                      }}
                    />
                    <Legend />
                    <Bar
                      dataKey="Recebido"
                      name="Realizado (Recebido)"
                      stackId="a"
                      fill="#059669"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="Expectativa"
                      name="Expectativa (Cotas × Valor/Cota)"
                      stackId="a"
                      fill="#94A3B8"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            {/* Quadro com as Datas dos Próximos Recebimentos e Tickers */}
            <Panel
              title="Agenda dos Próximos Recebimentos"
              subtitle="Datas previstas com base no dia habitual de pagamento de cada ticker e valor estimado"
            >
              {upcomingSchedule.length === 0 ? (
                <EmptyState
                  title="Sem ativos com cotas em carteira"
                  description="Cadastre suas ações/FIIs e proventos para ver a agenda."
                />
              ) : (
                <div className="max-h-[340px] space-y-2.5 overflow-y-auto pr-1">
                  {upcomingSchedule.map((item) => (
                    <div
                      key={item.ticker}
                      className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-3"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-sm font-bold text-slate-900">
                            {item.ticker}
                          </span>
                          <Badge tone={item.magicReached ? "positive" : "neutral"}>
                            <Calendar className="size-3" /> Dia {String(item.usualPayDay).padStart(2, "0")}
                          </Badge>
                          {item.magicReached && (
                            <Badge tone="gold">Nº Mágico</Badge>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500">
                          Próx.: <strong>{formatDate(item.nextExpectedDate)}</strong> ·{" "}
                          {item.quantity} cotas × {brl(item.divPerShare)}/cota
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-mono text-sm font-bold text-emerald-700 tabular-nums">
                          {item.expectedAmount > 0 ? `+ ${brl(item.expectedAmount)}` : "A definir"}
                        </p>
                        {item.lastPayDate && (
                          <p className="text-[10px] text-slate-500">
                            Últ.: {formatDate(item.lastPayDate)}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          {/* Quadro Demonstrativo Anual Mês a Mês (Matriz Ativo x 12 Meses) */}
          <Panel
            title={`Quadro Demonstrativo Anual de Proventos (${dividendYear}) — Mês a Mês`}
            subtitle="Valores em verde escuro são proventos já recebidos; valores em itálico são a expectativa para os próximos meses (Qtd Atual × R$/Cota). Você pode buscar o R$/Cota na internet ou digitar diretamente na coluna R$/Cota."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={reinvestMagicInTable}
                  onClick={() => setReinvestMagicInTable((v) => !v)}
                  className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    reinvestMagicInTable
                      ? "border-emerald-600 bg-emerald-50 text-emerald-700"
                      : "border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  <span
                    className={`relative inline-block h-4 w-7 rounded-full transition ${
                      reinvestMagicInTable ? "bg-emerald-600" : "bg-slate-300"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 size-3 rounded-full bg-white transition-all ${
                        reinvestMagicInTable ? "left-3.5" : "left-0.5"
                      }`}
                    />
                  </span>
                  Reaplicar Nº Mágico: {reinvestMagicInTable ? "Ativado" : "Desativado"}
                  {reinvestMagicInTable &&
                    ` (+${annualDividendMatrix.rowsByTicker.reduce((s, r) => s + r.extraSharesYear, 0)} cotas em ${dividendYear})`}
                </button>
              <button
                onClick={() => fetchDividendsPerShareFromWeb()}
                disabled={isSyncingSheet}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
              >
                <Globe className={`size-3.5 ${isSyncingSheet ? "animate-spin" : ""}`} />
                Buscar Dividendos/Cota na Internet (B3)
              </button>
              </div>
            }
          >
            {annualDividendMatrix.rowsByTicker.length === 0 ? (
              <EmptyState title="Nenhum ativo ou dividendo registrado para montar o quadro anual" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1060px] text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-left uppercase tracking-wider text-slate-500">
                      <th className="pb-3 pr-3">Ticker</th>
                      <th className="pb-3 pr-3 text-right">R$/Cota (Editável)</th>
                      {MONTHS_SHORT.map((m) => (
                        <th key={m} className="pb-3 pr-2 text-right">
                          {m}
                        </th>
                      ))}
                      <th className="pb-3 pr-2 text-right text-emerald-700">Recebido</th>
                      <th className="pb-3 text-right text-slate-900">Total Ano</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {annualDividendMatrix.rowsByTicker.map((row) => (
                      <tr key={row.ticker} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-slate-900">
                              {row.ticker}
                            </span>
                            <span className="text-[10px] text-slate-500">
                              ({row.asset.quantity}c)
                            </span>
                            <button
                              type="button"
                              title="Clique para alternar Mensal / Trimestral"
                              onClick={() => {
                                const raw = state.variableAssets.find((a) => a.id === row.asset.id);
                                if (!raw) return;
                                upsertVariableAsset({
                                  ...raw,
                                  dividendFrequency: row.asset.isMonthlyPayer ? "quarterly" : "monthly",
                                });
                              }}
                              className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${
                                row.asset.isMonthlyPayer
                                  ? "bg-emerald-100 text-emerald-700"
                                  : "bg-slate-100 text-slate-500"
                              }`}
                            >
                              {row.asset.isMonthlyPayer ? "Mensal" : "Trimestral"}
                            </button>
                            {row.extraSharesYear > 0 && (
                              <span className="text-[10px] font-semibold text-emerald-700">
                                +{row.extraSharesYear}c
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              placeholder="0,00"
                              value={row.asset.lastDividendPerShare || ""}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                const rawAsset = state.variableAssets.find(
                                  (a) => a.id === row.asset.id,
                                );
                                if (rawAsset && Number.isFinite(val)) {
                                  upsertVariableAsset({
                                    ...rawAsset,
                                    lastDividendPerShare: val,
                                  });
                                }
                              }}
                              className="w-16 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-right font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                              title="Digite o valor a receber por cota ou clique no globo ao lado para buscar na internet"
                            />
                            <button
                              onClick={() => fetchDividendsPerShareFromWeb(row.ticker)}
                              title={`Buscar dividendo por cota de ${row.ticker} na internet`}
                              className="rounded border border-slate-200 bg-slate-50 p-1 text-slate-500 hover:bg-emerald-50 hover:text-emerald-700"
                            >
                              <Globe className="size-3" />
                            </button>
                          </div>
                        </td>
                        {row.months.map((cell) => (
                          <td
                            key={cell.month}
                            className={`whitespace-nowrap py-2.5 pr-2 text-right font-mono tabular-nums ${
                              cell.received > 0
                                ? "font-bold text-emerald-700"
                                : cell.isProjected
                                  ? "text-slate-500 italic"
                                  : "text-slate-300"
                            }`}
                            title={
                              cell.received > 0
                                ? `Recebido: ${brl(cell.received)}`
                                : cell.isProjected
                                  ? `Expectativa projetada: ${brl(cell.projected)}`
                                  : "Sem registro"
                            }
                          >
                            {cell.effective > 0 ? brl(cell.effective) : "—"}
                          </td>
                        ))}
                        <td className="whitespace-nowrap py-2.5 pr-2 text-right font-mono font-bold text-emerald-700 tabular-nums">
                          {brl(row.totalReceivedYear)}
                        </td>
                        <td className="whitespace-nowrap py-2.5 text-right font-mono font-bold text-slate-900 tabular-nums">
                          {brl(row.totalExpectedYear)}
                        </td>
                      </tr>
                    ))}
                    <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold">
                      <td className="py-3 pr-3 text-slate-900">Total Mensal</td>
                      <td className="py-3 pr-3 text-right text-slate-500">—</td>
                      {annualDividendMatrix.monthlyTotals.map((m) => (
                        <td
                          key={m.month}
                          className="whitespace-nowrap py-3 pr-2 text-right font-mono text-slate-900 tabular-nums"
                        >
                          {m.Total > 0 ? brl(m.Total) : "—"}
                        </td>
                      ))}
                      <td className="whitespace-nowrap py-3 pr-2 text-right font-mono text-emerald-700 tabular-nums">
                        {brl(annualDividendMatrix.grandTotalReceived)}
                      </td>
                      <td className="whitespace-nowrap py-3 text-right font-mono text-slate-900 tabular-nums">
                        {brl(annualDividendMatrix.grandTotalExpected)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* =====================================================================
          ABA 4: NÚMERO MÁGICO (EFEITO BOLA DE NEVE), SIMULADOR & REINVESTIR PROVENTOS
         ===================================================================== */}
      {subTab === "magic" && (
        <div className="space-y-6">
          {/* Painel de Reinvestimento Automático ("Bola de Neve") para Ativos que Alcançaram o Número Mágico */}
          <Panel
            title="Efeito Bola de Neve: Reinvestir Proventos & Projeção de Meses Posteriores"
            subtitle="Simule o crescimento da sua renda mensal reinvestindo os dividendos na própria ação/FII e execute o reinvestimento em 1 clique para os ativos que atingiram o Número Mágico"
            actions={
              <button
                onClick={() => handleReinvestMagicDividends()}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
              >
                <Repeat className="size-4" />
                Reinvestir Proventos (Ativos c/ Nº Mágico: {magicReachedAssets.length})
              </button>
            }
          >
            <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
              <div className="space-y-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Horizonte de Simulação (Meses Posteriores)
                    </label>
                    <select
                      value={snowballHorizonMonths}
                      onChange={(e) => setSnowballHorizonMonths(Number(e.target.value))}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900"
                    >
                      <option value={6}>Próximos 6 meses</option>
                      <option value={12}>Próximos 12 meses (1 ano)</option>
                      <option value={24}>Próximos 24 meses (2 anos)</option>
                      <option value={36}>Próximos 36 meses (3 anos)</option>
                      <option value={60}>Próximos 60 meses (5 anos)</option>
                    </select>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={snowballOnlyMagic}
                      onChange={(e) => setSnowballOnlyMagic(e.target.checked)}
                      className="size-4 rounded border-slate-300"
                    />
                    Reinvestir apenas nos ativos que já atingiram o Número Mágico
                  </label>
                </div>

                {/* Lista rápida de ativos que já alcançaram o Número Mágico */}
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Ativos prontos para Reinvestir ({magicReachedAssets.length})
                  </p>
                  {magicReachedAssets.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-3 text-xs text-slate-500">
                      Assim que um ativo atingir o Número Mágico (ou você informar o valor por cota suficiente), ele aparecerá aqui para reinvestimento em 1 clique.
                    </div>
                  ) : (
                    magicReachedAssets.map((asset) => {
                      const canBuy =
                        asset.currentPrice > 0
                          ? Math.max(
                              1,
                              Math.floor(asset.estimatedMonthlyPassiveIncome / asset.currentPrice),
                            )
                          : 1;
                      return (
                        <div
                          key={asset.id}
                          className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/60 p-3"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-slate-900">
                                {asset.ticker}
                              </span>
                              <Badge tone="positive">+{canBuy} cota/mês grátis</Badge>
                            </div>
                            <p className="mt-0.5 text-[11px] text-slate-600">
                              Gera {brl(asset.estimatedMonthlyPassiveIncome)}/mês · Cota{" "}
                              {brl(asset.currentPrice)}
                            </p>
                          </div>
                          <button
                            onClick={() => handleReinvestMagicDividends(asset)}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                          >
                            <Repeat className="size-3.5" />
                            Reinvestir +{canBuy}
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Gráfico de Crescimento da Renda Passiva com Reinvestimento */}
              <div>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={snowballSimulation.timeline}>
                      <defs>
                        <linearGradient id="gradSnowball" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#059669" stopOpacity={0.35} />
                          <stop offset="100%" stopColor="#059669" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="monthLabel" stroke="#64748b" fontSize={11} />
                      <YAxis
                        stroke="#64748b"
                        fontSize={11}
                        tickFormatter={(v) => brl(Number(v))}
                      />
                      <Tooltip
                        formatter={(v: number) => brl(v)}
                        contentStyle={{
                          backgroundColor: "#ffffff",
                          borderColor: "#e2e8f0",
                          borderRadius: 12,
                        }}
                      />
                      <Legend />
                      <Area
                        type="monotone"
                        dataKey="incomeWithoutReinvest"
                        name="Sem Reinvestir (Estático)"
                        stroke="#64748B"
                        strokeDasharray="4 4"
                        fill="transparent"
                      />
                      <Area
                        type="monotone"
                        dataKey="incomeWithSnowball"
                        name="Reinvestindo Proventos (Bola de Neve)"
                        stroke="#059669"
                        strokeWidth={2.5}
                        fill="url(#gradSnowball)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>

                {snowballSimulation.timeline.length > 0 && (
                  <div className="mt-3 grid grid-cols-3 gap-3">
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
                      <span className="text-[10px] uppercase text-slate-500">
                        Renda Mensal Hoje
                      </span>
                      <p className="font-mono text-sm font-bold text-slate-800 tabular-nums">
                        {brl(snowballSimulation.timeline[0]?.incomeWithoutReinvest)}/mês
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
                      <span className="text-[10px] uppercase text-slate-500">
                        Renda no Mês {snowballHorizonMonths} (Bola de Neve)
                      </span>
                      <p className="font-mono text-sm font-bold text-emerald-700 tabular-nums">
                        {brl(
                          snowballSimulation.timeline[snowballSimulation.timeline.length - 1]
                            ?.incomeWithSnowball,
                        )}
                        /mês
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
                      <span className="text-[10px] uppercase text-slate-500">
                        Novas Cotas Compradas c/ Dividendos
                      </span>
                      <p className="font-mono text-sm font-bold text-sky-700 tabular-nums">
                        +
                        {
                          snowballSimulation.timeline[snowballSimulation.timeline.length - 1]
                            ?.extraSharesAcquired
                        }{" "}
                        cotas grátis
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </Panel>

          <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
            <Panel
              title="Simulador Inteligente: Onde Aportar?"
              subtitle="Algoritmo distribui seu novo aporte priorizando maior desconto P/VP (45%), Dividend Yield (35%) e proximidade do Número Mágico (20%)"
            >
              <div className="space-y-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Valor Disponível para Aporte Hoje (R$)
                  </label>
                  <input
                    type="number"
                    step="100"
                    value={newContributionBudget}
                    onChange={(e) => setNewContributionBudget(Number(e.target.value) || 0)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-base font-bold text-slate-800"
                  />
                </div>

                <div className="space-y-2.5">
                  {allocationPlan.suggestions.map((s) => (
                    <div
                      key={s.ticker}
                      className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/80 p-3"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-slate-900">{s.ticker}</span>
                          <Badge tone="gold">Score {s.score}</Badge>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Comprar <strong className="text-slate-800">{s.sharesToBuy} cotas</strong>
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {brl(s.cost)}
                        </p>
                        <p className="font-mono text-[11px] text-emerald-700 tabular-nums">
                          +{brl(s.addedMonthlyIncome)}/mês
                        </p>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex justify-between border-t border-slate-200 pt-3 text-xs text-slate-500">
                  <span>Troco / Sobra do aporte:</span>
                  <span className="font-mono text-slate-800 tabular-nums">
                    {brl(allocationPlan.remaining)}
                  </span>
                </div>
              </div>
            </Panel>

            <Panel
              title="Ranking de Ativos & Número Mágico (Bola de Neve)"
              subtitle="Edite o valor do Último Dividendo/Cota diretamente na tabela para atualizar instantaneamente o Número Mágico e as projeções futuras"
            >
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-[11px] uppercase tracking-wider text-slate-500">
                      <th className="pb-2.5 pr-3">Ativo</th>
                      <th className="pb-2.5 pr-3">Nota</th>
                      <th className="pb-2.5 pr-3 text-right">R$ / Cota (Div.)</th>
                      <th className="pb-2.5 pr-3 text-right">DY Mês</th>
                      <th className="pb-2.5 pr-3">Progresso Número Mágico</th>
                      <th className="pb-2.5 pr-3 text-right">Custo p/ Atingir</th>
                      <th className="pb-2.5 text-right">Ação Bola de Neve</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {[...enrichedVariable]
                      .sort((a, b) => b.buyScore - a.buyScore)
                      .map((r) => {
                        const isMagic = r.magicNumber > 0 && r.quantity >= r.magicNumber;
                        return (
                          <tr key={r.id} className="hover:bg-slate-50">
                            <td className="py-3 pr-3">
                              <p className="font-mono font-bold text-slate-900">{r.ticker}</p>
                              <p className="text-[11px] text-slate-500">
                                {r.quantity} cotas · {brl(r.currentPrice)}
                              </p>
                            </td>
                            <td className="py-3 pr-3">
                              <Badge
                                tone={
                                  r.buyScore >= 70
                                    ? "positive"
                                    : r.buyScore >= 45
                                      ? "gold"
                                      : "neutral"
                                }
                              >
                                {r.buyScore}/100
                              </Badge>
                            </td>
                            <td className="py-3 pr-3 text-right">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={r.lastDividendPerShare || ""}
                                placeholder="0,00"
                                onChange={(e) => {
                                  const val = Number(e.target.value);
                                  const rawAsset = state.variableAssets.find((a) => a.id === r.id);
                                  if (rawAsset && Number.isFinite(val)) {
                                    upsertVariableAsset({
                                      ...rawAsset,
                                      lastDividendPerShare: val,
                                    });
                                  }
                                }}
                                className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs text-slate-900"
                                title="Informe ou atualize o valor pago por cota para recalcular as projeções"
                              />
                            </td>
                            <td className="py-3 pr-3 text-right font-mono text-slate-800 tabular-nums">
                              {r.monthlyDyPct > 0 ? pct(r.monthlyDyPct, 2) : "—"}
                            </td>
                            <td className="py-3 pr-3">
                              {r.magicNumber > 0 ? (
                                <div className="w-44">
                                  <div className="mb-1 flex justify-between font-mono text-xs">
                                    <span>
                                      {r.quantity}/{r.magicNumber} cotas
                                    </span>
                                    <span className="text-slate-500">
                                      {r.magicMissingShares === 0
                                        ? "Atingido!"
                                        : `faltam ${r.magicMissingShares}`}
                                    </span>
                                  </div>
                                  <ProgressBar
                                    pct={r.magicProgressPct}
                                    tone={r.magicMissingShares === 0 ? "positive" : "gold"}
                                    height="h-1.5"
                                  />
                                </div>
                              ) : (
                                <span className="text-xs text-slate-500">
                                  Informe R$/cota ao lado
                                </span>
                              )}
                            </td>
                            <td className="py-3 pr-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                              {r.magicMissingCost > 0 ? brl(r.magicMissingCost) : "Conquistado"}
                            </td>
                            <td className="py-3 text-right">
                              {isMagic ? (
                                <button
                                  onClick={() => handleReinvestMagicDividends(r)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                                >
                                  <Repeat className="size-3" />
                                  Reinvestir
                                </button>
                              ) : (
                                <span className="text-[11px] text-slate-400">Em acumulação</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </Panel>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL 1: COMPRA / VENDA DE AÇÃO OU FII (COM SYNC GOOGLEFINANCE)
         ===================================================================== */}
      <Modal
        open={tradeModal.open}
        onClose={() => setTradeModal({ ...tradeModal, open: false })}
        title={
          tradeModal.side === "buy"
            ? "Registrar Ordem de Compra (Aquisição)"
            : "Registrar Ordem de Venda"
        }
        subtitle="Recalcula automaticamente o preço médio ponderado e sincroniza com a Planilha Google"
      >
        <form onSubmit={handleConfirmTrade} className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Operação</label>
              <select
                value={tradeModal.side}
                onChange={(e) =>
                  setTradeModal({ ...tradeModal, side: e.target.value as "buy" | "sell" })
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="buy">Compra (+)</option>
                <option value="sell">Venda (-)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Ticker (B3 / BDR)
              </label>
              <input
                type="text"
                placeholder="Ex: PETR4, MXRF11, NVDC34"
                value={tradeModal.ticker}
                onChange={(e) => {
                  const upper = e.target.value.toUpperCase();
                  const detected = inferVariableAssetType(upper);
                  const existing = state.variableAssets.find(
                    (a) => a.ticker.toUpperCase() === upper.trim(),
                  );
                  setTradeModal({
                    ...tradeModal,
                    ticker: upper,
                    assetType: existing ? existing.type : detected,
                    segment: existing
                      ? existing.segment
                      : detected === "BDR"
                        ? "BDR / Internacional"
                        : detected === "FII"
                          ? "FII"
                          : tradeModal.segment,
                  });
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm uppercase text-slate-900"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Classe</label>
              <select
                value={tradeModal.assetType}
                onChange={(e) =>
                  setTradeModal({
                    ...tradeModal,
                    assetType: e.target.value as VariableAssetType,
                  })
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="Ação">Ação</option>
                <option value="FII">FII</option>
                <option value="ETF">ETF</option>
                <option value="BDR">BDR</option>
                <option value="Cripto">Cripto</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Quantidade</label>
              <input
                type="text"
                inputMode="decimal"
                value={tradeModal.quantity}
                onChange={(e) => setTradeModal({ ...tradeModal, quantity: e.target.value })}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Preço Unitário (R$)
              </label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="35,50"
                value={tradeModal.price}
                onChange={(e) => setTradeModal({ ...tradeModal, price: e.target.value })}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Taxas / Corretagem
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={tradeModal.fees}
                onChange={(e) => setTradeModal({ ...tradeModal, fees: e.target.value })}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Segmento</label>
              <input
                type="text"
                value={tradeModal.segment}
                onChange={(e) => setTradeModal({ ...tradeModal, segment: e.target.value })}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">P/VP Atual</label>
              <input
                type="text"
                inputMode="decimal"
                value={tradeModal.pvp}
                onChange={(e) => setTradeModal({ ...tradeModal, pvp: e.target.value })}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Data Ordem</label>
              <input
                type="date"
                value={tradeModal.tradeDate}
                onChange={(e) => setTradeModal({ ...tradeModal, tradeDate: e.target.value })}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setTradeModal({ ...tradeModal, open: false })}
              className="rounded-xl border border-slate-300 px-4 py-2 text-xs text-slate-700"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-xl bg-slate-900 text-white px-5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Confirmar & Sincronizar
            </button>
          </div>
        </form>
      </Modal>

      {/* =====================================================================
          MODAL 2: LANÇAR RENDIMENTO / DIVIDENDO / JCP
         ===================================================================== */}
      <Modal
        open={divModal.open}
        onClose={() => setDivModal({ ...divModal, open: false })}
        title="Registrar Rendimento / Dividendo de Ação ou FII"
        subtitle="Soma na rentabilidade real do ativo e adiciona automaticamente às receitas do mês"
      >
        <form onSubmit={handleConfirmDividend} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Ticker do Ativo
              </label>
              <input
                type="text"
                placeholder="Ex: PETR4, MXRF11"
                value={divModal.ticker}
                onChange={(e) =>
                  setDivModal({ ...divModal, ticker: e.target.value.toUpperCase() })
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm uppercase text-slate-900"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Tipo de Provento
              </label>
              <select
                value={divModal.type}
                onChange={(e) =>
                  setDivModal({
                    ...divModal,
                    type: e.target.value as typeof divModal.type,
                  })
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="Dividendo">Dividendo (Ações)</option>
                <option value="JCP">Juros s/ Capital Próprio (JCP)</option>
                <option value="Rendimento FII">Rendimento Mensal FII</option>
                <option value="Bonificação">Bonificação / Amortização</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Valor Total Recebido (R$)
              </label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="250,00"
                value={divModal.amount}
                onChange={(e) => setDivModal({ ...divModal, amount: e.target.value })}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-emerald-700"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Valor por Cota (opcional)
              </label>
              <input
                type="text"
                inputMode="decimal"
                placeholder="0,95"
                value={divModal.perShare}
                onChange={(e) => setDivModal({ ...divModal, perShare: e.target.value })}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Data do Pagamento
              </label>
              <input
                type="date"
                value={divModal.payDate}
                onChange={(e) => setDivModal({ ...divModal, payDate: e.target.value })}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDivModal({ ...divModal, open: false })}
              className="rounded-xl border border-slate-300 px-4 py-2 text-xs text-slate-700"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-xl bg-emerald-500 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-400"
            >
              Salvar Rendimento
            </button>
          </div>
        </form>
      </Modal>

      {/* =====================================================================
          MODAL 3: ATUALIZAÇÃO MANUAL DE COTAÇÕES & ÍNDICES (FALLBACK)
         ===================================================================== */}
      <Modal
        open={quotesModalOpen}
        onClose={() => setQuotesModalOpen(false)}
        title="Atualização Rápida de Cotações & Indexadores"
        subtitle="Ajuste manualmente o preço do dia ou as taxas CDI, SELIC e IPCA"
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleSaveManualQuotes} className="space-y-4">
          <div className="grid grid-cols-3 gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">
                CDI Anual (%)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={manualRates.cdi}
                onChange={(e) => setManualRates({ ...manualRates, cdi: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">
                SELIC Anual (%)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={manualRates.selic}
                onChange={(e) => setManualRates({ ...manualRates, selic: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">
                IPCA 12m (%)
              </label>
              <input
                type="text"
                inputMode="decimal"
                value={manualRates.ipca}
                onChange={(e) => setManualRates({ ...manualRates, ipca: e.target.value })}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm text-slate-800"
              />
            </div>
          </div>

          <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
            {state.variableAssets.map((a) => (
              <div
                key={a.id}
                className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2"
              >
                <div>
                  <span className="font-mono font-bold text-slate-900">{a.ticker}</span>
                  <span className="ml-2 text-xs text-slate-500">
                    {a.type} · PM {brl(a.averagePrice)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500">Cotação R$:</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={manualPrices[a.id] ?? String(a.currentPrice)}
                    onChange={(e) =>
                      setManualPrices({ ...manualPrices, [a.id]: e.target.value })
                    }
                    className="w-28 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-right font-mono text-sm text-slate-900"
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setQuotesModalOpen(false)}
              className="rounded-xl border border-slate-300 px-4 py-2 text-xs text-slate-700"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-xl bg-slate-900 text-white px-5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Salvar Cotações & Taxas
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
