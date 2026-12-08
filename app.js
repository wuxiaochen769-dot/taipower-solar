/* 台電太陽能即時發電｜GitHub Pages 前端
 * 即時資料：config.js 的 LIVE_URL（Google Apps Script ?view=live）；未設定時使用 data/sample-live.json
 */
(function () {
  "use strict";
  const CFG = window.SOLAR_CONFIG || {};
  // 開發者檢視（2026-11-12）：頁尾「開發者」輸入通關碼後，才會出現「顯示／隱藏資料一致性」按鈕
  //   程式只存通關碼的雜湊值（PBKDF2-SHA256），看原始碼看不到原文；屬一般訪客層級的阻擋，不是嚴格的帳號保護
  //   登入與顯示狀態都記在這個瀏覽器；?dev=0 可取消顯示
  const DEV_HASH = (window.SOLAR_CONFIG && window.SOLAR_CONFIG.DEV_HASH) || "";
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} } };
  const DEV_AUTH = !!DEV_HASH && store.get("solarDevAuth") === DEV_HASH;
  if (!DEV_AUTH) store.set("solarDev", null);
  if (new URLSearchParams(location.search).get("dev") === "0") store.set("solarDev", null);
  const DEV = DEV_AUTH && store.get("solarDev") === "1";
  document.documentElement.classList.toggle("dev-auth", DEV_AUTH);
  document.documentElement.classList.toggle("dev", DEV);
  // 「顯示／隱藏資料一致性」按鈕（僅開發者）：重新載入頁面讓圖表依新版面重畫，並捲回按鈕位置
  const reloadAt = (anchor) => {
    try { sessionStorage.setItem("solarDevScroll", anchor); } catch (e) {}
    const u = new URL(location.href); u.searchParams.delete("dev"); u.hash = "today";
    location.replace(u.toString()); if (u.toString() === location.href) location.reload();
  };
  (() => {
    const u = new URL(location.href);
    if (u.searchParams.has("dev")) { u.searchParams.delete("dev"); history.replaceState(null, "", u.toString()); }
    try {
      const a = sessionStorage.getItem("solarDevScroll");
      if (a) { sessionStorage.removeItem("solarDevScroll"); window.addEventListener("load", () => setTimeout(() => { const el = document.getElementById(a); if (el) el.scrollIntoView({ block: "start" }); }, 300)); }
    } catch (e) {}
    const b = document.getElementById("devToggle");
    if (b) {
      b.textContent = DEV ? "隱藏資料一致性" : "顯示資料一致性";
      b.setAttribute("aria-pressed", String(DEV));
      b.addEventListener("click", () => { store.set("solarDev", DEV ? null : "1"); reloadAt("devToggle"); });
    }
    // 頁尾「開發者」登入／登出
    const box = document.getElementById("devLogin");
    if (!box) return;
    if (!DEV_HASH) { box.hidden = true; return; }
    const $ = (id) => document.getElementById(id);
    box.querySelector(".dev-login-on").hidden = !DEV_AUTH;
    $("devLoginOpen").hidden = DEV_AUTH;
    $("devLoginOpen").addEventListener("click", () => { $("devLoginForm").hidden = false; $("devLoginOpen").hidden = true; $("devPass").focus(); });
    const hashOf = async (pass) => {
      const enc = new TextEncoder();
      const key = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"]);
      const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode("taipower-solar-dev"), iterations: 100000 }, key, 256);
      return [...new Uint8Array(bits)].map((x) => x.toString(16).padStart(2, "0")).join("");
    };
    const tryLogin = async () => {
      const msg = $("devLoginMsg"), pass = $("devPass").value;
      if (!pass) return;
      msg.textContent = "確認中…";
      try {
        if ((await hashOf(pass)) === DEV_HASH) { store.set("solarDevAuth", DEV_HASH); store.set("solarDev", "1"); reloadAt("devToggle"); }
        else { msg.textContent = "通關碼不正確"; $("devPass").select(); }
      } catch (e) { msg.textContent = "此瀏覽器不支援，請改用 Chrome 或 Edge"; }
    };
    $("devPassOk").addEventListener("click", tryLogin);
    $("devPass").addEventListener("keydown", (e) => { if (e.key === "Enter") tryLogin(); });
    $("devLogout").addEventListener("click", () => { store.set("solarDevAuth", null); store.set("solarDev", null); reloadAt("devLogin"); });
  })();
  const LIVE_UNITS = ["彰濱光", "南鹽光"]; // 可一對一對應到發電站的機組
  const GROUPS = [
    { key: "purEst", name: "小型案場（其它購電太陽能，估算）", color: "var(--s-est)" },
    { key: "purSite", name: "大型案場（購電個別機組）", color: "var(--s-site)" },
    { key: "own", name: "台電自有", color: "var(--s-own)" },
  ];
  const fmt = (v, d = 1) => (v == null || !isFinite(v) ? "–" : Number(v).toLocaleString("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: d }));
  const $ = (id) => document.getElementById(id);
  const tip = $("tip");

  function showTip(evt, html) {
    tip.innerHTML = html; tip.hidden = false;
    const pad = 14, w = tip.offsetWidth, h = tip.offsetHeight;
    let x = evt.clientX + pad, y = evt.clientY + pad;
    if (x + w > window.innerWidth - 8) x = evt.clientX - w - pad;
    if (y + h > window.innerHeight - 8) y = evt.clientY - h - pad;
    x = Math.max(8, Math.min(x, window.innerWidth - w - 8)); y = Math.max(8, y); // 不超出畫面（手機）
    tip.style.left = x + "px"; tip.style.top = y + "px";
  }
  const hideTip = () => { tip.hidden = true; };
  const shortStatus = (s) => (s ? s.replace("新增設備測試運轉", "測試運轉") : "");
  const row = (k, v) => `<div class="row"><span>${k}</span><span>${v}</span></div>`;

  let sites = null, topo = null;

  async function loadLive() {
    const url = CFG.LIVE_URL ? CFG.LIVE_URL + (CFG.LIVE_URL.includes("?") ? "&" : "?") + "view=live&_=" + Date.now() : "sample-live.json";
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const j = await res.json();
    if (j.error) throw new Error(j.error);
    if (!CFG.LIVE_URL) j.sample = true;
    return j;
  }

  async function init() {
    [sites, topo] = await Promise.all([
      fetch("sites.json").then((r) => r.json()),
      fetch("taiwan-counties.json").then((r) => r.json()),
    ]);
    await refresh();
    setInterval(refresh, (CFG.REFRESH_MINUTES || 5) * 60000);
    refreshStats();
    setInterval(refreshStats, 30 * 60000);
    let t; window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => { if (last) renderAll(last); if (stats) renderStats(stats); }, 200); });
  }

  let last = null;
  async function refresh() {
    try { last = await loadLive(); renderAll(last); }
    catch (e) {
      $("banner").hidden = false;
      $("banner").textContent = "即時資料讀取失敗（" + e.message + "），稍後會自動重試。";
      if (last) renderAll(last);
    }
  }

  function renderAll(d) {
    const own = d.units.filter((u) => u.category === "台電自有");
    const pur = d.units.filter((u) => u.category === "購電");
    const big = pur.filter((u) => u.name !== "其它購電太陽能"), small = pur.filter((u) => u.name === "其它購電太陽能");
    const sum = (a) => a.reduce((s, u) => s + (u.net || 0), 0);
    renderHeader(d);
    renderKpis(d, sum(own), sum(big), sum(small));
    renderShare(d, sum(own), sum(big), sum(small));
    renderMap(d);
    renderPurchased(pur);
    renderArea(d.series);
    renderConsistency(d);
    renderTable("ownTable", own, false);
    renderTable("purTable", big, true);
    renderTable("smallTable", small, true);
  }

  function renderHeader(d) {
    $("dataTime").textContent = `資料時間 ${d.date} ${d.time || "–"}（台電）・本頁更新於 ${new Date().toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false })}`;
    const msgs = [];
    if (d.sample) msgs.push("目前顯示的是示範資料（2026-10-14）。部署 Apps Script 後，在 config.js 填入 LIVE_URL 即可改為即時資料。");
    else if (d.time) {
      const t = new Date(`${d.date}T${d.time}:00+08:00`), lag = (Date.now() - t) / 60000;
      const hm = new Date(Date.now() + 8 * 3600e3).toISOString().slice(11, 16);
      const long = lag > 180 && ((hm >= "06:40" && hm <= "18:30") || lag > 900); // 2026-11-30：長時間未更新（觀測時段內超過 3 小時，或超過 15 小時）
      if (long) msgs.push(`台電資料暫停更新，目前顯示最後一筆資料（${d.date} ${d.time}）。`);
      else if (lag > (CFG.STALE_MINUTES || 40) && hm >= "06:40" && hm <= "18:30") msgs.push(`台電資料已 ${Math.round(lag)} 分鐘未更新，可能是台電端延遲。`);
      if (!long && (hm < "06:00" || hm > "18:30")) msgs.push("目前為觀測時段外（06:00–18:00），顯示最近一個時段的資料。");
      if (long) showStalePopup(d);
    }
    $("banner").hidden = !msgs.length;
    $("banner").textContent = msgs.join(" ");
  }

  // 2026-11-30 新增：資料長時間未更新時彈出提醒（同一個瀏覽器分頁、同一筆資料只出現一次）
  let stalePopShown = false;
  function showStalePopup(d) {
    if (stalePopShown) return;
    stalePopShown = true;
    const key = `${d.date} ${d.time}`;
    try { if (sessionStorage.getItem("solarStalePop") === key) return; sessionStorage.setItem("solarStalePop", key); } catch (e) {}
    const box = document.createElement("div");
    box.className = "stale-pop";
    box.innerHTML = `<div class="stale-card" role="dialog" aria-modal="true" aria-labelledby="stalePopT"><h3 id="stalePopT">資料暫停更新</h3><p>目前暫時無法取得台電最新資料，網站顯示的是最後一筆資料（資料時間 ${key}）。</p><p>恢復後網站會自動更新。</p><button type="button" class="go">我知道了</button></div>`;
    const onKey = (e) => { if (e.key === "Escape") close(); };
    const close = () => { box.remove(); document.removeEventListener("keydown", onKey); };
    box.addEventListener("click", (e) => { if (e.target === box) close(); });
    box.querySelector("button").addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    document.body.appendChild(box);
    box.querySelector("button").focus();
  }

  function renderKpis(d, ownMW, bigMW, smallMW) {
    const c = d.consistency || {};
    const pct = c.n ? (c.match / c.n) * 100 : null;
    const k = (lbl, val, unit, sw) => `<div class="kpi"><div class="lbl">${sw ? `<span class="sw" style="background:${sw}"></span>` : ""}${lbl}</div><div class="val">${val}<small>${unit}</small></div></div>`;
    const ser = d.series || [];
    const peak = ser.reduce((m, s) => (s.sub > (m ? m.sub : -1) ? s : m), null);
    $("kpis").innerHTML =
      k("全台即時發電功率（三類合計）", fmt(d.subtotal), "MW").replace('class="kpi"', 'class="kpi wide"') +
      (DEV ? k("資料一致性（今日，開發者檢視）", pct == null ? "–" : fmt(pct, pct === 100 ? 0 : 1), "%") : "") +
      k(`今日尖峰發電功率${peak ? "（" + peak.t + "）" : ""}`, peak ? fmt(peak.sub) : "–", "MW").replace('class="kpi"', DEV ? 'class="kpi"' : 'class="kpi wide"') +
      [k("台電自有", fmt(ownMW), "MW", "var(--s-own)"), k("大型案場", fmt(bigMW), "MW", "var(--s-site)"),
        k('小型案場<span class="lbl-note">估算</span>', fmt(smallMW), "MW", "var(--s-est)")].map((s) => s.replace('class="kpi"', 'class="kpi third"')).join("");
  }

  // ───── 三類案場合計與占比 ─────
  function renderShare(d, ownMW, bigMW, smallMW) {
    const total = ownMW + bigMW + smallMW;
    const parts = [
      { name: "台電自有", v: ownMW, c: "var(--s-own)" },
      { name: "大型案場（購電個別機組）", v: bigMW, c: "var(--s-site)" },
      { name: "小型案場（其它購電太陽能，估算）", v: smallMW, c: "var(--s-est)" },
    ];
    const pct = (v) => (total > 0 ? (v / total) * 100 : null);
    $("shareTime").textContent = d.time ? `（${d.date} ${d.time}）` : "";
    const rowsHtml = parts.map((p) => `<tr><td><i class="sw" style="background:${p.c}"></i>${p.name}</td><td class="n">${fmt(p.v)}</td><td class="n">${pct(p.v) == null ? "–" : fmt(pct(p.v)) + "%"}</td></tr>`).join("");
    $("shareTable").innerHTML = `<thead><tr><th>類別</th><th class="n">發電功率 (MW)</th><th class="n">占比</th></tr></thead><tbody>${rowsHtml}</tbody>` +
      `<tfoot><tr><td><b>合計</b></td><td class="n"><b>${fmt(total)}</b></td><td class="n"><b>100%</b></td></tr></tfoot>`;
  }

  // ───── 地圖 ─────
  // ───── 大型案場位置（2026-11-10 示意）：只列公開資料可核對者；地圖以「縣市」統整 ─────
  // 值＝[縣市, 鄉鎮]；經緯度為鄉鎮公所附近（概略），縣市標記放在該縣市案場的平均位置
  const PUR_SITE = {
    志光光: ["臺南市", "七股區", 120.1374, 23.1407], 天衝光: ["臺南市", "七股區", 120.1374, 23.1407], 天篷光: ["臺南市", "七股區", 120.1374, 23.1407],
    星崴光: ["臺南市", "七股區", 120.1374, 23.1407], 新和光: ["臺南市", "將軍區", 120.1569, 23.1993],
    崙尾光: ["彰化縣", "鹿港鎮", 120.4353, 24.0566], 星崙光: ["彰化縣", "鹿港鎮", 120.4353, 24.0566], 永堯光: ["彰化縣", "大城鄉", 120.3207, 23.8527],
    生利光: ["屏東縣", "枋寮鄉", 120.5934, 22.3668], 寶興光: ["屏東縣", "枋寮鄉", 120.5934, 22.3668],
    碩力光: ["雲林縣", "臺西鄉", 120.1960, 23.7020], 向陽光: ["嘉義縣", "義竹鄉", 120.2428, 23.3362],
    天英光: ["臺南市", "七股區", 120.1374, 23.1407], 昱昶光: ["雲林縣", "四湖、口湖一帶", 120.2257, 23.6378],
  };
  // 切換按鈕：名稱＋圓的大小代表的數值（2026-11-12）；「全部」兩種數值不同，圓改同樣大小，只表示位置與數量
  const LAYERS = [["own", "台電自有", "裝置容量"], ["pur", "大型案場", "發電功率"], ["all", "全部", "位置與數量"]];
  let mapLayer = "own";
  try { mapLayer = localStorage.getItem("mapLayer") || "own"; } catch (e) {}
  let lastMapData = null;

  function renderMap(d) {
    lastMapData = d;
    const svg = d3.select("#map");
    const W = svg.node().clientWidth || 600, H = Math.round(W * 1.18);
    svg.attr("viewBox", `0 0 ${W} ${H}`).selectAll("*").remove();
    const counties = topojson.feature(topo, topo.objects.counties).features;
    const isOuter = (f) => /金門|連江/.test(f.properties.COUNTYNAME);
    const main = counties.filter((f) => !isOuter(f));
    const proj = d3.geoMercator().fitExtent([[W * 0.22, 10], [W - 10, H - 10]], { type: "FeatureCollection", features: main });
    const path = d3.geoPath(proj);
    svg.append("g").selectAll("path").data(main).join("path").attr("class", "land").attr("d", path);

    // 金門、馬祖小圖
    const insets = [
      { name: "連江縣（馬祖）", test: /連江/, box: [8, 10, W * 0.18, H * 0.16] },
      { name: "金門縣", test: /金門/, box: [8, H * 0.16 + 22, W * 0.18, H * 0.14] },
    ];
    const projs = [{ proj, test: null }];
    insets.forEach((ins) => {
      const feats = counties.filter((f) => ins.test.test(f.properties.COUNTYNAME));
      const [x, y, w, h] = ins.box;
      const p = d3.geoMercator().fitExtent([[x + 6, y + 18], [x + w - 6, y + h - 6]], { type: "FeatureCollection", features: feats });
      const g = svg.append("g");
      g.append("rect").attr("class", "inset-box").attr("x", x).attr("y", y).attr("width", w).attr("height", h).attr("rx", 6);
      g.append("text").attr("class", "inset-lbl").attr("x", x + 6).attr("y", y + 13).text(ins.name);
      g.selectAll("path").data(feats).join("path").attr("class", "land").attr("d", d3.geoPath(p));
      projs.push({ proj: p, test: ins.test });
    });

    const unitNet = Object.fromEntries(d.units.map((u) => [u.name, u.net]));
    const otherOwn = unitNet["其它台電自有"];
    const pos = (county, lon, lat) => {
      const pj = projs.find((p) => p.test && p.test.test(county)) || projs[0];
      return pj.proj([lon, lat]);
    };
    const showOwn = mapLayer !== "pur", showPur = mapLayer !== "own";

    // 台電自有與大型案場統一格式（2026-11-10）：每個縣市一個圓，數字＝站／場數，大小只在小範圍內變化
    // 台電自有：大小依 2024 場址資料裝置容量；大型案場：大小依即時發電功率
    const ownC = d3.groups(sites.stations, (s) => s.county).map(([c, ss]) => ({
      kind: "own", c, items: ss.slice().sort((a, b) => b.capacityKW - a.capacityKW), size: d3.sum(ss, (s) => s.capacityKW) / 1000,
      live: ss.filter((s) => LIVE_UNITS.includes(s.unit)),
      at: pos(c, d3.mean(ss, (s) => s.lon), d3.mean(ss, (s) => s.lat)),
    }));
    const purC = d3.groups(d.units.filter((u) => PUR_SITE[u.name]), (u) => PUR_SITE[u.name][0]).map(([c, us]) => ({
      kind: "pur", c, items: us.slice().sort((a, b) => (b.net || 0) - (a.net || 0)), size: d3.sum(us, (u) => u.net || 0),
      at: pos(c, d3.mean(us, (u) => PUR_SITE[u.name][2]), d3.mean(us, (u) => PUR_SITE[u.name][3])),
    }));
    const rOwn = d3.scaleSqrt().domain([0, d3.max(ownC, (t) => t.size) || 1]).range([9, 13]);
    const rPur = d3.scaleSqrt().domain([0, d3.max(purC, (t) => t.size) || 1]).range([9, 13]);
    const nodes = [].concat(showOwn ? ownC : [], showPur ? purC : []);
    nodes.forEach((t) => { t.r = mapLayer === "all" ? 11 : t.kind === "own" ? rOwn(t.size) : rPur(t.size); t.x = t.at[0]; t.y = t.at[1]; });
    // 標記互相重疊時自動推開（固定次數計算，結果每次相同），偏移較大者以細線指回原位置
    const sim = d3.forceSimulation(nodes).force("x", d3.forceX((t) => t.at[0]).strength(0.4)).force("y", d3.forceY((t) => t.at[1]).strength(0.4))
      .force("collide", d3.forceCollide((t) => t.r + 2).iterations(3)).stop();
    for (let i = 0; i < 160; i++) sim.tick();

    const mg = svg.append("g");
    mg.selectAll("line").data(nodes.filter((t) => Math.hypot(t.x - t.at[0], t.y - t.at[1]) > t.r * 0.6)).join("line").attr("class", (t) => "lead " + t.kind)
      .attr("x1", (t) => t.at[0]).attr("y1", (t) => t.at[1]).attr("x2", (t) => t.x).attr("y2", (t) => t.y);
    // 發電站名稱：地點名稱與「太陽光電發電站」中間分隔，地點名稱加粗、後綴淡色
    // 三欄：地點名稱｜太陽光電發電站（鄉鎮）｜數值；中間欄獨立一欄、上下對齊
    const stnCells = (s) => { const m = s.name.match(/^(.*?)(太陽光電發電站)$/);
      return m ? `<span class="stn">${m[1]}</span><span class="stn-sfx">${m[2]}（${s.town}）</span>` : `<span class="stn">${s.name}</span><span class="stn-sfx">（${s.town}）</span>`; };
    const stnName = (s) => { const m = s.name.match(/^(.*?)(太陽光電發電站)$/);
      return m ? `<span class="stn">${m[1]}</span><span class="stn-sfx">${m[2]}</span>（${s.town}）` : `${s.name}（${s.town}）`; };
    const tipHtml = (t) => {
      // 「全部」：兩類數值不同（裝置容量／發電功率），提示框只列名稱與位置，不顯示數值，避免單位混用（2026-11-12）
      if (mapLayer === "all") {
        const foot = `<div class="tip-foot">全部圖層只列名稱；數值請切換「台電自有（裝置容量）」或「大型案場（發電功率）」</div>`;
        if (t.kind === "pur") return `<b>大型案場｜${t.c}（${t.items.length} 場）</b>` +
          `<div class="stn-grid">` + t.items.map((u) => `<span class="stn">${u.name}</span><span class="stn-sfx">（${PUR_SITE[u.name][1]}）</span><span></span>`).join("") + `</div>` + foot;
        return `<b>台電自有｜${t.c}（${t.items.length} 站）</b>` +
          `<div class="stn-grid">` + t.items.map((x) => stnCells(x) + `<span></span>`).join("") + `</div>` + foot;
      }
      if (t.kind === "pur") return `<b>大型案場｜${t.c}（${t.items.length} 場）</b>` +
        t.items.map((u) => row(`${u.name}（${PUR_SITE[u.name][1]}）`, fmt(u.net) + " MW")).join("") +
        row("發電功率合計", fmt(t.size) + " MW") + `<div class="tip-foot">數值為即時發電功率；位置以縣市統整（概略）</div>`;
      // 台電自有圖層只顯示裝置容量（2026-11-12：各圖層只顯示自己的數值，不混用發電功率）
      const abbr = [/E\/S/.test(t.items.map((s) => s.name).join()) ? "E/S＝超高壓變電所" : "", /D\/S/.test(t.items.map((s) => s.name).join()) ? "D/S＝配電變電所" : ""].filter(Boolean).join("、");
      return `<b>台電自有｜${t.c}（${t.items.length} 站）</b>` +
        `<div class="stn-grid">` + t.items.map((s) => stnCells(s) + `<span class="v">${fmt(s.capacityKW / 1000, 2)} MW</span>`).join("") + `</div>` +
        row("裝置容量合計", fmt(t.size, 2) + " MW") +
        `<div class="tip-foot">數值為 2024 場址資料裝置容量；位置以縣市統整（概略）` +
        (abbr ? `<br>${abbr}` : "") + `</div>`;
    };
    const mk = mg.selectAll("g.mk").data(nodes).join("g").attr("class", (t) => "mk " + t.kind).attr("transform", (t) => `translate(${t.x},${t.y})`)
      .on("mousemove", (evt, t) => showTip(evt, tipHtml(t))).on("mouseleave", hideTip);
    mk.append("circle").attr("r", (t) => t.r);
    mk.append("text").attr("class", "mk-n").attr("y", 4).text((t) => t.items.length);
    // 標籤：只在單一圖層顯示，數值與該圖層一致——大型案場＝即時發電功率；台電自有＝裝置容量（前兩大縣市）
    const lbls = mapLayer === "pur" ? purC.map((t) => ({ t, s: `${t.c.slice(0, 2)} ${fmt(t.size)} MW` }))
      : mapLayer === "own" ? ownC.slice().sort((a, b) => b.size - a.size).slice(0, 2).map((t) => ({ t, s: `${t.c.slice(0, 2)} ${fmt(t.size)} MW` })) : [];
    let lastY = -1e9;
    lbls.sort((a, b) => a.t.y - b.t.y).forEach((l) => { l.y = Math.max(l.t.y + 4, lastY + 17); lastY = l.y; });
    mg.selectAll("text.dot-lbl").data(lbls).join("text").attr("class", "dot-lbl").attr("x", (l) => l.t.x + l.t.r + 5).attr("y", (l) => l.y).text((l) => l.s);

    const nPur = d.units.filter((u) => u.category === "購電" && u.name !== "其它購電太陽能").length, nOn = d3.sum(purC, (t) => t.items.length);
    // 圖例固定三列（未顯示的圖層變淡），切換時版面高度不變
    const all = mapLayer === "all";
    $("mapLegend").innerHTML =
      `<span class="${showOwn ? "" : "off"}"><i style="background:var(--s-own)"></i>台電自有：數字＝站數，${all ? "大小相同" : "大小＝裝置容量（2024 場址資料）"}</span>` +
      `<span class="${showPur ? "" : "off"}"><i style="background:var(--s-site)"></i>大型案場：數字＝場數，${all ? "大小相同" : "大小＝即時發電功率"}（另 ${nPur - nOn} 場查無場址）</span>` +
      `<span>${all ? "全部：兩類數值意義不同，只顯示位置與數量；數值看提示框" : `依縣市統整，位置為概略；標籤為${mapLayer === "own" ? "裝置容量（前兩大縣市）" : "即時發電功率"}`}</span>`;
    $("layerSw").innerHTML = LAYERS.map(([k, t, v]) => `<button type="button" data-k="${k}" aria-pressed="${k === mapLayer}"><span class="ls-n">${t}</span><span class="ls-v">${v}</span></button>`).join("");
    $("layerSw").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
      mapLayer = b.dataset.k; try { localStorage.setItem("mapLayer", mapLayer); } catch (e) {}
      renderMap(lastMapData);
    }));
  }

  function renderPurchased(pur) {
    const list = pur.filter((u) => u.name !== "其它購電太陽能").sort((a, b) => (b.net || 0) - (a.net || 0));
    const max = d3.max(list, (u) => u.net || 0) || 1;
    $("purchasedBars").innerHTML =
      list.map((u) => {
        const tag = shortStatus(u.status) || (u.capacity == null ? "試運轉" : "");
        const loc = PUR_SITE[u.name] ? `<span class="loc">${PUR_SITE[u.name][0]}${PUR_SITE[u.name][1]}</span>` : `<span class="loc none">查無場址資料</span>`;
        return `<li title="${u.name}${tag ? "（" + tag + "）" : ""}"><span>${u.name}${tag ? ` <span class="tag">${tag}</span>` : ""}${loc}</span><span class="track"><span class="fill" style="width:${((u.net || 0) / max) * 100}%;display:block"></span></span><span class="num">${fmt(u.net)} MW</span></li>`;
      }).join("");
  }

  // ───── 堆疊面積圖 ─────
  function renderArea(series) {
    const el = d3.select("#areaChart"); el.selectAll("*").remove();
    $("areaLegend").innerHTML = GROUPS.slice().reverse().map((g) => `<span><i style="background:${g.color}"></i>${g.name}</span>`).join("") + `<span><i class="dash"></i>台電小計</span>`;
    if (!series || !series.length) { el.append("p").attr("class", "small muted").text("今天尚無資料"); return; }
    const W = el.node().clientWidth || 700, H = Math.max(240, Math.round(W * 0.42)), m = { t: 24, r: 22, b: 28, l: 62 };
    const svg = el.append("svg").attr("viewBox", `0 0 ${W} ${H}`);
    const toMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
    const x = d3.scaleLinear().domain([360, 1080]).range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain([0, (d3.max(series, (s) => Math.max(s.sub, s.sum)) || 1) * 1.08]).nice().range([H - m.b, m.t]);
    svg.append("g").attr("class", "gridline").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat(""));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).tickValues(d3.range(360, 1081, 120)).tickFormat((v) => String(v / 60).padStart(2, "0") + ":00"));
    svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((v) => d3.format(",")(v)));
    svg.append("text").attr("x", 4).attr("y", 14).attr("fill", "var(--muted)").attr("font-size", 13.75).text("MW");
    const stack = d3.stack().keys(GROUPS.map((g) => g.key))(series);
    const area = d3.area().x((p) => x(toMin(p.data.t))).y0((p) => y(p[0])).y1((p) => y(p[1])).curve(d3.curveMonotoneX);
    svg.append("g").selectAll("path").data(stack).join("path").attr("d", area).style("fill", (s, i) => GROUPS[i].color).style("stroke", "var(--card)").style("stroke-width", 1);
    svg.append("path").datum(series).attr("d", d3.line().x((s) => x(toMin(s.t))).y((s) => y(s.sub)).curve(d3.curveMonotoneX))
      .style("fill", "none").style("stroke", "var(--s-sub)").style("stroke-width", 2).style("stroke-dasharray", "5 4");
    // 十字線＋提示框
    const cross = svg.append("line").attr("y1", m.t).attr("y2", H - m.b).style("stroke", "var(--muted)").style("stroke-width", 1).style("opacity", 0);
    const bis = d3.bisector((s) => toMin(s.t)).center;
    svg.append("rect").attr("x", m.l).attr("y", m.t).attr("width", W - m.l - m.r).attr("height", H - m.t - m.b).style("fill", "transparent")
      .on("mousemove", (evt) => {
        const [mx] = d3.pointer(evt), s = series[bis(series, x.invert(mx))];
        cross.attr("x1", x(toMin(s.t))).attr("x2", x(toMin(s.t))).style("opacity", 1);
        showTip(evt, `<b>${s.t} 發電功率</b>${row("台電小計", fmt(s.sub) + " MW")}${GROUPS.slice().reverse().map((g) => row(g.name.replace(/（.*$/, ""), fmt(s[g.key]) + " MW")).join("")}`);
      })
      .on("mouseleave", () => { cross.style("opacity", 0); hideTip(); });
  }

  // ───── 資料一致性 ─────
  function renderConsistency(d) {
    const c = d.consistency || {}, pct = c.n ? (c.match / c.n) * 100 : null;
    $("consistBig").textContent = pct == null ? "–" : fmt(pct, pct === 100 ? 0 : 1) + "%";
    $("consistBig").classList.toggle("bad", pct != null && pct < 100);
    $("consistText").textContent = c.n ? `${c.match} / ${c.n} 個時段的各機組加總與台電小計一致（最大差值 ${fmt(c.maxAbs, 3)} MW）` : "";
    const el = d3.select("#diffChart"); el.selectAll("*").remove();
    const series = d.series || []; if (!series.length) return;
    const W = el.node().clientWidth || 320, H = 160, m = { t: 10, r: 20, b: 26, l: 48 };
    const svg = el.append("svg").attr("viewBox", `0 0 ${W} ${H}`);
    const toMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
    const x = d3.scaleLinear().domain([360, 1080]).range([m.l, W - m.r]);
    const lim = Math.max(0.1, (d3.max(series, (s) => Math.abs(s.diff)) || 0) * 1.1);
    const y = d3.scaleLinear().domain([-lim, lim]).range([H - m.b, m.t]);
    svg.append("rect").attr("x", m.l).attr("width", W - m.l - m.r).attr("y", y(0.05)).attr("height", y(-0.05) - y(0.05)).style("fill", "var(--band)");
    svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat(d3.format(".2f")));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`).call(d3.axisBottom(x).tickValues(d3.range(360, 1081, 240)).tickFormat((v) => String(v / 60).padStart(2, "0") + ":00"));
    const bw = Math.max(1.5, ((W - m.l - m.r) / 73) * 0.6);
    svg.append("g").selectAll("rect").data(series).join("rect")
      .attr("x", (s) => x(toMin(s.t)) - bw / 2).attr("width", bw)
      .attr("y", (s) => y(Math.max(0, s.diff))).attr("height", (s) => Math.max(0.5, Math.abs(y(s.diff) - y(0))))
      .style("fill", (s) => (s.ok ? "var(--s-est)" : "var(--warn)"))
      .on("mousemove", (evt, s) => showTip(evt, `<b>${s.t}</b>${row("各機組加總", fmt(s.sum, 3) + " MW")}${row("台電小計", fmt(s.sub) + " MW")}${row("差值", fmt(s.diff, 3) + " MW")}${row("一致", s.ok ? "是" : "否")}`))
      .on("mouseleave", hideTip);
  }

  // ───── 機組表 ─────
  function renderTable(id, units, isPur) {
    const rows = units.slice().sort((a, b) => (b.net || 0) - (a.net || 0));
    const head = `<tr><th>機組</th><th class="n">發電功率 (MW)</th><th class="n">裝置容量 (MW)</th><th class="n">發電比率</th><th>狀態</th></tr>`;
    const body = rows.map((u) => {
      const st = u.status ? `<span class="pill">${shortStatus(u.status)}</span>` : u.capacity == null ? `<span class="pill">試運轉・暫不計入容量</span>` : u.name.startsWith("其它") ? `<span class="pill">整併項目</span>` : "";
      return `<tr><td>${u.name}</td><td class="n">${fmt(u.net, u.net >= 100 ? 1 : 2)}</td><td class="n">${u.capacity == null ? "–" : fmt(u.capacity)}</td><td class="n">${u.cf == null ? "–" : fmt(u.cf) + "%"}</td><td>${st}</td></tr>`;
    }).join("");
    const total = rows.reduce((s, u) => s + (u.net || 0), 0);
    $(id).innerHTML = `<thead>${head}</thead><tbody>${body}</tbody><tfoot><tr><td><b>合計</b></td><td class="n"><b>${fmt(total)}</b></td><td colspan="3"></td></tr></tfoot>`;
  }


  // ───── 第三分頁：收集紀錄與統計（2026-11-05 新增）─────
  // 資料：Apps Script ?view=stats（雲端收集的每日統計）；未設定 LIVE_URL 時使用 sample-stats.json
  let stats = null;
  const SLOTS = 73; // 06:00–18:00 每 10 分鐘一筆
  const DAY = 86400000;
  const toDate = (s) => new Date(s + "T00:00:00+08:00");
  const ymd = (d) => new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10);
  const md = (s) => s.slice(5).replace("-", "/");
  const pctTxt = (v) => (v == null ? "–" : fmt(v * 100, v === 1 ? 0 : 2) + "%");

  async function loadStats() {
    const url = CFG.LIVE_URL ? CFG.LIVE_URL + (CFG.LIVE_URL.includes("?") ? "&" : "?") + "view=stats&_=" + Date.now() : "sample-stats.json";
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const j = await res.json();
    if (j.error) throw new Error(j.error);
    if (!CFG.LIVE_URL) j.sample = true;
    return j;
  }

  async function refreshStats() {
    try { stats = await loadStats(); renderStats(stats); }
    catch (e) { if (!stats) $("statsNote").textContent = "統計資料讀取失敗（" + e.message + "），稍後會自動重試。"; }
  }

  function summarize(days) {
    const n = d3.sum(days, (d) => d.n), cons = d3.sum(days, (d) => d.cons);
    const peakDay = days.reduce((m, d) => (d.peak != null && (!m || d.peak > m.peak) ? d : m), null);
    const lowDay = days.reduce((m, d) => (d.peak != null && (!m || d.peak < m.peak) ? d : m), null);
    return {
      days: days.length, n, cons, exp: days.length * SLOTS,
      comp: days.length ? n / (days.length * SLOTS) : null, consPct: n ? cons / n : null,
      full: days.filter((d) => d.n >= SLOTS).length,
      avgPeak: d3.mean(days, (d) => d.peak), avgNoon: d3.mean(days.filter((d) => d.noon != null), (d) => d.noon),
      peakDay, lowDay,
    };
  }

  function renderStats(j) {
    const start = CFG.STATS_START || "2026-10-13";
    const days = (j.days || []).filter((d) => d.d >= start).sort((a, b) => (a.d < b.d ? -1 : 1));
    $("statsNote").textContent = j.sample ? "目前顯示的是示範資料（電腦端收集，至 2026-11-04）。" : "";
    if (!days.length) { $("statsKpis").innerHTML = '<p class="small muted">尚無統計資料</p>'; return; }
    const lastDay = days[days.length - 1].d, s = summarize(days);
    $("statsRange").textContent = `統計期間 ${start.replace(/-/g, "/")}～${lastDay.replace(/-/g, "/")}（不含今日），資料更新於 ${j.generatedAt || "–"}`;
    // 2026-12-07：統計起始日到昨天之間，雲端沒有紀錄的天數（照實列出）
    const have = new Set(days.map((d) => d.d)), yday = ymd(new Date(Date.now() - DAY)); let miss = 0;
    for (let t = toDate(start).getTime(); t <= toDate(yday).getTime(); t += DAY) if (!have.has(ymd(new Date(t)))) miss++;
    const k = (lbl, val, unit, note) => `<div class="kpi"><div class="lbl">${lbl}</div><div class="val">${val}<small>${unit}</small></div>${note ? `<div class="kpi-note">${note}</div>` : ""}</div>`;
    $("statsKpis").innerHTML =
      k("收集天數", s.days, "天", `${md(start)}～${md(lastDay)}` + (miss ? `；另有 ${miss} 天雲端未收集` : "")) +
      k("收集完整度", pctTxt(s.comp).replace("%", ""), "%", `${s.n.toLocaleString()} / ${s.exp.toLocaleString()} 筆`) +
      k("資料一致性", pctTxt(s.consPct).replace("%", ""), "%", `${s.cons.toLocaleString()} / ${s.n.toLocaleString()} 筆`) +
      k("筆數完整的天數", s.full, "天", `共 ${s.days} 天，每天 ${SLOTS} 筆`);
    // 趨勢與週彙總排除：已命名事件＋有氣象署觀測佐證的天氣異常日（2026-11-16d）
    loadWxObs().then(() => { LOW_TH = lowTh(days); EXCL = EVENTS; EXMED = d3.median(days, (d) => d.peak); renderTrend(days); renderReg(days); renderWeeks(days, start, lastDay); renderMonths(days, start, lastDay); });
    renderMonths(days, start, lastDay); // 天氣檔載入前先畫一次，載入後再補上偏低、日照欄位
  }

  // 數據異常說明（2026-11-09 新增）：日期區間內的原因說明；圖上以底色標示
  // 新增事件時，照格式加一筆即可（from／to 為 YYYY-MM-DD）
  const EVENTS = [
    { from: "2026-10-22", to: "2026-10-24", tag: "颱風", title: "薔琵颱風",
      note: "日照減少，尖峰降至約平常的 4 成；資料收集完整，非收集錯誤" },
  ];
  const LOW_RATIO = 0.8; // （大型／小型案場比較用）
  // 2026-11-25：尖峰比統計期間平均低 30% 以上（< 平均 × 70%）列為異常資料，不納入趨勢與週彙總；同期天氣僅供參考
  // 2026-11-25 發電功率偏低判定：觀測期間內「資料完整」（收集 ≥ 90%）之每日尖峰平均值為基準，當日尖峰較基準下降達 30% → 發電功率明顯偏低
  //   本網站自訂之觀測分類標準，非官方異常判定標準；同期氣象觀測只用來說明可能原因
  const LOW_DROP = 0.3; let LOW_TH = null;
  const baseOf = (days) => d3.mean(days.filter((d) => d.peak != null && d.n >= SLOTS * 0.9), (d) => d.peak);
  const lowTh = (days) => baseOf(days) * (1 - LOW_DROP);
  // 分類：高於平均／低於或等於平均／明顯偏低（≤ 參考基準）；資料異常（收集不完整）獨立判定
  const catOf = (d, base, th) => (d.peak == null || d.n < SLOTS * 0.9 ? "資料異常" : d.peak > base ? "高於平均" : d.peak > th ? "低於或等於平均" : "明顯偏低");
  // 可能原因（依同期氣象觀測推估，僅供參考）
  const causeOf = (d) => { const e = eventOf(d); if (e) return e.title; const w = wxOf(d); if (!w) return "原因待查";
    const c = []; if (w.rate < 30) c.push("日照不足"); else if (w.rate < 70) c.push("日照偏少"); if (w.r) c.push("降雨"); return c.length ? c.join("、") : "原因待查（日照充足）"; };
  const eventOf = (d) => EVENTS.find((e) => d >= e.from && d <= e.to);
  let EXCL = EVENTS, EXMED = null;
  // 排除條件：落在異常期間內，且當天尖峰確實明顯偏低（低於中位數 80%）；期間內未偏低的日子照常計算（如 10/22）
  const exOf = (d) => (d.peak != null && LOW_TH && d.peak <= LOW_TH && d.n >= SLOTS * 0.9 ? eventOf(d.d) || { title: "發電功率明顯偏低" } : null);
  // 天氣觀測（2026-11-16）：wx_obs.json＝氣象署 CODiS 5 站平均的每日天氣概況；有需要時（數據異常）才手動更新
  // 已查明原因的收集中斷（2026-11-16）：只寫已確認的事實
  // 2026-12-07：雲端未收集期間，電腦端實際有的紀錄（data\太陽能csv，06:00～18:00 含小計時段）；僅供說明，不納入統計與曲線
  const PC_REC = { "2026-11-30": "57 筆（08:10～17:40）", "2026-12-01": "56 筆（08:20～17:50）", "2026-12-02": "58 筆（08:00～17:40）", "2026-12-03": "58 筆（08:00～17:40）", "2026-12-04": "11 筆（13:50～17:50）" };
  const GAP_NOTE = { "2026-11-12": "雲端收集暫停（Google 要求帳號驗證），06:00～10:20 未收到資料，數值偏低" };
  let WXOBS = null;
  const loadWxObs = async () => { try { WXOBS = await (await fetch("wx_obs.json?_=" + Date.now())).json(); } catch (e) { WXOBS = null; } };
  const wxOf = (d) => (WXOBS && WXOBS.days[d]) || null;
  // 2026-11-24：天氣分三個面向——天空狀況 c（氣象署雲量用詞）、日照 s（日照率）、降雨 r（3 站以上 ≥ 1 mm）
  const SUN_RANK = { 不足: 2, 適中: 1, 充足: 0 };
  const wxLbl = (w) => (w.s ? `${w.c}・日照${w.s}` : w.c) + (w.r ? "・有雨" : "");
  const wxTxt = (w) => `${wxLbl(w)}（雲量 ${fmt(w.cloud, 1)}／10、日照率 ${w.rate}%` + (w.rain >= 1 ? `、降雨 ${fmt(w.rain, 1)} mm` : "") + "）";
  // 多日期間的標題：天空狀況（依序轉變）＋最差的日照＋是否有雨
  const wxTitle = (ws) => { const sky = [...new Set(ws.map((w) => w.c))].join("轉"); if (!ws[0].s) return sky; const worst = ws.map((w) => w.s).sort((a, b) => SUN_RANK[b] - SUN_RANK[a])[0]; return `${sky}・日照${worst}` + (ws.some((w) => w.r) ? "・有雨" : ""); };
  const wxTag = (ws) => (ws[0].s ? "日照" + ws.map((w) => w.s).sort((a, b) => SUN_RANK[b] - SUN_RANK[a])[0] : null);

  function renderTrend(days) {
    const el = d3.select("#trendChart"); el.selectAll("*").remove();
    const med = d3.median(days, (d) => d.peak), base = baseOf(days), th = lowTh(days), isLow = (d) => d.peak != null && d.peak <= th && d.n >= SLOTS * 0.9;
    // 標示期間：已命名事件（颱風）＋有氣象署觀測佐證的天氣異常（2026-11-16c）
    const evs = EVENTS.filter((e) => e.to >= days[0].d && e.from <= days[days.length - 1].d); // 2026-11-25：偏低日改以下方「明顯偏低區間」呈現，不另畫底色
    const evOf = (d) => evs.find((e) => d >= e.from && d <= e.to);
    // 2026-12-07：雲端未收集的日期（統計中沒有該日）→ 曲線斷開並加底色標示，不以其他來源補值
    const have = new Set(days.map((d) => d.d)), gaps = [];
    const yday = ymd(new Date(Date.now() - DAY)), lastD = days[days.length - 1].d, endD = yday > lastD ? yday : lastD; // 到昨天為止仍無資料者，也標示為未收集
    for (let t = toDate(days[0].d).getTime() + DAY; t <= toDate(endD).getTime(); t += DAY) {
      const k = ymd(new Date(t)); if (have.has(k)) continue;
      const g = gaps[gaps.length - 1];
      if (g && ymd(new Date(toDate(g.to).getTime() + DAY)) === k) g.to = k; else gaps.push({ from: k, to: k });
    }
    const series = days.concat(gaps.flatMap((g) => { const out = []; for (let t = toDate(g.from).getTime(); t <= toDate(g.to).getTime(); t += DAY) out.push({ d: ymd(new Date(t)), peak: null, noon: null }); return out; }))
      .sort((p, q) => (p.d < q.d ? -1 : 1));
    $("trendLegend").innerHTML = (gaps.length ? `<span><i style="background:none;border:1.5px dashed var(--muted)"></i>雲端未收集</span>` : "") + `<span><i style="background:var(--accent)"></i>每日尖峰發電功率</span><span><i style="background:var(--s-site)"></i>每日 12:00 發電功率</span>` +
      `<span><i style="background:var(--warn);border-radius:50%"></i>發電功率明顯偏低</span>` +
      `<span><i style="background:none;border-top:2px dashed var(--muted);height:0;margin-top:6px"></i>平均線</span><span><i style="background:none;border-top:2px dashed var(--warn);height:0;margin-top:6px"></i>參考基準線（平均 × 70%）</span><span style="color:var(--muted)">點擊圖上任一天，可查看可能原因與相關因素</span>`;
    const W = el.node().clientWidth || 900, H = Math.max(240, Math.round(W * 0.32)), m = { t: 24, r: 22, b: 30, l: W >= 640 ? 150 : 62 }; // 2026-11-25：左側留白放平均、參考基準標籤
    const svg = el.append("svg").attr("viewBox", `0 0 ${W} ${H}`);
    const x = d3.scaleTime().domain([toDate(days[0].d), toDate(endD)]).range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain([0, (d3.max(days, (d) => d.peak) || 1) * 1.08]).nice().range([H - m.b, m.t]);
    svg.append("g").attr("class", "gridline").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat(""));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).tickValues(series.filter((d, i) => i % Math.max(1, Math.ceil(series.length / Math.floor(W / 70))) === 0).map((d) => toDate(d.d))).tickFormat((d) => md(ymd(d))));
    svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((v) => d3.format(",")(v)));
    svg.append("text").attr("x", 4).attr("y", 14).attr("fill", "var(--muted)").attr("font-size", 13.75).text("MW");
    // 異常說明期間：底色＋標籤
    evs.forEach((e) => {
      const x0 = Math.max(m.l, x(new Date(toDate(e.from).getTime() - DAY / 2))), x1 = Math.min(W - m.r, x(new Date(toDate(e.to).getTime() + DAY / 2)));
      svg.append("rect").attr("x", x0).attr("y", m.t).attr("width", Math.max(0, x1 - x0)).attr("height", H - m.t - m.b).style("fill", "var(--band)");
      svg.append("text").attr("x", (x0 + x1) / 2).attr("y", m.t + 14).attr("text-anchor", "middle").attr("font-size", 13.75).attr("font-weight", 700).attr("fill", "var(--ink2)").text(x1 - x0 >= 80 ? e.title : e.tag);
      if (x1 - x0 >= 80) svg.append("text").attr("x", (x0 + x1) / 2).attr("y", m.t + 30).attr("text-anchor", "middle").attr("font-size", 12.5).attr("fill", "var(--muted)").text(`${md(e.from)}～${md(e.to)}`);
    });
    gaps.forEach((g) => {
      const x0 = Math.max(m.l, x(new Date(toDate(g.from).getTime() - DAY / 2))), x1 = Math.min(W - m.r, x(new Date(toDate(g.to).getTime() + DAY / 2)));
      svg.append("rect").attr("x", x0).attr("y", m.t).attr("width", Math.max(0, x1 - x0)).attr("height", H - m.t - m.b).style("fill", "var(--band)").style("stroke", "var(--muted)").style("stroke-dasharray", "4 3").style("stroke-width", 1);
      const lbl = svg.append("text").attr("x", (x0 + x1) / 2).attr("y", m.t + 14).attr("text-anchor", "middle").attr("font-size", 12.5).attr("font-weight", 700).attr("fill", "var(--ink2)");
      const nd = Math.round((toDate(g.to) - toDate(g.from)) / DAY) + 1, pc = Object.keys(PC_REC).filter((k) => k >= g.from && k <= g.to);
      if (x1 - x0 >= 70) {
        lbl.text(`雲端未收集 ${nd} 天`);
        svg.append("text").attr("x", (x0 + x1) / 2).attr("y", m.t + 30).attr("text-anchor", "middle").attr("font-size", 12).attr("fill", "var(--muted)").text(g.from === g.to ? md(g.from) : `${md(g.from)}～${md(g.to)}`);
        if (pc.length) {
          svg.append("text").attr("x", (x0 + x1) / 2).attr("y", m.t + 50).attr("text-anchor", "middle").attr("font-size", 12).attr("fill", "var(--muted)").text(`電腦端有紀錄 ${pc.length} 天`);
          svg.append("text").attr("x", (x0 + x1) / 2).attr("y", m.t + 66).attr("text-anchor", "middle").attr("font-size", 12).attr("fill", "var(--muted)").text(`（${md(pc[0])}～${md(pc[pc.length - 1])}）`);
        }
      }
      else lbl.text("缺");
    });
    // 2026-11-25：明顯偏低區間（門檻以下淡紅底）＋平均基準線＋偏低門檻線
    svg.append("rect").attr("x", m.l).attr("width", W - m.l - m.r).attr("y", y(th)).attr("height", Math.max(0, y(0) - y(th))).style("fill", "var(--warn)").style("opacity", 0.07);
    svg.append("text").attr("x", m.l + 14).attr("y", y(0) - 12).attr("text-anchor", "start").attr("font-size", 15).attr("fill", "var(--warn)").style("opacity", 0.75).text("發電功率明顯偏低區間");
    const hlabels = [];
    const hline = (v, color, label, name) => {
      svg.append("line").attr("x1", m.l).attr("x2", W - m.r).attr("y1", y(v)).attr("y2", y(v)).style("stroke", color).style("stroke-width", 1.6).style("stroke-dasharray", "6 4");
      hlabels.push([v, color, label, name]);
    };
    hline(base, "var(--muted)", `${fmt(base, 0)} MW`, "平均");
    hline(th, "var(--warn)", `${fmt(th, 1)} MW`, "參考基準");
    const line = (key) => d3.line().defined((d) => d[key] != null).x((d) => x(toDate(d.d))).y((d) => y(d[key]));
    svg.append("path").datum(series).attr("d", line("noon")).style("fill", "none").style("stroke", "var(--s-site)").style("stroke-width", 2);
    svg.append("path").datum(series).attr("d", line("peak")).style("fill", "none").style("stroke", "var(--accent)").style("stroke-width", 2.5);
    svg.append("g").selectAll("circle").data(days).join("circle").attr("cx", (d) => x(toDate(d.d))).attr("cy", (d) => y(d.peak)).attr("r", (d) => (isLow(d) ? 5 : 3.5)).style("fill", (d) => (isLow(d) ? "var(--warn)" : "var(--accent)"));
    // 2026-11-25：可能原因改為點擊查看，圖上不另標註
    // 基準線、門檻線的數值標籤（畫在曲線上方，加白底避免被線條遮住）
    hlabels.forEach(([v, color, label, name]) => {
      // 標籤放在座標軸左側的留白，不和曲線重疊；窄螢幕則放在圖內左側
      const g = svg.append("g").style("pointer-events", "none"), out = m.l >= 120;
      const tg = g.append("text").attr("x", out ? 6 : m.l + 14).attr("y", y(v) - (out ? 2 : 8)).attr("text-anchor", "start").attr("font-size", 13.75).attr("font-weight", 700).attr("fill", color);
      if (out) { tg.append("tspan").text(name); tg.append("tspan").attr("x", 6).attr("dy", 17).text(label); g.append("line").attr("x1", 84).attr("x2", m.l - 44).attr("y1", y(v)).attr("y2", y(v)).style("stroke", color).style("stroke-dasharray", "2 3"); }
      else { tg.text(`${name} ${label}`); const bb = tg.node().getBBox(); g.insert("rect", "text").attr("x", bb.x - 6).attr("y", bb.y - 2).attr("width", bb.width + 12).attr("height", bb.height + 4).attr("rx", 4).style("fill", "#fff").style("opacity", 0.95); }
    });
    const cross = svg.append("line").attr("y1", m.t).attr("y2", H - m.b).style("stroke", "var(--muted)").style("opacity", 0);
    const bis = d3.bisector((d) => toDate(d.d)).center;
    let pinned = null;
    const dayAt = (evt) => { const [mx] = d3.pointer(evt); return series[bis(series, x.invert(mx))]; };
    const gapTip = (d) => `<b>${d.d}</b><div class="tip-note"><b>雲端未收集</b>Google 端無法連線台電開放資料，當天雲端沒有紀錄。<br>` +
      (PC_REC[d.d] ? `電腦端有紀錄：${PC_REC[d.d]}，來源不同，未納入本圖與統計。` : "電腦端亦無紀錄。") + `</div>`;
    // 2026-11-25：點擊（或滑過）顯示當天數值；明顯偏低、已知事件、資料異常的日子另列「可能原因與相關因素」
    const factors = (dd) => { const w = wxOf(dd); if (!w) return "無同期氣象資料"; const N = WXOBS.meta.normal;
      return `日照率 ${w.rate}%、雲量 ${fmt(w.cloud, 1)}／10` + (w.rad != null && N.rad ? `、日射量為日照充足時的 ${Math.round(w.rad / N.rad * 100)}%` : "") + (w.rain >= 1 ? `、降雨 ${fmt(w.rain, 1)} mm` : ""); };
    const causeBox = (d) => {
      if (catOf(d, base, th) === "資料異常") return `<div class="tip-note"><b>資料異常：</b>${GAP_NOTE[d.d] || "當天收集不完整，數值可能偏低"}</div>`;
      const e = eventOf(d.d);
      if (!isLow(d) && !e) return "";
      return `<div class="tip-note"><b>${isLow(d) ? `明顯偏低（低於參考基準 ${fmt(th, 1)} MW）` : e.title + "期間"}</b>可能原因：${causeOf(d.d)}<br>相關因素：${factors(d.d)}<br><span style="font-weight:400">依同期氣象觀測推估，僅供參考${isLow(d) ? "；不納入趨勢計算" : ""}</span></div>`;
    };
    const tipHtml = (d) => `<b>${d.d}</b>${row("尖峰發電功率", fmt(d.peak) + " MW")}${row("分類", catOf(d, base, th))}${row("尖峰時間", d.peakT || "–")}${row("12:00 發電功率", fmt(d.noon) + " MW")}${row("收集筆數", d.n + " / " + SLOTS)}${row("一致筆數", d.cons + " / " + d.n)}` +
          (wxOf(d.d) ? row("天氣（氣象署觀測）", wxTxt(wxOf(d.d))) : "") + causeBox(d);
    svg.append("rect").attr("x", m.l).attr("y", m.t).attr("width", W - m.l - m.r).attr("height", H - m.t - m.b).style("fill", "transparent")
      .on("mousemove", (evt) => { if (pinned) return; const d = dayAt(evt); cross.attr("x1", x(toDate(d.d))).attr("x2", x(toDate(d.d))).style("opacity", 1); showTip(evt, (d.n == null ? gapTip(d) : tipHtml(d))); })
      .on("click", (evt) => { const d = dayAt(evt); pinned = pinned === d.d ? null : d.d; if (!pinned) { cross.style("opacity", 0); hideTip(); return; } cross.attr("x1", x(toDate(d.d))).attr("x2", x(toDate(d.d))).style("opacity", 1); showTip(evt, (d.n == null ? gapTip(d) : tipHtml(d)) + `<div class="tip-pin" style="color:var(--muted);font-size:12.5px;margin-top:4px">已固定，再點一次關閉</div>`); })
      .on("mouseleave", () => { if (pinned) return; cross.style("opacity", 0); hideTip(); });
    // 事件標註：在期間內最低點旁標出數值，與平常（中位數）對照；右側空間不足時改放左側；窄螢幕省略
    if (W >= 640) evs.forEach((e, i) => { // 只標註已知事件（颱風）
      const lo = days.filter((d) => d.d >= e.from && d.d <= e.to && d.peak != null).sort((a, b) => a.peak - b.peak)[0]; if (!lo) return;
      const right = x(new Date(toDate(e.to).getTime() + DAY / 2)), left = x(new Date(toDate(e.from).getTime() - DAY / 2));
      const nxt = evs.filter((o) => o.from > e.to).map((o) => x(new Date(toDate(o.from).getTime() - DAY / 2)));
      const room = Math.min(W - m.r, ...nxt) - right, onL = room < 150;
      const px = x(toDate(lo.d)), py = y(lo.peak), tx = onL ? left - 14 : right + 14, ty = py + 4;
      const g = svg.append("g").style("pointer-events", "none");
      g.append("line").attr("x1", px + (onL ? -6 : 6)).attr("y1", py).attr("x2", tx + (onL ? 4 : -4)).attr("y2", ty - 4).style("stroke", "var(--warn)").style("stroke-width", 1.2);
      const t = g.append("text").attr("x", tx).attr("y", ty).attr("font-size", 13.75).attr("fill", "var(--ink)").attr("text-anchor", onL ? "end" : "start");
      t.append("tspan").attr("font-weight", 700).attr("fill", "var(--warn)").text(`尖峰約 ${fmt(lo.peak, 0)} MW`);
      t.append("tspan").attr("x", tx).attr("dy", 18).attr("fill", "var(--ink2)").text(`較基準下降 ${fmt((1 - lo.peak / base) * 100, 0)}%`);
    });
    renderTrendNotes(days);
  }

  // ───── 數據異常的推估（2026-11-09 雛型）：用每日統計本身推估原因，帶出判斷脈絡 ─────
  // 每日資料若含 lg（大型案場尖峰）、sm（小型案場尖峰）、u（各機組尖峰），推估會更細；沒有時只用總尖峰與筆數
  const UNIT_LOW = 0.3; // 個別機組尖峰低於自己中位數的 30% 視為異常
  function inferAnomalies(days) {
    const med = (k) => d3.median(days.filter((d) => d[k] != null), (d) => d[k]);
    const M = { peak: med("peak"), lg: med("lg"), sm: med("sm") }, th = lowTh(days), base = baseOf(days);
    const out = [];
    days.forEach((d) => {
      const r = (k) => (d[k] != null && M[k] ? d[k] / M[k] : null);
      const low = d.peak != null && d.peak <= th, gap = d.n < SLOTS * 0.9;
      let type = null;
      if (gap) type = "gap";
      else if (low && r("lg") != null) type = r("lg") < LOW_RATIO ? "wide" : "est";
      else if (low) type = "low";
      if (type) out.push({ d: d.d, type, key: type, day: d, rp: r("peak"), rl: r("lg"), rs: r("sm") });
      if (d.u && type !== "wide") Object.keys(d.u).forEach((u) => {
        const um = d3.median(days.filter((x) => x.u && x.u[u] != null), (x) => x.u[u]);
        if (um > 1 && d.u[u] < um * UNIT_LOW) out.push({ d: d.d, type: "unit", key: "unit:" + u, unit: u, v: d.u[u], um });
      });
    });
    // 連續日期、同類型合併為一段
    const groups = [];
    out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.d < b.d ? -1 : 1)).forEach((o) => {
      const g = groups[groups.length - 1];
      if (g && g.key === o.key && (toDate(o.d) - toDate(g.to)) / DAY === 1) { g.to = o.d; g.items.push(o); }
      else groups.push({ key: o.key, type: o.type, from: o.d, to: o.d, items: [o] });
    });
    return { groups: groups.sort((a, b) => (a.from < b.from ? -1 : 1)), M };
  }

  // 有氣象署觀測佐證的天氣異常期間（不含已命名事件、資料不完整、單一案場）→ 圖上標示用
  const WX_RANK = { 陰雨: 2, 多雲: 1, 晴: 0 };
  function wxBands(days) {
    if (!WXOBS) return [];
    return inferAnomalies(days).groups.filter((g) => ["low", "wide", "est"].includes(g.type) && !EVENTS.some((e) => e.from <= g.to && e.to >= g.from))
      .map((g) => ({ from: g.from, to: g.to, kind: "low", title: "尖峰偏低（異常資料）", tag: "偏低" }));
  }

  function renderTrendNotes(days) {
    const el = $("trendNotes"); if (!el) return;
    const { groups } = inferAnomalies(days);
    const pc = (v) => Math.round(v * 10) + " 成";
    const N = WXOBS ? WXOBS.meta.normal : null;
    let usedObs = false;
    const items = groups.map((g) => {
      const it = g.items, e = EVENTS.find((x) => x.from <= g.to && x.to >= g.from);
      const minBy = (k) => it.reduce((m, o) => (o[k] != null && (m == null || o[k] < m) ? o[k] : m), null);
      const range = g.type === "unit" || !e ? [g.from, g.to] : [e.from, e.to];
      const dates = []; for (let t = toDate(range[0]); t <= toDate(range[1]); t = new Date(t.getTime() + DAY)) dates.push(ymd(t));
      const ws = dates.map(wxOf).filter(Boolean);
      // 給一般民眾看的簡短說明：事件名稱或天氣概況＋一句原因；有氣象署觀測就以觀測為依據，沒有才標「推估」
      let title, text, tag = "";
      if (g.type === "unit") { title = it[0].unit; text = "單一案場數值異常，不影響全台"; tag = "推估"; }
      else if (g.type === "gap") { title = "資料不完整"; text = GAP_NOTE[g.from] || "當天收集中斷，數值可能偏低"; }
      else {
        const r = g.type === "wide" ? Math.min(minBy("rl"), minBy("rs")) : minBy("rp");
        const drop = `發電降至約平常的 ${pc(r)}`;
        if (ws.length) {
          usedObs = true;
          const lo = ws.reduce((m, w) => (w.rate < m.rate ? w : m)), maxRain = Math.max(...ws.map((w) => w.rain));
          const one = ws.length === 1, rain = maxRain >= 1 ? `、降雨${one ? "" : "最多"} ${fmt(maxRain, 1)} mm` : "";
          const loPk = it.reduce((m, o) => (o.day && o.day.peak != null && (m == null || o.day.peak < m) ? o.day.peak : m), null);
          if (e) { title = e.title; text = `日照率${one ? "" : "最低"}僅 ${lo.rate}%（日照充足時約 ${N.rate}%）${rain}，${drop}`; }
          else { const B = baseOf(days); title = "明顯偏低"; text = `尖峰${one ? "" : "最低"}約 ${fmt(loPk, 0)} MW，低於參考基準 ${fmt(B * (1 - LOW_DROP), 1)} MW；可能原因：${causeOf(g.from)}（同期氣象觀測：${wxTitle(ws)}，日照率${one ? "" : "最低"} ${lo.rate}%${rain}；僅供參考）`; }
          tag = "觀測";
        } else {
          title = e ? e.title : "天氣不佳";
          text = g.type === "est" ? "小型案場估算值偏低" : `日照減少，${drop}`;
          tag = e ? "" : "推估";
        }
      }
      const tagH = tag === "觀測" ? '<span class="obs-tag">氣象署觀測</span>' : tag ? '<span class="est-tag">推估</span>' : "";
      return `<li><span class="pill${tag === "推估" ? " est" : ""}">${md(range[0])}${range[1] !== range[0] ? "～" + md(range[1]) : ""}</span><b>${title}</b>：${text}${tagH}</li>`;
    });
    // 2026-11-25：不再列出「數據異常說明」清單，改在圖上點擊查看可能原因與因素；此處只保留資料來源與判定標準
    el.innerHTML = WXOBS ? "" +
      (WXOBS ? `<p class="tn-src">天氣資料：交通部中央氣象署<a href="https://codis.cwa.gov.tw/StationData" target="_blank" rel="noopener">「氣候觀測資料查詢服務（CODiS）」</a>，${WXOBS.meta.stations.join("、")} ${WXOBS.meta.stations.length} 站平均${WXOBS.meta.partial ? `（${md(WXOBS.meta.partial.from)} 起為 ${WXOBS.meta.partial.n} 站）` : ""}；資料至 ${md(WXOBS.meta.updated)}，每月手動更新。CODiS 標示其資料「僅供參考」，本頁天氣僅作為發電變化的輔助說明</p>` +
        (WXOBS.days[WXOBS.meta.updated] && WXOBS.days[WXOBS.meta.updated].s ? `<p class="tn-src">天氣用詞說明：<br>・天空狀況：依雲量（雲遮住天空的比例，全天空分 10 份），晴 0～4、多雲 5～8、陰 9～10（出處：中央氣象署<a href="https://www.cwa.gov.tw/V8/C/K/Encyclopedia/nous/index.html#introduction-05" target="_blank" rel="noopener">「常見的天氣預報用詞」</a>，見頁面下方用詞表）；雲量自 2026/1/1 起由氣象署改為衛星推估（出處：<a href="https://codis.cwa.gov.tw/pdf_data/Readme.pdf" target="_blank" rel="noopener">CODiS 觀測資料說明</a>）<br>・日照：有日照的時間占白天的比例，充足 ≥ 70%、適中 30～69%、不足 &lt; 30%（出處：世界氣象組織<a href="https://www.weather.gov/media/epz/mesonet/CWOP-WMO8.pdf" target="_blank" rel="noopener">《氣象儀器與觀測方法指南》（WMO-No.8，2008）第 8.1.3 節</a>）<br>・有雨：5 站中 3 站以上日雨量 ≥ 1 mm（本系統自訂）</p><p class="tn-src"><b>判定標準</b>（本網站自訂之觀測分類標準，非官方異常判定標準）：以觀測期間內資料完整之每日尖峰功率平均值為基準<br>・參考基準 ＝ 平均 × (1 − 30%) ＝ ${fmt(baseOf(days), 0)} × 0.7 ＝ ${fmt(lowTh(days), 1)} MW<br>・高於平均：&gt; ${fmt(baseOf(days), 0)} MW<br>・低於或等於平均：&gt; ${fmt(lowTh(days), 1)} MW，且 ≤ ${fmt(baseOf(days), 0)} MW<br>・明顯偏低：≤ ${fmt(lowTh(days), 1)} MW，標註可能原因（依同期氣象觀測，僅供參考），不納入趨勢與週彙總計算<br>・資料異常：缺值、收集不完整等，獨立判定</p>` : "") : "") : "";
  }

  function statRow(label, sub, ds, extra, expDays, avgSub, tail) {
    const s = summarize(ds);
    // expDays：統計期間內應有的天數（月彙總用，整天沒收到也會反映在完整度）
    if (expDays) s.comp = s.n / (expDays * SLOTS);
    return `<tr><td>${label}${sub ? `<div class="sub-cell">${sub}</div>` : ""}</td>${extra || ""}<td class="n">${fmt(s.avgPeak)}${avgSub || ""}</td>` +
      `<td class="n">${s.peakDay ? fmt(s.peakDay.peak) + `<div class="sub-cell">${md(s.peakDay.d)}</div>` : "–"}</td>` +
      `<td class="n">${s.lowDay ? fmt(s.lowDay.peak) + `<div class="sub-cell">${md(s.lowDay.d)}</div>` : "–"}</td>` +
      `<td class="n">${fmt(s.avgNoon)}</td>${tail || ""}<td class="n">${pctTxt(s.comp)}</td></tr>`;
  }

  // 整體趨勢：每日尖峰的線性迴歸（最小平方法），排除已說明的異常事件日與天氣異常日
  function linReg(pts) {
    const n = pts.length, mx = d3.mean(pts, (p) => p[0]), my = d3.mean(pts, (p) => p[1]);
    const sxy = d3.sum(pts, (p) => (p[0] - mx) * (p[1] - my)), sxx = d3.sum(pts, (p) => (p[0] - mx) ** 2);
    const b = sxx ? sxy / sxx : 0, a = my - b * mx;
    const sst = d3.sum(pts, (p) => (p[1] - my) ** 2), sse = d3.sum(pts, (p) => (p[1] - (a + b * p[0])) ** 2);
    return { a, b, r2: sst ? 1 - sse / sst : 0, n, my };
  }
  function renderReg(days) {
    const el = d3.select("#regChart"); if (el.empty()) return; el.selectAll("*").remove();
    const t0 = toDate(days[0].d), dx = (d) => Math.round((toDate(d.d) - t0) / DAY);
    const used = days.filter((d) => d.peak != null && !exOf(d)), skip = days.filter((d) => d.peak != null && exOf(d));
    if (used.length < 7) { $("regSum").textContent = "資料少於 7 天，暫不計算趨勢。"; return; }
    const R = linReg(used.map((d) => [dx(d), d.peak])), wk = R.b * 7, pct = wk / R.my;
    const lvl = R.r2 >= 0.6 ? "明顯" : R.r2 >= 0.3 ? "中等" : "很弱";
    const dir = Math.abs(pct) < 0.005 ? "大致持平" : wk < 0 ? `每週約下降 ${fmt(-wk, 0)} MW（約 ${fmt(-pct * 100, 1)}%）` : `每週約上升 ${fmt(wk, 0)} MW（約 ${fmt(pct * 100, 1)}%）`;
    const nEv = skip.filter((d) => eventOf(d.d)).length, nWx = skip.length - nEv;
    const evNames = [...new Set(skip.filter((d) => eventOf(d.d)).map((d) => eventOf(d.d).title))].join("、");
    const exTxt = [nEv ? `${evNames} ${nEv} 天` : "", nWx ? `明顯偏低 ${nWx} 天` : ""].filter(Boolean).join("、");
    $("regSum").innerHTML = `<b>近 ${days.length} 天尖峰${dir}</b>　趨勢強度：${lvl}（R² ${fmt(R.r2, 2)}）` +
      `${wk < 0 && R.r2 >= 0.3 ? "；推測與秋冬日照時間變短、太陽角度變低有關" : ""}<span class="est-tag">推估資訊</span>` +
      `<span class="reg-note">${skip.length ? `已排除 ${exTxt}；` : ""}由台電公布值計算的統計推估，非台電公布值；資料期間短，僅供參考</span>`;
    $("regLegend").innerHTML = `<span><i style="background:var(--accent);border-radius:50%"></i>每日尖峰（納入計算）</span>` +
      (skip.length ? `<span><i style="background:transparent;border:1.5px solid var(--muted);border-radius:50%"></i>異常日（排除）</span>` : "") +
      `<span><i class="dash" style="border-top-color:var(--warn)"></i>趨勢線</span>`;
    const W = el.node().clientWidth || 900, H = Math.max(200, Math.round(W * 0.24)), m = { t: 28, r: 22, b: 30, l: 62 }; // 2026-11-18a：上邊距 14→28，避免「MW」與最上方刻度重疊
    const svg = el.append("svg").attr("viewBox", `0 0 ${W} ${H}`);
    const x = d3.scaleTime().domain([t0, toDate(days[days.length - 1].d)]).range([m.l + 12, W - m.r - 12]); // 2026-11-18a：左右各留 12，首末點不壓到邊框
    const lo = d3.min(days, (d) => d.peak), hi = d3.max(days, (d) => d.peak);
    const y = d3.scaleLinear().domain([Math.max(0, lo - 500), hi + 300]).nice().range([H - m.b, m.t]);
    svg.append("g").attr("class", "gridline").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickSize(-(W - m.l - m.r)).tickFormat(""));
    svg.append("g").attr("class", "axis").attr("transform", `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).tickValues(days.filter((d, i) => i % Math.max(1, Math.ceil(days.length / Math.floor(W / 70))) === 0).map((d) => toDate(d.d))).tickFormat((d) => md(ymd(d))));
    svg.append("g").attr("class", "axis").attr("transform", `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickFormat((v) => d3.format(",")(v)));
    svg.append("text").attr("x", 4).attr("y", 12).attr("fill", "var(--muted)").attr("font-size", 13.75).text("MW");
    const last = dx(days[days.length - 1]);
    svg.append("line").attr("x1", x(t0)).attr("x2", x(toDate(days[days.length - 1].d))).attr("y1", y(R.a)).attr("y2", y(R.a + R.b * last))
      .style("stroke", "var(--warn)").style("stroke-width", 2).style("stroke-dasharray", "6 5");
    svg.append("g").selectAll("circle").data(used).join("circle").attr("cx", (d) => x(toDate(d.d))).attr("cy", (d) => y(d.peak)).attr("r", 4).style("fill", "var(--accent)");
    svg.append("g").selectAll("circle").data(skip).join("circle").attr("cx", (d) => x(toDate(d.d))).attr("cy", (d) => y(d.peak)).attr("r", 4)
      .style("fill", "var(--card)").style("stroke", "var(--muted)").style("stroke-width", 1.5);
    svg.append("g").selectAll("circle").data(used.concat(skip)).join("circle").attr("cx", (d) => x(toDate(d.d))).attr("cy", (d) => y(d.peak)).attr("r", 10).style("fill", "transparent")
      .on("mousemove", (evt, d) => showTip(evt, `<b>${d.d}</b>${row("尖峰發電功率", fmt(d.peak) + " MW")}${row("趨勢線", fmt(R.a + R.b * dx(d), 0) + " MW")}` + (exOf(d) ? `<div class="tip-note">${exOf(d).title}（不納入計算）</div>` : "")))
      .on("mouseleave", hideTip);
  }

  function renderWeeks(days, start, lastDay) {
    // 自統計起始日起每 7 天為一週；平均尖峰不含已說明的異常事件日與天氣異常日（2026-11-23：移除「與前週相比」欄）
    let ws = toDate(start);
    const rows = []; let i = 1;
    while (ymd(ws) <= lastDay) {
      const we = new Date(ws.getTime() + 6 * DAY), a = ymd(ws), b = ymd(we);
      const ds = days.filter((d) => d.d >= a && d.d <= b);
      if (ds.length) {
        const ok = ds.filter((d) => d.peak != null && !exOf(d)), ex = ds.length - ok.length;
        const avg = ok.length ? d3.mean(ok, (d) => d.peak) : null, s = summarize(ds), done = b <= lastDay && ds.length === 7;
        rows.push(`<tr><td>第 ${i} 週<div class="sub-cell">${md(a)}～${md(b)}${done ? "" : "（進行中）"}</div></td><td class="n">${fmt(avg)}${ex ? `<div class="sub-cell">不含異常日 ${ex} 天</div>` : ""}</td><td class="n">${pctTxt(s.comp)}</td></tr>`);
        i++;
      }
      ws = new Date(ws.getTime() + 7 * DAY);
    }
    $("weekTable").innerHTML = `<thead><tr><th>週次</th><th class="n">平均尖峰 (MW)</th><th class="n">收集完整度</th></tr></thead><tbody>${rows.reverse().join("")}</tbody>`;
  }

  function renderMonths(days, start, lastDay) {
    // 依日曆月份彙總；統計期間＝該月第一天（或統計起始日）至該月最後一天（或最新已結束日期）
    const keys = [...new Set(days.map((d) => d.d.slice(0, 7)))];
    const rows = keys.map((mk) => {
      const ds = days.filter((d) => d.d.startsWith(mk));
      const [yy, mm] = mk.split("-").map(Number);
      const dim = new Date(Date.UTC(yy, mm, 0)).getUTCDate(), mEnd = `${mk}-${String(dim).padStart(2, "0")}`;
      const ended = mEnd <= lastDay;
      const from = start > `${mk}-01` ? start : `${mk}-01`, to = ended ? mEnd : lastDay;
      const expDays = Math.round((toDate(to) - toDate(from)) / DAY) + 1;
      // 2026-11-25：平均尖峰另列「不含異常日」；新增明顯偏低天數、日照充足天數（日照率 ≥ 70%，有氣象資料的天數為分母）
      const ex = LOW_TH ? ds.filter((d) => exOf(d)) : [], okd = ds.filter((d) => d.peak != null && !ex.includes(d));
      const wds = ds.map((d) => wxOf(d.d)).filter(Boolean), sunny = wds.filter((w) => w.rate >= 70).length;
      const avgSub = ex.length ? `<div class="sub-cell">不含異常日 ${fmt(d3.mean(okd, (d) => d.peak))}（${ex.length} 天）</div>` : "";
      const tail = `<td class="n">${LOW_TH ? ex.length + " 天" : "–"}</td><td class="n">${wds.length ? `${sunny} / ${wds.length} 天` : "–"}</td>`;
      return statRow(`${yy} 年 ${mm} 月`, `${md(from)}～${md(to)}${ended ? "" : "（進行中）"}`, ds,
        `<td class="n">${ds.length} / ${expDays}</td>`, expDays, avgSub, tail);
    });
    $("monthTable").innerHTML = `<thead><tr><th>月份</th><th class="n">收集天數</th><th class="n">平均尖峰 (MW)</th><th class="n">最高尖峰 (MW)</th><th class="n">最低尖峰 (MW)</th><th class="n">平均 12:00 (MW)</th><th class="n">明顯偏低</th><th class="n">日照充足</th><th class="n">收集完整度</th></tr></thead><tbody>${rows.reverse().join("")}</tbody>`;
  }


  // ───── 太陽光電怎麼發電：互動立體圖（2026-11-09；滑過顯示說明，觸控裝置點一下）─────
  // ───── 會亂跳的小人（2026-11-13 雛形）：純點綴，不可點、不擋滑過說明；減少動態效果的設定下不跳 ─────
  function initJumpers(scene) {
    const NS = "http://www.w3.org/2000/svg";
    // 草地區域（圖的座標）：中心點與活動半徑
    const ZONES = [[140, 430, 26], [760, 380, 24], [580, 520, 22]];
    const LOOKS = [["#3b82f6", "#334155", "#3a2a1e"], ["#ef8354", "#1f2937", "#111827"], ["#10b981", "#475569", "#6b4f3a"], ["#a855f7", "#374151", "#2b2b2b"], ["#f59e0b", "#1e3a8a", "#5b3a29"]];
    const person = ([shirt, pants, hair]) => {
      const skin = "#f2c9a5";
      return `<ellipse class="jp-sh" cx="0" cy="0" rx="9" ry="3.5" fill="rgba(30,40,30,.22)"/><g class="jp-body">` +
        `<line x1="-3" y1="-19" x2="-3" y2="-1" stroke="${pants}" stroke-width="5" stroke-linecap="round"/><line x1="3" y1="-19" x2="3" y2="-1" stroke="${pants}" stroke-width="5" stroke-linecap="round"/>` +
        `<line class="jp-arm l" x1="-7" y1="-36" x2="-9" y2="-22" stroke="${skin}" stroke-width="3.6" stroke-linecap="round"/>` +
        `<rect x="-7.5" y="-39" width="15" height="22" rx="5" fill="${shirt}" stroke="rgba(0,0,0,.25)" stroke-width=".8"/>` +
        `<line class="jp-arm r" x1="7" y1="-36" x2="9" y2="-22" stroke="${skin}" stroke-width="3.6" stroke-linecap="round"/>` +
        `<circle cx="0" cy="-45.5" r="6.8" fill="${skin}" stroke="rgba(0,0,0,.2)" stroke-width=".7"/>` +
        `<path d="M-6.8,-46.5 Q-6,-54 0,-53.5 Q6.5,-54 6.8,-46.5 Q3,-50 -6.8,-46.5Z" fill="${hair}"/></g>`;
    };
    const layer = document.createElementNS(NS, "g"); layer.setAttribute("class", "jumpers"); layer.setAttribute("aria-hidden", "true");
    scene.appendChild(layer);
    const rnd = (a, b) => a + Math.random() * (b - a);
    const ppl = ZONES.map(([cx, cy, r], i) => {
      const g = document.createElementNS(NS, "g"); g.innerHTML = person(LOOKS[i % LOOKS.length]); layer.appendChild(g);
      const p = { g, body: g.querySelector(".jp-body"), sh: g.querySelector(".jp-sh"), arms: g.querySelectorAll(".jp-arm"), cx, cy, r, x: cx + rnd(-r, r) * 0.5, y: cy + rnd(-r, r) * 0.3, face: Math.random() < 0.5 ? -1 : 1, hop: null, wait: rnd(0, 1200) };
      return p;
    });
    const draw = (p, h, k) => {
      p.g.setAttribute("transform", `translate(${p.x.toFixed(1)},${p.y.toFixed(1)}) scale(${(0.8 * p.face).toFixed(2)},0.8)`);
      p.body.setAttribute("transform", `translate(0,${(-h).toFixed(1)})`);
      p.sh.setAttribute("rx", (9 - Math.min(5, h / 4)).toFixed(1));
      const up = h > 2 ? -1 : 1; // 跳起時手舉高
      p.arms.forEach((a, j) => a.setAttribute("y2", up < 0 ? "-48" : "-22"));
    };
    ppl.forEach((p) => draw(p, 0));
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return; // 使用者設定減少動態：只站著
    let last = 0, running = true;
    const tick = (t) => {
      if (!running) return;
      const dt = last ? Math.min(60, t - last) : 16; last = t;
      ppl.forEach((p) => {
        if (!p.hop) {
          p.wait -= dt; if (p.wait > 0) return;
          // 隨機：原地跳、往旁邊跳、偶爾連跳；目標點限制在草地範圍內
          const big = Math.random() < 0.45, ang = rnd(0, Math.PI * 2), dist = big ? rnd(8, p.r) : 0;
          let tx = p.x + Math.cos(ang) * dist, ty = p.y + Math.sin(ang) * dist * 0.5;
          const dx = tx - p.cx, dy = (ty - p.cy) * 2, d = Math.hypot(dx, dy); if (d > p.r) { tx = p.cx + (dx / d) * p.r; ty = p.cy + (dy / d) * p.r / 2; }
          if (Math.abs(tx - p.x) > 2) p.face = tx > p.x ? 1 : -1;
          p.hop = { x0: p.x, y0: p.y, x1: tx, y1: ty, h: rnd(10, big ? 24 : 18), dur: rnd(380, 620), t: 0, again: Math.random() < 0.35 };
        }
        const o = p.hop; o.t += dt; const k = Math.min(1, o.t / o.dur);
        p.x = o.x0 + (o.x1 - o.x0) * k; p.y = o.y0 + (o.y1 - o.y0) * k;
        draw(p, 4 * o.h * k * (1 - k));
        if (k >= 1) { p.hop = null; p.wait = o.again ? rnd(60, 160) : rnd(400, 2200); }
      });
      requestAnimationFrame(tick);
    };
    // 不在畫面上或分頁切走時暫停，省電
    const io = new IntersectionObserver((es) => { const v = es[0].isIntersecting && !document.hidden; if (v && !running) { running = true; last = 0; requestAnimationFrame(tick); } else if (!v) running = false; });
    io.observe(scene);
    document.addEventListener("visibilitychange", () => { if (document.hidden) running = false; else if (!running) { running = true; last = 0; requestAnimationFrame(tick); } });
    requestAnimationFrame(tick);
  }

  function initPvScene() {
    const scene = $("pvScene"), stage = $("pvStage"), pop = $("pvPop"); if (!scene) return;
    initJumpers(scene);
    const INFO = {
      house: { t: "屋頂型小型案場", li: ["在建物屋頂設置光電板", "發的電經電表送入台電電網"] },
      sun: { n: 1, t: "太陽", li: ["提供發電的能量", "日射量是影響發電量的主要因素"] },
      panel: { n: 2, t: "太陽光電模組", li: ["把光能轉換為直流電（DC）"] },
      jbox: { n: 3, t: "直流匯流箱（接線箱）", li: ["匯集多組模組的直流電", "設有保護裝置"] },
      inverter: { n: 4, t: "變流器（Inverter）", li: ["直流電轉成交流電（AC）"] },
      meter: { n: 5, t: "電能計量設備（電表）", li: ["計量送入電網的電能（度＝kWh）", "台電依此計算購電量"] },
      grid: { n: 6, t: "配電線路（電線桿）", li: ["低壓配電線路：經電表、接戶線接到電線桿", "桿上配電變壓器：低壓、高壓互轉", "高壓配電線路（11,400&nbsp;伏特）：連接用戶與變電所"] },
      user: { n: 7, t: "用戶", li: ["住宅用電：經桿上變壓器降為 110/220&nbsp;伏特", "工商業用電：依用電規模接低壓或高壓"] },
      sub: { n: 6, t: "變電所", li: ["電壓轉換：配電、輸電電壓互轉", "電力調度：台電分中央、區域、配電三級調度；小型案場屬配電調度中心管理"] },
    };
    let pinned = null, hideT = null;
    const place = (g) => {
      if (window.matchMedia("(max-width: 640px)").matches) { pop.style.left = pop.style.top = ""; return; } // 手機：說明放在圖下方
      const sr = stage.getBoundingClientRect(), gr = g.getBoundingClientRect();
      pop.style.left = "0px"; pop.style.top = "0px";
      const pw = pop.offsetWidth, ph = pop.offsetHeight;
      let x = gr.right - sr.left + 10, y = gr.top - sr.top + gr.height / 2 - ph / 2;
      if (x + pw > sr.width - 6) x = gr.left - sr.left - pw - 10;   // 右邊放不下改放左邊
      if (x < 6) x = Math.max(6, Math.min(sr.width - pw - 6, gr.left - sr.left + gr.width / 2 - pw / 2)), y = gr.bottom - sr.top + 8;
      y = Math.max(6, Math.min(sr.height - ph - 6, y));
      pop.style.left = x + "px"; pop.style.top = y + "px";
    };
    const show = (g) => {
      clearTimeout(hideT);
      const s = INFO[g.dataset.k]; if (!s) return;
      scene.querySelectorAll(".hs").forEach((x) => x.classList.toggle("on", x === g));
      pop.innerHTML = `<b>${s.n ? `<span class="pv-n">${s.n}</span>` : ""}${s.t}</b><ul>${s.li.map((x) => `<li>${x}</li>`).join("")}</ul>` +
        (s.note ? (s.noteT ? `<div class="pv-note"><b>${s.noteT}</b><ul>${s.note.map((x) => `<li>${x}</li>`).join("")}</ul></div>` : `<ul class="pv-note">${s.note.map((x) => `<li>${x}</li>`).join("")}</ul>`) : "");
      pop.hidden = false; place(g);
    };
    const hide = () => { hideT = setTimeout(() => { if (pinned) return; pop.hidden = true; scene.querySelectorAll(".hs.on").forEach((x) => x.classList.remove("on")); }, 120); };
    scene.querySelectorAll(".hs").forEach((g) => {
      g.addEventListener("mouseenter", () => { if (!pinned) show(g); });
      g.addEventListener("mouseleave", hide);
      g.addEventListener("focus", () => show(g));
      g.addEventListener("blur", () => { pinned = null; hide(); });
      g.addEventListener("click", (e) => { e.stopPropagation(); pinned = pinned === g ? null : g; if (pinned) show(g); else hide(); });
    });
    document.addEventListener("click", () => { if (pinned) { pinned = null; hide(); } });
    window.addEventListener("resize", () => { const g = scene.querySelector(".hs.on"); if (g && !pop.hidden) place(g); });
  }
  initPvScene();
  init().catch((e) => { $("dataTime").textContent = "載入失敗：" + e.message; });
})();
