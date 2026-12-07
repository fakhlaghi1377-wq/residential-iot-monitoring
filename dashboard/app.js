"use strict";

const CONFIG = window.SMART_BUILDING_CONFIG;
const unit = new URLSearchParams(location.search).get("unit") === "1" ? "1" : "2";
const unitTable = `unit_${unit}_data`;
const requiredConfig = [
    "SUPABASE_URL",
    "SUPABASE_PUBLISHABLE_KEY",
    "ENVIRONMENT_TABLE",
    "OUTDOOR_WEATHER_TABLE",
    "ENERGY_TABLE",
    "WINDOW_TABLE",
    "WINDOW_IMAGE_BUCKET",
    "SURVEY_EVENTS_TABLE",
    "OCCUPANTS_TABLE",
];
for (const key of requiredConfig) {
    if (!CONFIG || !CONFIG[key]) {
        throw new Error(`Missing ${key} in supabase-config.js`);
    }
}

const client = window.supabase.createClient(
    CONFIG.SUPABASE_URL,
    CONFIG.SUPABASE_PUBLISHABLE_KEY,
    {
        auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true
        }
    }
);

const ENVIRONMENT_COLUMNS = [
    "device_id",
    "record_id",
    "recorded_at",
    "co2_ppm", "eco2_ppm", "tvoc_ppb",
    "scd40_temperature_c",
    "scd40_humidity_rh",
    "sht31_temperature_c",
    "sht31_humidity_rh",
    "illuminance_lux",
    "motion_detected"
].join(",");

const OUTDOOR_WEATHER_COLUMNS = [
    "recorded_at", "source_recorded_at",
    "temperature_c",
    "humidity_percent",
    "wind_speed_mps",
    "wind_direction_deg",
    "weather_description",
    "aqi",
    "pm25_ug_m3",
    "pm10_ug_m3",
    "co_ug_m3",
    "no2_ug_m3",
    "o3_ug_m3"
].join(",");

const ENERGY_COLUMNS = [
    "record_id",
    "recorded_at",
    "current_a",
    "apparent_power_va",
    "real_power_w",
    "interval_energy_wh",
    "total_energy_kwh",
    "cooling_on",
    "heating_on"
].join(",");



let session = null;
let refreshTimer = null;
let refreshInProgress = false;
let realtimeChannels = [];
let charts = {};

const historyCache = {
    hours: null,
    environment: [],
    outdoor: [],
    energy: [],
    window: []
};

const byId = (id) => document.getElementById(id);

const DASHBOARD_PAGES = new Set(["environment", "outdoor", "energy", "window", "surveys"]);

function showDashboardPage(requestedPage, updateHash = true) {
    const page = DASHBOARD_PAGES.has(requestedPage) ? requestedPage : "environment";

    document.querySelectorAll("[data-dashboard-page]").forEach((section) => {
        section.classList.toggle("page-hidden", section.dataset.dashboardPage !== page);
    });

    document.querySelectorAll("[data-page-target]").forEach((button) => {
        const selected = button.dataset.pageTarget === page;
        button.classList.toggle("active", selected);
        button.setAttribute("aria-current", selected ? "page" : "false");
    });

    if (updateHash && window.location.hash !== `#${page}`) {
        history.replaceState(null, "", `#${page}`);
    }

    requestAnimationFrame(() => {
        Object.values(charts).forEach((chart) => chart?.resize());
    });
}

