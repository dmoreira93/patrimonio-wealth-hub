import type {
  AppSettings,
  AssetDividend,
  AssetTrade,
  BudgetLineItem,
  CardPurchase,
  CreditCard,
  DebtContract,
  FixedIncomeAsset,
  FixedIncomeType,
  RentalContract,
  VariableAsset,
  VariableAssetType,
} from "../types/wealth";
import {
  addMonthsIso,
  daysBetween,
  MONTHS_FULL,
  MONTHS_SHORT,
  monthsBetweenIso,
  todayIso,
} from "./format";
import { inferVariableAssetType } from "./google-sheets";

/* ============================================================================
 * 1. PRECISÃO DE CENTAVOS & CARTÕES DE CRÉDITO
 * ============================================================================ */

/**
 * Divide um valor total em `n` parcelas sem perda ou sobra de centavos.
 * A soma de todos os elementos do array retornado é exatamente igual a `total`.
 */
export function splitInstallmentsExact(total: number, n: number): number[] {
  const count = Math.max(1, Math.round(n) || 1);
  const cents = Math.round((Number(total) || 0) * 100);
  const base = Math.floor(cents / count);
  const rem = cents - base * count;
  const arr: number[] = [];
  for (let i = 0; i < count; i++) {
    arr.push((base + (i < rem ? 1 : 0)) / 100);
  }
  return arr;
}

/**
 * Determina o mês de cobrança inicial (YYYY-MM) de uma compra no cartão
 * com base na data da compra e no dia de fechamento do cartão.
 */
export function suggestFirstInvoiceMonth(purchaseDateIso: string, closingDay: number): string {
  const parts = purchaseDateIso.slice(0, 10).split("-").map(Number);
  const y = parts[0] || new Date().getFullYear();
  const m = parts[1] || new Date().getMonth() + 1;
  const d = parts[2] || 1;
  const baseYm = `${y}-${String(m).padStart(2, "0")}`;
  if (d >= closingDay) {
    return addMonthsIso(baseYm, 1);
  }
  return baseYm;
}

export interface CardInvoiceEntry {
  purchaseId: string;
  cardId: string;
  description: string;
  categoryId: string;
  purchaseDate: string;
  month: string; // YYYY-MM
  installmentNumber: number;
  installmentsTotal: number;
  amount: number;
  mode: CardPurchase["mode"];
  isPaid: boolean;
}

/**
 * Expande uma compra de cartão em suas parcelas mensais correspondentes.
 */
export function expandCardPurchaseSchedule(purchase: CardPurchase): CardInvoiceEntry[] {
  const paidSet = new Set(purchase.paidMonths || []);

  if (purchase.mode === "single") {
    return [
      {
        purchaseId: purchase.id,
        cardId: purchase.cardId,
        description: purchase.description,
        categoryId: purchase.categoryId,
        purchaseDate: purchase.purchaseDate,
        month: purchase.firstChargeMonth.slice(0, 7),
        installmentNumber: 1,
        installmentsTotal: 1,
        amount: Number(purchase.totalAmount) || 0,
        mode: "single",
        isPaid: paidSet.has(purchase.firstChargeMonth.slice(0, 7)),
      },
    ];
  }

  if (purchase.mode === "recurring") {
    const monthsCount = Math.max(1, Number(purchase.installmentsTotal) || 12);
    const list: CardInvoiceEntry[] = [];
    for (let i = 0; i < monthsCount; i++) {
      const m = addMonthsIso(purchase.firstChargeMonth, i);
      list.push({
        purchaseId: purchase.id,
        cardId: purchase.cardId,
        description: `${purchase.description} (Assinatura)`,
        categoryId: purchase.categoryId,
        purchaseDate: purchase.purchaseDate,
        month: m,
        installmentNumber: i + 1,
        installmentsTotal: monthsCount,
        amount: Number(purchase.totalAmount) || 0,
        mode: "recurring",
        isPaid: paidSet.has(m),
      });
    }
    return list;
  }

  // Parcelada (installments)
  const n = Math.max(1, Number(purchase.installmentsTotal) || 1);
  const startInst = Math.max(1, Math.min(n, Number(purchase.currentInstallment) || 1));
  const values = splitInstallmentsExact(purchase.totalAmount, n);
  const list: CardInvoiceEntry[] = [];

  for (let instNum = startInst; instNum <= n; instNum++) {
    const offset = instNum - 1;
    const m = addMonthsIso(purchase.firstChargeMonth, offset);
    list.push({
      purchaseId: purchase.id,
      cardId: purchase.cardId,
      description: `${purchase.description} (${instNum}/${n})`,
      categoryId: purchase.categoryId,
      purchaseDate: purchase.purchaseDate,
      month: m,
      installmentNumber: instNum,
      installmentsTotal: n,
      amount: values[instNum - 1] ?? 0,
      mode: "installments",
      isPaid: paidSet.has(m),
    });
  }
  return list;
}

export function getCardUsedLimit(card: CreditCard, purchases: CardPurchase[], refMonth: string): number {
  return purchases
    .filter((p) => p.cardId === card.id)
    .flatMap(expandCardPurchaseSchedule)
    .filter((entry) => entry.month >= refMonth && !entry.isPaid)
    .reduce((sum, entry) => (entry.mode === "recurring" ? sum : sum + entry.amount), 0);
}

/* ============================================================================
 * 2. FINANCIAMENTOS, EMPRÉSTIMOS E AMORTIZAÇÃO (PRICE, SAC, FIXO)
 * ============================================================================ */

/** Prestação constante pelo Sistema Francês de Amortização (Tabela Price). */
export function calculatePmt(principal: number, monthlyRateDecimal: number, months: number): number {
  if (months <= 0) return 0;
  if (monthlyRateDecimal <= 0) return principal / months;
  const factor = Math.pow(1 + monthlyRateDecimal, months);
  return (principal * monthlyRateDecimal * factor) / (factor - 1);
}

export interface DebtScheduleRow {
  n: number;
  month: string; // YYYY-MM
  dueDate: string; // YYYY-MM-DD
  installment: number;
  interest: number;
  principalAmortized: number;
  remainingBalance: number;
  isPaid: boolean;
  isPrepaid: boolean;
  paidDate: string | null;
  paidAmount: number | null;
  discountObtained: number;
}

