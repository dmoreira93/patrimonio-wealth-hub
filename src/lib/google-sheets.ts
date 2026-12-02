/**
 * Google Sheets (GOOGLEFINANCE) & Apps Script Bidirectional Integration Engine.
 * Tailored for `Banco_Dados_FIN`:
 * 1. Reads live quotes, P/VP, VP, average price, dividends, segments, and targets from `CARTEIRA`
 *    plus `FUNDOS` and `RENDA_FIXA` when available.
 * 2. Automatically feeds `CARTEIRA`, `ORDENS`, `FUNDOS`, `RENDA_FIXA`, and `PROVENTOS` whenever
 *    the user launches acquisitions/updates of Stocks, FIIs, ETFs, BDRs, Funds, Fixed Income, or Dividends on the web app.
 * 3. Full PC <-> Android Cloud Sync via dedicated `_AppBackup` tab.
 */

import type {
  AssetDividend,
  AssetTrade,
  FixedIncomeAsset,
  InvestmentFund,
  VariableAsset,
  VariableAssetType,
} from "../types/wealth";

export interface SheetRowNormalized {
  ticker: string;
  quantity: number | null;
  price: number;
  averagePrice: number | null;
  vp: number | null;
  pvp: number | null;
  segment: string | null;
  lastDividend: number | null;
  targetShares: number | null;
  dayChangePct: number | null;
}

export interface SheetFundNormalized {
  id?: string;
  name: string;
  institution: string;
  type: InvestmentFund["type"];
  investedAmount: number;
  currentValue: number;
  lastUpdated?: string;
}

export interface SheetFixedNormalized {
  id?: string;
  title: string;
  institution: string;
  type: FixedIncomeAsset["type"];
  rateType: FixedIncomeAsset["rateType"];
  rateValue: number;
  principal: number;
  applicationDate: string;
  maturityDate: string | null;
  taxExempt: boolean;
}

const ETF_TICKERS = new Set([
  "BOVA11",
  "IVVB11",
  "SMAL11",
  "HASH11",
  "DIVO11",
  "SPXI11",
  "NASD11",
  "XINA11",
  "GOLD11",
  "BITH11",
  "ETHE11",
  "QBTC11",
  "LFTS11",
  "IMAB11",
  "B5P211",
  "NDIV11",
]);

export function inferVariableAssetType(
  rawTicker: string,
  segment?: string | null,
): VariableAssetType {
  const t = rawTicker.trim().toUpperCase();
  const seg = (segment || "").toLowerCase();
  if (seg.includes("bdr") || /^[A-Z]{4}(31|32|33|34|35|39)$/.test(t)) {
    return "BDR";
  }
  if (seg.includes("etf") || ETF_TICKERS.has(t)) {
    return "ETF";
  }
  if (t.endsWith("11") || t.endsWith("11B")) {
    return "FII";
  }
  if (seg.includes("cripto") || t === "BTC" || t === "ETH" || t === "SOL") {
    return "Cripto";
  }
  return "Ação";
}

const parseNum = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const trimmed = v.trim();
    if (!trimmed) return null;
    // Se tiver vírgula e ponto (ex: "R$ 1.234,56"), remove pontos de milhar e troca vírgula por ponto
    const normalized =
      trimmed.includes(",") && trimmed.includes(".")
        ? trimmed.replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", ".")
        : trimmed.replace(/[^\d,.-]/g, "").replace(",", ".");
    if (!normalized) return null;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

