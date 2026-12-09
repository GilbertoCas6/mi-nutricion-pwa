(() => {
  "use strict";
  const CFG = window.MI_NUTRICION_CONFIG || {};
  const SCOPE = "https://www.googleapis.com/auth/drive.file";
  let sheetId = null;
  let session = new AbortController();
  let pickerReady = null;
  let mutating = false;
  let positionDirty = false;
  const TIME_ZONE = CFG.TIME_ZONE || "America/Santo_Domingo";
  const CLIENT_ID = String(CFG.GOOGLE_CLIENT_ID || "");
  const $ = (id) => document.getElementById(id);
  const number = (value, digits = 1) => Number.isFinite(value) ? value.toLocaleString("es-DO", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "—";
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const pct = (value, goal) => goal ? Math.max(0, Math.min(100, Number(value || 0) / goal * 100)) : 0;
  let accessToken = null;
  let tokenExpiresAt = 0;
  let tokenClient = null;
  let refreshing = false;
  let currentData = null;
  let installPrompt = null;

  function todayISO() {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${map.year}-${map.month}-${map.day}`;
  }
  function serialToISO(value) {
    if (typeof value === "number" && Number.isFinite(value)) {
      const date = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000);
      return date.toISOString().slice(0, 10);
    }
    const text = String(value || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const match = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (match) return `${match[3]}-${String(match[2]).padStart(2, "0")}-${String(match[1]).padStart(2, "0")}`;
    return "";
  }
  function serialToTime(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return String(value || "");
    const minutes = Math.round((value % 1) * 1440);
    const hours = Math.floor(minutes / 60) % 24;
    const mins = minutes % 60;
    return new Date(Date.UTC(2020, 0, 1, hours, mins)).toLocaleTimeString("es-DO", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  }
  function dateLabel(iso) {
    if (!iso) return "";
    return new Date(`${iso}T12:00:00`).toLocaleDateString("es-DO", { day: "2-digit", month: "short", year: "numeric" });
  }
  function dateSerial(iso) {
    const [year, month, day] = iso.split("-").map(Number);
    return (Date.UTC(year, month - 1, day) - Date.UTC(1899, 11, 30)) / 86400000;
  }
  function showToast(message) {
    const el = $("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => el.classList.remove("show"), 3200);
  }
  function setSync(text, ok = false) {
    const el = $("syncText");
    if (el) el.textContent = text;
    const dot = document.querySelector(".pill .dot");
    if (dot) dot.style.background = ok ? "#35a66e" : "#d89a45";
  }
  function authMessage(message) {
    const el = $("authMessage");
    if (el) el.textContent = message;
  }
  function showLogin() {
    document.body.classList.remove("authenticated");
    const login = $("loginScreen");
    if (login) login.hidden = false;
    setSync("Sin conectar", false);
  }
  function clearSession(message) {
    session.abort();
    session = new AbortController();
    accessToken = null;
    tokenExpiresAt = 0;
    sheetId = null;
    currentData = null;
    positionDirty = false;
    for (const id of ["meals", "weightChart", "weightRows", "trainingRows", "trainingNotes", "positionDetail", "historyList", "exerciseSelect", "accountEmail"]) {
      if ($(id)) $(id).replaceChildren();
    }
    for (const id of ["kcal","kcalGoal","kcalLeft","kcalPct","protein","proteinGoal","proteinLeft","proteinMacro","proteinTarget","proteinMacroLeft","carbs","carbsGoal","carbsLeft","fat","fatGoal","fatLeft","weight","weightKg","weightBig","weightKgBig","avgWeight","weightAvgBig","weightDelta","weekKcal","weekProtein","weekDays","foodCount","objectiveCalories","objectiveProtein","objectiveCarbs","objectiveFat","evaluation","datePill"]) $(id).textContent = "—";
    for (const id of ["kcalBar","proteinBar","proteinMacroBar","carbsBar","fatBar"]) $(id).style.width = "0%";
    for (const id of ["safetyL", "safetyBar", "weightInput", "weightNote"]) $(id).value = "";
    $("chooseSheet").hidden = true;
    showLogin();
    authMessage(message);
  }
  function isConfigured() {
    return /^[a-zA-Z0-9-]+\.apps\.googleusercontent\.com$/.test(CLIENT_ID) &&
      Boolean(CFG.GOOGLE_PICKER_BROWSER_KEY) && /^\d+$/.test(CFG.GOOGLE_CLOUD_PROJECT_NUMBER || "") &&
      /^[0-9a-f]{64}$/.test(CFG.SPREADSHEET_FINGERPRINT || "");
  }
  function loadPicker() {
    if (!pickerReady) {
      if (!window.gapi) return Promise.reject(new Error("Google Picker todavía no ha cargado. Intenta de nuevo."));
      pickerReady = new Promise((resolve, reject) => {
        window.gapi.load("picker", { callback: resolve,
          onerror: () => reject(new Error("No se pudo cargar Google Picker.")),
          timeout: 12000, ontimeout: () => reject(new Error("Google Picker tardó demasiado en responder."))
        });
      }).catch((error) => { pickerReady = null; throw error; });
    }
    return pickerReady;
  }
  async function selectSpreadsheet() {
    if (!accessToken || Date.now() >= tokenExpiresAt) {
      clearSession("La sesión expiró. Conecta de nuevo con Google.");
      return;
    }
    const active = session;
    try {
      await loadPicker();
      if (session !== active) return;
      const picker = window.google.picker;
      const view = new picker.DocsView(picker.ViewId.SPREADSHEETS).setMode(picker.DocsViewMode.LIST);
      new picker.PickerBuilder().setAppId(CFG.GOOGLE_CLOUD_PROJECT_NUMBER)
        .setDeveloperKey(CFG.GOOGLE_PICKER_BROWSER_KEY).setOAuthToken(accessToken)
        .setOrigin(location.origin).addView(view)
        .setCallback(async (data) => {
          if (session !== active || data[picker.Response.ACTION] !== picker.Action.PICKED) return;
          const id = data[picker.Response.DOCUMENTS]?.[0]?.[picker.Document.ID];
          if (typeof id !== "string") return;
          const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(id));
          const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
          if (session !== active) return;
          if (hash !== CFG.SPREADSHEET_FINGERPRINT) {
            authMessage("Selecciona la hoja autorizada de Mi Nutrición.");
            return;
          }
          sheetId = id;
          if (await loadData() && session === active) {
            document.body.classList.add("authenticated");
            $("loginScreen").hidden = true;
            $("accountEmail").textContent = "Cuenta autorizada";
          } else if (session === active) {
            authMessage("No se pudo abrir la hoja autorizada. Comprueba sus permisos e inténtalo de nuevo.");
          }
        }).build().setVisible(true);
    } catch (error) {
      authMessage(error.message);
    }
  }
  function signIn() {
    if (!isConfigured()) {
      authMessage("Falta la configuración autorizada de Google. Los datos permanecen cerrados.");
      return;
    }
    const oauth = window.google?.accounts?.oauth2;
    if (!oauth) {
      authMessage("Google todavía no ha cargado. Comprueba la conexión y vuelve a intentarlo.");
      return;
    }
    if (!tokenClient) {
      tokenClient = oauth.initTokenClient({
        client_id: CLIENT_ID,
        scope: SCOPE,
        include_granted_scopes: false,
        error_callback: () => authMessage("No se completó la ventana de autorización de Google."),
        callback: (response) => {
          if (response.error || !response.access_token || !oauth.hasGrantedAllScopes(response, SCOPE)) {
            clearSession("Google no concedió el permiso. Usa la cuenta propietaria autorizada.");
            return;
          }
          clearSession("Selecciona la hoja autorizada de Mi Nutrición.");
          accessToken = response.access_token;
          tokenExpiresAt = Date.now() + Number(response.expires_in || 3600) * 1000;
          $("chooseSheet").hidden = false;
        }
      });
    }
    authMessage("Conectando con Google…");
    tokenClient.requestAccessToken({ prompt: "select_account" });
  }
  function signOut() {
    const token = accessToken;
    clearSession("Sesión cerrada.");
    if (token) window.google?.accounts?.oauth2?.revoke(token, () => {});
  }
  async function apiFetch(url, options = {}) {
    if (!accessToken || !sheetId || Date.now() >= tokenExpiresAt) {
      clearSession("La sesión expiró. Conecta de nuevo con Google.");
      throw new Error("Se requiere una sesión de Google.");
    }
    const active = session;
    const headers = new Headers(options.headers || {});
    headers.set("Authorization", `Bearer ${accessToken}`);
    if (options.body) headers.set("Content-Type", "application/json");
    const response = await fetch(url, { ...options, headers, cache: "no-store", signal: active.signal });
    if (session !== active) throw new DOMException("Sesión cerrada", "AbortError");
    const payload = await response.json();
    if (!response.ok) {
      if (response.status === 401) clearSession("La sesión expiró. Conecta de nuevo con Google.");
      throw new Error(`Google Sheets respondió HTTP ${response.status}.`);
    }
    return payload;
  }
  function sheetUrl() {
    return `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}`;
  }
  function valuesUrl(range) {
    return `${sheetUrl()}/values/${encodeURIComponent(range)}`;
  }
  async function readValues(range, render = "UNFORMATTED_VALUE") {
    return apiFetch(`${valuesUrl(range)}?valueRenderOption=${render}&dateTimeRenderOption=SERIAL_NUMBER`);
  }
  async function readRanges() {
    const params = new URLSearchParams({ majorDimension: "ROWS", valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "SERIAL_NUMBER" });
    [
      "'Diario de alimentación'!A5:V2000",
      "'Registro de peso'!A10:F1000",
      "'Notas de entrenamiento'!A4:K500",
      "'Posiciones de seguros'!A4:C100",
      "'Configuración nutricional'!A4:D11"
    ].forEach((range) => params.append("ranges", range));
    const data = await apiFetch(`${sheetUrl()}/values:batchGet?${params}`);
    if (data.valueRanges?.length !== 5) throw new Error("La respuesta de Sheets está incompleta.");
    return data;
  }
  function rowsOf(valueRange) { return Array.isArray(valueRange?.values) ? valueRange.values : []; }
  const numberOrNull = (value) => typeof value === "number" && Number.isFinite(value) ? value : null;
  function sumKnown(rows, key) {
    return rows.some((row) => !Number.isFinite(row[key])) ? null : rows.reduce((sum, row) => sum + row[key], 0);
  }
  const mealOrder = ["Desayuno", "Almuerzo", "Cena", "Snack", "Otros"];
  function groupMeals(foods) {
    return mealOrder.flatMap((name) => {
      const list = foods.filter((food) => food.meal === name);
      return list.length ? [{name, time:list[0].time, calories:sumKnown(list,"calories"), protein:sumKnown(list,"protein"), foods:list}] : [];
    });
  }
  const dayBefore = (day, count) => new Date(Date.parse(day) - count*86400000).toISOString().slice(0,10);
  function mapFood(row) {
    if (!row || !row[0] || !row[20]) return null;
    const fdcId = String(row[15] || "");
    const aliases = {
      "171077": "Pechuga de pollo sin piel",
      "168556": "Ketchup",
      "2705901": "Chicharr\u00f3n de cerdo",
      "2709564": "Yuca hervida",
      "168878": "Arroz blanco cocido",
      "2707161": "Huevos fritos con spray",
      "175194": "Habichuelas rojas guisadas"
    };
    const date = serialToISO(row[0]);
    const alias = String(row[21] || aliases[fdcId] || row[3] || "Alimento sin nombre");
    return {
      date,
      time: serialToTime(row[1]),
      meal: mealOrder.find((name) => name.toLowerCase() === String(row[2] || "").trim().toLowerCase()) || "Otros",
      name: alias,
      originalName: String(row[3] || ""),
      preparation: String(row[4] || ""),
      amount: Number(row[5] || 0),
      unit: String(row[6] || "g"),
      calories: numberOrNull(row[8]),
      protein: numberOrNull(row[9]),
      carbs: numberOrNull(row[10]),
      fat: numberOrNull(row[11]),
      fiber: row[12] === "" || row[12] == null ? null : Number(row[12]),
      sugar: row[13] === "" || row[13] == null ? null : Number(row[13]),
      sodium: row[14] === "" || row[14] == null ? null : Number(row[14]),
      fdcId,
      source: String(row[17] || "USDA"),
      quality: String(row[18] || ""),
      note: String(row[19] || ""),
      id: String(row[20] || "")
    };
  }
  function mapWeight(row, rowNumber) {
    if (!row || row[1] === "" || row[1] == null) return null;
    const date = serialToISO(row[0]);
    if (!date) return null;
    const lb = numberOrNull(row[1]);
    if (!(lb > 0)) return null;
    return { rowNumber, date, weightLb: lb, weightKg: Number(row[2] || lb / 2.2046226218), changeLb: Number(row[3] || 0), average7d: Number(row[4] || 0), note: String(row[5] || "") };
  }
  function parseConfig(rows) {
    const values = {};
    rows.forEach((row) => { if (row?.[0]) values[String(row[0]).trim()] = row[1]; });
    return {
      calories: numberOrNull(values["Objetivo cal\u00f3rico diario"]),
      protein: numberOrNull(values["Objetivo de prote\u00edna"]),
      carbs: numberOrNull(values["Objetivo de carbohidratos"]),
      fat: numberOrNull(values["Objetivo de grasas"]),
      evaluationStart: serialToISO(values["Inicio de prueba de 14 d\u00edas"]),
      evaluationEnd: serialToISO(values["Fin de prueba"])
    };
  }
  function buildData(ranges) {
    const foods = rowsOf(ranges.valueRanges?.[0]).map(mapFood).filter(Boolean);
    const weights = rowsOf(ranges.valueRanges?.[1]).map((row, index) => mapWeight(row, index + 10)).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date));
    const training = rowsOf(ranges.valueRanges?.[2]).filter((row) => row?.[0] && row?.[2]).map((row) => ({ date: serialToISO(row[0]), routine: String(row[1] || ""), exercise: String(row[2] || ""), observation: String(row[3] || ""), nextGoal: String(row[4] || ""), sets: row[5] ?? "", reps: row[6] ?? "", load: row[7] ?? "", rir: row[8] ?? "", rest: row[9] ?? "", evidence: String(row[10] || "") }));
    const positions = rowsOf(ranges.valueRanges?.[3]).map((row, index) => row?.[0] ? ({ rowNumber: index + 4, exercise: String(row[0]), safetyL: String(row[1] || ""), bar: String(row[2] || "") }) : null).filter(Boolean);
    const config = parseConfig(rowsOf(ranges.valueRanges?.[4]));
    const today = todayISO();
    const todaysFoods = foods.filter((food) => food.date === today);
    const totals = Object.fromEntries(["calories","protein","carbs","fat"].map((key) => [key,sumKnown(todaysFoods,key)]));
    const remaining = Object.fromEntries(Object.keys(totals).map((key)=>[
      key, Number.isFinite(totals[key]) && Number.isFinite(config[key]) ? config[key]-totals[key] : null
    ]));
    const meals=groupMeals(todaysFoods);
    const week=foods.filter((food)=>food.date>=dayBefore(today,6)&&food.date<=today);
    const days=new Set(week.map((food)=>food.date)).size;
    const average=(key)=>days&&sumKnown(week,key)!==null ? sumKnown(week,key)/days : null;
    const weekly={calories:average("calories"),protein:average("protein"),days};
    for (const entry of weights) {
      const start=dayBefore(entry.date,6);
      const span=weights.filter((pt)=>pt.date>=start&&pt.date<=entry.date);
      entry.average7d=sumKnown(span,"weightLb")/span.length;
    }
    const currentWeight=weights[weights.length-1]||{};
    const average7d=currentWeight.average7d??null;
    const changeFromStartLb = weights.length ? currentWeight.weightLb - weights[0].weightLb : 0;
    const trainingLatest = training[training.length - 1] || null;
    return {
      date: today,
      targets: { calories: config.calories, protein: config.protein, carbs: config.carbs, fat: config.fat },
      totals,
      remaining,
      meals,
      weekly,
      weight: { currentLb: currentWeight.weightLb ?? null, currentKg: currentWeight.weightKg ?? null, average7d, changeFromStartLb, entries: weights },
      training: trainingLatest,
      trainingEntries: training,
      positions,
      evaluation: { start: config.evaluationStart || "", end: config.evaluationEnd || "" },
      allFoods: foods
    };
  }
  async function loadData() {
    if (refreshing || !sheetId) return false;
    const active = session;
    if (!accessToken || Date.now() > tokenExpiresAt - 30000) {
      setSync("Sesi\u00f3n expirada", false);
      showToast("Conecta de nuevo tu cuenta de Google.");
      clearSession("La sesión expiró. Conecta de nuevo con Google.");
      return false;
    }
    refreshing = true;
    const refreshButton = $("refresh");
    if (refreshButton) refreshButton.disabled = true;
    setSync("Actualizando...", false);
    try {
      const response = await readRanges();
      if (active !== session) return false;
      const data = buildData(response);
      currentData = data;
      render(data, true);
      setSync("Sincronizado", true);
      return true;
    } catch (error) {
      if (active !== session) return false;
      setSync("Sin conexi\u00f3n", false);
      showToast(error.message || "No se pudieron leer los datos.");
      if (!currentData) {
        const meals = $("meals");
        if (meals) meals.innerHTML = '<article class="card meal">No hay datos disponibles. Comprueba la conexi\u00f3n e intenta actualizar.</article>';
      }
      return false;
    } finally {
      refreshing = false;
      if (refreshButton) refreshButton.disabled = false;
    }
  }
  function bar(id, value, goal) { const el = $(id); if (el) el.style.width = `${pct(value, goal)}%`; }
  function setMacro(valueId, label, value, goal) {
    $(valueId).textContent = number(value, 1);
    $(`${label}Goal`).textContent = number(goal, 0);
    $(`${label}Status`).textContent = `${Math.round(pct(value, goal))}%`;
    $(`${label}Left`).textContent = !Number.isFinite(value)||!Number.isFinite(goal) ? "Sin datos suficientes" : value > goal ? `Te pasaste ${number(value - goal, 1)} g` : `Faltan ${number(goal - value, 1)} g`;
    bar(`${label}Bar`, value, goal);
  }
  function renderMeals(meals) {
    const count = meals.reduce((sum, meal) => sum + (meal.foods || []).length, 0);
    $("foodCount").textContent = `${count} alimentos`;
    $("meals").innerHTML = meals.length ? meals.map((meal) => `<article class="card meal"><div class="mealhead"><div class="mealname"><span class="mealemoji">${({ Desayuno: "\ud83c\udf73", Almuerzo: "\ud83c\udf72", Cena: "\ud83e\udd57", Snack: "\ud83c\udf4e", Otros: "\ud83c\udf7d\ufe0f" }[meal.name] || "\ud83c\udf7d\ufe0f")}</span><div>${escapeHtml(meal.name)}<div class="mealmeta">${(meal.foods || []).length} alimentos · ${escapeHtml(meal.time || "")}</div></div></div><div class="meal-total">${number(meal.calories, 0)} kcal<small>${number(meal.protein, 1)} g prote\u00edna</small></div></div>${(meal.foods || []).map((food) => `<div class="food"><div><b>${escapeHtml(food.name)}</b><small>${number(food.amount, 1)} ${escapeHtml(food.unit || "g")} · ${escapeHtml(food.preparation || "")}</small></div><div class="foodval">${number(food.calories, 1)} kcal<small>${number(food.protein, 1)} g prot.</small></div></div>`).join("")}</article>`).join("") : '<article class="card meal">Todav\u00eda no hay comidas registradas para hoy.</article>';
  }
  function renderWeight(entries) {
    const valid = entries.filter((entry) => Number.isFinite(Number(entry.weightLb)));
    $("weighCount").textContent = valid.length;
    if (!valid.length) { $("weightChart").innerHTML = '<p class="sub">A\u00fan no hay pesajes.</p>'; $("weightRows").innerHTML = ""; return; }
    const values = valid.map((entry) => Number(entry.weightLb));
    const min = Math.floor(Math.min(...values) - 1), max = Math.ceil(Math.max(...values) + 1);
    const span = Math.max(1, max - min);
    const points = values.map((value, index) => [40 + index / Math.max(1, values.length - 1) * 520, 165 - (value - min) / span * 130]);
    const polyline = points.map((point) => point.join(",")).join(" ");
    $("weightChart").innerHTML = `<svg class="chart" viewBox="0 0 600 200" role="img" aria-label="Tendencia de peso en libras"><defs><linearGradient id="wf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#69a981" stop-opacity=".25"/><stop offset="1" stop-color="#69a981" stop-opacity="0"/></linearGradient></defs>${[30, 75, 120, 165].map((y) => `<line x1="35" x2="580" y1="${y}" y2="${y}" stroke="#e9efea" stroke-dasharray="4 5"/>`).join("")}<polygon points="${polyline} 560,165 40,165" fill="url(#wf)"/><polyline points="${polyline}" fill="none" stroke="#287b5c" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${points.map((point, index) => index === points.length - 1 ? `<circle cx="${point[0]}" cy="${point[1]}" r="5" fill="#fff" stroke="#287b5c" stroke-width="3"/>` : "").join("")}<text x="40" y="192">${dateLabel(valid[0].date)}</text><text x="560" y="192" text-anchor="end">${dateLabel(valid[valid.length - 1].date)}</text><text x="8" y="34">${max}</text><text x="8" y="165">${min}</text></svg>`;
    $("weightRows").innerHTML = valid.slice().reverse().map((entry) => `<tr><td>${dateLabel(entry.date)}</td><td>${number(entry.weightLb, 1)} lb</td><td>${number(entry.weightKg || entry.weightLb / 2.2046226218, 2)}</td><td>${number(entry.average7d || 0, 1)}</td><td>${escapeHtml(entry.note || "—")}</td></tr>`).join("");
  }
  function loadPosition() {
    const index = Number($("exerciseSelect").value) || 0;
    const position = currentData?.positions?.[index];
    if (!position) return;
    $("safetyL").value = position.safetyL || "";
    $("safetyBar").value = position.bar || "";
    $("positionDetail").innerHTML = `<div class="position"><div><b>Seguro en L</b><small>Posici\u00f3n / altura</small></div><div class="posval">${escapeHtml(position.safetyL || "—")}</div></div><div class="position"><div><b>Soporte de barra</b><small>Posici\u00f3n / altura</small></div><div class="posval">${escapeHtml(position.bar || "—")}</div></div>`;
  }
  function render(data, isLive) {
    const totals = data.totals || {}, targets = data.targets || {}, remaining = data.remaining || {};
    $("datePill").textContent = dateLabel(data.date);
    $("kcal").textContent = number(totals.calories, 0);
    $("kcalGoal").textContent = number(targets.calories, 0);
    $("kcalLeft").textContent = number(remaining.calories, 0);
    const caloriesPct = pct(totals.calories, targets.calories);
    $("kcalPct").textContent = `${Math.round(caloriesPct)}%`;
    $("kcalBar").style.width = `${caloriesPct}%`;
    $("ringProgress").style.strokeDashoffset = 302 - 302 * caloriesPct / 100;
    $("protein").textContent = number(totals.protein, 1);
    $("proteinGoal").textContent = number(targets.protein, 0);
    $("proteinLeft").textContent = !Number.isFinite(remaining.protein) ? "Sin datos suficientes" : `${number(Math.abs(remaining.protein), 1)} g ${remaining.protein < 0 ? "de exceso" : "restantes"}`;
    bar("proteinBar", totals.protein, targets.protein);
    setMacro("proteinMacro", "protein", totals.protein, targets.protein);
    $("proteinTarget").textContent = number(targets.protein, 0);
    $("proteinMacroLeft").textContent = !Number.isFinite(remaining.protein) ? "Sin datos suficientes" : totals.protein > targets.protein ? `Te pasaste ${number(totals.protein - targets.protein, 1)} g` : `Faltan ${number(targets.protein - totals.protein, 1)} g`;
    bar("proteinMacroBar", totals.protein, targets.protein);
    setMacro("carbs", "carbs", totals.carbs, targets.carbs);
    setMacro("fat", "fat", totals.fat, targets.fat);
    $("weight").textContent = number(data.weight?.currentLb, 1);
    $("weightKg").textContent = number(data.weight?.currentKg, 2);
    $("weightBig").textContent = number(data.weight?.currentLb, 1);
    $("weightKgBig").textContent = number(data.weight?.currentKg, 2);
    $("avgWeight").textContent = `${number(data.weight?.average7d, 2)} lb`;
    $("weightAvgBig").textContent = `${number(data.weight?.average7d, 2)} lb`;
    const delta = Number(data.weight?.changeFromStartLb || 0);
    $("weightDelta").textContent = `${delta >= 0 ? "+" : ""}${number(delta, 1)} lb desde inicio`;
    $("weekKcal").textContent = number(data.weekly?.calories, 0);
    $("weekProtein").textContent = `${number(data.weekly?.protein, 0)} g`;
    $("weekDays").textContent = `${data.weekly?.days || 0}/7`;
    $("objectiveCalories").textContent = `${number(targets.calories, 0)} kcal`;
    $("objectiveProtein").textContent = `${number(targets.protein, 0)} g`;
    $("objectiveCarbs").textContent = `${number(targets.carbs, 0)} g`;
    $("objectiveFat").textContent = `${number(targets.fat, 0)} g`;
    renderMeals(data.meals || []);
    renderWeight(data.weight?.entries || []);
    const select=$("exerciseSelect");
    const exercise=select.selectedOptions[0]?.textContent;
    const index=(data.positions||[]).findIndex((position)=>position.exercise===exercise);
    select.innerHTML=(data.positions||[]).map((position,i)=>`<option value="${i}">${escapeHtml(position.exercise)}</option>`).join("");
    if(index>=0)select.value=String(index);
    if(!positionDirty||index<0)loadPosition();
    const trainingEntries = data.trainingEntries || [];
    $("trainingRows").innerHTML = trainingEntries.slice().reverse().map((entry) => `<tr><td>${dateLabel(entry.date)}</td><td>${escapeHtml(entry.routine)}</td><td>${escapeHtml(entry.exercise)}</td><td>${escapeHtml(entry.observation)}</td><td>${escapeHtml(entry.nextGoal)}</td></tr>`).join("");
    $("trainingNotes").innerHTML = data.training ? `<b>${escapeHtml(data.training.exercise)}</b><p>${escapeHtml(data.training.observation || "")}</p><p><b>Siguiente objetivo:</b> ${escapeHtml(data.training.nextGoal || "—")}</p>` : "Sin notas de entrenamiento.";
    if (data.evaluation?.start) {
      const start = new Date(`${data.evaluation.start}T12:00:00`), today = new Date(`${data.date}T12:00:00`);
      const day = Math.max(1, Math.floor((today - start) / 86400000) + 1);
      $("evaluation").textContent = `Evaluaci\u00f3n inicial · D\u00eda ${day} de 14`;
    }
    setSync(isLive ? "Sincronizado" : "Sin conectar", Boolean(isLive));
  }
  async function writeValues(range, values) {
    return apiFetch(`${valuesUrl(range)}?valueInputOption=RAW`, { method:"PUT", body:JSON.stringify({values}) });
  }
  async function withWrite(key, button, action) {
    if (mutating || !sheetId || !currentData) return;
    mutating=true;
    button.disabled=true;
    const active=session;
    const perform=async()=>{if(active===session)await action();};
    try {
      if (navigator.locks) await navigator.locks.request(`mi-nutricion:${sheetId}:${key}`,perform);
      else await perform();
    } catch (error) {
      if(active===session)showToast(error.message || "No se pudo guardar.");
    } finally {
      mutating=false;
      button.disabled=false;
    }
  }
  async function saveWeight() {
    const weight=Number($("weightInput").value),date=$("weightDate").value,note=$("weightNote").value.trim();
    const serial=dateSerial(date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)||serialToISO(serial)!==date||date>todayISO()||date<"1900-01-01"||weight<30||weight>1500||!Number.isFinite(weight)||note.length>500) {
      showToast("Indica una fecha válida hasta hoy, un peso de 30–1500 lb y una nota de hasta 500 caracteres.");
      return;
    }
    await withWrite("pesajes",$("saveWeight"),async()=>{
      const meta=await apiFetch(`${sheetUrl()}?fields=sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))`);
      const props=meta.sheets?.map((sheet)=>sheet.properties).find((item)=>item.title==="Registro de peso");
      if(!props)throw new Error("No se encontró la pestaña de peso.");
      const lastRow=Math.min(1000,props.gridProperties.rowCount);
      const rows=rowsOf(await readValues(`'Registro de peso'!A10:F${lastRow}`));
      if(rows.some((row)=>serialToISO(row[0])===date)){
        showToast("Ya existe un pesaje para esa fecha. Revisa el historial.");
        return;
      }
      // Reject occupied template rows and data beyond the dashboard boundary instead of inserting rows.
      const end=props.gridProperties.rowCount;
      const occupied=rowsOf(await readValues(`'Registro de peso'!A10:Z${end}`,"FORMULA"));
      if(occupied.length!==rows.length||occupied.length+10>lastRow||
          occupied.some((row)=>row.slice(6).some((value)=>value!==""&&value!=null))){
        throw new Error("La estructura del registro de peso cambió. Se canceló el guardado.");
      }
      const amount={userEnteredValue:{numberValue:weight}};
      const formula=(formulaValue)=>({userEnteredValue:{formulaValue}});
      const row=[
        {userEnteredValue:{numberValue:serial},userEnteredFormat:{numberFormat:{type:"DATE",pattern:"dd mmm yyyy"}}},
        amount,
        formula("=INDEX(B:B,ROW())/2.2046226218"),
        formula("=INDEX(B:B,ROW())-$B$10"),
        formula('=AVERAGEIFS($B$10:$B$'+lastRow+',$A$10:$A$'+lastRow+',">="&INDEX(A:A,ROW())-6,$A$10:$A$'+lastRow+',"<="&INDEX(A:A,ROW()))'),
        {userEnteredValue:{stringValue:note}}
      ];
      await apiFetch(`${sheetUrl()}:batchUpdate`,{method:"POST",body:JSON.stringify({
        requests:[{appendCells:{sheetId:props.sheetId,rows:[{values:row}],fields:"userEnteredValue,userEnteredFormat.numberFormat"}}]
      })});
      $("weightInput").value="";
      $("weightNote").value="";
      await loadData();
      showToast("Pesaje guardado.");
    });
  }
  async function savePosition() {
    const position=currentData?.positions?.[Number($("exerciseSelect").value)];
    const safety=$("safetyL").value.trim(),barValue=$("safetyBar").value.trim();
    if(!position||!safety&&!barValue||safety.length>160||barValue.length>160){showToast("Revisa el ejercicio y la posición.");return}
    await withWrite("seguros",$("savePosition"),async()=>{
      const rows=rowsOf(await readValues("'Posiciones de seguros'!A4:C100","FORMULA"));
      const matches=rows.flatMap((row,i)=>row[0]===position.exercise?[i]:[]);
      if(matches.length!==1)throw new Error("El ejercicio cambió o está duplicado. Actualiza la vista.");
      const index=matches[0],row=rows[index],sheetRow=index+4;
      if(row.slice(1).some((value)=>typeof value==="string"&&value.startsWith("=")))throw new Error("La posición contiene una fórmula.");
      if(String(row[1]??"")!==safety||String(row[2]??"")!==barValue){
        await writeValues(`'Posiciones de seguros'!B${sheetRow}:C${sheetRow}`,[[safety,barValue]]);
      }
      positionDirty=false;
      await loadData();
      showToast("Posición guardada.");
    });
  }
  function showHistory() {
    const date = $("historyDate").value;
    if (!date) { showToast("Selecciona una fecha."); return; }
    const foods = (currentData?.allFoods || []).filter((food) => food.date === date);
    const meals = groupMeals(foods);
    $("historyList").innerHTML = meals.length ? meals.map((meal) => `<div class="history-meal"><b>${escapeHtml(meal.name)}</b> · ${number(meal.calories, 0)} kcal · ${number(meal.protein, 1)} g prote\u00edna<div>${meal.foods.map((food) => `${escapeHtml(food.name)} (${number(food.amount, 0)} ${escapeHtml(food.unit)})`).join(" · ")}</div></div>`).join("") : "No hay comidas registradas para esa fecha.";
  }
  function showPage(name) {
    document.querySelectorAll(".page").forEach((page) => page.classList.toggle("active", page.id === `page-${name}`));
    document.querySelectorAll("[data-page]").forEach((button) => button.classList.toggle("active", button.dataset.page === name));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function setupInstall() {
    const buttons=[$("installApp"),$("installFromLogin")].filter(Boolean);
    const hide=(hidden)=>buttons.forEach((button)=>{button.hidden=hidden;});
    window.addEventListener("beforeinstallprompt",(event)=>{
      event.preventDefault();
      installPrompt=event;
      hide(false);
    });
    buttons.forEach((button)=>button.addEventListener("click",async()=>{
      const prompt=installPrompt;
      if(!prompt)return;
      installPrompt=null;
      hide(true);
      try{await prompt.prompt();await prompt.userChoice;}catch(_){showToast("El navegador no abrió la instalación.");}
    }));
    window.addEventListener("appinstalled",()=>{hide(true);showToast("Mi Nutrición quedó instalada.");});
  }
  function setupServiceWorker() {
    if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
  function setupEvents() {
    $("googleSignIn").addEventListener("click", signIn);
    $("chooseSheet").addEventListener("click", selectSpreadsheet);
    $("signOut").addEventListener("click", signOut);
    $("refresh").addEventListener("click", loadData);
    $("exerciseSelect").addEventListener("change", () => { positionDirty=false; loadPosition(); });
    for(const id of ["safetyL","safetyBar"]) $(id).addEventListener("input",()=>{positionDirty=true});
    $("saveWeight").addEventListener("click", saveWeight);
    $("savePosition").addEventListener("click", savePosition);
    $("loadHistory").addEventListener("click", showHistory);
    document.querySelectorAll("[data-page]").forEach((button) => button.addEventListener("click", () => showPage(button.dataset.page)));
    const today = todayISO();
    $("weightDate").value = today; $("historyDate").value = today;
    setInterval(() => { if (document.visibilityState === "visible" && accessToken) loadData(); }, 60000);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && accessToken) loadData(); });
  }
  function start() {
    setupEvents(); setupInstall(); setupServiceWorker(); showLogin();
    if (!isConfigured()) authMessage("La PWA est\u00e1 preparada. Falta registrar el Client ID OAuth de Google para conectarla de forma privada a tu hoja.");
    else authMessage("Conecta la cuenta personal autorizada para consultar tu progreso.");
  }
  document.addEventListener("DOMContentLoaded", start);
})();