/**
 * Gera a tabela completa de evolução e amortização de um financiamento/empréstimo
 * suportando Price, SAC ou Parcelas Fixas, integrando baixas e antecipações com desconto.
 */
export function buildDebtSchedule(debt: DebtContract): DebtScheduleRow[] {
  const total = Math.max(1, Number(debt.installmentsTotal) || 1);
  const rate = Math.max(0, (Number(debt.interestRateMonthly) || 0) / 100);
  const principal = Math.max(0, Number(debt.principal) || 0);
  const startYm = debt.startDate.slice(0, 7);
  const dueDay = String(Math.min(28, Math.max(1, Number(debt.dueDay) || 10))).padStart(2, "0");

  const rows: DebtScheduleRow[] = [];
  let balance = principal;

  const pricePmt =
    debt.amortizationSystem === "fixed" && debt.installmentAmount
      ? Number(debt.installmentAmount)
      : calculatePmt(principal, rate, total);

  const sacAmort = total > 0 ? principal / total : 0;

  for (let n = 1; n <= total; n++) {
    const month = addMonthsIso(startYm, n - 1);
    const dueDate = `${month}-${dueDay}`;
    let interest = balance * rate;
    let installment = pricePmt;
    let amort = 0;

    if (debt.amortizationSystem === "sac") {
      amort = Math.min(sacAmort, balance);
      installment = amort + interest;
    } else if (debt.amortizationSystem === "fixed" && debt.installmentAmount) {
      installment = Number(debt.installmentAmount);
      amort = Math.min(Math.max(installment - interest, principal / total), balance);
      interest = Math.max(0, installment - amort);
    } else {
      // Price
      amort = Math.min(Math.max(installment - interest, 0), balance);
    }

    balance = Math.max(0, balance - amort);

    const payment = (debt.payments || {})[n];
    const isPaid = !!payment;

    rows.push({
      n,
      month,
      dueDate,
      installment,
      interest,
      principalAmortized: amort,
      remainingBalance: balance,
      isPaid,
      isPrepaid: !!payment?.isPrepayment,
      paidDate: payment?.settlementDate ?? null,
      paidAmount: payment ? payment.paidAmount : null,
      discountObtained: payment ? payment.discount : 0,
    });
  }

  return rows;
}

export function summarizeDebt(debt: DebtContract) {
  const schedule = buildDebtSchedule(debt);
  const openRows = schedule.filter((r) => !r.isPaid);
  const paidRows = schedule.filter((r) => r.isPaid);

  const outstandingPrincipal = openRows.reduce((s, r) => s + r.principalAmortized, 0);
  const openFaceTotal = openRows.reduce((s, r) => s + r.installment, 0);
  const totalPaid = paidRows.reduce((s, r) => s + (r.paidAmount ?? r.installment), 0);
  const totalDiscount = paidRows.reduce((s, r) => s + (r.discountObtained || 0), 0);
  const nextOpen = openRows[0] ?? null;

  return {
    schedule,
    openCount: openRows.length,
    paidCount: paidRows.length,
    totalCount: schedule.length,
    progressPct: schedule.length > 0 ? (paidRows.length / schedule.length) * 100 : 0,
    outstandingPrincipal,
    openFaceTotal,
    totalPaid,
    totalDiscount,
    nextOpen,
    currentInstallmentValue: nextOpen ? nextOpen.installment : (schedule[0]?.installment ?? 0),
  };
}

/* ============================================================================
 * 3. RENDA VARIÁVEL (AÇÕES, FIIs, BDRs, ETFs) & NÚMERO MÁGICO
 * ============================================================================ */

export interface TickerComputedStats {
  ticker: string;
  quantityFromTrades: number;
  averagePriceFromTrades: number;
  investedCost: number;
  realizedPnl: number;
  totalFees: number;
}

export function computeStatsFromTrades(trades: AssetTrade[]): Map<string, TickerComputedStats> {
  const map = new Map<string, TickerComputedStats>();
  const sorted = [...trades].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));

  for (const t of sorted) {
    const ticker = t.ticker.trim().toUpperCase();
    const cur = map.get(ticker) ?? {
      ticker,
      quantityFromTrades: 0,
      averagePriceFromTrades: 0,
      investedCost: 0,
      realizedPnl: 0,
      totalFees: 0,
    };

    const qty = Number(t.quantity) || 0;
    const price = Number(t.price) || 0;
    const fees = Number(t.fees) || 0;
    cur.totalFees += fees;

    if (t.side === "buy") {
      cur.investedCost += qty * price + fees;
      cur.quantityFromTrades += qty;
      cur.averagePriceFromTrades =
        cur.quantityFromTrades > 0 ? cur.investedCost / cur.quantityFromTrades : 0;
    } else {
      const sold = Math.min(qty, cur.quantityFromTrades);
      const costRemoved = sold * cur.averagePriceFromTrades;
      cur.realizedPnl += sold * price - costRemoved - fees;
      cur.investedCost = Math.max(0, cur.investedCost - costRemoved);
      cur.quantityFromTrades = Math.max(0, cur.quantityFromTrades - sold);
      if (cur.quantityFromTrades === 0) cur.investedCost = 0;
    }

    map.set(ticker, cur);
  }

  return map;
}

const MONTHLY_STOCK_TICKERS = new Set(["ITUB3","ITUB4","BBDC3","BBDC4","BRSR6","JHSF3","BNBR3"]);

export function inferDividendFrequency(
  asset: Pick<VariableAsset, "ticker" | "type" | "dividendFrequency">,
): "monthly" | "quarterly" | "semiannual" | "irregular" {
  if (asset.dividendFrequency) return asset.dividendFrequency;
  const t = asset.ticker.trim().toUpperCase();
  if (asset.type === "FII" || MONTHLY_STOCK_TICKERS.has(t)) return "monthly";
  return "quarterly";
}

export interface EnrichedVariableAsset extends VariableAsset {
  isMonthlyPayer: boolean;
  investedTotal: number;
  marketValue: number;
  capitalGain: number;
  capitalGainPct: number;
  dividendsReceived: number;
  totalReturn: number; // Valorização + Dividendos recebidos
  totalReturnPct: number;
  monthlyDyPct: number;
  yocPct: number;
  magicNumber: number;
  magicMissingShares: number;
  magicMissingCost: number;
  magicProgressPct: number;
  estimatedMonthlyPassiveIncome: number;
  buyScore: number;
}

