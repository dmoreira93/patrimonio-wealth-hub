/**
 * Motor de Busca de Proventos Oficiais por Cota na Internet (B3 / Yahoo Finance API)
 * + Base Curada de Fallback dos principais FIIs, Ações e ETFs da B3.
 *
 * Nunca divide simplesmente o valor recebido pela quantidade atual de cotas se não for
 * desejado, pois o investidor pode ter comprado/vendido cotas entre a Data-Com e hoje.
 */

import { Capacitor, CapacitorHttp } from "@capacitor/core";

export interface OfficialDividendLookupResult {
  ticker: string;
  lastDividendPerShare: number;
  monthlyAveragePerShare: number;
  lastExDateIso: string | null;
  marketPrice: number | null;
  source: "internet-b3" | "b3-reference";
}

// Base de referência de proventos por cota (R$/cota) dos ativos mais negociados na B3
// usada como fallback instantâneo caso o usuário esteja sem internet ou o proxy bloqueie.
const B3_REFERENCE_DIVIDENDS_PER_SHARE: Record<string, number> = {
  // FIIs de Papel e Tijolo
  MXRF11: 0.095,
  HGLG11: 1.1,
  XPML11: 0.92,
  KNCR11: 1.05,
  KNIP11: 0.95,
  KNRI11: 1.0,
  HGBS11: 1.6,
  HGRU11: 0.85,
  VISC11: 0.85,
  BTLG11: 0.78,
  XPLG11: 0.78,
  IRDM11: 0.75,
  CPTS11: 0.075,
  VGHF11: 0.09,
  VGIR11: 0.11,
  BCFF11: 0.07,
  HFOF11: 0.56,
  RBRR11: 0.85,
  RBRF11: 0.06,
  BRCO11: 0.87,
  PVBI11: 0.65,
  HGRE11: 0.78,
  JSRE11: 0.48,
  TGAR11: 1.15,
  DEVA11: 0.45,
  HCTR11: 0.35,
  RZTR11: 1.0,
  RZAK11: 0.95,
  KNHY11: 1.05,
  KISU11: 0.075,
  GARE11: 0.087,
  GALG11: 0.084,
  VIUR11: 0.072,
  SNFF11: 0.72,
  SNCI11: 0.9,
  VRTA11: 0.85,
  MCCI11: 0.8,
  LVBI11: 0.75,
  HSML11: 0.74,
  MALL11: 0.82,
  TRXF11: 0.93,
  ALZR11: 0.82,
  // Ações Pagadoras de Dividendos / JCP na B3
  PETR4: 0.92,
  PETR3: 0.92,
  VALE3: 1.55,
  BBAS3: 0.31,
  ITUB4: 0.28,
  ITUB3: 0.25,
  ITSA4: 0.09,
  BBDC4: 0.14,
  BBDC3: 0.12,
  SANB11: 0.32,
  BBSE3: 1.35,
  CXSE3: 0.45,
  TAEE11: 0.68,
  TRPL4: 0.55,
  ISAE4: 0.55,
  EGIE3: 0.85,
  CPLE6: 0.22,
  CMIG4: 0.25,
  ELET3: 0.4,
  ELET6: 0.45,
  WEGE3: 0.24,
  KLBN11: 0.32,
  SUZB3: 0.45,
  CSMG3: 0.48,
  SBSP3: 0.52,
  SAPR11: 0.42,
  VIVT3: 0.55,
  TIMS3: 0.22,
  GGBR4: 0.28,
  GOAU4: 0.18,
  CSNA3: 0.25,
  CMIN3: 0.16,
  LEVE3: 0.65,
  AGRO3: 0.45,
  RECV3: 0.3,
  PRIO3: 0.15,
  VBBR3: 0.32,
  UGPA3: 0.25,
  RADL3: 0.12,
  ABEV3: 0.73,
  B3SA3: 0.12,
  CIEL3: 0.1,
  CPFE3: 0.65,
  ENGI11: 0.55,
  NEOE3: 0.32,
  AURE3: 0.4,
};