export function normalizeSheetPayload(raw: unknown): {
  rows: SheetRowNormalized[];
  funds: SheetFundNormalized[];
  fixedIncome: SheetFixedNormalized[];
} {
  let rawRows: unknown[] = [];
  let rawFunds: unknown[] = [];
  let rawFixed: unknown[] = [];

  if (Array.isArray(raw)) {
    rawRows = raw;
  } else if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.data)) rawRows = obj.data;
    else if (Array.isArray(obj.rows)) rawRows = obj.rows;
    else if (Array.isArray(obj.positions)) rawRows = obj.positions;

    if (Array.isArray(obj.funds)) rawFunds = obj.funds;
    if (Array.isArray(obj.fixedIncome)) rawFixed = obj.fixedIncome;
  }

  const rows = rawRows
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => {
      const ticker = String(r["Ticker"] ?? r["ticker"] ?? r["Ativo"] ?? r["ativo"] ?? "")
        .trim()
        .toUpperCase();
      const price =
        parseNum(
          r["Cotação Atual"] ??
            r["cotacaoAtual"] ??
            r["price"] ??
            r["Preco"] ??
            r["Preço"] ??
            r["Cotacao"],
        ) ?? 0;

      const averagePrice = parseNum(
        r["Preço Médio Aquisição (R$)"] ??
          r["Preço Médio"] ??
          r["Preco Medio"] ??
          r["averagePrice"] ??
          r["PM"],
      );

      return {
        ticker,
        quantity: parseNum(r["Qtd Atual"] ?? r["quantidade"] ?? r["quantity"] ?? r["Qtde"]),
        price,
        averagePrice,
        vp: parseNum(r["VP"] ?? r["vp"]),
        pvp: parseNum(r["P/VP"] ?? r["pvp"] ?? r["PVP"]),
        segment:
          typeof (r["Segmento"] ?? r["segment"]) === "string"
            ? String(r["Segmento"] ?? r["segment"]).trim()
            : null,
        lastDividend: parseNum(
          r["Último Div. (R$)"] ??
            r["ultimoDividendo"] ??
            r["lastDividend"] ??
            r["Dividendo"],
        ),
        targetShares: parseNum(r["Cotas Meta"] ?? r["targetShares"] ?? r["Meta Cotas"]),
        dayChangePct: parseNum(r["Variação Dia (%)"] ?? r["variacaoDia"] ?? r["changePct"]),
      };
    })
    .filter((item) => item.ticker.length > 0 && (item.price > 0 || (item.averagePrice ?? 0) > 0));

  const funds: SheetFundNormalized[] = rawFunds
    .filter((f): f is Record<string, unknown> => !!f && typeof f === "object")
    .map((f) => ({
      id: f["ID"] ? String(f["ID"]).trim() : undefined,
      name: String(f["Nome do Fundo"] ?? f["name"] ?? "").trim(),
      institution: String(f["Instituição"] ?? f["institution"] ?? "Corretora").trim(),
      type: (f["Classe"] ?? f["type"] ?? "Multimercado") as InvestmentFund["type"],
      investedAmount: parseNum(f["Valor Aplicado (R$)"] ?? f["investedAmount"]) ?? 0,
      currentValue: parseNum(f["Saldo Atual (R$)"] ?? f["currentValue"]) ?? 0,
      lastUpdated: f["Última Atualização"] ? String(f["Última Atualização"]) : undefined,
    }))
    .filter((f) => f.name.length > 0 && f.investedAmount > 0);

  const fixedIncome: SheetFixedNormalized[] = rawFixed
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .map((x) => ({
      id: x["ID"] ? String(x["ID"]).trim() : undefined,
      title: String(x["Título"] ?? x["title"] ?? "").trim(),
      institution: String(x["Instituição"] ?? x["institution"] ?? "Banco").trim(),
      type: (x["Tipo"] ?? x["type"] ?? "CDB") as FixedIncomeAsset["type"],
      rateType: (x["Indexador"] ?? x["rateType"] ?? "cdi") as FixedIncomeAsset["rateType"],
      rateValue: parseNum(x["Taxa"] ?? x["rateValue"]) ?? 100,
      principal: parseNum(x["Valor Aplicado (R$)"] ?? x["principal"]) ?? 0,
      applicationDate: String(x["Data Aplicação"] ?? x["applicationDate"] ?? "").slice(0, 10),
      maturityDate: x["Vencimento"] ? String(x["Vencimento"]).slice(0, 10) : null,
      taxExempt:
        String(x["Isento IR"] ?? x["taxExempt"] ?? "")
          .toLowerCase()
          .startsWith("s") || Boolean(x["taxExempt"] === true),
    }))
    .filter((x) => x.title.length > 0 && x.principal > 0);

  return { rows, funds, fixedIncome };
}

/**
 * Verifica se o Apps Script publicado na planilha já possui suporte a gravação (`doPost` v2.0).
 */
export async function checkSheetWriteCapability(apiUrl: string): Promise<{
  reachable: boolean;
  writable: boolean;
}> {
  if (!apiUrl || !apiUrl.trim()) {
    return { reachable: false, writable: false };
  }
  try {
    const sep = apiUrl.includes("?") ? "&" : "?";
    const res = await fetch(`${apiUrl.trim()}${sep}mode=ping`, { redirect: "follow" });
    if (!res.ok) return { reachable: false, writable: false };
    const json = await res.json();
    if (json && typeof json === "object" && !Array.isArray(json) && json.hasDoPost === true) {
      return { reachable: true, writable: true };
    }
    // Se retornou o array antigo da planilha, a leitura funciona mas o script antigo não tem doPost
    return { reachable: true, writable: false };
  } catch {
    return { reachable: false, writable: false };
  }
}