export function enrichVariableAssets(
  assets: VariableAsset[],
  dividends: AssetDividend[],
): EnrichedVariableAsset[] {
  const divByTicker = new Map<string, number>();
  const latestDivByTicker = new Map<string, AssetDividend>();

  // Sort dividends chronologically so the latest dividend per ticker is known
  const sortedDivs = [...dividends].sort((a, b) => a.payDate.localeCompare(b.payDate));
  for (const d of sortedDivs) {
    const k = d.ticker.trim().toUpperCase();
    divByTicker.set(k, (divByTicker.get(k) ?? 0) + (Number(d.amount) || 0));
    latestDivByTicker.set(k, d);
  }

  const prelim = assets.map((a) => {
    const ticker = a.ticker.trim().toUpperCase();
    const qty = Number(a.quantity) || 0;
    const avg = Number(a.averagePrice) || 0;
    const price = Number(a.currentPrice) || 0;
    const investedTotal = qty * avg;
    const marketValue = qty * price;
    const capitalGain = marketValue - investedTotal;
    const capitalGainPct = investedTotal > 0 ? (capitalGain / investedTotal) * 100 : 0;
    const dividendsReceived = divByTicker.get(ticker) ?? 0;
    const totalReturn = capitalGain + dividendsReceived;
    const totalReturnPct = investedTotal > 0 ? (totalReturn / investedTotal) * 100 : 0;

    // Usa apenas o valor oficial por cota definido no ativo (buscado na internet ou preenchido pelo usuário)
    // ou um valor por cota explícito informado no provento — sem dividir valor recebido pela quantidade atual
    // de cotas (pois podem ter ocorrido compras/vendas de cotas entre a Data-Com e hoje).
    let lastDiv = Number(a.lastDividendPerShare) || 0;
    const latestDiv = latestDivByTicker.get(ticker);
    if (lastDiv <= 0 && latestDiv && latestDiv.perShare && latestDiv.perShare > 0) {
      lastDiv = Number(latestDiv.perShare);
    }

    const monthlyDyPct = price > 0 && lastDiv > 0 ? (lastDiv / price) * 100 : 0;
    const yocPct = avg > 0 && lastDiv > 0 ? (lastDiv / avg) * 100 : 0;

    const magicNumber = price > 0 && lastDiv > 0 ? Math.ceil(price / lastDiv) : 0;
    const magicMissingShares = magicNumber > 0 ? Math.max(0, magicNumber - qty) : 0;
    const magicMissingCost = magicMissingShares * price;
    const magicProgressPct =
      magicNumber > 0 ? Math.min(100, (qty / magicNumber) * 100) : 0;
    const isMonthlyPayer = inferDividendFrequency(a) === "monthly";
    const estimatedMonthlyPassiveIncome = isMonthlyPayer ? qty * lastDiv : 0;

    return {
      ...a,
      lastDividendPerShare: lastDiv,
      investedTotal,
      marketValue,
      capitalGain,
      capitalGainPct,
      dividendsReceived,
      totalReturn,
      totalReturnPct,
      monthlyDyPct,
      yocPct,
      magicNumber,
      magicMissingShares,
      magicMissingCost,
      magicProgressPct,
      estimatedMonthlyPassiveIncome,
      isMonthlyPayer,
      buyScore: 0,
    };
  });

  const maxDy = Math.max(...prelim.map((x) => x.monthlyDyPct), 0.01);
  for (const item of prelim) {
    const discountScore =
      item.pvp && item.pvp > 0 ? Math.max(0, Math.min(1, (1.2 - item.pvp) / 0.4)) : 0.35;
    const dyScore = Math.min(1, item.monthlyDyPct / maxDy);
    const magicScore = item.magicProgressPct / 100;
    item.buyScore = Math.round((discountScore * 0.45 + dyScore * 0.35 + magicScore * 0.2) * 100);
  }

  return prelim;
}

export interface SnowballMonthPoint {
  monthOffset: number;
  monthLabel: string;
  incomeWithoutReinvest: number;
  incomeWithSnowball: number;
  extraSharesAcquired: number;
}

/**
 * Simula a expectativa de recebimento de proventos para os próximos `horizonMonths` meses,
 * comparando o cenário estático vs. o cenário Bola de Neve (reinvestindo automaticamente os
 * proventos na própria ação/FII sempre que o saldo acumulado de dividendos compra >= 1 cota).
 */
export function simulateDividendSnowball(
  enrichedAssets: EnrichedVariableAsset[],
  horizonMonths = 12,
  onlyMagicReached = false,
): {
  timeline: SnowballMonthPoint[];
  perTickerSnowball: {
    ticker: string;
    initialShares: number;
    finalShares: number;
    newSharesFromDividends: number;
    initialMonthlyIncome: number;
    finalMonthlyIncome: number;
    magicReached: boolean;
  }[];
} {
  const active = enrichedAssets.filter(
    (a) => a.isMonthlyPayer && a.quantity > 0 && a.currentPrice > 0 && a.lastDividendPerShare > 0,
  );

  const baseMonthlyIncome = active.reduce(
    (s, a) => s + a.quantity * a.lastDividendPerShare,
    0,
  );

  // Track running shares and leftover dividend cash per ticker
  const stateByTicker = active.map((a) => ({
    ticker: a.ticker,
    price: a.currentPrice,
    divPerShare: a.lastDividendPerShare,
    magicReached: a.magicNumber > 0 && a.quantity >= a.magicNumber,
    initialShares: a.quantity,
    shares: a.quantity,
    cashBucket: 0,
  }));

  const startYm = todayIso().slice(0, 7);
  const timeline: SnowballMonthPoint[] = [];

  for (let m = 1; m <= horizonMonths; m++) {
    const ym = addMonthsIso(startYm, m - 1);
    let monthIncomeSnowball = 0;
    let totalExtraShares = 0;

    for (const st of stateByTicker) {
      const divGenerated = st.shares * st.divPerShare;
      monthIncomeSnowball += divGenerated;

      const canReinvest = onlyMagicReached ? st.magicReached : true;
      if (canReinvest && st.price > 0) {
        st.cashBucket += divGenerated;
        const newShares = Math.floor(st.cashBucket / st.price);
        if (newShares > 0) {
          st.shares += newShares;
          st.cashBucket -= newShares * st.price;
        }
      }
      totalExtraShares += st.shares - st.initialShares;
    }

    const [y, mm] = ym.split("-");
    timeline.push({
      monthOffset: m,
      monthLabel: `${mm}/${y?.slice(2)}`,
      incomeWithoutReinvest: Number(baseMonthlyIncome.toFixed(2)),
      incomeWithSnowball: Number(monthIncomeSnowball.toFixed(2)),
      extraSharesAcquired: totalExtraShares,
    });
  }

  const perTickerSnowball = stateByTicker.map((st) => ({
    ticker: st.ticker,
    initialShares: st.initialShares,
    finalShares: st.shares,
    newSharesFromDividends: st.shares - st.initialShares,
    initialMonthlyIncome: st.initialShares * st.divPerShare,
    finalMonthlyIncome: st.shares * st.divPerShare,
    magicReached: st.magicReached,
  }));

  return { timeline, perTickerSnowball };
}