async function fetchYahooChartWithDividends(ticker: string): Promise<{
  price: number | null;
  lastDiv: number | null;
  monthlyAvgDiv: number | null;
  lastExDateIso: string | null;
} | null> {
  const clean = ticker.trim().toUpperCase();
  const symbol = clean.endsWith(".SA") ? clean : `${clean}.SA`;
  const targetUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    symbol,
  )}?range=1y&interval=1d&events=div`;

  const parseYahooJson = (json: any) => {
    const result = json?.chart?.result?.[0];
    if (!result) return null;

    const price = Number(result?.meta?.regularMarketPrice) || null;
    const divObj = result?.events?.dividends;
    if (!divObj || typeof divObj !== "object") {
      return { price, lastDiv: null, monthlyAvgDiv: null, lastExDateIso: null };
    }

    const divList = Object.values(divObj) as { amount: number; date: number }[];
    if (divList.length === 0) {
      return { price, lastDiv: null, monthlyAvgDiv: null, lastExDateIso: null };
    }

    divList.sort((a, b) => b.date - a.date);
    const latest = divList[0]!;
    const lastDiv = Number(Number(latest.amount).toFixed(4));
    const total12m = divList.reduce((s, d) => s + (Number(d.amount) || 0), 0);
    const isFii = clean.endsWith("11");
    const monthlyAvgDiv = isFii
      ? lastDiv
      : Number((divList.length >= 6 ? lastDiv : total12m / 12).toFixed(4));

    const dt = new Date(latest.date * 1000);
    const lastExDateIso = dt.toISOString().slice(0, 10);

    return {
      price,
      lastDiv,
      monthlyAvgDiv: monthlyAvgDiv > 0 ? monthlyAvgDiv : lastDiv,
      lastExDateIso,
    };
  };

  // No APK Android nativo, usa CapacitorHttp direto sem bloqueio de CORS
  if (Capacitor.isNativePlatform()) {
    try {
      const response = await CapacitorHttp.get({
        url: targetUrl,
        headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 14)" },
        connectTimeout: 6000,
        readTimeout: 6000,
      });
      if (response.status >= 200 && response.status < 300 && response.data) {
        const data =
          typeof response.data === "string" ? JSON.parse(response.data) : response.data;
        const parsed = parseYahooJson(data);
        if (parsed) return parsed;
      }
    } catch {
      // Fallback para endpoints web abaixo
    }
  }

  // Tentamos via proxy CORS allorigins (para chamadas a partir do navegador) e direto como fallback
  const endpoints = [
    `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`,
    targetUrl,
  ];

  for (const endpoint of endpoints) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5500);
      const res = await fetch(endpoint, { signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) continue;

      const json = await res.json();
      const parsed = parseYahooJson(json);
      if (parsed) return parsed;
    } catch {
      // Tenta próximo endpoint
    }
  }

  return null;
}

export async function lookupOfficialDividendsPerShare(
  tickers: string[],
): Promise<Map<string, OfficialDividendLookupResult>> {
  const results = new Map<string, OfficialDividendLookupResult>();
  const uniqueTickers = Array.from(
    new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean)),
  );

  await Promise.all(
    uniqueTickers.map(async (ticker) => {
      const webData = await fetchYahooChartWithDividends(ticker);
      if (webData && webData.lastDiv && webData.lastDiv > 0) {
        results.set(ticker, {
          ticker,
          lastDividendPerShare: webData.lastDiv,
          monthlyAveragePerShare: webData.monthlyAvgDiv ?? webData.lastDiv,
          lastExDateIso: webData.lastExDateIso,
          marketPrice: webData.price,
          source: "internet-b3",
        });
        return;
      }

      const refVal = B3_REFERENCE_DIVIDENDS_PER_SHARE[ticker];
      if (refVal && refVal > 0) {
        results.set(ticker, {
          ticker,
          lastDividendPerShare: refVal,
          monthlyAveragePerShare: refVal,
          lastExDateIso: null,
          marketPrice: webData?.price ?? null,
          source: "b3-reference",
        });
      }
    }),
  );

  return results;
}
