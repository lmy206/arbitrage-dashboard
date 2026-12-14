import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  assertDailyCalendarCoverage, assertDisplayedRatio, assertExternalDates, assertFormattedRatio,
  assertMembers, calendarYearsBefore, compactPointLimit, snapshotShanghaiDate,
} from "./snapshot-checks.mjs";

const dataContract = JSON.parse(await readFile(new URL("../config/dashboard-contract.json", import.meta.url), "utf8"));

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const fetchHandler = typeof worker === "function" ? worker : worker.fetch.bind(worker);

  return fetchHandler(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;
const HYBRID_CHART_GRAIN = "更早周频 · 最近20个交易日日线收盘";
const FULL_DAILY_SINCE_LISTING_GRAIN = "上市以来日线收盘";

function weekEndingFriday(date) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + ((5 - value.getUTCDay() + 7) % 7));
  return value.toISOString().slice(0, 10);
}

function assertIncreasingHistory(points, label = "history chart") {
  assert.ok(points.length >= 2, `${label} should include at least two points`);
  assert.ok(points.every((point, index) => (
    Number.isFinite(point.value)
    && (index === 0 || point.date > points[index - 1].date)
  )), `${label} dates should be unique and increasing`);
}

function assertHybridHistory(points, label = "history chart") {
  assertIncreasingHistory(points, label);
  if (points.length <= 20) return;

  const older = points.slice(0, -20);
  const recent = points.slice(-20);
  const olderBuckets = older.map((point) => weekEndingFriday(point.date));
  assert.equal(new Set(olderBuckets).size, olderBuckets.length, `${label} older observations should be weekly`);
  assert.ok(older.at(-1).date < recent[0].date, `${label} weekly and daily sections should not overlap`);

  const recentGaps = recent.slice(1).map((point, index) => Date.parse(point.date) - Date.parse(recent[index].date));
  assert.ok(recentGaps.filter((gap) => gap <= 4 * DAY_MS).length >= 15, `${label} latest 20 observations should be daily`);
  assert.ok(recentGaps.every((gap) => gap <= 15 * DAY_MS), `${label} latest observations should not have weekly spacing`);
}

test("server-renders the arbitrage dashboard", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>套利监测看板<\/title>/i);
  assert.match(html, /role="tablist" aria-label="看板切换"/);
  assert.ok(html.indexOf('id="dashboard-tab-arbitrage"') < html.indexOf('id="dashboard-tab-im-term"'), "套利看板 tab precedes IM期限套");
  assert.match(html, /id="dashboard-tab-arbitrage"[^>]*aria-selected="true"/);
  assert.match(html, /id="dashboard-tab-im-term"[^>]*aria-selected="false"/);
  assert.match(html, /id="dashboard-panel-im-term"[^>]*hidden=""/);
  assert.match(html, /立即更新数据/);
  assert.match(html, /立即使用xtdata更新看板数据/);
  assert.match(html, /国内数据 \d{4}-\d{2}-\d{2}/);
  assert.match(html, /data-snapshot-updated-at="\d{4}-\d{2}-\d{2}T/);
  assert.match(html, /class="external-source-date"/);
  assert.match(html, /title="外部数据实际来源日：\d{4}-\d{2}-\d{2}"/);
  assert.match(html, /IM-IC价差/);
  assert.match(html, /IM期限套/);
  assert.doesNotMatch(html, /title="\(IM当月 − IM下季\) × 12 \/ 月差 \/ 中证1000"/);
  assert.doesNotMatch(html, /展开IM期限套观察口径/);
  assert.match(html, /IC期限套/);
  assert.match(html, /title="\(IC当月 − IC下季\) × 12 \/ 月差 \/ 中证500"/);
  assert.match(html, /展开IC期限套观察口径/);
  assert.match(html, /title="IM00\.IF − IC00\.IF"/);
  assert.doesNotMatch(html, /title="IM00\.IF \/ IC00\.IF"/);
  assert.match(html, /title="IC00\.IF \/ IF00\.IF"/);
  assert.match(html, /title="mJQ00\.DF − RMJQ00\.ZF"/);
  assert.match(html, /title="rbJQ00\.SF \/ iJQ00\.DF"/);
  assert.match(html, /展开IM-IC价差合约月份/);
  assert.match(html, /豆粕\/豆二比价/);
  assert.match(html, /title="mJQ00\.DF \/ bJQ00\.DF"/);
  assert.doesNotMatch(html, /豆粕价差/);
  assert.match(html, /蛋白质价差/);
  assert.doesNotMatch(html, /豆粕菜粕差/);
  assert.match(html, /焦炭\/焦煤比价/);
  assert.match(html, /棕榈油\/菜油比价/);
  assert.match(html, /菜油\/豆油比价/);
  assert.doesNotMatch(html, /豆一\/豆二比价/);
  assert.match(html, /燃料油\/沥青比价/);
  assert.match(html, /燃料油\/原油比价/);
  assert.match(html, /金\/油比价/);
  assert.match(html, /展开金\/油比价合约月份/);
  assert.match(html, /沪金AU（元\/克）× 31\.1034768 \/ 原油SC（元\/桶）；国内期货金油比/);
  assert.match(html, /展开燃料油\/原油比价合约月份/);
  assert.match(html, /FU（元\/吨）\/ SC（元\/桶）；原始报价比，未作吨桶或税制换算/);
  assert.match(html, /20号胶\/BR橡胶比价/);
  assert.match(html, /玻璃\/烧碱比价/);
  assert.match(html, /title="FGJQ00\.ZF \/ SHJQ00\.ZF"/);
  assert.doesNotMatch(html, /烧碱\/玻璃比价/);
  assert.match(html, /镍\/不锈钢比价/);
  assert.doesNotMatch(html, /玻璃\/聚乙烯比价/);
  assert.doesNotMatch(html, /玻璃\/聚丙烯比价/);
  assert.doesNotMatch(html, /塑料-聚丙烯价差/);
  assert.doesNotMatch(html, /聚乙烯-聚丙烯价差/);
  assert.doesNotMatch(html, /MTO盘面利润/);
  assert.match(html, /聚丙烯\/甲醇比价/);
  assert.match(html, /title="ppJQ00\.DF \/ MAJQ00\.ZF"/);
  assert.doesNotMatch(html, /PTA盘面加工费/);
  assert.doesNotMatch(html, /涤纶短纤生产利润价差/);
  assert.doesNotMatch(html, /玻璃生产利润/);
  assert.doesNotMatch(html, /焦化利润/);
  assert.match(html, /玻璃\/纯碱比价/);
  assert.doesNotMatch(html, /纯碱玻璃比/);
  assert.match(html, /title="FGJQ00\.ZF \/ SAJQ00\.ZF"/);
  assert.doesNotMatch(html, /纯碱玻璃差/);
  assert.doesNotMatch(html, /title="lJQ00\.DF − ppJQ00\.DF"/);
  assert.doesNotMatch(html, /title="ppJQ00\.DF − 3 × MAJQ00\.ZF"/);
  assert.doesNotMatch(html, /title="TAJQ00\.ZF − 0\.655 × PXJQ00\.ZF"/);
  assert.doesNotMatch(html, /猪肉\/玉米比价/);
  assert.match(html, /卷-螺价差/);
  assert.match(html, /铝合金-沪铝价差/);
  assert.match(html, /title="AD − AL（元\/吨；未扣辅料与加工成本）"/);
  assert.match(html, /铜\/铝比价/);
  assert.match(html, /金\/银比价/);
  assert.match(html, /油\/粕比价/);
  assert.match(html, /豆棕价差/);
  assert.match(html, /title="豆油 − 棕榈油（Y − P，元\/吨）"/);
  assert.match(html, /螺\/矿比价/);
  assert.doesNotMatch(html, /螺卷差/);
  assert.match(html, /title="hcJQ00\.SF − rbJQ00\.SF"/);
  assert.match(html, /铜内外盘比价/);
  assert.match(html, /铝内外盘比价/);
  assert.match(html, /锌内外盘比价/);
  assert.match(html, /ERP：沪深300/);
  assert.match(html, /ERP：标普500/);
  assert.match(html, /美元银行融资压力代理/);
  assert.match(html, /纳斯达克\/标普500/);
  assert.match(html, /马盘棕榈油\/美盘豆油/);
  assert.match(html, /展开铜内外盘比价现货折线图/);
  assert.match(html, /title="cu00\.SF \/ CAD\.LME"/);
  assert.match(html, /科创50\/上证50/);
  assert.doesNotMatch(html, /菜油菜粕比/);
  assert.match(html, /展开科创50\/上证50现货折线图/);
  assert.match(html, /展开创业板\/沪深300现货折线图/);
  assert.match(html, /国内 xtdata · 已批准外部源补充/);
  assert.match(html, /LME三个月电子盘/);
  assert.match(html, /美元兑人民币中间价/);
  assert.match(html, /国内商品默认 JQ00 持仓量加权，股指及铜铝锌内外盘国内腿使用 00 主连/);
  assert.doesNotMatch(html, /AkShare 补充校对/);
  assert.match(html, /近5年分位/);
  assert.match(html, /<th scope="col">收藏<\/th>/);
  assert.match(html, /aria-label="收藏ERP：沪深300"/);
  assert.match(html, /class="favorite-button "/);
  assert.doesNotMatch(html, /按类型排序/);
  assert.match(html, /class="strategy-type regression">回归/);
  assert.match(html, /极度偏高/);
  assert.match(html, /极度偏低/);
  assert.match(html, /title="全历史区间"/);
  assert.match(html, /title="近5年区间"/);
  assert.doesNotMatch(html, /图表分析/);
  assert.doesNotMatch(html, /近5年分位总览/);
  assert.doesNotMatch(html, /近3年分位/);
  assert.doesNotMatch(html, /周末值/);
  assert.doesNotMatch(html, /月末值/);
  assert.doesNotMatch(html, /chart-zero-line/);
  assert.doesNotMatch(html, /IM-IC价差走势/);
  assert.doesNotMatch(html, /IC\/IF比价走势/);
  assert.doesNotMatch(html, /IM\/IF比价走势/);
  assert.doesNotMatch(html, /螺\/矿比价走势/);
  assert.doesNotMatch(html, /油\/粕比价走势/);
  assert.doesNotMatch(html, /豆粕豆油比|豆油豆粕比/);
  assert.doesNotMatch(html, /铜\/铝比价走势/);
  assert.match(html, /左腿结构/);
  assert.match(html, /右腿结构/);
  assert.match(html, /Contango|Back|混合|平坦/);
  assert.doesNotMatch(html, /<th[^>]*>校验<\/th>/);
  assert.doesNotMatch(html, /class="source-badge/);
  assert.doesNotMatch(html, /codex-preview|Building your site|react-loading-skeleton/i);
});