export interface UpcomingDividendScheduleItem {
  ticker: string;
  assetType: string;
  usualPayDay: number;
  nextExpectedDate: string; // YYYY-MM-DD
  lastPayDate: string | null;
  divPerShare: number;
  quantity: number;
  expectedAmount: number;
  magicReached: boolean;
  sharesReinvestableNow: number;
}

/**
 * Monta o calendário/quadro com as datas dos próximos recebimentos e tickers,
 * inferindo o dia habitual de pagamento a partir do histórico de proventos lançados.
 */
export function buildUpcomingDividendsSchedule(
  enrichedAssets: EnrichedVariableAsset[],
  dividends: AssetDividend[],
): UpcomingDividendScheduleItem[] {
  const today = todayIso();
  const [curY, curM, curD] = today.split("-").map(Number);
  const currentYm = today.slice(0, 7);
  const nextYm = addMonthsIso(currentYm, 1);

  const sortedDivs = [...dividends].sort((a, b) => b.payDate.localeCompare(a.payDate));

  return enrichedAssets
    .filter((a) => a.quantity > 0 && a.isMonthlyPayer)
    .map((asset) => {
      const t = asset.ticker.trim().toUpperCase();
      const history = sortedDivs.filter((d) => d.ticker.trim().toUpperCase() === t);
      const latest = history[0] ?? null;

      let usualDay = 15;
      if (latest && latest.payDate) {
        const parts = latest.payDate.slice(0, 10).split("-").map(Number);
        if (parts[2] && parts[2] >= 1 && parts[2] <= 31) {
          usualDay = parts[2];
        }
      }

      const targetYm = (curD || 1) <= usualDay ? currentYm : nextYm;
      const [ty, tm] = targetYm.split("-").map(Number);
      const maxDayInMonth = new Date(ty || curY || 2026, tm || curM || 1, 0).getDate();
      const clampedDay = String(Math.min(usualDay, maxDayInMonth)).padStart(2, "0");
      const nextExpectedDate = `${targetYm}-${clampedDay}`;

      const expectedAmount = asset.quantity * asset.lastDividendPerShare;
      const magicReached = asset.magicNumber > 0 && asset.quantity >= asset.magicNumber;
      const sharesReinvestableNow =
        asset.currentPrice > 0 && expectedAmount >= asset.currentPrice
          ? Math.floor(expectedAmount / asset.currentPrice)
          : 0;

      return {
        ticker: t,
        assetType: asset.type,
        usualPayDay: usualDay,
        nextExpectedDate,
        lastPayDate: latest?.payDate ?? null,
        divPerShare: asset.lastDividendPerShare,
        quantity: asset.quantity,
        expectedAmount,
        magicReached,
        sharesReinvestableNow,
      };
    })
    .sort((a, b) => a.nextExpectedDate.localeCompare(b.nextExpectedDate));
}

export interface MonthlyAssetEvolutionCell {
  month: number; // 1..12
  ym: string; // YYYY-MM
  isFuture: boolean;
  hasActivityOrPosition: boolean;
  isBaselineStart: boolean;
  shares: number;
  deltaShares: number; // variação líquida de cotas por compras/vendas no mês
  averagePrice: number;
  deltaAveragePrice: number; // variação do PM vs mês anterior (quando ambos tinham cotas > 0)
  investedCost: number; // shares * averagePrice
  dividendReceived: number;
  tradesCountInMonth: number;
}

export interface MonthlyAssetEvolutionRow {
  ticker: string;
  name: string;
  type: VariableAssetType;
  segment: string;
  currentPrice: number;
  months: MonthlyAssetEvolutionCell[]; // 12 meses (Jan..Dez do ano selecionado)
  startYearShares: number;
  endYearShares: number;
  yearDeltaShares: number; // saldo líquido de cotas compradas/vendidas no ano
  endYearAveragePrice: number;
  endYearInvestedCost: number;
  totalDividendsYear: number;
}

export interface MonthlyAssetEvolutionSummary {
  year: number;
  rows: MonthlyAssetEvolutionRow[];
  monthlyTotals: {
    month: number;
    ym: string;
    label: string;
    fullLabel: string;
    isFuture: boolean;
    totalShares: number;
    deltaShares: number;
    totalInvestedCost: number;
    totalDividends: number;
  }[];
  grandTotalDividendsYear: number;
  latestActiveMonthIndex: number; // 0..11, ou -1 se o ano inteiro for futuro
}

/**
 * Reconstrói a evolução mensal (Janeiro a Dezembro) por ativo:
 * - Quantidade de cotas acumulada ao fim de cada mês (+ variação por ordens no mês)
 * - Preço Médio ponderado ao fim de cada mês
 * - Proventos efetivamente recebidos em cada mês
 *
 * Reconcilia ativos já existentes/importados da planilha com todo o histórico de
 * ordens (`trades`) por indução reversa para não zerar posições pré-existentes.
 */