export async function fetchQuotesFromGoogleSheet(apiUrl: string): Promise<{
  ok: boolean;
  needsScriptUpdate?: boolean;
  rows: SheetRowNormalized[];
  funds: SheetFundNormalized[];
  fixedIncome: SheetFixedNormalized[];
  message: string;
}> {
  if (!apiUrl || !apiUrl.trim()) {
    return {
      ok: false,
      rows: [],
      funds: [],
      fixedIncome: [],
      message: "Configure a URL do Google Apps Script em Configurações.",
    };
  }

  try {
    const res = await fetch(apiUrl.trim(), { redirect: "follow" });
    if (!res.ok) {
      return {
        ok: false,
        rows: [],
        funds: [],
        fixedIncome: [],
        message: `A planilha respondeu com status HTTP ${res.status}.`,
      };
    }
    const text = await res.text();
    const json = JSON.parse(text);

    // Se retornou `[]` puro (sem `hasDoPost: true`), é o script v1.0 lendo a aba `Inicial` em vez de `CARTEIRA`!
    if (Array.isArray(json) && json.length === 0) {
      return {
        ok: false,
        needsScriptUpdate: true,
        rows: [],
        funds: [],
        fixedIncome: [],
        message:
          "Sua planilha está com o Apps Script v1.0 antigo (lendo a aba Inicial vazia em vez de CARTEIRA/FUNDOS). Cole o Código v2.0 em Extensões > Apps Script!",
      };
    }

    const parsed = normalizeSheetPayload(json);
    const isV2 = !Array.isArray(json) && Boolean(json && json.hasDoPost === true);
    const extras =
      parsed.funds.length + parsed.fixedIncome.length > 0
        ? ` (+ ${parsed.funds.length} fundo(s) e ${parsed.fixedIncome.length} renda fixa)`
        : "";
    return {
      ok: true,
      needsScriptUpdate: !isV2,
      rows: parsed.rows,
      funds: parsed.funds,
      fixedIncome: parsed.fixedIncome,
      message: `${parsed.rows.length} ativo(s) sincronizados da planilha Banco_Dados_FIN${extras}!`,
    };
  } catch (err) {
    return {
      ok: false,
      rows: [],
      funds: [],
      fixedIncome: [],
      message:
        err instanceof Error
          ? `Falha ao ler planilha: ${err.message}`
          : "Não foi possível conectar à planilha Google.",
    };
  }
}

/**
 * Canal central de envio (POST) do site para a Planilha Google (sem preflight CORS).
 */