test("dashboard rows follow strategy, market and percentile hierarchy", async () => {
  const payload = JSON.parse(await readFile(new URL("../app/data/arbitrage.json", import.meta.url), "utf8"));
  const pinnedOrder = new Map([["ERP：沪深300", 0], ["ERP：标普500", 1], ["美元银行融资压力代理", 2]]);
  const strategyOrder = new Map([["回归", 0], ["趋势", 1], ["外盘监控", 2]]);
  const marketOrder = new Map([["股指", 0], ["国债", 1], ["农产品", 2], ["工业品", 3]]);
  const expected = [...payload.rows].sort((a, b) => (
    (pinnedOrder.has(a.pair) || pinnedOrder.has(b.pair))
      ? (pinnedOrder.get(a.pair) ?? Number.MAX_SAFE_INTEGER) - (pinnedOrder.get(b.pair) ?? Number.MAX_SAFE_INTEGER)
      : strategyOrder.get(a.strategyType) - strategyOrder.get(b.strategyType)
    || marketOrder.get(a.marketCategory) - marketOrder.get(b.marketCategory)
    || b.percentile - a.percentile
    || (a.pair < b.pair ? -1 : a.pair > b.pair ? 1 : 0)
  ));

  assert.deepEqual(payload.rows.map((row) => row.pair), expected.map((row) => row.pair));
  assert.ok(payload.rows.every((row) => marketOrder.has(row.marketCategory)));
});

test("pinned risk and dollar-funding indicators stay first, followed by regression, trend and external-monitor pairs", async () => {
  const response = await render();
  const html = await response.text();
  const tableBody = html.slice(html.indexOf("<tbody>"), html.indexOf("</tbody>"));
  const cnRisk = tableBody.indexOf("ERP：沪深300");
  const usRisk = tableBody.indexOf("ERP：标普500");
  const usdFunding = tableBody.indexOf("美元银行融资压力代理");
  const remainingTableBody = tableBody.slice(usdFunding + "美元银行融资压力代理".length);
  const firstRegression = remainingTableBody.indexOf('class="strategy-type regression">回归');
  const lastRegression = remainingTableBody.lastIndexOf('class="strategy-type regression">回归');
  const firstTrend = remainingTableBody.indexOf('class="strategy-type trend">趋势');
  const lastTrend = remainingTableBody.lastIndexOf('class="strategy-type trend">趋势');
  const firstExternalMonitor = remainingTableBody.indexOf('class="strategy-type external-monitor">外盘监控');

  assert.ok(cnRisk >= 0 && usRisk > cnRisk && usdFunding > usRisk);
  assert.ok(firstRegression >= 0);
  assert.ok(lastRegression >= 0);
  assert.ok(firstTrend > lastRegression, "trend pairs should stay below every regression pair");
  assert.ok(firstExternalMonitor > lastTrend, "external-monitor pairs should stay at the very bottom");
});