export function buildMonthlyAssetEvolution(
  assets: VariableAsset[],
  trades: AssetTrade[],
  dividends: AssetDividend[],
  year: number,
): MonthlyAssetEvolutionSummary {
  const today = todayIso();
  const currentYm = today.slice(0, 7);
  const yearPrefix = String(year);
  const yearStartYm = `${yearPrefix}-01`;
  const yearEndYm = `${yearPrefix}-12`;

  const assetByTicker = new Map<string, VariableAsset>();
  const tickerOrder: string[] = [];
  const registerTicker = (rawTicker: string) => {
    const t = rawTicker.trim().toUpperCase();
    if (!t) return;
    if (!tickerOrder.includes(t)) tickerOrder.push(t);
  };

  for (const a of assets) {
    const t = a.ticker.trim().toUpperCase();
    if (!t) continue;
    assetByTicker.set(t, a);
    registerTicker(t);
  }
  for (const tr of trades) registerTicker(tr.ticker);
  for (const d of dividends) registerTicker(d.ticker);

  const isValidYm = (ym: string | undefined | null): ym is string =>
    Boolean(ym && /^\d{4}-\d{2}$/.test(ym));

  const rows: MonthlyAssetEvolutionRow[] = [];

  for (const ticker of tickerOrder) {
    const asset = assetByTicker.get(ticker);
    const tickerTrades = trades
      .filter((tr) => tr.ticker.trim().toUpperCase() === ticker && tr.tradeDate?.length >= 7)
      .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));

    const tickerDivs = dividends.filter(
      (d) => d.ticker.trim().toUpperCase() === ticker && d.payDate?.length >= 7,
    );

    // 1. Indução reversa para descobrir posição pré-ordens (baseline)
    let baselineQty = 0;
    let baselineAvgPrice = 0;

    if (asset && (Number(asset.quantity) || 0) > 0) {
      let q = Number(asset.quantity) || 0;
      let avg =
        Number(asset.averagePrice) > 0
          ? Number(asset.averagePrice)
          : Number(asset.currentPrice) || 0;

      for (let i = tickerTrades.length - 1; i >= 0; i--) {
        const tr = tickerTrades[i];
        const tq = Number(tr.quantity) || 0;
        const tp = Number(tr.price) || 0;
        const tf = Number(tr.fees) || 0;
        if (tr.side === "buy") {
          const prevQ = Math.max(0, q - tq);
          const prevCost = q * avg - (tq * tp + tf);
          avg = prevQ > 1e-6 ? (prevCost > 0 ? prevCost / prevQ : avg) : 0;
          q = prevQ;
        } else {
          // Na B3, vendas preservam o preço médio das cotas remanescentes
          q = q + tq;
        }
      }

      baselineQty = q < 1e-6 ? 0 : Math.round(q * 1e6) / 1e6;
      baselineAvgPrice = baselineQty > 0 ? Number(avg.toFixed(4)) : 0;
    } else {
      let run = 0;
      let minRun = 0;
      for (const tr of tickerTrades) {
        const tq = Number(tr.quantity) || 0;
        run += tr.side === "buy" ? tq : -tq;
        if (run < minRun) minRun = run;
      }
      if (minRun < -1e-6) {
        baselineQty = Math.round(-minRun * 1e6) / 1e6;
        baselineAvgPrice =
          (asset?.averagePrice && asset.averagePrice > 0
            ? asset.averagePrice
            : tickerTrades[0]?.price) || 0;
      }
    }

    // 2. Determinar mês de início da posição base (quando existe posição pré-ordens)
    const candidateYms: string[] = [];
    if (tickerTrades.length > 0) candidateYms.push(tickerTrades[0].tradeDate.slice(0, 7));
    for (const d of tickerDivs) candidateYms.push(d.payDate.slice(0, 7));
    if (asset?.createdAt) candidateYms.push(asset.createdAt.slice(0, 7));
    const validCandidates = candidateYms.filter(isValidYm).sort();
    const fallbackYm =
      asset?.lastUpdated && /^\d{4}-\d{2}/.test(asset.lastUpdated)
        ? asset.lastUpdated.slice(0, 7)
        : currentYm;
    const baselineStartYm = validCandidates[0] || fallbackYm;

    // 3. Agrupar ordens e proventos por YYYY-MM
    const tradesByYm = new Map<string, AssetTrade[]>();
    for (const tr of tickerTrades) {
      const ym = tr.tradeDate.slice(0, 7);
      if (!isValidYm(ym)) continue;
      const list = tradesByYm.get(ym) ?? [];
      list.push(tr);
      tradesByYm.set(ym, list);
    }

    const divsByYm = new Map<string, number>();
    for (const d of tickerDivs) {
      const ym = d.payDate.slice(0, 7);
      if (!isValidYm(ym)) continue;
      divsByYm.set(ym, (divsByYm.get(ym) ?? 0) + (Number(d.amount) || 0));
    }

    // 4. Simulação cronológica mês a mês até Dezembro do ano selecionado
    const startCandidates = [
      `${year - 1}-12`,
      yearStartYm,
      ...(baselineQty > 0 ? [baselineStartYm] : []),
      ...(tickerTrades.length > 0 && isValidYm(tickerTrades[0].tradeDate.slice(0, 7))
        ? [tickerTrades[0].tradeDate.slice(0, 7)]
        : []),
    ].sort();
    const rawStartYm = startCandidates[0] || `${year - 1}-12`;
    const totalMonthsRaw = monthsBetweenIso(rawStartYm, yearEndYm);
    const simStartYm =
      totalMonthsRaw > 360 ? addMonthsIso(yearEndYm, -360) : rawStartYm;
    const totalSteps = Math.max(12, monthsBetweenIso(simStartYm, yearEndYm) + 1);

    let runningQty = 0;
    let runningCost = 0;
    let runningAvg = 0;
    let baselineApplied = false;
    let prevQty = 0;
    let prevAvg = 0;
    let startYearShares = 0;

    const months: MonthlyAssetEvolutionCell[] = [];

    for (let step = 0; step < totalSteps; step++) {
      const ym = addMonthsIso(simStartYm, step);
      if (ym > yearEndYm) break;

      if (ym === yearStartYm) {
        startYearShares = Math.round(runningQty * 1e6) / 1e6;
      }

      let baselineAppliedThisMonth = false;
      if (baselineQty > 0 && !baselineApplied && ym >= baselineStartYm) {
        runningCost += baselineQty * baselineAvgPrice;
        runningQty += baselineQty;
        runningAvg = runningQty > 0 ? runningCost / runningQty : 0;
        baselineApplied = true;
        baselineAppliedThisMonth = true;
      }

      const tradesInMonth = tradesByYm.get(ym) ?? [];
      let netTradeDelta = 0;
      for (const tr of tradesInMonth) {
        const tq = Number(tr.quantity) || 0;
        const tp = Number(tr.price) || 0;
        const tf = Number(tr.fees) || 0;
        if (tr.side === "buy") {
          runningCost += tq * tp + tf;
          runningQty += tq;
          runningAvg = runningQty > 0 ? runningCost / runningQty : 0;
          netTradeDelta += tq;
        } else {
          const sold = Math.min(tq, runningQty);
          runningCost = Math.max(0, runningCost - sold * runningAvg);
          runningQty = Math.max(0, runningQty - sold);
          if (runningQty <= 1e-6) {
            runningQty = 0;
            runningCost = 0;
            runningAvg = 0;
          }
          netTradeDelta -= sold;
        }
      }

      const dividendReceived = Number((divsByYm.get(ym) ?? 0).toFixed(2));

      if (ym >= yearStartYm && ym <= yearEndYm) {
        const m = Number(ym.slice(5, 7));
        const isFuture =
          ym > currentYm && tradesInMonth.length === 0 && dividendReceived === 0;

        if (isFuture) {
          months.push({
            month: m,
            ym,
            isFuture: true,
            hasActivityOrPosition: false,
            isBaselineStart: false,
            shares: 0,
            deltaShares: 0,
            averagePrice: 0,
            deltaAveragePrice: 0,
            investedCost: 0,
            dividendReceived: 0,
            tradesCountInMonth: 0,
          });
        } else {
          const shares = runningQty < 1e-6 ? 0 : Math.round(runningQty * 1e6) / 1e6;
          const averagePrice = shares > 0 ? Number(runningAvg.toFixed(2)) : 0;
          const investedCost = shares > 0 ? Number((shares * runningAvg).toFixed(2)) : 0;
          const deltaShares =
            Math.abs(netTradeDelta) < 1e-6 ? 0 : Math.round(netTradeDelta * 1e6) / 1e6;
          const deltaAveragePrice =
            prevQty > 1e-6 && shares > 0 && !baselineAppliedThisMonth
              ? Number((runningAvg - prevAvg).toFixed(2))
              : 0;
          const hasActivityOrPosition =
            shares > 0 || dividendReceived > 0 || tradesInMonth.length > 0;

          months.push({
            month: m,
            ym,
            isFuture: false,
            hasActivityOrPosition,
            isBaselineStart: baselineAppliedThisMonth,
            shares,
            deltaShares,
            averagePrice,
            deltaAveragePrice,
            investedCost,
            dividendReceived,
            tradesCountInMonth: tradesInMonth.length,
          });
        }
      }

      prevQty = runningQty;
      prevAvg = runningAvg;
    }

    if (months.length === 12 && months.some((c) => c.hasActivityOrPosition)) {
      let lastNonFutureCell: MonthlyAssetEvolutionCell | null = null;
      for (let idx = months.length - 1; idx >= 0; idx--) {
        if (!months[idx].isFuture) {
          lastNonFutureCell = months[idx];
          break;
        }
      }
      const refCell = lastNonFutureCell ?? months[11];
      const yearDeltaShares =
        Math.round(months.reduce((s, c) => s + c.deltaShares, 0) * 1e6) / 1e6;
      const totalDividendsYear = Number(
        months.reduce((s, c) => s + c.dividendReceived, 0).toFixed(2),
      );
      const inferredType: VariableAssetType =
        asset?.type ?? tickerTrades[0]?.assetType ?? inferVariableAssetType(ticker, asset?.segment);

      rows.push({
        ticker,
        name: asset?.name || ticker,
        type: inferredType,
        segment: asset?.segment || "Geral B3",
        currentPrice:
          asset?.currentPrice ?? tickerTrades[tickerTrades.length - 1]?.price ?? 0,
        months,
        startYearShares,
        endYearShares: refCell.shares,
        yearDeltaShares,
        endYearAveragePrice: refCell.averagePrice,
        endYearInvestedCost: refCell.investedCost,
        totalDividendsYear,
      });
    }
  }

  const monthlyTotals = Array.from({ length: 12 }, (_, idx) => {
    const m = idx + 1;
    const ym = `${yearPrefix}-${String(m).padStart(2, "0")}`;
    const isFuture =
      rows.length > 0 ? rows.every((r) => r.months[idx].isFuture) : ym > currentYm;
    const totalShares =
      Math.round(rows.reduce((s, r) => s + r.months[idx].shares, 0) * 1e6) / 1e6;
    const deltaShares =
      Math.round(rows.reduce((s, r) => s + r.months[idx].deltaShares, 0) * 1e6) / 1e6;
    const totalInvestedCost = Number(
      rows.reduce((s, r) => s + r.months[idx].investedCost, 0).toFixed(2),
    );
    const totalDividends = Number(
      rows.reduce((s, r) => s + r.months[idx].dividendReceived, 0).toFixed(2),
    );

    return {
      month: m,
      ym,
      label: MONTHS_SHORT[idx] || String(m),
      fullLabel: MONTHS_FULL[idx] || String(m),
      isFuture,
      totalShares,
      deltaShares,
      totalInvestedCost,
      totalDividends,
    };
  });

  let latestActiveMonthIndex = -1;
  for (let idx = monthlyTotals.length - 1; idx >= 0; idx--) {
    if (!monthlyTotals[idx].isFuture) {
      latestActiveMonthIndex = idx;
      break;
    }
  }

  const grandTotalDividendsYear = Number(
    rows.reduce((s, r) => s + r.totalDividendsYear, 0).toFixed(2),
  );

  return {
    year,
    rows,
    monthlyTotals,
    grandTotalDividendsYear,
    latestActiveMonthIndex,
  };
}