function initializeDashboardNavigation() {
    document.querySelectorAll("[data-page-target]").forEach((button) => {
        button.addEventListener("click", () => {
            showDashboardPage(button.dataset.pageTarget);
            window.scrollTo({ top: 0, behavior: "smooth" });
        });
    });

    const hashPage = window.location.hash.replace(/^#/, "");
    showDashboardPage(hashPage, !DASHBOARD_PAGES.has(hashPage));

    window.addEventListener("hashchange", () => {
        showDashboardPage(window.location.hash.replace(/^#/, ""), false);
    });
}

initializeDashboardNavigation();

function setText(id, value) {
    const element = byId(id);
    if (element) element.textContent = value;
}

function setHidden(id, hidden) {
    const element = byId(id);
    if (element) element.classList.toggle("hidden", hidden);
}

function formatNumber(value, digits = 1) {
    if (value == null) return "--";
    const number = Number(value);
    return Number.isFinite(number) ? number.toFixed(digits) : "--";
}

function formatDateTime(value) {
    if (!value) return "No timestamp available";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString("en-CA", {
        timeZone: CONFIG.DISPLAY_TIME_ZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false
    });
}

function formatChartTime(value, historyHours) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const options = {
        timeZone: CONFIG.DISPLAY_TIME_ZONE,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
    };
    if (historyHours > 24) {
        options.month = "2-digit";
        options.day = "2-digit";
    }
    return date.toLocaleString("en-CA", options);
}

function updateConnectionStatus(online, message) {
    const dot = byId("connection-dot");
    if (dot) dot.className = `status-dot ${online ? "online" : "offline"}`;
    setText("connection-text", message || (online ? "Cloud connected" : "Cloud disconnected"));
}

function updateCo2Status(value) {
    const element = byId("co2-status");
    const co2 = Number(value);
    if (!element || !Number.isFinite(co2)) {
        if (element) {
            element.textContent = "No data";
            element.className = "status-label neutral-text";
        }
        return;
    }
    if (co2 < 800) {
        element.textContent = "Good indoor air quality";
        element.className = "status-label success-text";
    } else if (co2 < 1000) {
        element.textContent = "Moderate CO₂ concentration";
        element.className = "status-label warning-text";
    } else {
        element.textContent = "Elevated CO₂ concentration";
        element.className = "status-label danger-text";
    }
}

function updateLatest(reading) {
    if (!reading) {
        updateConnectionStatus(true, "Cloud connected · no data");
        setText("environment-time", "No environmental data available");
        return;
    }

    setText("co2-value", formatNumber(unit === "2" ? reading.eco2_ppm : reading.co2_ppm, 0));
    setText("sht31-temperature", formatNumber(reading.sht31_temperature_c));
    setText("sht31-humidity", formatNumber(reading.sht31_humidity_rh));
    setText("scd40-temperature", formatNumber(reading.scd40_temperature_c));
    setText("scd40-humidity", formatNumber(reading.scd40_humidity_rh));
    setText("illuminance-value", formatNumber(reading.illuminance_lux));
    setText("environment-device", reading.device_id || "--");
    setText("environment-time", `Latest measurement: ${formatDateTime(reading.recorded_at)}`);
    if(unit === "1") updateCo2Status(reading.co2_ppm); else setText("co2-status", "Estimated CO₂ · not direct measurement");
    setText("tvoc-value", formatNumber(reading.tvoc_ppb, 0));

    const badge = byId("motion-badge");
    if (badge) {
        badge.textContent = reading.motion_detected ? "Detected" : "Not detected";
        badge.className = `large-badge ${reading.motion_detected ? "success" : "neutral"}`;
    }
}

function resetHistoryCache(hours = null) {
    historyCache.hours = hours == null ? null : Number(hours);
    historyCache.environment = [];
    historyCache.outdoor = [];
    historyCache.energy = [];
    historyCache.window = [];
}

function pruneHistoryRows(rows, hours) {
    const cutoff = Date.now() - Number(hours) * 60 * 60 * 1000;
    return (rows || []).filter((row) => {
        const time = new Date(row?.recorded_at).getTime();
        return Number.isFinite(time) && time >= cutoff;
    });
}

function mergeHistoryRows(existing, incoming, keyBuilder) {
    const map = new Map();
    for (const row of [...(existing || []), ...(incoming || [])]) {
        if (!row?.recorded_at) continue;
        map.set(keyBuilder(row), row);
    }
    return [...map.values()].sort(
        (a, b) => new Date(a.recorded_at) - new Date(b.recorded_at)
    );
}

function newestRecordedAt(rows) {
    for (let index = (rows || []).length - 1; index >= 0; index -= 1) {
        if (rows[index]?.recorded_at) return rows[index].recorded_at;
    }
    return null;
}

async function fetchPagedRows(buildQuery, pageSize, maxRows) {
    const rows = [];
    for (let from = 0; from < maxRows; from += pageSize) {
        const { data, error } = await buildQuery(from, from + pageSize - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < pageSize) break;
    }
    return rows;
}

async function fetchLatestReading() {
    const query = client
        .from(unitTable)
        .select(ENVIRONMENT_COLUMNS).eq("record_type", "SAMPLE")
        .order("recorded_at", { ascending: false })
        .limit(1);

    if (CONFIG.ENVIRONMENT_DEVICE_ID) {
        query.eq("device_id", CONFIG.ENVIRONMENT_DEVICE_ID);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data?.[0] || null;
}

async function fetchHistory(hours) {
    const numericHours = Number(hours);
    const since = new Date(Date.now() - numericHours * 60 * 60 * 1000).toISOString();
    const pageSize = Math.min(Math.max(Number(CONFIG.PAGE_SIZE) || 1000, 1), 1000);
    const maxRows = Math.max(Number(CONFIG.MAX_HISTORY_ROWS) || 10000, pageSize);

    if (historyCache.hours !== numericHours) resetHistoryCache(numericHours);

    const queryStart = newestRecordedAt(historyCache.environment) || since;
    const incoming = await fetchPagedRows((from, to) => {
        let query = client
            .from(unitTable)
            .select(ENVIRONMENT_COLUMNS).eq("record_type", "SAMPLE")
            .gte("recorded_at", queryStart)
            .order("recorded_at", { ascending: true })
            .range(from, to);
        if (CONFIG.ENVIRONMENT_DEVICE_ID) {
            query = query.eq("device_id", CONFIG.ENVIRONMENT_DEVICE_ID);
        }
        return query;
    }, pageSize, maxRows);

    historyCache.environment = pruneHistoryRows(
        mergeHistoryRows(
            historyCache.environment,
            incoming,
            (row) => String(row.record_id || `${row.device_id || ""}:${row.recorded_at}`)
        ),
        numericHours
    );
    return historyCache.environment;
}

async function fetchLatestOutdoorWeather() {
    const { data, error } = await client
        .from(CONFIG.OUTDOOR_WEATHER_TABLE)
        .select(OUTDOOR_WEATHER_COLUMNS)
        .order("recorded_at", { ascending: false })
        .limit(1);
    if (error) throw error;
    return data?.[0] || null;
}

async function fetchOutdoorWeatherHistory(hours) {
    const numericHours = Number(hours);
    const since = new Date(Date.now() - numericHours * 60 * 60 * 1000).toISOString();
    const pageSize = Math.min(Math.max(Number(CONFIG.PAGE_SIZE) || 1000, 1), 1000);
    const maxRows = Math.max(Number(CONFIG.MAX_HISTORY_ROWS) || 10000, pageSize);

    if (historyCache.hours !== numericHours) resetHistoryCache(numericHours);

    const queryStart = newestRecordedAt(historyCache.outdoor) || since;
    const incoming = await fetchPagedRows(
        (from, to) => client
            .from(CONFIG.OUTDOOR_WEATHER_TABLE)
            .select(OUTDOOR_WEATHER_COLUMNS)
            .gte("recorded_at", queryStart)
            .order("recorded_at", { ascending: true })
            .range(from, to),
        pageSize,
        maxRows
    );

    historyCache.outdoor = pruneHistoryRows(
        mergeHistoryRows(historyCache.outdoor, incoming, (row) => String(row.recorded_at)),
        numericHours
    );
    return historyCache.outdoor;
}

function windDirectionToCardinal(value) {
    const degrees = Number(value);
    if (!Number.isFinite(degrees)) return "Direction unavailable";
    const directions = [
        "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
        "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"
    ];
    return directions[Math.round(((degrees % 360) + 360) % 360 / 22.5) % 16];
}

function updateOutdoorAqiStatus(value) {
    const element = byId("outdoor-aqi-status");
    if (!element) return;
    const labels = {
        1: ["Good", "success-text"],
        2: ["Fair", "success-text"],
        3: ["Moderate", "warning-text"],
        4: ["Poor", "danger-text"],
        5: ["Very poor", "danger-text"]
    };
    const match = labels[Number(value)];
    element.textContent = match?.[0] || "No data";
    element.className = `status-label ${match?.[1] || "neutral-text"}`;
}

function updateLatestOutdoorWeather(weather) {
    if (!weather) {
        setText("outdoor-time", "No outdoor data available");
        [
            "outdoor-temperature", "outdoor-humidity", "outdoor-wind-speed",
            "outdoor-wind-direction", "outdoor-aqi", "outdoor-pm25",
            "outdoor-pm10"
        ].forEach((id) => setText(id, "--"));
        setText("outdoor-wind-cardinal", "Direction unavailable");
        setText("outdoor-description", "--");
        updateOutdoorAqiStatus(null);
        return;
    }
    setText("outdoor-temperature", formatNumber(weather.temperature_c, 1));
    setText("outdoor-humidity", formatNumber(weather.humidity_percent, 0));
    setText("outdoor-wind-speed", formatNumber(weather.wind_speed_mps, 1));
    setText("outdoor-wind-direction", formatNumber(weather.wind_direction_deg, 0));
    setText("outdoor-wind-cardinal", windDirectionToCardinal(weather.wind_direction_deg));
    setText("outdoor-aqi", formatNumber(weather.aqi, 0));
    setText("outdoor-pm25", formatNumber(weather.pm25_ug_m3, 1));
    setText("outdoor-pm10", formatNumber(weather.pm10_ug_m3, 1));
    setText("outdoor-description", weather.weather_description || "--");
    for (const [id, field] of [["outdoor-co","co_ug_m3"],["outdoor-no2","no2_ug_m3"],["outdoor-o3","o3_ug_m3"]]) setText(id, formatNumber(weather[field],2));
    setText("outdoor-time", `Latest outdoor measurement: ${formatDateTime(weather.recorded_at)}`);
    updateOutdoorAqiStatus(weather.aqi);
}

async function fetchLatestEnergy() {
    let query = client
        .from(unitTable)
        .select(ENERGY_COLUMNS).eq("record_type", "SAMPLE")
        .order("recorded_at", { ascending: false })
        .limit(1);

    if (CONFIG.ENERGY_DEVICE_ID) {
        query = query.eq("device_id", CONFIG.ENERGY_DEVICE_ID);
    }
    const { data, error } = await query;
    if (error) throw error;
    return data?.[0] || null;
}

async function fetchEnergyHistory(hours) {
    const numericHours = Number(hours);
    const since = new Date(Date.now() - numericHours * 60 * 60 * 1000).toISOString();
    const pageSize = Math.min(Math.max(Number(CONFIG.PAGE_SIZE) || 1000, 1), 1000);
    const maxRows = Math.max(Number(CONFIG.MAX_HISTORY_ROWS) || 10000, pageSize);

    if (historyCache.hours !== numericHours) resetHistoryCache(numericHours);

    const queryStart = newestRecordedAt(historyCache.energy) || since;
    const incoming = await fetchPagedRows((from, to) => {
        let query = client
            .from(unitTable)
            .select(ENERGY_COLUMNS).eq("record_type", "SAMPLE")
            .gte("recorded_at", queryStart)
            .order("recorded_at", { ascending: true })
            .range(from, to);
        if (CONFIG.ENERGY_DEVICE_ID) {
            query = query.eq("device_id", CONFIG.ENERGY_DEVICE_ID);
        }
        return query;
    }, pageSize, maxRows);

    historyCache.energy = pruneHistoryRows(
        mergeHistoryRows(
            historyCache.energy,
            incoming,
            (row) => String(row.record_id || row.recorded_at)
        ),
        numericHours
    );
    return historyCache.energy;
}

function updateLatestEnergy(reading) {
    if (!reading) {
        setText("energy-time", "No energy data available");
        return;
    }
    setText("energy-current", formatNumber(reading.current_a, 2));
    setText("energy-real-power", formatNumber(reading.real_power_w, 1));
    setText("energy-apparent-power", formatNumber(reading.apparent_power_va, 1));
    setText("energy-interval", formatNumber(reading.interval_energy_wh, 3));
    setText("energy-total", formatNumber(reading.total_energy_kwh, 3));
    setText("energy-time", `Latest measurement: ${formatDateTime(reading.recorded_at)}`);
}

function updateCoolingCards(rows) {
    const recent = [...(rows || [])]
        .filter((row) => row?.recorded_at)
        .sort((a, b) => new Date(b.recorded_at) - new Date(a.recorded_at))
        .slice(0, 1);
    const badge = byId("cooling-badge");
    if (!badge) return;

    const latest = recent[0];
    if (!latest) {
        badge.textContent = "NO DATA";
        badge.className = "large-badge neutral";
        setText("cooling-details", "No cooling data available");
        return;
    }

    const latestTimeMs = new Date(latest.recorded_at).getTime();
    const latestAgeMs = Date.now() - latestTimeMs;
    const isStale = !Number.isFinite(latestAgeMs) || latestAgeMs > 2 * 60 * 1000;

    if (isStale) {
        badge.textContent = "STALE DATA";
        badge.className = "large-badge neutral";
    } else if (latest.cooling_on === true) {
        badge.textContent = "ON";
        badge.className = "large-badge success";
    } else if (latest.cooling_on === false) {
        badge.textContent = "OFF";
        badge.className = "large-badge cooling-off";
    } else {
        badge.textContent = "NO SERVER STATUS";
        badge.className = "large-badge neutral";
    }
    setText(
        "cooling-details",
        `Recorded cooling status · ${formatDateTime(latest.recorded_at)}`
    );
}


function updateHeatingCard(reading) {
    const badge = byId("heating-badge");
    if (!badge) return;

    if (!reading?.recorded_at) {
        badge.textContent = "NO DATA";
        badge.className = "large-badge neutral";
        setText("heating-details", "No heating measurements available");
        return;
    }

    const ageMs = Date.now() - new Date(reading.recorded_at).getTime();
    const stale = !Number.isFinite(ageMs) || ageMs > 2 * 60 * 1000;
    if (stale) {
        badge.textContent = "STALE DATA";
        badge.className = "large-badge neutral";
    } else if (reading.heating_on === true) {
        badge.textContent = "ON";
        badge.className = "large-badge success";
    } else if (reading.heating_on === false) {
        badge.textContent = "OFF";
        badge.className = "large-badge cooling-off";
    } else {
        badge.textContent = "NO SERVER STATUS";
        badge.className = "large-badge neutral";
    }

    setText("heating-details", `Heating button state · Latest sample: ${formatDateTime(reading.recorded_at)}`);
}


async function fetchWindowSummary() {
 const results = await Promise.all([1,2].map(n=>client.from(unitTable).select("recorded_at,window_id,window_event,window_duration_ms").eq("record_type","WINDOW_EVENT").eq("window_id",n).order("recorded_at",{ascending:false}).order("id",{ascending:false}).limit(1)));
 for(const r of results) if(r.error) throw r.error;
 return results.map(r=>r.data?.[0]||null);
}
async function fetchWindowHistory(hours) {
 const since=new Date(Date.now()-hours*3600000).toISOString();
 return fetchPagedRows((a,b)=>client.from(unitTable).select("id,recorded_at,window_id,window_event").eq("record_type","WINDOW_EVENT").gte("recorded_at",since).order("recorded_at").order("id").range(a,b),1000,10000);
}
async function updateWindowSummary(rows) {
 rows.forEach((r,i)=>{const n=i+1;setText(`window-${n}-state`,r?.window_event||"Unknown");setText(`window-${n}-time`,r?formatDateTime(r.recorded_at):"No event");setText(`window-${n}-duration`,r?.window_duration_ms==null?"--":formatNumber(r.window_duration_ms/60000,1));});
 setText("window-time","Latest recorded events (startup reports may not be transitions)");
}
function clearVisionSummary() {
    setText("vision-current-state", "");
    setText("vision-current-meta", "");
    const list = byId("vision-history-list");
    if (list) list.replaceChildren();
}

function updateVisionSummary(rows) {
    clearVisionSummary();
    const current = rows[0];
    if (!current) return;
    const state = String(current.vision_window_state || "").toUpperCase();
    const badge = byId("vision-current-state");
    if (badge) {
        badge.textContent = state;
        badge.className = `large-badge ${state === "OPEN" ? "success" : "neutral"}`;
    }
    const confidence = Number(current.vision_confidence);
    setText(
        "vision-current-meta",
        `${Number.isFinite(confidence) ? `${(confidence * (confidence <= 1 ? 100 : 1)).toFixed(1)}% · ` : ""}${formatDateTime(current.recorded_at)}`
    );
    const list = byId("vision-history-list");
    (rows.slice(1, 4)).forEach((row) => {
        const item = document.createElement("li");
        const stateText = document.createElement("span");
        stateText.textContent = String(row.vision_window_state || "").toUpperCase();
        item.append(stateText, ` · ${formatDateTime(row.recorded_at)}`);
        list?.append(item);
    });
}

function average(items, field) {
    const values = items.filter(item => item[field] != null).map((item) => Number(item[field])).filter(Number.isFinite);
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function lastFinite(items, field) {
    for (let index = items.length - 1; index >= 0; index -= 1) {
        if (items[index][field] == null) continue;
        const value = Number(items[index][field]);
        if (Number.isFinite(value)) return value;
    }
    return null;
}

function aggregateHistory(rows, historyHours) {
    const targetPoints = 288;
    const bucketMs = Math.max(
        60 * 1000,
        Math.ceil((historyHours * 60 * 60 * 1000) / targetPoints / 60000) * 60000
    );
    const buckets = new Map();

    for (const row of rows) {
        const timestamp = new Date(row.recorded_at).getTime();
        if (!Number.isFinite(timestamp)) continue;
        const key = Math.floor(timestamp / bucketMs) * bucketMs;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(row);
    }

    return [...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([time, items]) => ({
        recorded_at: new Date(time).toISOString(),
        co2_ppm: average(items, unit === "2" ? "eco2_ppm" : "co2_ppm"),
        tvoc_ppb: average(items, "tvoc_ppb"),
        sht31_temperature_c: average(items, "sht31_temperature_c"),
        scd40_temperature_c: average(items, "scd40_temperature_c"),
        sht31_humidity_rh: average(items, "sht31_humidity_rh"),
        scd40_humidity_rh: average(items, "scd40_humidity_rh"),
        illuminance_lux: average(items, "illuminance_lux"),
        motion_detected: items.some((item) => item.motion_detected === true)
    }));
}

function aggregateEnergyHistory(rows, historyHours) {
    const targetPoints = 288;
    const bucketMs = Math.max(
        60 * 1000,
        Math.ceil((historyHours * 60 * 60 * 1000) / targetPoints / 60000) * 60000
    );
    const buckets = new Map();

    for (const row of rows) {
        const timestamp = new Date(row.recorded_at).getTime();
        if (!Number.isFinite(timestamp)) continue;
        const key = Math.floor(timestamp / bucketMs) * bucketMs;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(row);
    }

    return [...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([time, items]) => ({
        recorded_at: new Date(time).toISOString(),
        real_power_w: average(items, "real_power_w"),
        total_energy_kwh: lastFinite(items, "total_energy_kwh")
    }));
}

function aggregateOutdoorHistory(rows, historyHours) {
    const targetPoints = 288;
    const bucketMs = Math.max(
        60 * 1000,
        Math.ceil((historyHours * 60 * 60 * 1000) / targetPoints / 60000) * 60000
    );
    const buckets = new Map();

    for (const row of rows) {
        const timestamp = new Date(row.recorded_at).getTime();
        if (!Number.isFinite(timestamp)) continue;
        const key = Math.floor(timestamp / bucketMs) * bucketMs;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(row);
    }

    return [...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([time, items]) => ({
        recorded_at: new Date(time).toISOString(),
        temperature_c: average(items, "temperature_c"),
        humidity_percent: average(items, "humidity_percent"),
        wind_speed_mps: average(items, "wind_speed_mps"),
        wind_direction_deg: average(items, "wind_direction_deg"),
        aqi: average(items, "aqi"),
        pm25_ug_m3: average(items, "pm25_ug_m3"),
        pm10_ug_m3: average(items, "pm10_ug_m3"),
        co_ug_m3: average(items,"co_ug_m3"), no2_ug_m3: average(items,"no2_ug_m3"), o3_ug_m3: average(items,"o3_ug_m3")
    }));
}

function destroyChart(name) {
    if (charts[name]) {
        charts[name].destroy();
        delete charts[name];
    }
}

function lineChart(name, canvasId, labels, datasets, yTitle, stepped = false) {
    destroyChart(name);
    const canvas = byId(canvasId);
    if (!canvas) return;
    charts[name] = new Chart(canvas, {
        type: "line",
        data: { labels, datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: { mode: "index", intersect: false },
            elements: {
                point: { radius: 0, hoverRadius: 4 },
                line: { borderWidth: 2, tension: stepped ? 0 : 0.2, stepped }
            },
            plugins: { legend: { position: "bottom" } },
            scales: {
                x: { ticks: { maxTicksLimit: 10, maxRotation: 0 } },
                y: {
                    beginAtZero: false,
                    title: { display: true, text: yTitle }
                }
            }
        }
    });
}

function updateCharts(rawRows, historyHours) {
    const rows = aggregateHistory(rawRows, historyHours);
    const labels = rows.map((row) => formatChartTime(row.recorded_at, historyHours));
    const dataset = (label, field, color) => ({
        label,
        data: rows.map((row) => row[field]),
        borderColor: color,
        backgroundColor: `${color}22`,
        spanGaps: true
    });

    lineChart("co2", "co2-chart", labels, [dataset(unit === "2" ? "Estimated CO₂" : "CO₂", "co2_ppm", "#7c3aed")], "ppm");
    if(unit === "2") lineChart("tvoc", "tvoc-chart", labels, [dataset("TVOC", "tvoc_ppb", "#0891b2")], "ppb");
    lineChart("temperature", "temperature-chart", labels, [
        dataset("SHT31", "sht31_temperature_c", "#dc2626"),
        dataset("SCD40", "scd40_temperature_c", "#f97316")
    ], "°C");
    lineChart("humidity", "humidity-chart", labels, [
        dataset("SHT31", "sht31_humidity_rh", "#2563eb"),
        dataset("SCD40", "scd40_humidity_rh", "#0891b2")
    ], "%RH");
    lineChart("illuminance", "illuminance-chart", labels, [
        dataset("Illuminance", "illuminance_lux", "#ca8a04")
    ], "lux");
    lineChart("motion", "motion-chart", labels, [{
        label: "Motion",
        data: rows.map((row) => row.motion_detected ? 1 : 0),
        borderColor: "#16a34a",
        backgroundColor: "#16a34a22"
    }], "0 = No · 1 = Yes", true);

    const capped = rawRows.length >= Number(CONFIG.MAX_HISTORY_ROWS);
    setText(
        "history-summary",
        `${rawRows.length.toLocaleString()} measurements · ${rows.length.toLocaleString()} chart intervals${capped ? " · maximum row limit reached" : ""}`
    );
}

function updateEnergyCharts(rawRows, historyHours) {
    const rows = aggregateEnergyHistory(rawRows, historyHours);
    const labels = rows.map((row) => formatChartTime(row.recorded_at, historyHours));
    const dataset = (label, field, color) => ({
        label,
        data: rows.map((row) => row[field]),
        borderColor: color,
        backgroundColor: `${color}22`,
        spanGaps: true
    });

    lineChart("power", "power-chart", labels, [
        dataset("Real Power", "real_power_w", "#f97316")
    ], "W");
    lineChart("energyTotal", "energy-total-chart", labels, [
        dataset("Total Energy", "total_energy_kwh", "#16a34a")
    ], "kWh");

    const capped = rawRows.length >= Number(CONFIG.MAX_HISTORY_ROWS);
    setText(
        "energy-history-summary",
        `${rawRows.length.toLocaleString()} measurements · ${rows.length.toLocaleString()} chart intervals${capped ? " · maximum row limit reached" : ""}`
    );
}

function eventMeansOn(event) {
    const action = String(event?.action || "").toUpperCase();
    const delta = Number(event?.current_delta_a);
    if (action === "INCREASE") return true;
    if (action === "DECREASE") return false;
    if (Number.isFinite(delta)) return delta > 0;
    return null;
}

function applianceStateChart(name, canvasId, points, historyHours, color, label) {
    destroyChart(name);
    const canvas = byId(canvasId);
    if (!canvas) return;

    const now = Date.now();
    const start = now - historyHours * 60 * 60 * 1000;
    const validPoints = points.filter((point) =>
        Number.isFinite(point.x) && (point.y === 0 || point.y === 1)
    );
    if (validPoints.length) {
        const latest = validPoints[validPoints.length - 1];
        validPoints.push({ x: now, y: latest.y });
    }

    charts[name] = new Chart(canvas, {
        type: "line",
        data: { datasets: [{
            label,
            data: validPoints,
            borderColor: color,
            backgroundColor: `${color}22`,
            borderWidth: 2,
            pointRadius: 2,
            stepped: true,
            spanGaps: false
        }] },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            parsing: false,
            interaction: { mode: "nearest", intersect: false },
            plugins: {
                legend: { position: "bottom" },
                tooltip: { callbacks: {
                    title: (items) => items.length ? formatDateTime(items[0].parsed.x) : "",
                    label: (item) => item.parsed.y === 1 ? "On" : "Off"
                }}
            },
            scales: {
                x: {
                    type: "linear",
                    min: start,
                    max: now,
                    ticks: {
                        maxTicksLimit: 10,
                        maxRotation: 0,
                        callback: (value) => formatChartTime(value, historyHours)
                    }
                },
                y: {
                    min: 0,
                    max: 1,
                    ticks: {
                        stepSize: 1,
                        callback: (value) => value === 1 ? "On" : "Off"
                    }
                }
            }
        }
    });
}

function updateCoolingHistoryChart(rows, historyHours) {
    updateStoredStateHistoryChart(
        rows,
        historyHours,
        "cooling_on",
        "coolingState",
        "cooling-state-chart",
        "#0ea5e9",
        "Cooling"
    );
}


function updateHeatingHistoryChart(rows, historyHours) {
    updateStoredStateHistoryChart(
        rows,
        historyHours,
        "heating_on",
        "heatingState",
        "heating-state-chart",
        "#ea580c",
        "Heating"
    );
}

function updateStoredStateHistoryChart(rows, historyHours, field, chartName, canvasId, color, label) {
    const points = [...(rows || [])]
        .filter((row) => Number.isFinite(new Date(row?.recorded_at).getTime()))
        .sort((a, b) => new Date(a.recorded_at) - new Date(b.recorded_at))
        .filter((row) => row[field] === true || row[field] === false)
        .map((row) => ({
            x: new Date(row.recorded_at).getTime(),
            y: row[field] ? 1 : 0
        }));

    applianceStateChart(chartName, canvasId, points, historyHours, color, label);
}


function updateWindowChart(rows,hours) {
 for(const n of [1,2]) {const r=rows.filter(x=>x.window_id===n);lineChart(`window${n}`,`window-${n}-chart`,r.map(x=>formatChartTime(x.recorded_at,hours)),[{label:`Window ${n}`,data:r.map(x=>x.window_event==="OPEN"?1:x.window_event==="CLOSED"?0:null),borderColor:"#0891b2",stepped:true}],"0 = Closed · 1 = Open",true);}
 setText("window-history-summary",`${rows.length} recorded events`);
}
function updateOutdoorCharts(rawRows, historyHours) {
    const rows = aggregateOutdoorHistory(rawRows, historyHours);
    const labels = rows.map((row) => formatChartTime(row.recorded_at, historyHours));
    const dataset = (label, field, color) => ({
        label,
        data: rows.map((row) => row[field]),
        borderColor: color,
        backgroundColor: `${color}22`,
        spanGaps: true
    });

    lineChart("outdoorTemperature", "outdoor-temperature-chart", labels, [
        dataset("Outdoor Temperature", "temperature_c", "#dc2626")
    ], "°C");
    lineChart("outdoorHumidity", "outdoor-humidity-chart", labels, [
        dataset("Outdoor Humidity", "humidity_percent", "#2563eb")
    ], "%RH");
    lineChart("outdoorWindSpeed", "outdoor-wind-speed-chart", labels, [
        dataset("Wind Speed", "wind_speed_mps", "#0891b2")
    ], "m/s");
    lineChart("outdoorWindDirection", "outdoor-wind-direction-chart", labels, [
        dataset("Wind Direction", "wind_direction_deg", "#7c3aed")
    ], "Degrees");
    lineChart("outdoorAqi", "outdoor-aqi-chart", labels, [
        dataset("AQI", "aqi", "#f97316")
    ], "AQI (1–5)");
    lineChart("outdoorPm", "outdoor-pm-chart", labels, [
        dataset("PM2.5", "pm25_ug_m3", "#db2777"),
        dataset("PM10", "pm10_ug_m3", "#9333ea")
    ], "µg/m³");

    lineChart("outdoorGas", "outdoor-gas-chart", labels, [dataset("CO","co_ug_m3","#64748b"),dataset("NO₂","no2_ug_m3","#2563eb"),dataset("O₃","o3_ug_m3","#16a34a")], "µg/m³");
    const capped = rawRows.length >= Number(CONFIG.MAX_HISTORY_ROWS);
    setText(
        "outdoor-history-summary",
        `${rawRows.length.toLocaleString()} measurements · ${rows.length.toLocaleString()} chart intervals${capped ? " · maximum row limit reached" : ""}`
    );
}

async function refreshDashboard() {
    if (!session || refreshInProgress) return;
    if (document.visibilityState === "hidden") return;
    refreshInProgress = true;
    const refreshUser = session.user.id;

    try {
        updateConnectionStatus(true, "Updating…");
        const hours = Number(byId("history-hours")?.value || 24);

        const results = await Promise.allSettled([
            fetchLatestReading(),
            fetchHistory(hours),
            fetchLatestOutdoorWeather(),
            fetchOutdoorWeatherHistory(hours),
            fetchLatestEnergy(),
            fetchEnergyHistory(hours),
            fetchWindowSummary(),
            fetchWindowHistory(hours),
            fetchResearchSurveys()
        ]);

        if (session?.user?.id !== refreshUser) { resetHistoryCache(); return; }
        const [
            latestResult,
            historyResult,
            latestOutdoorResult,
            outdoorHistoryResult,
            latestEnergyResult,
            energyHistoryResult,
            windowSummaryResult,
            windowHistoryResult,
            surveyResult
        ] = results;

        if (surveyResult.status === "fulfilled") renderResearchSurveys(surveyResult.value);
        else { surveyData = null; byId("survey-results").replaceChildren(); setText("survey-status", "Survey data unavailable: " + surveyResult.reason.message); }

        if (latestResult.status === "fulfilled") updateLatest(latestResult.value);
        else console.error("Latest environment refresh failed:", latestResult.reason);

        if (historyResult.status === "fulfilled") updateCharts(historyResult.value, hours);
        else console.error("Environment history refresh failed:", historyResult.reason);

        if (latestOutdoorResult.status === "fulfilled") updateLatestOutdoorWeather(latestOutdoorResult.value);
        else setText("outdoor-time", "Outdoor data unavailable: " + latestOutdoorResult.reason.message);

        if (outdoorHistoryResult.status === "fulfilled") updateOutdoorCharts(outdoorHistoryResult.value, hours);
        else console.error("Outdoor history refresh failed:", outdoorHistoryResult.reason);

        if (latestEnergyResult.status === "fulfilled") {
            updateLatestEnergy(latestEnergyResult.value);
            updateHeatingCard(latestEnergyResult.value);
        }
        else console.error("Latest energy refresh failed:", latestEnergyResult.reason);

        if (energyHistoryResult.status === "fulfilled") {
            updateEnergyCharts(energyHistoryResult.value, hours);
            updateCoolingCards(energyHistoryResult.value);
            updateCoolingHistoryChart(energyHistoryResult.value, hours);
            updateHeatingHistoryChart(energyHistoryResult.value, hours);
        }
        else console.error("Energy history refresh failed:", energyHistoryResult.reason);

        if (windowHistoryResult.status === "fulfilled") { historyCache.window = windowHistoryResult.value; updateWindowChart(windowHistoryResult.value, hours); }
        else console.error("Window history refresh failed:", windowHistoryResult.reason);

        if (windowSummaryResult.status === "fulfilled") {
            try {
                await updateWindowSummary(windowSummaryResult.value);
            } catch (error) {
                console.error("Window summary rendering failed:", error);
            }
        } else {
            console.error("Window summary refresh failed:", windowSummaryResult.reason);
        }

        setText("last-refresh", new Date().toLocaleTimeString("en-CA", {
            timeZone: CONFIG.DISPLAY_TIME_ZONE,
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false
        }));

        const rejectedCount = results.filter(
            (result) => result.status === "rejected"
        ).length;

        updateConnectionStatus(
            true,
            rejectedCount
                ? `Cloud connected · ${rejectedCount} section(s) unavailable`
                : "Cloud connected"
        );
    } catch (error) {
        console.error("Dashboard refresh failed:", error);
        if (!navigator.onLine) clearVisionSummary();
        const message = error?.message?.includes("row-level security")
            ? "Access denied by security policy"
            : "Cloud connection failed";
        updateConnectionStatus(false, message);
    } finally {
        refreshInProgress = false;
    }
}

function stopDashboard() {
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = null;
    for (const channel of realtimeChannels) client.removeChannel(channel);
    realtimeChannels = [];
    resetHistoryCache();
}

function startDashboard() {
    stopDashboard();
    refreshDashboard();

    refreshTimer = setInterval(
        refreshDashboard,
        Number(CONFIG.REFRESH_INTERVAL_MS) || 30000
    );


}

let surveyData = null;
async function allRows(table, columns) {
    const rows=[];
    for(let offset=0;;offset+=1000){
        const {data,error}=await client.from(table).select(columns).order("id").range(offset,offset+999);
        if(error) throw error;
        rows.push(...data); if(data.length<1000) return rows;
    }
}
async function fetchResearchSurveys(){
    const [people,events,responses]=await Promise.all([
        allRows("occupants","id,unit_id,occupant_code,display_name,is_active"),
        allRows("survey_events","id,unit_id,window_id,survey_type,status,occupant_id,claimed_by_occupant_id,scheduled_for,expires_at,window_opened_at,created_at,survey_date,survey_slot,questionnaire_version"),
        allRows("survey_responses","id,survey_event_id,occupant_id,response_type,answers,submitted_at")
    ]);
    return {people,events,responses};
}
function surveyRows(){
    if(!surveyData) return [];
    const {people,events,responses}=surveyData;
    const persons=new Map(people.map(p=>[p.id,p]));
    const grouped=new Map(); for(const r of responses){if(!grouped.has(r.survey_event_id)) grouped.set(r.survey_event_id,[]);grouped.get(r.survey_event_id).push(r);}
    const u=byId("survey-unit").value,p=byId("survey-person").value,t=byId("survey-type").value,f=byId("survey-from").value,z=byId("survey-to").value;
    return events.flatMap(e=>(grouped.get(e.id)||[null]).map(r=>{
        const person=r?.occupant_id||e.occupant_id||e.claimed_by_occupant_id;
        const time=r?.submitted_at||e.scheduled_for||e.window_opened_at||e.created_at;
        const date=time?new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Tehran",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(time)):"";
        return {...e,person_id:person,occupant_code:persons.get(person)?.occupant_code||"Unassigned",response_id:r?.id,response_type:r?.response_type,submitted_at:r?.submitted_at,answers:r?.answers,date};
    })).filter(e=>(!u||String(e.unit_id)===u)&&(!p||e.person_id===p)&&(!t||(t==="DAILY"?e.survey_type.startsWith("DAILY"):e.survey_type===t))&&(!f||e.date>=f)&&(!z||e.date<=z)).sort((a,b)=>String(b.submitted_at||b.created_at).localeCompare(String(a.submitted_at||a.created_at)));
}
function renderResearchSurveys(data){
    surveyData=data; const select=byId("survey-person"), previous=select.value;
    select.replaceChildren(new Option("All occupants",""));
    for(const p of data.people) select.add(new Option(`Unit ${p.unit_id} · ${p.occupant_code}`,p.id));
    select.value=previous; if(select.selectedIndex<0) select.selectedIndex=0;
    drawSurveys();
}
function drawSurveys(){
    const root=byId("survey-results");root.replaceChildren();if(!surveyData)return;
    const rows=surveyRows();setText("survey-status",`${rows.length} matching event/response rows · showing up to 200; CSV includes all matches`);
    for(const kind of ["Initial","Daily","Window EMA"]){
        const section=document.createElement("article");section.className="data-card";const heading=document.createElement("h2");heading.textContent=kind;section.append(heading);
        const matches=rows.filter(r=>kind==="Initial"?r.survey_type==="INITIAL":kind==="Daily"?r.survey_type.startsWith("DAILY"):r.survey_type==="WINDOW_OPEN");
        if(!matches.length){const p=document.createElement("p");p.textContent="No matching questionnaires";section.append(p);}
        for(const r of matches.slice(0,200)){const d=document.createElement("details"), summary=document.createElement("summary"), pre=document.createElement("pre");summary.textContent=`Unit ${r.unit_id} · ${r.occupant_code} · ${r.survey_type} ${r.survey_slot||""} · ${r.status} · ${r.response_type||"No response"} · ${formatDateTime(r.submitted_at||r.scheduled_for||r.created_at)}`;pre.textContent=JSON.stringify(r.answers??{},null,2);pre.style.whiteSpace="pre-wrap";d.append(summary,pre);section.append(d);}root.append(section);
    }
}
function downloadCsv(name,rows){
    if(!rows.length){alert("No data to export");return;}
    const keys=[...new Set(rows.flatMap(r=>Object.keys(r)))];
    const cell=v=>{let s=v==null?"":typeof v==="object"?JSON.stringify(v):String(v);if(typeof v==="string"&&/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
    const blob=new Blob(["\ufeff",keys.map(cell).join(","),"\r\n",rows.map(r=>keys.map(k=>cell(r[k])).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"});const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name+".csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
for(const id of ["survey-unit","survey-person","survey-type","survey-from","survey-to"])byId(id).addEventListener("change",drawSurveys);
byId("survey-export").onclick=()=>downloadCsv("questionnaires",surveyRows());
for(const [id,key] of [["export-indoor","environment"],["export-outdoor","outdoor"],["export-energy","energy"],["export-window","window"]])byId(id).onclick=()=>downloadCsv(`unit_${unit}_${key}`,historyCache[key]);
byId("export-merged").onclick=()=>{
    const nearest=(rows,time,limit)=>{let best=null,delta=limit+1;for(const r of rows){const d=Math.abs(Date.parse(r.recorded_at)-time);if(d<delta){best=r;delta=d;}}return delta<=limit?best:null;};
    const prefix=(r,p)=>Object.fromEntries(Object.entries(r||{}).map(([k,v])=>[p+k,v]));
    downloadCsv(`unit_${unit}_merged`,historyCache.environment.map(r=>({...r,...prefix(nearest(historyCache.energy,Date.parse(r.recorded_at),60000),"energy_"),...prefix(nearest(historyCache.outdoor,Date.parse(r.recorded_at),300000),"outdoor_")})));
};
let authGeneration = 0;
async function renderSession(newSession) {
    const generation = ++authGeneration;
    stopDashboard(); session = null; surveyData = null;
    byId("survey-results").replaceChildren();
    setHidden("dashboard-view", true); setHidden("login-view", false);
    if (!newSession?.user) return;
    const {data,error} = await client.from("dashboard_users").select("user_id").eq("user_id",newSession.user.id).maybeSingle();
    if (generation !== authGeneration) return;
    if (error || !data) { setText("login-message","Researcher access required."); return; }
    session = newSession;
    setHidden("login-view",true); setHidden("dashboard-view",false);
    setText("signed-in-email",session.user.email); setText("login-message", "");
    startDashboard();
}

byId("login-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = byId("login-button");
    const email = byId("email").value.trim();
    const password = byId("password").value;
    button.disabled = true;
    setText("login-message", "Signing in…");
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) setText("login-message", error.message);
    button.disabled = false;
});

byId("logout-button")?.addEventListener("click", () => client.auth.signOut());
byId("history-hours")?.addEventListener("change", () => {
    resetHistoryCache(Number(byId("history-hours")?.value || 24));
    refreshDashboard();
});
window.addEventListener("online", refreshDashboard);
window.addEventListener("offline", () => {
    updateConnectionStatus(false, "Internet disconnected");
    clearVisionSummary();
});
document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshDashboard();
});

client.auth.onAuthStateChange((_event, newSession) => setTimeout(()=>renderSession(newSession),0));
client.auth.getSession().then(({ data }) => renderSession(data.session));

byId("unit-select").value=unit;
byId("unit-select").onchange=()=>{const u=new URL(location.href);u.searchParams.set("unit",byId("unit-select").value);location.assign(u);};
document.querySelectorAll(unit==="2"?".unit1-only":".unit2-only").forEach(e=>e.classList.add("hidden"));
if(unit==="2"){setText("co2-heading","Estimated CO₂ (SGP30)");setText("co2-history-heading","Estimated CO₂ History");}