async function postToGoogleSheet(
  apiUrl: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; needsScriptUpdate?: boolean; message: string }> {
  if (!apiUrl || !apiUrl.trim()) {
    return {
      ok: false,
      message: "URL do Apps Script não configurada (salvo apenas na aplicação).",
    };
  }

  try {
    const res = await fetch(apiUrl.trim(), {
      method: "POST",
      redirect: "follow",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    });
    const text = (await res.text()).slice(0, 600);
    if (/doPost|not (supported|found)|Script function/i.test(text)) {
      return {
        ok: false,
        needsScriptUpdate: true,
        message:
          "Sua planilha ainda está sem o doPost v2.0. Cole o Código v2.0 em Extensões > Apps Script e gere Nova Versão!",
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        message: `Planilha recusou gravação (${res.status}).`,
      };
    }

    // Valida o JSON retornado pelo Apps Script (o script antigo v1.0 retornava HTTP 200 com {"ok":false,"error":"Ticker vazio"})
    try {
      const parsedJson = JSON.parse(text);
      if (parsedJson && parsedJson.ok === false) {
        const errStr = String(parsedJson.error || "");
        const isOldV1 = /Ticker vazio|desconhecida/i.test(errStr);
        return {
          ok: false,
          needsScriptUpdate: isOldV1,
          message: isOldV1
            ? "Sua planilha ainda está rodando o script v1.0 antigo (que apontava para a aba Inicial e não grava Fundos/Lote). Substitua pelo Código v2.0 em Extensões > Apps Script > Gerenciar implantações > Nova versão!"
            : `Planilha retornou erro: ${errStr}`,
        };
      }
    } catch {
      // Se retornou HTML inesperado (ex: página de login/erro do Google), avisa claramente
      if (text.trim().startsWith("<")) {
        return {
          ok: false,
          needsScriptUpdate: true,
          message:
            "O Apps Script retornou uma página HTML em vez de gravar. Verifique em Implantar > Gerenciar implantações se 'Quem pode acessar' está como 'Qualquer pessoa' e Versão 'Nova versão'.",
        };
      }
    }

    return { ok: true, message: "Alimentado automaticamente na Planilha Google!" };
  } catch (err) {
    const cap = await checkSheetWriteCapability(apiUrl);
    if (cap.reachable && !cap.writable) {
      return {
        ok: false,
        needsScriptUpdate: true,
        message:
          "Atualize o Apps Script da planilha para a versão v2.0 em Extensões > Apps Script > Gerenciar implantações > Nova versão.",
      };
    }
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Erro ao enviar para planilha: ${err.message}`
          : "Falha de rede ao enviar para a planilha.",
    };
  }
}

export async function pushTradeOrTickerToGoogleSheet(
  apiUrl: string,
  payload:
    | {
        action: "addTicker";
        ticker: string;
      }
    | {
        action: "upsert" | "upsertAsset";
        ticker: string;
        assetType?: VariableAssetType;
        side?: "buy" | "sell";
        quantity: number;
        price: number;
        fees?: number;
        tradeDate?: string;
        newQuantity: number;
        averagePrice?: number;
        segment?: string;
        vp?: number | null;
        pvp?: number | null;
        lastDividendPerShare?: number;
        isTrade?: boolean;
      },
): Promise<{ ok: boolean; needsScriptUpdate?: boolean; message: string }> {
  return postToGoogleSheet(apiUrl, payload as unknown as Record<string, unknown>);
}

export async function pushRemoveVariableAssetToSheet(
  apiUrl: string,
  ticker: string,
): Promise<{ ok: boolean; needsScriptUpdate?: boolean; message: string }> {
  return postToGoogleSheet(apiUrl, {
    action: "removeAsset",
    ticker: ticker.trim().toUpperCase(),
  });
}

export async function pushDividendToGoogleSheet(
  apiUrl: string,
  dividend: AssetDividend,
): Promise<{ ok: boolean; needsScriptUpdate?: boolean; message: string }> {
  return postToGoogleSheet(apiUrl, {
    action: "recordDividend",
    ticker: dividend.ticker.trim().toUpperCase(),
    type: dividend.type,
    amount: dividend.amount,
    perShare: dividend.perShare ?? null,
    payDate: dividend.payDate,
    notes: dividend.notes ?? "",
  });
}

export async function pushFundToGoogleSheet(
  apiUrl: string,
  fund: InvestmentFund,
): Promise<{ ok: boolean; needsScriptUpdate?: boolean; message: string }> {
  return postToGoogleSheet(apiUrl, {
    action: "upsertFund",
    fund: {
      id: fund.id,
      name: fund.name,
      institution: fund.institution,
      type: fund.type,
      investedAmount: fund.investedAmount,
      currentValue: fund.currentValue,
      lastUpdated: fund.lastUpdated,
    },
  });
}

export async function pushRemoveFundToSheet(
  apiUrl: string,
  fundId: string,
  fundName?: string,
): Promise<{ ok: boolean; needsScriptUpdate?: boolean; message: string }> {
  return postToGoogleSheet(apiUrl, {
    action: "removeFund",
    id: fundId,
    name: fundName ?? "",
  });
}

export async function pushFixedIncomeToGoogleSheet(
  apiUrl: string,
  asset: FixedIncomeAsset,
): Promise<{ ok: boolean; needsScriptUpdate?: boolean; message: string }> {
  return postToGoogleSheet(apiUrl, {
    action: "upsertFixedIncome",
    fixed: {
      id: asset.id,
      title: asset.title,
      institution: asset.institution,
      type: asset.type,
      rateType: asset.rateType,
      rateValue: asset.rateValue,
      principal: asset.principal,
      applicationDate: asset.applicationDate,
      maturityDate: asset.maturityDate,
      taxExempt: asset.taxExempt,
    },
  });
}

export async function pushRemoveFixedIncomeToSheet(
  apiUrl: string,
  assetId: string,
  title?: string,
): Promise<{ ok: boolean; needsScriptUpdate?: boolean; message: string }> {
  return postToGoogleSheet(apiUrl, {
    action: "removeFixedIncome",
    id: assetId,
    title: title ?? "",
  });
}

/**
 * Envia de uma só vez toda a carteira de investimentos (Ações, FIIs, BDRs, ETFs, Fundos,
 * Renda Fixa, Ordens e Proventos) para alimentar todas as abas da planilha `Banco_Dados_FIN`.
 */
export async function pushAllInvestmentsToGoogleSheet(
  apiUrl: string,
  bundle: {
    variableAssets: VariableAsset[];
    funds: InvestmentFund[];
    fixedIncome: FixedIncomeAsset[];
    dividends: AssetDividend[];
    trades: AssetTrade[];
  },
): Promise<{ ok: boolean; needsScriptUpdate?: boolean; message: string }> {
  return postToGoogleSheet(apiUrl, {
    action: "syncAllInvestments",
    variableAssets: bundle.variableAssets.map((a) => ({
      ticker: a.ticker.trim().toUpperCase(),
      assetType: a.type,
      quantity: a.quantity,
      averagePrice: a.averagePrice,
      currentPrice: a.currentPrice,
      segment: a.segment,
      pvp: a.pvp,
      vp: a.pvp && a.pvp > 0 && a.currentPrice > 0 ? Number((a.currentPrice / a.pvp).toFixed(2)) : null,
      lastDividendPerShare: a.lastDividendPerShare,
    })),
    funds: bundle.funds,
    fixedIncome: bundle.fixedIncome,
    dividends: bundle.dividends,
    trades: bundle.trades,
  });
}

/**
 * Envia o snapshot completo da aplicação para a aba `_AppBackup` da Planilha Google.
 */
export async function pushFullStateToGoogleSheet(
  apiUrl: string,
  stateObj: unknown,
): Promise<{ ok: boolean; needsScriptUpdate?: boolean; message: string }> {
  const res = await postToGoogleSheet(apiUrl, {
    action: "saveAppState",
    updatedAt: new Date().toISOString(),
    state: stateObj,
  });
  if (res.ok) {
    return {
      ok: true,
      message: "Todos os dados foram salvos na nuvem da sua Planilha Google!",
    };
  }
  return res;
}

export async function pullFullStateFromGoogleSheet<T>(
  apiUrl: string,
): Promise<{ ok: boolean; state: T | null; message: string }> {
  if (!apiUrl || !apiUrl.trim()) {
    return {
      ok: false,
      state: null,
      message: "Configure primeiro a URL do Google Apps Script na aba Configurações.",
    };
  }
  try {
    const sep = apiUrl.includes("?") ? "&" : "?";
    const res = await fetch(`${apiUrl.trim()}${sep}mode=appState`, { redirect: "follow" });
    if (!res.ok) {
      return { ok: false, state: null, message: `Planilha respondeu HTTP ${res.status}.` };
    }
    const json = await res.json();
    if (json && json.state && typeof json.state === "object") {
      return {
        ok: true,
        state: json.state as T,
        message: `Dados sincronizados da Planilha Google (${json.updatedAt ? new Date(json.updatedAt).toLocaleString("pt-BR") : "atualizado"})!`,
      };
    }
    return {
      ok: false,
      state: null,
      message:
        "Ainda não há backup salvo na aba _AppBackup da planilha (ou atualize o script em Extensões > Apps Script).",
    };
  } catch (err) {
    return {
      ok: false,
      state: null,
      message: err instanceof Error ? err.message : "Falha ao restaurar dados da Planilha.",
    };
  }
}

export const GOOGLE_APPS_SCRIPT_TEMPLATE = `/**
 * SCRIPT BIDIRECIONAL v2.0 — PLANILHA Banco_Dados_FIN <-> Patrimônio Hub (Site & Mobile)
 *
 * COMO ATIVAR EM 30 SEGUNDOS (mantendo o mesmo link):
 * 1. Na sua planilha Banco_Dados_FIN, clique em Extensões > Apps Script
 * 2. Apague o código antigo, cole este código completo e salve (Ctrl+S)
 * 3. Clique em Implantar > Gerenciar implantações > ícone de Lápis (Editar)
 * 4. Em "Versão", selecione "Nova versão" e clique em "Implantar"
 */

function getCarteiraSheet_(ss) {
  return ss.getSheetByName("CARTEIRA") || ss.getSheets()[0];
}

function ensureSheetWithHeaders_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
  }
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function sheetRowsToObjects_(sh, requiredKey) {
  if (!sh || sh.getLastRow() < 2) return [];
  var data = sh.getDataRange().getValues();
  var headers = data[0];
  var out = [];
  for (var i = 1; i < data.length; i++) {
    var obj = {};
    for (var j = 0; j < headers.length; j++) {
      obj[headers[j]] = data[i][j];
    }
    if (!requiredKey || obj[requiredKey]) out.push(obj);
  }
  return out;
}

function upsertCarteiraRow_(ss, item) {
  var sh = getCarteiraSheet_(ss);
  var ticker = String(item.ticker || "").trim().toUpperCase();
  if (!ticker) return;

  var lastRow = sh.getLastRow();
  var foundRow = -1;
  if (lastRow >= 2) {
    var colA = sh.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < colA.length; i++) {
      if (String(colA[i][0]).trim().toUpperCase() === ticker) {
        foundRow = i + 2;
        break;
      }
    }
  }

  var qty = item.newQuantity !== undefined ? Number(item.newQuantity) : Number(item.quantity || 0);
  var avgPrice = item.averagePrice !== undefined ? Number(item.averagePrice) : Number(item.price || 0);
  var fallbackPrice = Number(item.currentPrice || item.price || avgPrice || 0);
  var vpVal = item.vp !== undefined && item.vp !== null
    ? Number(item.vp)
    : (item.pvp && Number(item.pvp) > 0 && fallbackPrice > 0 ? Number((fallbackPrice / Number(item.pvp)).toFixed(2)) : 0);
  var segment = item.segment || (item.assetType === "BDR" ? "BDR / Internacional" : (item.assetType || "Geral B3"));
  var divPerShare = item.lastDividendPerShare !== undefined && item.lastDividendPerShare !== null
    ? Number(item.lastDividendPerShare)
    : null;

  if (foundRow === -1) {
    var r = Math.max(2, lastRow + 1);
    sh.getRange(r, 1).setValue(ticker);
    sh.getRange(r, 2).setValue(qty);
    // Suporta Ações, FIIs, ETFs e BDRs (ex: NVDC34, BABA34) via BVMF: com fallback automático
    sh.getRange(r, 3).setFormula('=IFERROR(GOOGLEFINANCE("BVMF:"&A' + r + '); IFERROR(GOOGLEFINANCE(A' + r + '); ' + String(fallbackPrice).replace(".", ",") + '))');
    sh.getRange(r, 4).setValue(vpVal > 0 ? vpVal : 0);
    sh.getRange(r, 5).setFormula('=IF(OR(D' + r + '=""; D' + r + '=0); 0; C' + r + ' / IF(ISNUMBER(D' + r + '); D' + r + '; VALUE(SUBSTITUTE(D' + r + '; "."; ","))))');
    sh.getRange(r, 6).setValue(segment);
    sh.getRange(r, 7).setValue(divPerShare !== null && divPerShare > 0 ? divPerShare : 0);
    sh.getRange(r, 8).setFormula('=IF(OR(G' + r + '=""; G' + r + '=0); 0; ROUNDUP(C' + r + ' / IF(ISNUMBER(G' + r + '); G' + r + '; VALUE(SUBSTITUTE(G' + r + '; "."; ","))); 0))');
    sh.getRange(r, 9).setFormula('=IF(H' + r + '-B' + r + '>0; H' + r + '-B' + r + '; 0)');
    sh.getRange(r, 10).setFormula('=I' + r + '*C' + r);
    sh.getRange(r, 11).setFormula('=(B' + r + ' * C' + r + ') / SUMPRODUCT(B$2:B$200; C$2:C$200)');
    sh.getRange(r, 12).setFormula('=IF(OR(M' + r + '=""; M' + r + '=0); 0; G' + r + '/M' + r + ')');
    sh.getRange(r, 13).setValue(avgPrice > 0 ? Number(avgPrice.toFixed(4)) : fallbackPrice);
    if (r > 2) {
      sh.getRange(r - 1, 1, 1, 13).copyTo(sh.getRange(r, 1, 1, 13), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    }
  } else {
    if (!isNaN(qty)) sh.getRange(foundRow, 2).setValue(qty);
    if (avgPrice > 0) sh.getRange(foundRow, 13).setValue(Number(avgPrice.toFixed(4)));
    if (item.segment) sh.getRange(foundRow, 6).setValue(item.segment);
    if (vpVal > 0 && !sh.getRange(foundRow, 4).getValue()) sh.getRange(foundRow, 4).setValue(vpVal);
    if (divPerShare !== null && divPerShare > 0) sh.getRange(foundRow, 7).setValue(divPerShare);
  }
}

function upsertFundRow_(ss, f) {
  if (!f || !f.name) return;
  var sh = ensureSheetWithHeaders_(ss, "FUNDOS", [
    "ID", "Nome do Fundo", "Instituição", "Classe",
    "Valor Aplicado (R$)", "Saldo Atual (R$)", "Resultado (R$)", "Rentabilidade (%)", "Última Atualização"
  ]);
  var lastRow = sh.getLastRow();
  var foundRow = -1;
  if (lastRow >= 2) {
    var vals = sh.getRange(2, 1, lastRow - 1, 2).getValues();
    for (var i = 0; i < vals.length; i++) {
      if ((f.id && String(vals[i][0]) === String(f.id)) ||
          String(vals[i][1]).trim().toLowerCase() === String(f.name).trim().toLowerCase()) {
        foundRow = i + 2;
        break;
      }
    }
  }
  var r = foundRow === -1 ? Math.max(2, lastRow + 1) : foundRow;
  sh.getRange(r, 1, 1, 6).setValues([[
    f.id || "",
    f.name,
    f.institution || "Corretora",
    f.type || "Multimercado",
    Number(f.investedAmount || 0),
    Number(f.currentValue || f.investedAmount || 0)
  ]]);
  sh.getRange(r, 7).setFormula('=F' + r + '-E' + r);
  sh.getRange(r, 8).setFormula('=IF(E' + r + '>0; G' + r + '/E' + r + '; 0)');
  sh.getRange(r, 9).setValue(f.lastUpdated || new Date().toISOString().slice(0, 10));
}

function upsertFixedRow_(ss, fx) {
  if (!fx || !fx.title) return;
  var sh = ensureSheetWithHeaders_(ss, "RENDA_FIXA", [
    "ID", "Título", "Instituição", "Tipo", "Indexador",
    "Taxa", "Valor Aplicado (R$)", "Data Aplicação", "Vencimento", "Isento IR"
  ]);
  var lastRow = sh.getLastRow();
  var foundRow = -1;
  if (lastRow >= 2) {
    var vals = sh.getRange(2, 1, lastRow - 1, 2).getValues();
    for (var i = 0; i < vals.length; i++) {
      if ((fx.id && String(vals[i][0]) === String(fx.id)) ||
          String(vals[i][1]).trim().toLowerCase() === String(fx.title).trim().toLowerCase()) {
        foundRow = i + 2;
        break;
      }
    }
  }
  var r = foundRow === -1 ? Math.max(2, lastRow + 1) : foundRow;
  sh.getRange(r, 1, 1, 10).setValues([[
    fx.id || "",
    fx.title,
    fx.institution || "Banco",
    fx.type || "CDB",
    fx.rateType || "cdi",
    Number(fx.rateValue || 0),
    Number(fx.principal || 0),
    fx.applicationDate || "",
    fx.maturityDate || "Liquidez Diária",
    fx.taxExempt ? "Sim" : "Não"
  ]]);
}

function doGet(e) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var mode = e && e.parameter ? e.parameter.mode : "";

  if (mode === "ping") {
    return ContentService.createTextOutput(JSON.stringify({ ok: true, hasDoPost: true, version: "2.0" }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  if (mode === "appState") {
    var bSheet = ss.getSheetByName("_AppBackup");
    if (!bSheet) {
      return ContentService.createTextOutput(JSON.stringify({ ok: false, state: null }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    var raw = bSheet.getRange("A2").getValue();
    var updatedAt = bSheet.getRange("B2").getValue();
    var parsed = raw ? JSON.parse(raw) : null;
    return ContentService.createTextOutput(JSON.stringify({ ok: true, updatedAt: updatedAt, state: parsed }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  var carteiraRows = sheetRowsToObjects_(getCarteiraSheet_(ss), "Ticker");
  var fundRows = sheetRowsToObjects_(ss.getSheetByName("FUNDOS"), "Nome do Fundo");
  var fixedRows = sheetRowsToObjects_(ss.getSheetByName("RENDA_FIXA"), "Título");

  return ContentService.createTextOutput(JSON.stringify({
    ok: true,
    hasDoPost: true,
    data: carteiraRows,
    funds: fundRows,
    fixedIncome: fixedRows
  })).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var payload = JSON.parse((e && e.postData && e.postData.contents) || "{}");
  var action = payload.action || "upsertAsset";

  // 1. Snapshot completo na nuvem (_AppBackup)
  if (action === "saveAppState" && payload.state) {
    var bSheet = ss.getSheetByName("_AppBackup") || ss.insertSheet("_AppBackup");
    bSheet.getRange("A1:B1").setValues([["JSON_STATE", "UPDATED_AT"]]);
    bSheet.getRange("A2").setValue(JSON.stringify(payload.state));
    bSheet.getRange("B2").setValue(payload.updatedAt || new Date().toISOString());
    return ContentService.createTextOutput(JSON.stringify({ ok: true, synced: true }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // 2. Aquisição / Venda / Edição de Ação, FII, ETF, BDR ou Cripto
  if (action === "upsertAsset" || action === "upsert" || action === "addTicker") {
    upsertCarteiraRow_(ss, payload);
    if (payload.isTrade) {
      var ordSh = ensureSheetWithHeaders_(ss, "ORDENS", [
        "Data Ordem", "Operação", "Ticker", "Classe",
        "Quantidade", "Preço Unitário (R$)", "Taxas (R$)", "Total Operação (R$)", "Segmento"
      ]);
      var q = Number(payload.quantity || 0);
      var p = Number(payload.price || 0);
      var f = Number(payload.fees || 0);
      ordSh.appendRow([
        payload.tradeDate || new Date().toISOString().slice(0, 10),
        payload.side === "sell" ? "Venda" : "Compra",
        String(payload.ticker || "").toUpperCase(),
        payload.assetType || "Ação",
        q,
        p,
        f,
        payload.side === "sell" ? (q * p - f) : (q * p + f),
        payload.segment || ""
      ]);
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true, action: action }))
      .setMimeType(ContentService.MimeType.JSON);
  }

  // 3. Zerar / Remover Ativo Variável
  if (action === "removeAsset" && payload.ticker) {
    var cSh = getCarteiraSheet_(ss);
    var lr = cSh.getLastRow();
    if (lr >= 2) {
      var col = cSh.getRange(2, 1, lr - 1, 1).getValues();
      for (var k = 0; k < col.length; k++) {
        if (String(col[k][0]).trim().toUpperCase() === String(payload.ticker).trim().toUpperCase()) {
          cSh.getRange(k + 2, 2).setValue(0);
          break;
        }
      }
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  // 4. Aquisição / Atualização / Exclusão de Fundos de Investimento
  if (action === "upsertFund" && payload.fund) {
    upsertFundRow_(ss, payload.fund);
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }
  if (action === "removeFund") {
    var fSh = ss.getSheetByName("FUNDOS");
    if (fSh && fSh.getLastRow() >= 2) {
      var fVals = fSh.getRange(2, 1, fSh.getLastRow() - 1, 2).getValues();
      for (var fi = fVals.length - 1; fi >= 0; fi--) {
        if ((payload.id && String(fVals[fi][0]) === String(payload.id)) ||
            (payload.name && String(fVals[fi][1]).trim().toLowerCase() === String(payload.name).trim().toLowerCase())) {
          fSh.deleteRow(fi + 2);
        }
      }
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  // 5. Aquisição / Atualização / Exclusão de Renda Fixa & Tesouro
  if (action === "upsertFixedIncome" && payload.fixed) {
    upsertFixedRow_(ss, payload.fixed);
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }
  if (action === "removeFixedIncome") {
    var rSh = ss.getSheetByName("RENDA_FIXA");
    if (rSh && rSh.getLastRow() >= 2) {
      var rVals = rSh.getRange(2, 1, rSh.getLastRow() - 1, 2).getValues();
      for (var ri = rVals.length - 1; ri >= 0; ri--) {
        if ((payload.id && String(rVals[ri][0]) === String(payload.id)) ||
            (payload.title && String(rVals[ri][1]).trim().toLowerCase() === String(payload.title).trim().toLowerCase())) {
          rSh.deleteRow(ri + 2);
        }
      }
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  // 6. Registro de Proventos / Dividendos / JCP
  if (action === "recordDividend" && payload.ticker) {
    var pSh = ensureSheetWithHeaders_(ss, "PROVENTOS", [
      "Data Pagamento", "Ticker", "Tipo", "Valor Total (R$)", "R$ / Cota", "Observações"
    ]);
    pSh.appendRow([
      payload.payDate || new Date().toISOString().slice(0, 10),
      String(payload.ticker).toUpperCase(),
      payload.type || "Dividendo",
      Number(payload.amount || 0),
      payload.perShare ? Number(payload.perShare) : "",
      payload.notes || ""
    ]);
    if (payload.perShare && Number(payload.perShare) > 0) {
      upsertCarteiraRow_(ss, {
        ticker: payload.ticker,
        lastDividendPerShare: Number(payload.perShare)
      });
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  }

  // 7. Sincronização em Lote de Toda a Carteira do Site -> Planilha
  if (action === "syncAllInvestments") {
    var vars = payload.variableAssets || [];
    for (var v = 0; v < vars.length; v++) upsertCarteiraRow_(ss, vars[v]);
    var funds = payload.funds || [];
    for (var fd = 0; fd < funds.length; fd++) upsertFundRow_(ss, funds[fd]);
    var fixeds = payload.fixedIncome || [];
    for (var fxIdx = 0; fxIdx < fixeds.length; fxIdx++) upsertFixedRow_(ss, fixeds[fxIdx]);
    return ContentService.createTextOutput(JSON.stringify({
      ok: true,
      syncedAssets: vars.length,
      syncedFunds: funds.length,
      syncedFixed: fixeds.length
    })).setMimeType(ContentService.MimeType.JSON);
  }

  return ContentService.createTextOutput(JSON.stringify({ ok: false, error: "Ação desconhecida" }))
    .setMimeType(ContentService.MimeType.JSON);
}`;