/* ============================================================================
 * 4. RENDA FIXA & TESOURO DIRETO (CURVA + TABELA REGRESSIVA DE IR)
 * ============================================================================ */

export const TAX_EXEMPT_FIXED_TYPES: FixedIncomeType[] = ["LCI", "LCA", "CRI", "CRA"];

export function isFixedTypeTaxExempt(type: FixedIncomeType): boolean {
  return TAX_EXEMPT_FIXED_TYPES.includes(type);
}

/** Alíquota regressiva de Imposto de Renda da Renda Fixa Brasileira */
export function fixedIncomeIrRate(daysElapsed: number): number {
  if (daysElapsed <= 180) return 0.225;
  if (daysElapsed <= 360) return 0.2;
  if (daysElapsed <= 720) return 0.175;
  return 0.15;
}

/** Taxa efetiva anual (decimal) de um título de Renda Fixa com base nos indexadores atuais */
export function fixedEffectiveAnnualRate(asset: FixedIncomeAsset, settings: AppSettings): number {
  const rv = Number(asset.rateValue) || 0;
  if (asset.rateType === "pre") return rv / 100;
  if (asset.rateType === "posCDI") return ((Number(settings.cdiAnnual) || 0) / 100) * (rv / 100);
  if (asset.rateType === "posSelic") return ((Number(settings.selicAnnual) || 0) / 100) * (rv / 100);
  if (asset.rateType === "ipcaMais") {
    const ipca = (Number(settings.ipcaAnnual) || 0) / 100;
    const spread = rv / 100;
    return (1 + ipca) * (1 + spread) - 1;
  }
  return 0;
}