test("expanded contract lists omit the extra main-continuous observation", async () => {
  const pageSource = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(pageSource, /const favoriteStorageKey = "arbitrage-favorites-v1"/);
  assert.match(pageSource, /"螺\/矿比价": \["螺矿比"\]/);
  assert.match(pageSource, /"油\/粕比价": \["油粕比"\]/);
  assert.match(pageSource, /"卷-螺价差": \["卷螺价差"\]/);
  assert.match(pageSource, /"铜\/铝比价": \["铜铝比"\]/);
  assert.match(pageSource, /"金\/银比价": \["金银比"\]/);
  assert.match(pageSource, /"聚丙烯\/甲醇比价": \["MTO盘面利润"\]/);
  assert.match(pageSource, /"玻璃\/纯碱比价": \["玻璃\/纯碱比", "玻璃纯碱比", "纯碱玻璃比"\]/);
  assert.match(pageSource, /"焦炭\/焦煤比价": \["焦炭\/焦煤比", "焦炭焦煤比"\]/);
  assert.match(pageSource, /"棕榈油\/菜油比价": \["棕榈油菜油比"\]/);
  assert.match(pageSource, /"菜油\/豆油比价": \["豆油菜油比"\]/);
  assert.doesNotMatch(pageSource, /豆一\/豆二比价|豆一豆二比/);
  assert.doesNotMatch(pageSource, /"塑料-聚丙烯价差"/);
  assert.match(pageSource, /"玻璃\/纯碱比价": \["玻璃\/纯碱比", "玻璃纯碱比", "纯碱玻璃比", "玻璃生产利润"\]/);
  assert.match(pageSource, /"焦炭\/焦煤比价": \["焦炭\/焦煤比", "焦炭焦煤比", "焦化利润"\]/);
  assert.match(pageSource, /row\.relatedObservations\?\.find/);
  assert.match(pageSource, /\.\.\.related,\s*defaultObservation/);
  assert.match(pageSource, /baseRow\.thirdSymbol/);
  assert.match(pageSource, /PTA \/ MEG 涨跌幅/);
  assert.match(pageSource, /window\.localStorage\.getItem\(favoriteStorageKey\)/);
  assert.match(pageSource, /window\.localStorage\.setItem\(favoriteStorageKey, JSON\.stringify\(favoriteTimes\)\)/);
  assert.match(pageSource, /return bFavoriteTime - aFavoriteTime/);
  assert.match(pageSource, /Math\.max\(Date\.now\(\), latestExistingTime \+ 1\)/);
  assert.match(pageSource, /aria-pressed={isFavorite}/);

  assert.doesNotMatch(pageSource, /if \(row\.mainContinuousObservation\)\s*{\s*pinned\.push/);
  assert.doesNotMatch(pageSource, /expiry === "main"/);
  assert.doesNotMatch(pageSource, /selectedObservation === "main"/);
});

test("contract month rows can expand same-month ten-year charts without bridging long gaps", async () => {
  const pageSource = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");

  assert.match(pageSource, /历年同月合约折线图/);
  assert.match(pageSource, /gapThreshold = 21 \* 24 \* 60 \* 60 \* 1000/);
  assert.match(pageSource, /const height = 270/);
  assert.match(pageSource, /quantile\(values, 0\.03\)/);
  assert.match(pageSource, /quantile\(values, 0\.97\)/);
  assert.match(pageSource, /chart\.fixedThresholds \?\? chart\.quantileThresholds \?\?/);
  assert.match(pageSource, /chart\.overlayThresholds \?\? \[\]/);
  assert.match(pageSource, /overlayScaleValues = \[\.\.\.overlayValues, \.\.\.overlayThresholds\.map/);
  assert.match(pageSource, /contract-history-overlay-threshold-line/);
  assert.match(pageSource, /contract-history-overlay-threshold-label/);
  assert.match(pageSource, /thresholds\.map\(\(threshold\) => threshold\.label\)\.join\(" \/ "\)/);
  assert.match(pageSource, /3%\/97%阈值按完整日频历史值/);
  assert.match(pageSource, /chart\.fixedThresholds\s*\? threshold\.label\s*:\s*`\$\{threshold\.label\}阈值/);
  assert.match(pageSource, /historyChart: row\.spotObservation\.historyChart/);
  assert.match(pageSource, /historyChart: row\.mainHistoryChart/);
  assert.match(pageSource, /row\.termObservations\?\.length/);
  assert.match(pageSource, /hasTermObservations/);
  assert.match(pageSource, /option\.term/);
  assert.match(pageSource, /option\.thirdSymbol/);
  assert.match(pageSource, /<ContractHistoryChart chart={option\.historyChart} formula={option\.detail} \/>/);
  assert.match(pageSource, /<ContractHistoryChart chart={standaloneHistoryChart} formula={baseRow\.formulaLabel} \/>/);
  assert.match(pageSource, /className="contract-history-formula">公式：{formula}/);
  assert.match(pageSource, /chart\.correlations/);
  assert.match(pageSource, /完整日频样本 \$\{correlation\.sampleSize\}/);
  assert.match(pageSource, /<span[^>]*>近5年分位<\/span>/);
  assert.match(pageSource, /<span>判断<\/span>/);
  assert.match(pageSource, /当月涨跌幅/);
  assert.match(pageSource, /远季涨跌幅/);
  assert.match(pageSource, /contractRootLabel\(baseRow\.leftSymbol\).*涨跌幅/);
  assert.match(pageSource, /contractRootLabel\(baseRow\.rightSymbol\).*涨跌幅/);
  assert.match(pageSource, /M: "豆粕"/);
  assert.match(pageSource, /RM: "菜粕"/);
  assert.match(pageSource, /CU: "铜"/);
  assert.match(pageSource, /AL: "铝"/);
  assert.match(pageSource, /AD: "铝合金"/);
  assert.match(pageSource, /IC: "中证500"/);
  assert.match(pageSource, /IF: "沪深300"/);
  assert.doesNotMatch(pageSource, />左腿涨跌</);
  assert.doesNotMatch(pageSource, />右腿涨跌</);
  assert.match(pageSource, /formatLegChange\(option\.leftChangePct\)/);
  assert.match(pageSource, /formatLegChange\(option\.rightChangePct\)/);
  assert.match(pageSource, /option\.percentile\.toFixed/);
  assert.match(pageSource, /signalClass\(option\.signal\)/);
});

test("monthly contract details contain only current values and liquidity", async () => {
  const payload = JSON.parse(await readFile(new URL("../app/data/arbitrage.json", import.meta.url), "utf8"));
  assertMembers(payload.rows.map((row) => row.pair), dataContract.pairs, "dashboard pairs");
  assert.equal(payload.contractMode, "商品期货持仓量加权(JQ00)；股指及铜铝锌内外盘国内腿使用主力连续(00)；LME使用三个月行情；IC期限套展示当月对下季及隔季；外部股指、估值、纽约联储参考利率与CBOT油粕指标使用各源公布值");
  const trendPairs = payload.rows.filter((row) => row.strategyType === "趋势").map((row) => row.pair).sort();
  assert.deepEqual(trendPairs, ["油/粕比价", "金/银比价", "金/油比价"].sort());
  const externalMonitorPairs = payload.rows.filter((row) => row.strategyType === "外盘监控").map((row) => row.pair).sort();
  assert.deepEqual(externalMonitorPairs, ["ERP：标普500", "美元银行融资压力代理", "美盘油粕比", "马盘棕榈油/美盘豆油", "铜内外盘比价", "铝内外盘比价", "锌内外盘比价"].sort());
  assert.equal(payload.rows.filter((row) => row.strategyType === "回归").length, dataContract.pairs.length - trendPairs.length - externalMonitorPairs.length);
  assert.deepEqual(payload.rows.slice(0, 3).map((row) => row.pair), ["ERP：沪深300", "ERP：标普500", "美元银行融资压力代理"]);

  const expectedSignal = (percentile) => {
    if (percentile >= 97) return "极度偏高";
    if (percentile >= 85) return "偏高";
    if (percentile <= 3) return "极度偏低";
    if (percentile <= 15) return "偏低";
    return "中性";
  };

  const oilseedMonthPairs = new Set([
    "棕榈油/菜油比价",
    "豆棕价差",
    "油/粕比价",
    "菜油/豆油比价",
    "豆粕/豆二比价",
    "蛋白质价差",
  ]);
  const filteredMonthPairs = new Set([
    ...oilseedMonthPairs,
    "螺/矿比价",
    "焦炭/焦煤比价",
  ]);

  const mealBeanRatio = payload.rows.find((row) => row.pair === "豆粕/豆二比价");
  assert.equal(mealBeanRatio.leftSymbol, "mJQ00.DF");
  assert.equal(mealBeanRatio.rightSymbol, "bJQ00.DF");
  assert.equal(mealBeanRatio.mainHistoryChart.unit, "比值");
  assert.equal(mealBeanRatio.mainHistoryChart.series[0].rightSymbol, "bJQ00.DF");
  for (const contract of mealBeanRatio.contracts) {
    assert.equal(contract.leftSymbol, `m${contract.expiry}.DF`);
    assert.equal(contract.rightSymbol, `b${contract.expiry}.DF`);
    assert.equal(contract.historyChart.unit, "比值");
    for (const series of contract.historyChart.series) {
      assert.equal(series.leftSymbol, `m${series.expiry}.DF`);
      assert.equal(series.rightSymbol, `b${series.expiry}.DF`);
    }
  }

  for (const row of payload.rows) {
    const isEquityIndex = [row.leftSymbol, row.rightSymbol].some((symbol) => /^(IC|IM|IF)00\.IF$/.test(symbol));
    assert.equal(row.signal, expectedSignal(row.percentile), `${row.pair} signal band`);
    if (row.spotObservation) {
      assert.equal(row.spotObservation.signal, expectedSignal(row.spotObservation.percentile), `${row.pair} spot signal band`);
    }
    const expectedContractCount = ["现货参考", "期限套利", "跨市场套利", "外盘参考"].includes(row.pairType)
      ? 0
      : (filteredMonthPairs.has(row.pair) || isEquityIndex ? null : 4);
    if (expectedContractCount === null) {
      assert.ok(row.contracts.length > 0 && row.contracts.length <= 4, `${row.pair} filtered contract detail count`);
    } else {
      assert.equal(row.contracts.length, expectedContractCount, `${row.pair} contract detail count`);
    }
    for (let index = 1; index < row.contracts.length; index += 1) {
      assert.ok(
        row.contracts[index - 1].expiry < row.contracts[index].expiry,
        `${row.pair} contract months should be displayed from nearest to farthest expiry`,
      );
    }
    for (const contract of row.contracts) {
      assert.equal(contract.signal, expectedSignal(contract.percentile), `${row.pair} ${contract.expiry} signal band`);
      const expectedContractKeys = [
          "allTime",
          "allTimeRange",
          "change",
          "changeValue",
          "current",
          "deviation",
          "expiry",
          "leftSymbol",
          "leftChangePct",
          "leftVolume",
          "lots",
          "margin",
          "notional",
          "pairedVolume",
          "percentile",
          "fiveYearRange",
          "historyChart",
          "previous",
          "rightSymbol",
          "rightChangePct",
          "rightVolume",
          "signal",
          "sourceStatus",
      ];
      if (row.thirdSymbol) {
        expectedContractKeys.push("thirdSymbol", "thirdChangePct", "thirdVolume");
      }
      assert.deepEqual(Object.keys(contract).sort(), expectedContractKeys.sort());
      assert.equal(
        contract.pairedVolume,
        row.thirdSymbol
          ? Math.min(Math.floor(contract.leftVolume / 6), Math.floor(contract.rightVolume / 5), contract.thirdVolume)
          : row.pair === "铝合金-沪铝价差"
            ? Math.min(contract.leftVolume, Math.floor(contract.rightVolume / 2))
            : Math.min(contract.leftVolume, contract.rightVolume),
      );
      assert.ok(Number.isFinite(contract.leftChangePct), `${row.pair} ${contract.expiry} left-leg daily return`);
      assert.ok(Number.isFinite(contract.rightChangePct), `${row.pair} ${contract.expiry} right-leg daily return`);
      assert.ok(contract.percentile >= 0 && contract.percentile <= 100);
      assert.match(contract.allTimeRange, /^.+ ~ .+$/);
      assert.match(contract.fiveYearRange, /^.+ ~ .+$/);
      assert.equal(contract.sourceStatus, "仅xtdata");
      if (isEquityIndex) {
        assert.equal(contract.historyChart, null, `${row.pair} ${contract.expiry} should not include a same-month history chart`);
        continue;
      }
      assert.ok(contract.historyChart, `${row.pair} ${contract.expiry} should include a same-month history chart`);
      assert.equal(contract.historyChart.month, contract.expiry.slice(-2));
      assert.equal(contract.historyChart.source, "xtdata");
      assert.equal(
        contract.historyChart.grain,
        row.pair === "铝合金-沪铝价差"
          ? FULL_DAILY_SINCE_LISTING_GRAIN
          : HYBRID_CHART_GRAIN,
      );
      assert.ok(contract.historyChart.series.length >= 1 && contract.historyChart.series.length <= 10);
      const renderedPointCount = contract.historyChart.series.reduce((sum, series) => sum + series.points.length, 0);
      assert.equal(contract.historyChart.renderPointCount, renderedPointCount);
      assert.ok(contract.historyChart.statisticsPointCount >= renderedPointCount);
      assert.deepEqual(contract.historyChart.quantileThresholds.map((item) => item.label), ["3%", "97%"]);
      assert.equal(new Set(contract.historyChart.series.map((series) => series.expiry)).size, contract.historyChart.series.length);
      for (const series of contract.historyChart.series) {
        assert.equal(series.expiry.slice(-2), contract.expiry.slice(-2));
        assert.ok(series.points.length >= 2, `${row.pair} ${series.expiry} should have enough daily points`);
        if (row.pair === "铝合金-沪铝价差") {
          assertIncreasingHistory(series.points, `${row.pair} ${series.expiry}`);
        } else {
          assertHybridHistory(series.points, `${row.pair} ${series.expiry}`);
        }
        assert.ok(
          Date.parse(series.points.at(-1).date) - Date.parse(series.points[0].date) <= 400 * 24 * 60 * 60 * 1000,
          `${row.pair} ${series.expiry} should be a concrete contract rather than an ambiguous long series`,
        );
        assert.ok(series.points.every((point, index) => (
          Number.isFinite(point.value) &&
          point.date >= contract.historyChart.startDate &&
          point.date <= contract.historyChart.endDate &&
          (index === 0 || point.date > series.points[index - 1].date)
        )));
      }
      const selectedSeries = contract.historyChart.series.find((series) => series.expiry === contract.expiry);
      assert.ok(selectedSeries, `${row.pair} ${contract.expiry} should be part of its same-month history sample`);
      assert.ok(contract.historyChart.statisticsPointCount >= contract.historyChart.renderPointCount);
    }
  }

  const imIc = payload.rows.find((row) => row.pair === "IM-IC价差");
  const imIcExpiries = new Set(imIc.contracts.map((contract) => contract.expiry));
  assert.ok(imIcExpiries.size > 0 && imIcExpiries.size <= 4);
  assert.ok(imIc.contracts.every((contract) => /^\d{4}$/.test(contract.expiry)));

  for (const pair of oilseedMonthPairs) {
    const row = payload.rows.find((candidate) => candidate.pair === pair);
    assert.ok(row, `${pair} should be present`);
    assert.ok(row.contracts.length > 0 && row.contracts.length <= 4, `${pair} should have filtered contract details`);
    assert.ok(row.contracts.every((contract) => ["01", "05", "09"].includes(contract.expiry.slice(-2))), `${pair} should only show 1/5/9 contracts`);
  }

  const rebarOreRatio = payload.rows.find((row) => row.pair === "螺/矿比价");
  assert.ok(rebarOreRatio.contracts.length > 0 && rebarOreRatio.contracts.length <= 4);
  assert.ok(
    rebarOreRatio.contracts.every((contract) => ["01", "05", "10"].includes(contract.expiry.slice(-2))),
    "螺/矿比价 should only show 1/5/10 contracts",
  );
  // An allowed month can disappear when either leg has no current-day liquidity.
  // Require valid listed observations, not the presence of every allowed month.
  assert.ok(rebarOreRatio.contracts.every((contract) => contract.pairedVolume > 0));
  assert.equal(rebarOreRatio.contracts.some((contract) => contract.expiry.endsWith("09")), false);

  const aluminumAlloySpread = payload.rows.find((row) => row.pair === "铝合金-沪铝价差");
  assert.ok(aluminumAlloySpread, "铝合金-沪铝价差 should be present");
  assert.equal(aluminumAlloySpread.leftSymbol, "adJQ00.SF");
  assert.equal(aluminumAlloySpread.rightSymbol, "alJQ00.SF");
  assert.equal(aluminumAlloySpread.formulaLabel, "AD − AL（元/吨；未扣辅料与加工成本）");
  assert.equal(aluminumAlloySpread.lots, "1:2");
  assert.equal(aluminumAlloySpread.mainHistoryChart.grain, FULL_DAILY_SINCE_LISTING_GRAIN);
  assert.equal(aluminumAlloySpread.mainHistoryChart.startDate, "2025-06-10");
  assert.equal(
    aluminumAlloySpread.mainHistoryChart.startDate,
    aluminumAlloySpread.mainHistoryChart.series[0].points[0].date,
  );
  assertIncreasingHistory(aluminumAlloySpread.mainHistoryChart.series[0].points, "铝合金-沪铝价差加权");
  assert.equal(aluminumAlloySpread.contractSelection, "nearest");
  assert.equal(aluminumAlloySpread.contracts.length, 4);
  assert.deepEqual(
    aluminumAlloySpread.contracts.map((contract) => contract.expiry),
    [...new Set(aluminumAlloySpread.contracts.map((contract) => contract.expiry))].sort(),
    "铝合金-沪铝价差 should display four unique months from nearest to farthest",
  );
  for (const contract of aluminumAlloySpread.contracts) {
    assert.equal(contract.lots, "1:2");
    assert.equal(contract.pairedVolume, Math.min(contract.leftVolume, Math.floor(contract.rightVolume / 2)));
    const firstDate = contract.historyChart.series
      .flatMap((series) => series.points.map((point) => point.date))
      .sort()[0];
    assert.equal(contract.historyChart.startDate, firstDate);
  }

  const proteinContract = payload.rows
    .find((row) => row.pair === "蛋白质价差")
    .contracts[0];
  assert.ok(proteinContract.historyChart.series.length > 5, "protein spread should include more than five historical same-month contracts");
  assert.equal(proteinContract.historyChart.series.at(-1).expiry, proteinContract.expiry);
  assert.ok(
    Date.parse(proteinContract.historyChart.endDate) - Date.parse(proteinContract.historyChart.startDate) >= 3650 * 24 * 60 * 60 * 1000,
    "protein spread chart should span at least ten calendar years",
  );
  assert.equal(proteinContract.historyChart.title, `蛋白质价差历年${Number(proteinContract.expiry.slice(-2))}月合约`);

  const cokeCoal = payload.rows.find((row) => row.pair === "焦炭/焦煤比价");
  assert.ok(cokeCoal, "焦炭/焦煤比价 should be present");
  assert.equal(cokeCoal.leftSymbol, "jJQ00.DF");
  assert.equal(cokeCoal.rightSymbol, "jmJQ00.DF");
  assertFormattedRatio(cokeCoal.current);
  assert.ok(cokeCoal.contracts.length > 0 && cokeCoal.contracts.length <= 4);
  assert.ok(
    cokeCoal.contracts.every((contract) => ["01", "05", "09"].includes(contract.expiry.slice(-2))),
    "焦炭/焦煤比价 should only show weighted and 1/5/9 contract observations",
  );

  const oilMeal = payload.rows.find((row) => row.pair === "油/粕比价");
  assert.ok(oilMeal, "油/粕比价 should be present");
  assert.equal(oilMeal.leftSymbol, "yJQ00.DF");
  assert.equal(oilMeal.rightSymbol, "mJQ00.DF");
  assertFormattedRatio(oilMeal.current);
  // Live rolling thresholds and listed delivery years change with new data.
  // Full-daily calculation (including coincident compact/daily quantiles) is
  // covered with controlled inputs in test_chart_statistics.py.
  for (const contract of oilMeal.contracts) {
    const chart = contract.historyChart;
    assert.ok(chart.statisticsPointCount > chart.renderPointCount);
    const thresholds = chart.quantileThresholds;
    assert.deepEqual(thresholds.map((item) => item.label), ["3%", "97%"]);
    assert.ok(thresholds.every((item) => Number.isFinite(item.value)));
    assert.ok(thresholds[0].value <= thresholds[1].value);
  }

  const addedRatios = new Map([
    ["棕榈油/菜油比价", ["pJQ00.DF", "OIJQ00.ZF"]],
    ["菜油/豆油比价", ["OIJQ00.ZF", "yJQ00.DF"]],
    ["燃料油/沥青比价", ["fuJQ00.SF", "buJQ00.SF"]],
    ["燃料油/原油比价", ["fuJQ00.SF", "scJQ00.INE"]],
    ["20号胶/BR橡胶比价", ["nrJQ00.INE", "brJQ00.SF"]],
    ["玻璃/烧碱比价", ["FGJQ00.ZF", "SHJQ00.ZF"]],
    ["镍/不锈钢比价", ["niJQ00.SF", "ssJQ00.SF"]],
    ["聚丙烯/甲醇比价", ["ppJQ00.DF", "MAJQ00.ZF"]],
  ]);
  for (const [pair, [leftSymbol, rightSymbol]] of addedRatios) {
    const row = payload.rows.find((item) => item.pair === pair);
    assert.ok(row, `${pair} should be present`);
    assert.match(row.pair, /比价$/);
    assert.equal(row.leftSymbol, leftSymbol);
    assert.equal(row.rightSymbol, rightSymbol);
    assertFormattedRatio(row.current);
  }

  const soyPalmSpread = payload.rows.find((row) => row.pair === "豆棕价差");
  assert.ok(soyPalmSpread, "豆棕价差 should replace the palm/soybean ratio");
  assert.equal(payload.rows.some((row) => row.pair === "棕榈油/豆油比价"), false);
  assert.equal(soyPalmSpread.leftSymbol, "yJQ00.DF");
  assert.equal(soyPalmSpread.rightSymbol, "pJQ00.DF");
  assert.equal(soyPalmSpread.current, Number(soyPalmSpread.current).toFixed(0));
  assert.match(soyPalmSpread.formulaLabel, /豆油.*棕榈油/);
  assert.equal(soyPalmSpread.lots, "1:1");
  assert.equal(soyPalmSpread.mainHistoryChart.unit, "元/吨");
  assert.ok(Math.abs(soyPalmSpread.mainHistoryChart.series[0].points.at(-1).value - Number(soyPalmSpread.current)) <= 0.500001);
  assert.equal(soyPalmSpread.mainContinuousObservation.leftSymbol, "y00.DF");
  assert.equal(soyPalmSpread.mainContinuousObservation.rightSymbol, "p00.DF");
  for (const contract of soyPalmSpread.contracts) {
    assert.equal(contract.leftSymbol, `y${contract.expiry}.DF`);
    assert.equal(contract.rightSymbol, `p${contract.expiry}.DF`);
    assert.equal(contract.lots, "1:1");
    assert.equal(contract.historyChart.unit, "元/吨");
    assert.ok(contract.historyChart.series.every((series) => series.leftSymbol === `y${series.expiry}.DF` && series.rightSymbol === `p${series.expiry}.DF`));
  }

  const fuelCrude = payload.rows.find((row) => row.pair === "燃料油/原油比价");
  assert.equal(fuelCrude.marketCategory, "工业品");
  assert.equal(fuelCrude.mainHistoryChart.unit, "桶/吨");
  assert.equal(fuelCrude.mainHistoryChart.source, "xtdata");
  assertDisplayedRatio(fuelCrude.current, fuelCrude.mainHistoryChart.series[0].points.at(-1).value);
  assert.match(fuelCrude.formulaLabel, /未作吨桶或税制换算/);
  assert.equal(fuelCrude.mainContinuousObservation.leftSymbol, "fu00.SF");
  assert.equal(fuelCrude.mainContinuousObservation.rightSymbol, "sc00.INE");
  assert.equal(fuelCrude.mainContinuousObservation.historyChart, null);
  for (const contract of fuelCrude.contracts) {
    assert.equal(contract.leftSymbol, `fu${contract.expiry}.SF`);
    assert.equal(contract.rightSymbol, `sc${contract.expiry}.INE`);
    assert.equal(contract.historyChart.unit, "桶/吨");
    for (const series of contract.historyChart.series) {
      assert.equal(series.leftSymbol, `fu${series.expiry}.SF`);
      assert.equal(series.rightSymbol, `sc${series.expiry}.INE`);
    }
  }

  const goldOil = payload.rows.find((row) => row.pair === "金/油比价");
  assert.equal(goldOil.leftSymbol, "auJQ00.SF");
  assert.equal(goldOil.rightSymbol, "scJQ00.INE");
  assert.equal(goldOil.marketCategory, "工业品");
  assert.equal(goldOil.strategyType, "趋势");
  assert.equal(goldOil.mainHistoryChart.unit, "桶/金衡盎司");
  assert.equal(goldOil.mainHistoryChart.source, "xtdata");
  assert.match(goldOil.formulaLabel, /31\.1034768/);
  assert.equal(goldOil.mainContinuousObservation.leftSymbol, "au00.SF");
  assert.equal(goldOil.mainContinuousObservation.rightSymbol, "sc00.INE");
  assertDisplayedRatio(goldOil.current, goldOil.mainHistoryChart.series[0].points.at(-1).value);
  for (const contract of goldOil.contracts) {
    assert.equal(contract.leftSymbol, `au${contract.expiry}.SF`);
    assert.equal(contract.rightSymbol, `sc${contract.expiry}.INE`);
    assert.equal(contract.historyChart.unit, "桶/金衡盎司");
    assert.ok(contract.historyChart.series.every((series) => /31\.1034768/.test(series.formulaLabel)));
  }

  assert.equal(payload.rows.some((row) => row.pair === "玻璃/聚乙烯比价"), false);
  assert.equal(payload.rows.some((row) => row.pair === "猪肉/玉米比价"), false);
  assert.equal(payload.rows.some((row) => row.pair === "玻璃/聚丙烯比价"), false);
  const glassSoda = payload.rows.find((row) => row.pair === "玻璃/纯碱比价");
  assert.ok(glassSoda);
  assert.equal(glassSoda.leftSymbol, "FGJQ00.ZF");
  assert.equal(glassSoda.rightSymbol, "SAJQ00.ZF");
  assertFormattedRatio(glassSoda.current);
  assert.equal(payload.rows.some((row) => row.pair === "纯碱玻璃比"), false);

  const relatedObservations = new Map([
    ["聚丙烯/甲醇比价", ["mto-screen-margin", "MTO盘面利润", "ppJQ00.DF", "MAJQ00.ZF", "聚丙烯 − 3 × 甲醇（未扣加工费等）", "2:3"]],
    ["玻璃/纯碱比价", ["glass-production-profit", "玻璃生产利润", "FGJQ00.ZF", "SAJQ00.ZF", "FG − 0.2 × SA（未扣燃料与其他成本）", "5:1"]],
    ["焦炭/焦煤比价", ["coking-profit", "焦化利润", "jJQ00.DF", "jmJQ00.DF", "J − 1.3 × JM（未扣其他成本）", "6:13"]],
  ]);
  for (const [parentPair, [key, label, leftSymbol, rightSymbol, formulaLabel, lots]] of relatedObservations) {
    const parent = payload.rows.find((row) => row.pair === parentPair);
    assert.ok(parent);
    assert.equal(parent.relatedObservations.length, 1);
    const observation = parent.relatedObservations[0];
    assert.equal(observation.key, key);
    assert.equal(observation.label, label);
    assert.equal(observation.leftSymbol, leftSymbol);
    assert.equal(observation.rightSymbol, rightSymbol);
    assert.equal(observation.formulaLabel, formulaLabel);
    assert.equal(observation.lots, lots);
    assert.match(observation.current, /^-?\d+$/);
    assert.ok(observation.historyChart);
    assert.equal(observation.historyChart.title, `${label}加权走势`);
    assert.equal(observation.historyChart.series[0].expiry, "加权");
    assert.ok(observation.historyChart.series[0].points.length >= 300);
  }
  assert.equal(payload.rows.some((row) => row.pair === "玻璃生产利润"), false);
  assert.equal(payload.rows.some((row) => row.pair === "焦化利润"), false);
  assert.equal(payload.rows.some((row) => row.pair === "MTO盘面利润"), false);

  assert.equal(payload.rows.some((row) => row.pair === "PTA盘面加工费"), false);
  assert.equal(payload.rows.some((row) => row.pair === "塑料-聚丙烯价差"), false);

  assert.equal(payload.rows.some((row) => row.pair === "涤纶短纤生产利润价差"), false);

  for (const row of payload.rows.filter((item) => item.pairType === "期货套利")) {
    const isEquityIndex = [row.leftSymbol, row.rightSymbol].some((symbol) => /^(IC|IM|IF)00\.IF$/.test(symbol));
    if (isEquityIndex) {
      assert.equal(row.seriesMode, "main", `${row.pair} should keep the 00 main-continuous default`);
      assert.equal(row.mainContinuousObservation, null);
      assert.ok(row.mainHistoryChart, `${row.pair} should include an expandable main-continuous chart`);
    } else {
      assert.equal(row.seriesMode, "weighted", `${row.pair} should use the JQ00 weighted default`);
      assert.ok(row.mainHistoryChart, `${row.pair} should include an expandable weighted-index chart`);
      assert.equal(row.mainHistoryChart.series[0].expiry, "加权");
      assert.match(row.leftSymbol, /JQ00\./);
      assert.match(row.rightSymbol, /JQ00\./);
      if (row.thirdSymbol) {
        assert.match(row.thirdSymbol, /JQ00\./);
        assert.equal(row.mainContinuousObservation, null);
      } else {
        assert.ok(row.mainContinuousObservation, `${row.pair} should retain a main-continuous observation`);
        assert.doesNotMatch(row.mainContinuousObservation.leftSymbol, /JQ00\./);
        assert.doesNotMatch(row.mainContinuousObservation.rightSymbol, /JQ00\./);
      }
    }
  }

  for (const row of payload.rows) {
    assert.match(row.allTimeRange, /^.+ ~ .+$/, `${row.pair} all-time range`);
    assert.match(row.fiveYearRange, /^.+ ~ .+$/, `${row.pair} five-year range`);
  }
});

test("equity-index futures pairs include a pinned spot observation", async () => {
  const payload = JSON.parse(await readFile(new URL("../app/data/arbitrage.json", import.meta.url), "utf8"));
  const expected = new Map([
    ["IC/IF比价", ["中证500/沪深300", "000905.SH", "000300.SH", "比价"]],
    ["IM/IF比价", ["中证1000/沪深300", "000852.SH", "000300.SH", "比价"]],
    ["IM-IC价差", ["中证1000-中证500", "000852.SH", "000905.SH", "现货指数"]],
  ]);

  for (const [pair, [label, leftSymbol, rightSymbol, spotSeriesLabel]] of expected) {
    const row = payload.rows.find((item) => item.pair === pair);
    assert.equal(row.spotObservation.label, label);
    assert.equal(row.spotObservation.leftSymbol, leftSymbol);
    assert.equal(row.spotObservation.rightSymbol, rightSymbol);
    assert.ok(row.spotObservation.percentile >= 0 && row.spotObservation.percentile <= 100);
    for (const [chart, seriesLabel] of [
      [row.spotObservation.historyChart, spotSeriesLabel],
      [row.mainHistoryChart, "主连"],
    ]) {
      assert.ok(chart, `${pair} ${seriesLabel} chart should be present`);
      assert.equal(chart.source, "xtdata");
      assert.equal(chart.grain, HYBRID_CHART_GRAIN);
      assert.equal(chart.series.length, 1);
      assert.equal(chart.series[0].expiry, seriesLabel);
      assert.ok(chart.series[0].points.length >= 180);
      assertHybridHistory(chart.series[0].points, `${pair} ${seriesLabel}`);
      assert.ok(Date.parse(chart.endDate) - Date.parse(chart.startDate) >= 1000 * 24 * 60 * 60 * 1000);
    }
    assert.ok(row.contracts.every((contract) => contract.historyChart === null));
  }
  const imIfRow = payload.rows.find((row) => row.pair === "IM/IF比价");
  const imIfSpotChart = imIfRow.spotObservation.historyChart;
  assert.equal(imIfSpotChart.overlaySeries.label, "中证1000现货（右轴）");
  assert.equal(imIfSpotChart.overlaySeries.symbol, "000852.SH");
  assert.equal(imIfSpotChart.overlaySeries.unit, "点位");
  assert.deepEqual(
    imIfSpotChart.overlaySeries.points.map((point) => point.date),
    imIfSpotChart.series[0].points.map((point) => point.date),
  );
  assert.ok(imIfSpotChart.overlaySeries.points.every((point) => point.value > 0));
  assert.deepEqual(imIfSpotChart.fixedThresholds, [
    { label: "低位 1.4", value: 1.4 },
    { label: "高位 1.8", value: 1.8 },
  ]);
  assert.deepEqual(imIfSpotChart.overlayThresholds, [
    { label: "高位 8500", value: 8500 },
  ]);
  assert.deepEqual(imIfSpotChart.quantileThresholds.map((threshold) => threshold.label), ["3%", "97%"]);
  assert.equal(imIfRow.mainHistoryChart.overlaySeries, undefined);
  assert.equal(imIfRow.mainHistoryChart.fixedThresholds, undefined);
  assert.equal(imIfRow.mainHistoryChart.overlayThresholds, undefined);
  const icIfRow = payload.rows.find((row) => row.pair === "IC/IF比价");
  const icIfSpotChart = icIfRow.spotObservation.historyChart;
  assert.equal(icIfSpotChart.overlaySeries.label, "中证500现货（右轴）");
  assert.equal(icIfSpotChart.overlaySeries.symbol, "000905.SH");
  assert.equal(icIfSpotChart.overlaySeries.unit, "点位");
  assert.deepEqual(
    icIfSpotChart.overlaySeries.points.map((point) => point.date),
    icIfSpotChart.series[0].points.map((point) => point.date),
  );
  assert.ok(icIfSpotChart.overlaySeries.points.every((point) => Number.isFinite(point.value) && point.value > 0));
  assert.equal(icIfRow.mainHistoryChart.overlaySeries, undefined);
  assert.equal(icIfRow.mainHistoryChart.correlations, undefined);
  assert.deepEqual(icIfSpotChart.fixedThresholds, [
    { label: "低位 1.40", value: 1.4 },
    { label: "高位 1.80", value: 1.8 },
  ]);
  assert.deepEqual(icIfSpotChart.quantileThresholds.map((threshold) => threshold.label), ["3%", "97%"]);
  assert.equal(icIfSpotChart.overlayThresholds, undefined);
  assert.match(icIfSpotChart.correlations[1].method, /比价日收益率 vs 中证500日收益率/);
  const imIcRow = payload.rows.find((row) => row.pair === "IM-IC价差");
  const imIcSpotChart = imIcRow.spotObservation.historyChart;
  assert.equal(imIcSpotChart.overlaySeries.label, "中证1000现货（右轴）");
  assert.equal(imIcSpotChart.overlaySeries.symbol, "000852.SH");
  assert.equal(imIcSpotChart.overlaySeries.unit, "点位");
  assert.deepEqual(
    imIcSpotChart.overlaySeries.points.map((point) => point.date),
    imIcSpotChart.series[0].points.map((point) => point.date),
  );
  assert.ok(imIcSpotChart.overlaySeries.points.every((point) => point.value > 0));
  assert.equal(imIcRow.mainHistoryChart.overlaySeries, undefined);
  assert.equal(imIcSpotChart.fixedThresholds, undefined);
  assert.equal(imIcSpotChart.overlayThresholds, undefined);
  for (const [chart, pair] of [[imIfSpotChart, "IM/IF比价"], [imIcSpotChart, "IM-IC价差"], [icIfSpotChart, "IC/IF比价"]]) {
    assert.deepEqual(chart.correlations.map((item) => item.label), ["10年水平相关", "日变动相关"]);
    for (const [index, correlation] of chart.correlations.entries()) {
      assert.ok(Number.isFinite(correlation.value), `${pair} ${correlation.label} should be finite`);
      assert.ok(correlation.value >= -1 && correlation.value <= 1, `${pair} ${correlation.label} should be bounded`);
      assert.equal(correlation.sampleSize, chart.statisticsPointCount - index, `${pair} ${correlation.label} should use the full aligned daily sample`);
      assert.match(correlation.method, /Pearson/);
    }
    assert.match(chart.correlations[1].method, pair === "IM-IC价差" ? /价差一阶差分/ : /比价日收益率/);
  }
  assert.equal(payload.rows.filter((row) => row.spotObservation !== null).length, expected.size);
});

test("every weighted pair includes an expandable weighted-index chart", async () => {
  const payload = JSON.parse(await readFile(new URL("../app/data/arbitrage.json", import.meta.url), "utf8"));
  const weightedRows = payload.rows.filter((row) => row.seriesMode === "weighted");

  assert.ok(weightedRows.length > 0);
  for (const row of weightedRows) {
    const chart = row.mainHistoryChart;
    assert.ok(chart, `${row.pair} should include a weighted-index chart`);
    assert.equal(chart.title, `${row.pair}加权走势`);
    assert.equal(chart.source, "xtdata");
    const isAluminumAlloySpread = row.pair === "铝合金-沪铝价差";
    assert.equal(
      chart.grain,
      isAluminumAlloySpread ? FULL_DAILY_SINCE_LISTING_GRAIN : HYBRID_CHART_GRAIN,
    );
    assert.equal(chart.series.length, 1);
    assert.equal(chart.series[0].expiry, "加权");
    assert.equal(chart.series[0].leftSymbol, row.leftSymbol);
    assert.equal(chart.series[0].rightSymbol, row.rightSymbol);
    assert.ok(chart.series[0].points.length >= 120);
    assert.equal(chart.renderPointCount, chart.series[0].points.length);
    assert.ok(chart.statisticsPointCount >= chart.renderPointCount);
    assert.deepEqual(chart.quantileThresholds.map((item) => item.label), ["3%", "97%"]);
    if (isAluminumAlloySpread) {
      assertIncreasingHistory(chart.series[0].points, row.pair);
    } else {
      assertHybridHistory(chart.series[0].points, row.pair);
    }
    assert.equal(chart.series[0].points.at(-1).date, payload.dataDate);
    assert.ok(
      Date.parse(chart.endDate) - Date.parse(chart.startDate)
      >= (isAluminumAlloySpread ? 300 : 600) * 24 * 60 * 60 * 1000,
    );
    assert.ok(chart.series[0].points.every((point) => point.date <= payload.dataDate));
  }

  const pageSource = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(pageSource, /historyChart: row\.mainHistoryChart/);
  assert.match(pageSource, /historyToggleLabel\(row\.pair, option\.label, isHistoryExpanded\)/);
  assert.match(pageSource, /option\.historyChart &&/);
});

test("spot-reference pairs include expandable xtdata history charts", async () => {
  const payload = JSON.parse(await readFile(new URL("../app/data/arbitrage.json", import.meta.url), "utf8"));
  const expected = new Map([
    ["科创50/上证50", ["000688.SH", "000016.SH"]],
    ["创业板/沪深300", ["399006.SZ", "000300.SH"]],
  ]);

  for (const [pair, [leftSymbol, rightSymbol]] of expected) {
    const row = payload.rows.find((item) => item.pair === pair);
    assert.equal(row.pairType, "现货参考");
    assert.equal(row.contracts.length, 0);
    assert.equal(row.spotObservation, null);
    assert.ok(row.mainHistoryChart, `${pair} should include an expandable spot chart`);
    assert.equal(row.mainHistoryChart.title, `${pair}现货走势`);
    assert.equal(row.mainHistoryChart.source, "xtdata");
    assert.equal(row.mainHistoryChart.grain, HYBRID_CHART_GRAIN);
    assert.equal(row.mainHistoryChart.series.length, 1);
    assert.equal(row.mainHistoryChart.series[0].expiry, "现货");
    assert.equal(row.mainHistoryChart.series[0].leftSymbol, leftSymbol);
    assert.equal(row.mainHistoryChart.series[0].rightSymbol, rightSymbol);
    assert.ok(row.mainHistoryChart.series[0].points.length >= 300);
    assertHybridHistory(row.mainHistoryChart.series[0].points, pair);
    assert.equal(row.mainHistoryChart.series[0].points.at(-1).date, payload.dataDate);
  }
  const growthChart = payload.rows.find((row) => row.pair === "创业板/沪深300").mainHistoryChart;
  assert.equal(growthChart.overlaySeries.symbol, "399006.SZ");
  assert.equal(growthChart.overlaySeries.label, "创业板指数（右轴）");
  assert.equal(growthChart.overlaySeries.unit, "点位");
  assert.deepEqual(growthChart.overlaySeries.points.map((point) => point.date), growthChart.series[0].points.map((point) => point.date));
  assert.ok(growthChart.overlaySeries.points.every((point) => Number.isFinite(point.value) && point.value > 0));
  assert.deepEqual(growthChart.quantileThresholds.map((threshold) => threshold.label), ["3%", "97%"]);
});

test("IC term spread retains its observations after the duplicate IM table row is removed", async () => {
  const payload = JSON.parse(await readFile(new URL("../app/data/arbitrage.json", import.meta.url), "utf8"));
  assert.equal(payload.rows.some((row) => row.pair === "IM期限套"), false);
  assert.deepEqual(payload.rows.filter((row) => row.pairType === "期限套利").map((row) => row.pair), ["IC期限套"]);
  const configurations = [
    {
      pair: "IC期限套",
      root: "IC",
      spotSymbol: "000905.SH",
      spotLabel: "中证500",
      startDate: "2015-04-16",
      thresholds: {
        下季: [{ label: "低位 7.41%", value: 0.0741 }, { label: "高位 10.77%", value: 0.1077 }],
        隔季: [{ label: "低位 8.19%", value: 0.0819 }, { label: "高位 10.95%", value: 0.1095 }],
      },
    },
  ];

  for (const configuration of configurations) {
    const row = payload.rows.find((item) => item.pair === configuration.pair);
    assert.ok(row);
    assert.equal(row.pairType, "期限套利");
    assert.equal(row.seriesMode, "term");
    assert.equal(row.denominatorSymbol, configuration.spotSymbol);
    assert.equal(row.rollTradingDays, undefined);
    assert.equal(row.rollRule, "当月合约正常跟踪至到期，到期后自然切换为次月合约");
    assert.equal(row.formulaLabel, `(${configuration.root}当月 − ${configuration.root}下季) × 12 / 月差 / ${configuration.spotLabel}`);
    assert.match(row.leftSymbol, new RegExp(`^${configuration.root}\\d{4}\\.IF$`));
    assert.match(row.rightSymbol, new RegExp(`^${configuration.root}\\d{4}\\.IF$`));
    assert.ok(row.leftSymbol < row.rightSymbol);
    assert.equal(row.contracts.length, 0);
    assert.equal(row.leftStructure, null);
    assert.equal(row.rightStructure, null);
    assert.equal(row.spotObservation, null);
    assert.ok(Number.isFinite(row.nearPrice));
    assert.ok(Number.isFinite(row.farPrice));
    assert.ok(Number.isFinite(row.spotPrice));
    const expirySerial = (symbol) => {
      const match = symbol.match(new RegExp(`^${configuration.root}(\\d{2})(\\d{2})\\.IF$`));
      assert.ok(match, `${symbol} should be a concrete ${configuration.root} contract`);
      return Number(match[1]) * 12 + Number(match[2]);
    };
    assert.equal(row.monthGap, expirySerial(row.rightSymbol) - expirySerial(row.leftSymbol));
    const expectedCurrent = (row.nearPrice - row.farPrice) * 12 / row.monthGap / row.spotPrice;
    assert.equal(row.current, `${(expectedCurrent * 100).toFixed(2)}%`);
    assert.match(row.previous, /^-?\d+\.\d{2}%$/);
    assert.match(row.change, /^[+-]\d+\.\d{2}%$/);
    assert.match(row.allTimeRange, /^-?\d+\.\d{2}% ~ -?\d+\.\d{2}%$/);
    assert.match(row.fiveYearRange, /^-?\d+\.\d{2}% ~ -?\d+\.\d{2}%$/);
    assert.deepEqual(row.termObservations.map((item) => [item.key, item.label]), [
      ["term-down", "下季"],
      ["term-skip", "隔季"],
    ]);
    assert.equal(row.termObservations[0].rightSymbol, row.rightSymbol);
    assert.deepEqual(row.mainHistoryChart, row.termObservations[0].historyChart);

    const [down, skip] = row.termObservations;
    assert.equal(expirySerial(skip.rightSymbol) - expirySerial(down.rightSymbol), 3);

    for (const observation of row.termObservations) {
      assert.equal(observation.denominatorSymbol, configuration.spotSymbol);
      assert.equal(observation.leftSymbol, row.leftSymbol);
      assert.equal(observation.formulaLabel, `(${configuration.root}当月 − ${configuration.root}${observation.label}) × 12 / 月差 / ${configuration.spotLabel}`);
      assert.equal(observation.monthGap, expirySerial(observation.rightSymbol) - expirySerial(observation.leftSymbol));
      const observationCurrent = (observation.nearPrice - observation.farPrice) * 12 / observation.monthGap / observation.spotPrice;
      assert.equal(observation.current, `${(observationCurrent * 100).toFixed(2)}%`);
      assert.match(observation.previous, /^-?\d+\.\d{2}%$/);
      assert.match(observation.change, /^[+-]\d+\.\d{2}%$/);
      assert.match(observation.allTimeRange, /^-?\d+\.\d{2}% ~ -?\d+\.\d{2}%$/);
      assert.match(observation.fiveYearRange, /^-?\d+\.\d{2}% ~ -?\d+\.\d{2}%$/);
      const chart = observation.historyChart;
      assert.ok(chart);
      assert.equal(chart.title, `${configuration.pair}（当月-${observation.label}）走势`);
      assert.equal(chart.unit, "百分比");
      assert.equal(chart.source, "xtdata");
      assert.equal(chart.grain, HYBRID_CHART_GRAIN);
      assert.deepEqual(chart.fixedThresholds, configuration.thresholds[observation.label]);
      assert.deepEqual(chart.quantileThresholds.map((threshold) => threshold.label), ["3%", "97%"]);
      assert.equal(chart.overlayThresholds, undefined);
      assert.equal(chart.series.length, 1);
      assert.equal(chart.series[0].expiry, observation.label);
      assert.ok(chart.series[0].points.length >= 180);
      assertHybridHistory(chart.series[0].points, `${configuration.pair} ${observation.label}`);
      assert.ok(chart.series[0].points[0].date >= configuration.startDate);
      assert.equal(chart.startDate, chart.series[0].points[0].date);
      assert.equal(chart.series[0].points.at(-1).date, payload.dataDate);
      assert.ok(Math.abs(chart.series[0].points.at(-1).value - observationCurrent) <= 0.0000005);
      assert.ok(chart.series[0].points.every((point, index) => (
        Number.isFinite(point.value)
        && point.date <= payload.dataDate
        && (index === 0 || point.date > chart.series[0].points[index - 1].date)
      )));
    }
  }
});

test("term structures use exactly the contract months displayed for each pair", async () => {
  const payload = JSON.parse(await readFile(new URL("../app/data/arbitrage.json", import.meta.url), "utf8"));
  for (const row of payload.rows) {
    if (row.contracts.length < 2) {
      assert.equal(row.leftStructure, null);
      assert.equal(row.rightStructure, null);
      continue;
    }
    const structures = [row.leftStructure, row.rightStructure];
    if (row.thirdSymbol) structures.push(row.thirdStructure);
    for (const [side, structure] of structures.entries()) {
      assert.ok(structure);
      assert.ok(["Contango", "Back", "混合", "平坦"].includes(structure.state));
      assert.equal(structure.scope, "displayed_contracts");
      assert.equal(structure.contractCount, row.contracts.length);
      assert.deepEqual(structure.curve.map((point) => point.expiry), row.contracts.map((contract) => contract.expiry));
      const symbolKey = ["leftSymbol", "rightSymbol", "thirdSymbol"][side];
      assert.deepEqual(structure.curve.map((point) => point.symbol), row.contracts.map((contract) => contract[symbolKey]));
      assert.ok(structure.curve.every((point) => Number.isFinite(point.price) && point.price > 0));
      assert.ok(structure.nearExpiry < structure.farExpiry);
      assert.equal(structure.nearExpiry, structure.curve[0].expiry);
      assert.equal(structure.farExpiry, structure.curve.at(-1).expiry);
      assert.equal(structure.nearPrice, structure.curve[0].price);
      assert.equal(structure.farPrice, structure.curve.at(-1).price);
      const movements = structure.curve.slice(1).map((point, index) => point.price - structure.curve[index].price);
      const rising = movements.some((change) => change > 1e-8);
      const falling = movements.some((change) => change < -1e-8);
      assert.equal(structure.state, rising && falling ? "混合" : rising ? "Contango" : falling ? "Back" : "平坦");
      assert.ok(Math.abs(structure.changePct - (structure.farPrice / structure.nearPrice - 1) * 100) < 0.00011);
    }
  }
});

test("xtdata-only integrity validation is internally consistent", async () => {
  const payload = JSON.parse(await readFile(new URL("../app/data/arbitrage.json", import.meta.url), "utf8"));
  const validation = payload.sourceValidation;
  assert.match(payload.source, /xtdata.*用户批准/);
  assert.equal(validation.mode, "xtdata_only");
  assertMembers(validation.checks.map((check) => check.xtSymbol), dataContract.domesticSymbols, "domestic sources");
  assert.ok(validation.checks.every((check) => !/^(lh|c)(JQ00|00)\.DF$/.test(check.xtSymbol)));
  assert.equal(validation.checks.length, validation.summary.total);
  assert.equal(validation.summary.consistent, validation.summary.total);
  assert.equal(validation.summary.review, 0);
  assert.equal(validation.summary.unavailable, 0);
  assert.ok(validation.checks.every((check) => check.date === payload.dataDate));
  assert.ok(validation.checks.every((check) => check.status === "完整"));
  assert.ok(validation.checks.every((check) => check.akMode === "disabled"));
});

test("copper aluminum and zinc cross-market ratios use domestic main-continuous divided directly by LME 3M", async () => {
  const payload = JSON.parse(await readFile(new URL("../app/data/arbitrage.json", import.meta.url), "utf8"));
  const expected = new Map([
    ["铜内外盘比价", ["cu00.SF", "CAD.LME", "CAD"]],
    ["铝内外盘比价", ["al00.SF", "AHD.LME", "AHD"]],
    ["锌内外盘比价", ["zn00.SF", "ZSD.LME", "ZSD"]],
  ]);

  for (const [pair, [domesticSymbol, externalSymbol, lmeSymbol]] of expected) {
    const row = payload.rows.find((item) => item.pair === pair);
    assert.ok(row, `${pair} should be present`);
    assert.equal(row.pairType, "跨市场套利");
    assert.equal(row.seriesMode, "external");
    assert.equal(row.leftSymbol, domesticSymbol);
    assert.match(row.leftSymbol, /00\./);
    assert.doesNotMatch(row.leftSymbol, /JQ00\./);
    assert.equal(row.rightSymbol, externalSymbol);
    assert.equal(row.sourceStatus, "外部补充");
    assert.equal(row.contracts.length, 0);
    assert.ok(row.externalSourceDate <= payload.dataDate);
    assert.equal(row.externalSourceMaxLagDays, 5);
    assert.ok(row.domesticPrice > 0);
    assert.ok(row.lmePriceUsdPerTonne > 0);
    assert.equal(row.usdCnyMid, undefined);
    const expectedRatio = row.domesticPrice / row.lmePriceUsdPerTonne;
    assertDisplayedRatio(row.current, expectedRatio);
    assert.equal(row.formulaLabel, `${domesticSymbol} / ${lmeSymbol}.LME`);
    assert.ok(row.mainHistoryChart);
    assert.match(row.mainHistoryChart.source, /xtdata 00主力连续.*AKShare\/新浪 LME三个月电子盘/);
    assert.match(row.mainHistoryChart.grain, new RegExp(`外盘截至${row.externalSourceDate}`));
    assert.equal(row.mainHistoryChart.overlaySeries.label, "美元兑人民币中间价（右轴）");
    assert.equal(row.mainHistoryChart.overlaySeries.symbol, "USDCNY_MID.SAFE");
    assert.match(row.mainHistoryChart.grain, /^更早周频 · 最近20个交易日日线收盘/);
    assert.ok(row.mainHistoryChart.overlaySeries.points.length >= 450);
    assertHybridHistory(row.mainHistoryChart.overlaySeries.points, `${pair} 汇率叠加线`);
    assert.equal(row.mainHistoryChart.overlaySeries.points.at(-1).date, payload.dataDate);
    assert.equal(row.mainHistoryChart.endDate, payload.dataDate);
    assert.ok(row.mainHistoryChart.series[0].points.length >= 300);
    assertIncreasingHistory(row.mainHistoryChart.series[0].points, row.pair);
  }

  assertMembers(payload.externalSources.map((source) => source.symbol), dataContract.externalSymbols, "approved external sources");
  assertExternalDates(payload);
  assert.match(payload.externalSourcePolicy, /主数据日使用国内xtdata最新完整交易日.*外盘与外部指标保留各自实际来源日期.*国内主连÷LME三个月电子盘且不换汇.*风险溢价.*OBFR.*IORB.*IOER.*马盘棕榈油.*美盘油粕比/);
});

test("approved external risk premiums, dollar funding pressure, and cross-market ratios are auditable", async () => {
  const payload = JSON.parse(await readFile(new URL("../app/data/arbitrage.json", import.meta.url), "utf8"));
  const cnRisk = payload.rows.find((row) => row.pair === "ERP：沪深300");
  const usRisk = payload.rows.find((row) => row.pair === "ERP：标普500");
  const dollarFunding = payload.rows.find((row) => row.pair === "美元银行融资压力代理");
  const nasdaqSp = payload.rows.find((row) => row.pair === "纳斯达克/标普500");
  const palmSoy = payload.rows.find((row) => row.pair === "马盘棕榈油/美盘豆油");
  const usOilMeal = payload.rows.find((row) => row.pair === "美盘油粕比");

  for (const row of [cnRisk, usRisk, dollarFunding, nasdaqSp, palmSoy, usOilMeal]) {
    assert.ok(row);
    assert.equal(row.seriesMode, "external");
    assert.equal(row.sourceStatus, "外部补充");
    assert.equal(row.contracts.length, 0);
    assert.ok(row.mainHistoryChart);
    assert.ok(row.externalSourceDate <= payload.dataDate);
    assert.ok(row.externalSourceDate <= row.mainHistoryChart.endDate);
    assert.ok(row.mainHistoryChart.endDate <= payload.dataDate);
    const sourceLagDays = (
      Date.parse(`${row.mainHistoryChart.endDate}T00:00:00Z`)
      - Date.parse(`${row.externalSourceDate}T00:00:00Z`)
    ) / DAY_MS;
    assert.ok(sourceLagDays >= 0 && sourceLagDays <= row.externalSourceMaxLagDays);
    assert.match(row.mainHistoryChart.grain, new RegExp(`外部数据截至${row.externalSourceDate}`));
    assert.match(row.mainHistoryChart.grain, /^更早周频 · 最近20个交易日日线收盘/);
    assert.ok(row.mainHistoryChart.series[0].points.length >= 300);
    assertIncreasingHistory(row.mainHistoryChart.series[0].points, row.pair);
    assert.ok(row.mainHistoryChart.series[0].points.every((point) => point.date <= payload.dataDate));
  }

  assert.equal(cnRisk.current, `${((1 / cnRisk.priceEarningsRatio - cnRisk.bondYieldPct / 100) * 100).toFixed(2)}%`);
  assert.equal(usRisk.current, `${((1 / usRisk.priceEarningsRatio - usRisk.bondYieldPct / 100) * 100).toFixed(2)}%`);
  assert.equal(cnRisk.strategyType, "回归");
  assert.equal(usRisk.strategyType, "外盘监控");
  assert.equal(dollarFunding.current, `${dollarFunding.fundingSpreadBp.toFixed(2)}bp`);
  assert.ok(Math.abs(dollarFunding.fundingSpreadBp - (dollarFunding.obfrPct - dollarFunding.reserveRatePct) * 100) < 0.000001);
  assert.equal(dollarFunding.reserveRateCode, "IORB");
  assert.equal(dollarFunding.formulaLabel, "（OBFR − IORB/IOER）× 100 基点");
  assert.equal(dollarFunding.mainHistoryChart.unit, "基点");
  assert.equal(dollarFunding.mainHistoryChart.startDate, dollarFunding.mainHistoryChart.series[0].points[0].date);
  const fundingHistoryWindowStart = Date.parse(`${calendarYearsBefore(dollarFunding.mainHistoryChart.endDate, 10)}T00:00:00Z`);
  const fundingHistoryStartLagDays = (
    Date.parse(`${dollarFunding.mainHistoryChart.startDate}T00:00:00Z`)
    - fundingHistoryWindowStart
  ) / DAY_MS;
  assert.ok(fundingHistoryStartLagDays >= 0 && fundingHistoryStartLagDays <= 7);
  assert.ok(dollarFunding.mainHistoryChart.series[0].points.length >= 500);
  assert.equal(dollarFunding.mainHistoryChart.series[0].expiry, "美元融资压力（左轴）");
  assert.equal(dollarFunding.mainHistoryChart.overlaySeries.label, "标普500指数（右轴）");
  assert.equal(dollarFunding.mainHistoryChart.overlaySeries.symbol, "INX.SINA");
  assert.equal(dollarFunding.mainHistoryChart.overlaySeries.unit, "点位");
  assert.ok(dollarFunding.mainHistoryChart.overlaySeries.points.length >= 500);
  assertHybridHistory(dollarFunding.mainHistoryChart.overlaySeries.points, "美元融资压力图标普500叠加线");
  assert.ok(dollarFunding.mainHistoryChart.overlaySeries.points[0].date >= dollarFunding.mainHistoryChart.startDate);
  assert.ok(dollarFunding.mainHistoryChart.overlaySeries.points.at(-1).date <= dollarFunding.mainHistoryChart.endDate);
  assert.match(dollarFunding.mainHistoryChart.source, /标普500指数：新浪美股指数/);
  assert.match(dollarFunding.mainHistoryChart.grain, /标普500仅作右轴对照/);
  assert.equal(dollarFunding.pairType, "外盘参考");
  assert.equal(dollarFunding.strategyType, "外盘监控");
  assert.match(dollarFunding.interpretation, /美元银行融资压力代理.*不等同于完整离岸美元流动性指数/);
  assertDisplayedRatio(nasdaqSp.current, nasdaqSp.leftIndexLevel / nasdaqSp.rightIndexLevel);
  assert.equal(nasdaqSp.strategyType, "回归");
  assert.equal(nasdaqSp.marketCategory, "股指");
  assert.ok(
    payload.rows.indexOf(nasdaqSp)
      < payload.rows.findIndex((row) => row.strategyType === "回归" && row.marketCategory === "农产品"),
  );
  assert.equal(palmSoy.leftSymbol, "FCPO.SINA");
  assert.equal(palmSoy.rightSymbol, "BO.SINA");
  assert.equal(palmSoy.formulaLabel, "马盘棕榈油报价（马币/公吨）÷ 美盘豆油报价（美分/磅）");
  assertDisplayedRatio(palmSoy.current, palmSoy.palmOilMyrPerMetricTonne / palmSoy.soybeanOilCentsPerLb);
  assert.equal(palmSoy.soybeanOilUsdPerMetricTonne, undefined);
  assert.equal(palmSoy.soybeanOilMyrPerMetricTonne, undefined);
  assert.equal(palmSoy.fxMyrPerUsd, undefined);
  assert.equal(palmSoy.fxCrossMethod, undefined);
  assert.equal(palmSoy.palmOilCnyPerMetricTonne, undefined);
  assert.equal(palmSoy.soybeanOilCnyPerMetricTonne, undefined);
  assert.equal(cnRisk.mainHistoryChart.unit, "百分比");
  assert.equal(usRisk.mainHistoryChart.unit, "百分比");
  for (const [row, symbol, label] of [
    [cnRisk, "000300.SH", "沪深300指数（右轴）"],
    [usRisk, "INX.SINA", "标普500指数（右轴）"],
  ]) {
    const chart = row.mainHistoryChart;
    assert.equal(chart.series[0].expiry, "ERP（左轴）");
    assert.equal(chart.overlaySeries.symbol, symbol);
    assert.equal(chart.overlaySeries.label, label);
    assert.equal(chart.overlaySeries.unit, "点位");
    assertHybridHistory(chart.overlaySeries.points, `${row.pair} 指数叠加线`);
    assert.ok(chart.overlaySeries.points.every((point) => (
      Number.isFinite(point.value) && point.value > 0
      && point.date >= chart.startDate && point.date <= chart.endDate
    )));
  }
  assert.deepEqual(
    cnRisk.mainHistoryChart.overlaySeries.points.map((point) => point.date),
    cnRisk.mainHistoryChart.series[0].points.map((point) => point.date),
  );
  assert.match(cnRisk.mainHistoryChart.source, /沪深300指数：xtdata（000300.SH）/);
  assert.match(usRisk.mainHistoryChart.source, /标普500指数：新浪美股指数/);
  assert.deepEqual(cnRisk.mainHistoryChart.fixedThresholds, [
    { label: "3%", value: 0.03 },
    { label: "6%", value: 0.06 },
  ]);
  assert.equal(usRisk.mainHistoryChart.fixedThresholds, undefined);
  assert.equal(palmSoy.pairType, "跨市场套利");
  assert.equal(palmSoy.marketCategory, "农产品");
  assert.equal(usOilMeal.pairType, "外盘参考");
  assert.equal(usOilMeal.strategyType, "外盘监控");
  assert.equal(usOilMeal.marketCategory, "农产品");
  assert.equal(usOilMeal.leftSymbol, "BO.SINA");
  assert.equal(usOilMeal.rightSymbol, "SM.SINA");
  assert.equal(usOilMeal.formulaLabel, "美豆油（美分/磅）×20 ÷ 美豆粕（美元/短吨）");
  assertDisplayedRatio(usOilMeal.current, usOilMeal.soybeanOilCentsPerLb * 20 / usOilMeal.soybeanMealUsdPerShortTon);
  assertDisplayedRatio(usOilMeal.current, usOilMeal.soybeanOilUsdPerMetricTonne / usOilMeal.soybeanMealUsdPerMetricTonne);
  assert.equal(usOilMeal.mainHistoryChart.series[0].expiry, "外盘");

  const soybeanOil = payload.externalSources.find((source) => source.symbol === "BO.SINA");
  const soybeanMeal = payload.externalSources.find((source) => source.symbol === "SM.SINA");
  const obfr = payload.externalSources.find((source) => source.symbol === "OBFR.NYFED");
  const reserveRate = payload.externalSources.find((source) => source.symbol === "IORB_IOER.FED");
  assert.equal(soybeanOil.quoteUnit, "美分/磅");
  assert.equal(soybeanMeal.quoteUnit, "美元/短吨");
  assert.match(soybeanOil.path, /sina_foreign_futures[\\/]BO\.csv$/);
  assert.match(soybeanMeal.path, /sina_foreign_futures[\\/]SM\.csv$/);
  assert.equal(obfr.provider, "Federal Reserve Bank of New York");
  assert.equal(reserveRate.provider, "Board of Governors of the Federal Reserve System");
  assert.equal(obfr.quoteUnit, "%");
  assert.equal(reserveRate.quoteUnit, "%");
  assert.match(obfr.path, /newyorkfed[\\/]OBFR\.csv$/);
  assert.match(reserveRate.path, /federalreserve[\\/]IORB_IOER\.csv$/);
  assert.equal(reserveRate.startDate, "2008-10-09");
  assertDailyCalendarCoverage(reserveRate);
  assert.ok(reserveRate.endDate <= snapshotShanghaiDate(payload.updatedAt));
  assert.equal(payload.externalSources.find((source) => source.symbol === "IORB.FED"), undefined);
  assert.equal(payload.externalSources.find((source) => source.symbol === "SOFR.NYFED"), undefined);

  const cnyMyr = payload.externalSources.find((source) => source.symbol === "CNYMYR_MID.SAFE");
  assert.equal(cnyMyr, undefined);
});

test("TL-T spread uses same-day thirty-year minus ten-year government yields in bp", async () => {
  const payload = JSON.parse(await readFile(new URL("../app/data/arbitrage.json", import.meta.url), "utf8"));
  const row = payload.rows.find((item) => item.pair === "TL-T利率差");
  assert.ok(row);
  assert.equal(row.marketCategory, "国债");
  assert.equal(row.strategyType, "回归");
  assert.equal(row.pairType, "现货参考");
  assert.equal(row.leftSymbol, "CN30Y.CHINABOND");
  assert.equal(row.rightSymbol, "CN10Y.CHINABOND");
  assert.ok(Math.abs(row.yieldSpreadBp - (row.thirtyYearYieldPct - row.tenYearYieldPct) * 100) <= 0.000001);
  assert.equal(row.current, `${row.yieldSpreadBp.toFixed(2)}bp`);
  assert.deepEqual(row.externalSourceDates, { "CN30Y.CHINABOND": row.externalSourceDate, "CN10Y.CHINABOND": row.externalSourceDate });
  assert.equal(row.mainHistoryChart.unit, "基点");
  assert.equal(row.mainHistoryChart.endDate, row.externalSourceDate);
  assert.equal(row.mainHistoryChart.series[0].points.at(-1).value, row.yieldSpreadBp);
  assertHybridHistory(row.mainHistoryChart.series[0].points, row.pair);
  assert.ok(row.mainHistoryChart.statisticsPointCount > row.mainHistoryChart.renderPointCount);
  assert.deepEqual(row.mainHistoryChart.quantileThresholds.map((item) => item.label), ["3%", "97%"]);
  assert.equal(row.contracts.length, 0);
  assert.equal(row.lots, "DV01配平");
  for (const field of ["notional", "margin"]) assert.equal(row[field], "—");
  assert.ok(row.treasuryContracts.length > 0);
  for (const contract of row.treasuryContracts) {
    assert.ok(["03", "06", "09", "12"].includes(contract.expiry.slice(-2)));
    assert.equal(contract.leftSymbol, `TL${contract.expiry}.IF`);
    assert.equal(contract.rightSymbol, `T${contract.expiry}.IF`);
    assert.equal(contract.hedge.method, "dv01");
    if (contract.priceStatus !== "unavailable") {
      assert.ok(Math.abs(contract.ratio - contract.leftPrice / contract.rightPrice) <= 1e-8);
      assertDisplayedRatio(contract.current, contract.leftPrice / contract.rightPrice);
      assert.ok(contract.priceDate <= payload.dataDate);
      assert.ok(contract.leftVolume >= 0 && contract.rightVolume >= 0);
      if (contract.statisticsStatus === "ok") {
        assert.ok(contract.percentile >= 0 && contract.percentile <= 100);
        assert.ok(["极度偏高", "偏高", "中性", "偏低", "极度偏低"].includes(contract.signal));
        assert.ok(Number.isFinite(contract.leftChangePct) && Number.isFinite(contract.rightChangePct));
        assert.equal(contract.historyChart.unit, "比值");
        assert.equal(contract.historyChart.month, contract.expiry.slice(-2));
        assert.ok(contract.historyChart.series.some(series => series.expiry === contract.expiry));
        assert.ok(contract.historyChart.series.every(series => series.expiry.slice(-2) === contract.expiry.slice(-2)));
        assert.ok(contract.historyChart.statisticsPointCount >= contract.historyChart.renderPointCount);
      } else {
        assert.equal(contract.statisticsStatus, "unavailable");
        assert.equal(contract.percentile, null);
        assert.equal(contract.signal, null);
        assert.equal(contract.historyChart, null);
      }
    }
    if (contract.hedge.status === "xtdata_unavailable") {
      assert.equal(contract.hedge.lots, "待DV01");
      assert.equal(contract.hedge.dv01DeviationPct, null);
      assert.equal(contract.pairedVolume, null);
    }
  }
  const source = payload.externalSources.find((item) => item.symbol === "CN30Y.CHINABOND");
  assert.equal(source.quoteUnit, "%");
  assert.match(source.path, /chinabond[\\/]CN30Y\.csv$/);
  const response = await render();
  const html = await response.text();
  assert.match(html, /TL-T利率差/);
  assert.match(html, /展开TL-T利率差利率差走势及季度TL\/T比价/);
  assert.match(html, /30年国债收益率 − 10年国债收益率/);
  const pageSource = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(pageSource, /TreasuryQuarterTable|treasury-contract-table/);
  assert.match(pageSource, /hasContracts \|\| hasTermObservations \|\| hasTreasuryContracts/);
});

test("the six selected chart datasets are present in the requested order", async () => {
  const payload = JSON.parse(await readFile(new URL("../app/data/arbitrage.json", import.meta.url), "utf8"));
  assert.deepEqual(
    payload.charts.map((chart) => chart.id),
    dataContract.chartIds,
  );
  for (const chart of payload.charts) {
    assert.ok(chart.points.length >= 180, `${chart.pair} should retain hybrid observations for the available five-year window`);
    assert.ok(chart.points.length <= compactPointLimit(chart.startDate, chart.endDate), `${chart.pair} should stay within its compact calendar window`);
    assert.equal(chart.startDate, chart.points[0].date);
    assert.equal(chart.endDate, chart.points.at(-1).date);
    assert.ok(chart.points.every((point, index) => Number.isFinite(point.value) && (index === 0 || point.date > chart.points[index - 1].date)));
    assert.equal(chart.grain, `${HYBRID_CHART_GRAIN} · MA基于日频`);
    assertHybridHistory(chart.points, chart.pair);
    for (const key of ["ma5", "ma60", "ma250"]) {
      assert.ok(chart.points.every((point) => point[key] === null || Number.isFinite(point[key])), `${chart.pair} ${key} values should be valid`);
      assert.ok(chart.points.some((point) => Number.isFinite(point[key])), `${chart.pair} should contain ${key}`);
    }
  }
  for (const chart of payload.charts.filter((item) => ["rebar-ore", "soy-oil-meal", "copper-aluminum"].includes(item.id))) {
    assert.match(chart.leftSymbol, /JQ00\./);
    assert.match(chart.rightSymbol, /JQ00\./);
  }
});

test("scheduled publishing isolates development work and rejects stale domestic data", async () => {
  const publisher = await readFile(new URL("../scripts/update-and-publish.ps1", import.meta.url), "utf8");
  const installer = await readFile(new URL("../scripts/install-update-and-publish-task.ps1", import.meta.url), "utf8");
  const updater = await readFile(new URL("../scripts/update_xtdata.py", import.meta.url), "utf8");

  assert.match(installer, /D:\\arbitrage-dashboard-publisher/);
  assert.match(installer, /automation\/publisher/);
  assert.match(installer, /worktree add/);
  assert.match(installer, /New-Item -ItemType Junction -Path \$publisherNodeModules -Target \$sourceNodeModules/);
  assert.match(publisher, /domesticFreshnessComplete/);
  assert.match(publisher, /externalRowDatesComplete/);
  assert.match(publisher, /imIfSpotThresholdsComplete/);
  assert.match(publisher, /icIfSpotThresholdsComplete/);
  assert.match(publisher, /aluminumAlloySpreadComplete/);
  assert.match(publisher, /indexTermThresholdsComplete/);
  assert.match(publisher, /Get-NormalizedJsonHash/);
  assert.match(publisher, /Show-DashboardNotification/);
  assert.match(publisher, /\[Console\]::OutputEncoding = \$utf8Encoding/);
  assert.match(publisher, /Substring\(0, 180\)/);
  assert.match(publisher, /restore.*app\/data\/arbitrage\.json/s);
  assert.match(publisher, /HEAD:main/);
  assert.match(updater, /dashboard_domestic_latest_date/);
  assert.match(updater, /expected_domestic_data_date/);
  assert.match(updater, /FUTURE_XTDATA_ROWS_DISCARDED/);
  assert.match(updater, /future_data_detected/);
  assert.doesNotMatch(updater, /dashboard_common_latest_date/);
});