export function formatFixedRateLabel(asset: FixedIncomeAsset): string {
  if (asset.rateType === "posCDI") return `${asset.rateValue}% do CDI`;
  if (asset.rateType === "posSelic") return `${asset.rateValue}% da SELIC`;
  if (asset.rateType === "ipcaMais") return `IPCA + ${asset.rateValue}% a.a.`;
  return `${asset.rateValue}% a.a. Pré`;
}

const ANBIMA_FIXED_MMDD = new Set([
  "01-01", // Confraternização Universal
  "04-21", // Tiradentes
  "05-01", // Dia do Trabalho
  "09-07", // Independência do Brasil
  "10-12", // Nossa Senhora Aparecida
  "11-02", // Finados
  "11-15", // Proclamação da República
  "11-20", // Dia Nacional de Zumbi e da Consciência Negra
  "12-25", // Natal
]);

const ANBIMA_MOVABLE_HOLIDAYS = new Set([
  // 2024
  "2024-02-12", "2024-02-13", "2024-03-29", "2024-05-30",
  // 2025
  "2025-03-03", "2025-03-04", "2025-04-18", "2025-06-19",
  // 2026
  "2026-02-16", "2026-02-17", "2026-04-03", "2026-06-04",
  // 2027
  "2027-02-08", "2027-02-09", "2027-03-26", "2027-05-27",
  // 2028
  "2028-02-28", "2028-02-29", "2028-04-14", "2028-06-15",
  // 2029
  "2029-02-12", "2029-02-13", "2029-03-30", "2029-05-31",
  // 2030
  "2030-03-04", "2030-03-05", "2030-04-19", "2030-06-20",
]);

/**
 * Conta os Dias Úteis Bancários (Padrão ANBIMA / B3 — Base 252 DU) entre duas datas ISO.
 */
export function businessDaysAnbima(
  startIso: string | null | undefined,
  endIso: string | null | undefined,
): number {
  if (!startIso || !endIso) return 0;
  const [sy, sm, sd] = startIso.slice(0, 10).split("-").map(Number);
  const [ey, em, ed] = endIso.slice(0, 10).split("-").map(Number);
  if (!sy || !ey) return 0;

  const cur = new Date(sy, (sm || 1) - 1, sd || 1);
  const end = new Date(ey, (em || 1) - 1, ed || 1);
  if (cur >= end) return 0;

  let du = 0;
  while (cur < end) {
    const dow = cur.getDay();
    if (dow !== 0 && dow !== 6) {
      const y = cur.getFullYear();
      const m = String(cur.getMonth() + 1).padStart(2, "0");
      const d = String(cur.getDate()).padStart(2, "0");
      const mmdd = `${m}-${d}`;
      const ymd = `${y}-${mmdd}`;
      if (!ANBIMA_FIXED_MMDD.has(mmdd) && !ANBIMA_MOVABLE_HOLIDAYS.has(ymd)) {
        du++;
      }
    }
    cur.setDate(cur.getDate() + 1);
  }
  return du;
}

export function evaluateFixedIncomeAsset(
  asset: FixedIncomeAsset,
  settings: AppSettings,
  asOfIso: string = todayIso(),
) {
  const principal = Number(asset.principal) || 0;
  const annualRate = fixedEffectiveAnnualRate(asset, settings);

  // Dias corridos para a tabela regressiva de IR (Receita Federal usa dias corridos: 180, 360, 720)
  const daysNow = daysBetween(asset.applicationDate, asOfIso);
  // Dias úteis ANBIMA/B3 (convenção oficial DU/252 de CDBs, LCIs, LCAs e Tesouro no Brasil)
  const businessDaysNow = businessDaysAnbima(asset.applicationDate, asOfIso);
  const yearsNow = businessDaysNow > 0 ? businessDaysNow / 252 : daysNow / 365;

  const grossToday = principal * Math.pow(1 + annualRate, Math.max(0, yearsNow));
  const grossGainToday = Math.max(0, grossToday - principal);
  const exempt = asset.taxExempt || isFixedTypeTaxExempt(asset.type);
  const irRateToday = exempt ? 0 : fixedIncomeIrRate(daysNow);
  const taxToday = grossGainToday * irRateToday;
  const netToday = grossToday - taxToday;

  // Projeção no vencimento (ou +12 meses se liquidez diária sem vencimento)
  const targetIso =
    !asset.noMaturity && asset.maturityDate
      ? asset.maturityDate
      : `${addMonthsIso(asOfIso.slice(0, 7), 12)}-01`;
  const daysMaturity = Math.max(daysNow, daysBetween(asset.applicationDate, targetIso));
  const businessDaysMaturity = Math.max(
    businessDaysNow,
    businessDaysAnbima(asset.applicationDate, targetIso),
  );
  const yearsMaturity =
    businessDaysMaturity > 0 ? businessDaysMaturity / 252 : daysMaturity / 365;
  const grossAtMaturity = principal * Math.pow(1 + annualRate, Math.max(0, yearsMaturity));
  const gainAtMaturity = Math.max(0, grossAtMaturity - principal);
  const irRateMaturity = exempt ? 0 : fixedIncomeIrRate(daysMaturity);
  const taxAtMaturity = gainAtMaturity * irRateMaturity;
  const netAtMaturity = grossAtMaturity - taxAtMaturity;

  const totalDaysContract =
    !asset.noMaturity && asset.maturityDate
      ? Math.max(1, daysBetween(asset.applicationDate, asset.maturityDate))
      : null;
  const elapsedPct = totalDaysContract ? Math.min(100, (daysNow / totalDaysContract) * 100) : null;
  const couponsTotal = (asset.coupons || []).reduce((s, c) => s + (Number(c.amount) || 0), 0);

  return {
    principal,
    annualRatePct: annualRate * 100,
    rateLabel: formatFixedRateLabel(asset),
    daysNow,
    businessDaysNow,
    exempt,
    irRateTodayPct: irRateToday * 100,
    grossToday,
    grossGainToday,
    taxToday,
    netToday,
    netGainToday: netToday - principal,
    netGainTodayPct: principal > 0 ? ((netToday - principal) / principal) * 100 : 0,
    targetIso,
    grossAtMaturity,
    taxAtMaturity,
    netAtMaturity,
    netGainAtMaturity: netAtMaturity - principal,
    elapsedPct,
    couponsTotal,
  };
}

/* ============================================================================
 * 5. ALUGUÉIS (CAUÇÃO CORRIGIDA, FCI E REAJUSTE IGP-M/IPCA)
 * ============================================================================ */

export const SAVINGS_MONTHLY_RATE = 0.0055; // ~0.55% a.m. poupança

export function calculateCorrectedDeposit(
  amount: number,
  fromIso: string | undefined,
  toIso: string = todayIso(),
): number {
  if (!fromIso || !Number.isFinite(amount) || amount <= 0) return amount || 0;
  const months = Math.max(0, monthsBetweenIso(fromIso, toIso));
  return amount * Math.pow(1 + SAVINGS_MONTHLY_RATE, months);
}

export function calculateRentalFciMonthly(rental: RentalContract): number {
  return (Number(rental.monthlyAmount) || 0) * ((Number(rental.fciPercent) || 0) / 100);
}

/* ============================================================================
 * 6. ORÇAMENTO ANUAL COM REAJUSTE E DEDUÇÕES DE FOLHA (BRUTO -> LÍQUIDO)
 * ============================================================================ */

export function applyIndexAdjustment(
  baseValue: number,
  adjustType: "none" | "ipca" | "igpm" | "customPct",
  monthIndex1to12: number,
  adjustMonth1to12: number | undefined,
  customPct: number | undefined,
  settings: AppSettings,
): number {
  const val = Number(baseValue) || 0;
  if (!adjustType || adjustType === "none") return val;
  const triggerMonth = adjustMonth1to12 || 1;
  if (monthIndex1to12 < triggerMonth) return val;

  let pctAnnual = 0;
  if (adjustType === "ipca") pctAnnual = Number(settings.ipcaAnnual) || 0;
  else if (adjustType === "igpm") pctAnnual = Number(settings.igpmAnnual) || 0;
  else if (adjustType === "customPct") pctAnnual = Number(customPct) || 0;

  return val * (1 + pctAnnual / 100);
}

export function computeBudgetLineMonthValue(
  item: BudgetLineItem,
  month1to12: number,
  settings: AppSettings,
): { gross: number; deductions: number; net: number } {
  const gross =
    item.mode === "custom"
      ? Number((item.monthlyValues || {})[month1to12]) || 0
      : applyIndexAdjustment(
          item.baseValue,
          item.adjustType,
          month1to12,
          item.adjustMonth,
          item.customPct,
          settings,
        );

  const deductions = (item.deductions || []).reduce(
    (sum, d) =>
      sum +
      applyIndexAdjustment(
        d.amount,
        d.adjustType,
        month1to12,
        item.adjustMonth,
        d.customPct,
        settings,
      ),
    0,
  );

  return {
    gross,
    deductions,
    net: Math.max(0, gross - deductions),
  };
}

/* ============================================================================
 * 7. PERSPECTIVA PATRIMONIAL (PROJEÇÃO COMPOSTA MULTI-ANOS)
 * ============================================================================ */

export interface WealthPerspectivePoint {
  monthOffset: number;
  yearLabel: string;
  totalInvestedCapital: number;
  conservativePatrimony: number;
  basePatrimony: number;
  optimisticPatrimony: number;
  estimatedMonthlyPassiveIncome: number;
}

export function buildWealthPerspective(
  initialPortfolio: number,
  monthlyContribution: number,
  annualBaseRatePct: number,
  yearsHorizon: number,
): WealthPerspectivePoint[] {
  const months = Math.max(12, yearsHorizon * 12);
  const rBase = Math.pow(1 + annualBaseRatePct / 100, 1 / 12) - 1;
  const rCons = Math.pow(1 + Math.max(2, annualBaseRatePct - 2.5) / 100, 1 / 12) - 1;
  const rOpt = Math.pow(1 + (annualBaseRatePct + 3.0) / 100, 1 / 12) - 1;

  let cap = initialPortfolio;
  let cons = initialPortfolio;
  let base = initialPortfolio;
  let opt = initialPortfolio;

  const points: WealthPerspectivePoint[] = [
    {
      monthOffset: 0,
      yearLabel: "Hoje",
      totalInvestedCapital: cap,
      conservativePatrimony: cons,
      basePatrimony: base,
      optimisticPatrimony: opt,
      estimatedMonthlyPassiveIncome: base * rBase,
    },
  ];

  for (let m = 1; m <= months; m++) {
    cap += monthlyContribution;
    cons = cons * (1 + rCons) + monthlyContribution;
    base = base * (1 + rBase) + monthlyContribution;
    opt = opt * (1 + rOpt) + monthlyContribution;

    if (m % 6 === 0 || m === months) {
      const yrs = m / 12;
      points.push({
        monthOffset: m,
        yearLabel: Number.isInteger(yrs) ? `${yrs}a` : `${m}m`,
        totalInvestedCapital: Math.round(cap),
        conservativePatrimony: Math.round(cons),
        basePatrimony: Math.round(base),
        optimisticPatrimony: Math.round(opt),
        estimatedMonthlyPassiveIncome: Math.round(base * rBase),
      });
    }
  }

  return points;
}
