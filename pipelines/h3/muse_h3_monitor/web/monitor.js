import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

// Use the editor's own tab manager so existing drafts survive a Muse link.
if (new URLSearchParams(location.search).get("muse_h3") === "1") {
    const deadline = Date.now() + 90000;
    const timer = setInterval(async () => {
        const store = app.extensionManager?.workflow;
        if (Date.now() > deadline) {
            clearInterval(timer);
            return;
        }
        if (!store?.tabsRestored || store.isBusy || store.isSyncLoading) return;
        const workflow = store.getWorkflowByPath("workflows/Muse_H3_Turbo_Face_Body.json");
        if (!workflow) return;
        clearInterval(timer);
        if (store.isActive(workflow)) return;
        await workflow.load();
        await app.loadGraphData(JSON.parse(JSON.stringify(workflow.activeState)), true, true, workflow,
            { skipAssetScans: true });
    }, 250);
}

// Relative work, not measured seconds. One sampling step is one unit.
// Read actual node ids from the submitted prompt, including nested SDPose.
const stages = {
    MuseH3Prepare: ["Подготовка видео", .2],
    RTDETR_detect: ["Поиск человека", .35],
    SDPoseKeypointExtractor: ["Извлечение позы", 1.1],
    MusePoseStability: ["Стабилизация движений", .05],
    SDPoseDrawKeypoints: ["Карта движений", .15],
    MuseH3Canvas: ["Размер кадра", .1],
    MuseExpressionReference: ["Мимика", .1],
    MiniMaxH3ReferenceToVideo: ["Кодирование референсов", 1.2],
    SamplerCustomAdvanced: ["Генерация H3", 20],
    VAEDecode: ["Декодирование видео", 1.25],
    MuseH3Finish: ["Интерполяция RIFE", 1.5],
    SaveVideo: ["Сохранение MP4", .35],
};
const sampler = "SamplerCustomAdvanced", rife = "MuseH3Finish";
const terminal = {
    execution_success: "Готово", execution_error: "Ошибка", execution_interrupted: "Остановлено",
};
const isH3 = () => app.rootGraph?.nodes?.some(n => n.type === rife);
const clock = ms => {
    const t = Math.max(0, Math.floor(ms / 1000));
    const pad = x => String(x).padStart(2, "0");
    return (t >= 3600 ? pad(Math.floor(t / 3600)) + ":" : "") + pad(Math.floor(t / 60) % 60) + ":" + pad(t % 60);
};

function plan(prompt, targets) {
    if (!prompt) return null;
    const entries = Object.entries(prompt);
    const find = type => entries.find(([, n]) => n.class_type === type);
    const save = find("SaveVideo");
    if (!find(rife) || !save || !find(sampler)) return null;
    if (targets?.length && !targets.map(String).includes(save[0])) return null;
    // Resolve the actual step count from the scheduler, including the Turbo switch.
    function resolve(x, depth = 0) {
        if (!Array.isArray(x) || depth > 5) return x;
        const node = prompt[x[0]];
        if (!node) return null;
        const p = node.inputs;
        if (node.class_type === "ComfySwitchNode") {
            return resolve(resolve(p.switch, depth + 1) ? p.on_true : p.on_false, depth + 1);
        }
        return p.value;
    }
    const steps = Number(resolve(find("BasicScheduler")?.[1].inputs.steps)) || 20;
    const work = new Map();
    for (const [id, { class_type: type }] of entries) {
        if (!stages[type]) continue;
        const [label, weight] = stages[type];
        work.set(id, { type, label, weight: type === sampler ? steps : weight, fraction: 0 });
    }
    return { work, steps, profile: find("MuseExpressionReference") ? "Realism" : "H3" };
}

function update(job, event, d, now) {
    if (job.end != null) return;
    if (terminal[event]) {
        job.end = now;
        job.status = terminal[event];
        job.success = event === "execution_success";
        job.rate = null;
        job.detail = "";
        return;
    }
    if (event === "execution_cached") {
        for (const id of d.nodes || []) {
            const item = job.work.get(String(id));
            if (item) item.fraction = 1;
        }
    }
    if (event === "progress_state" || event === "progress") {
        const nodes = event === "progress_state" ? d.nodes : { [d.node]: { ...d, state: "running" } };
        for (const [id, info] of Object.entries(nodes || {})) {
            const item = job.work.get(id);
            if (!item) continue;
            if (info.state === "finished") {
                item.fraction = 1;
                continue;
            }
            if (info.state !== "running" || item.fraction === 1) continue;
            if (job.current !== id) {
                job.current = id;
                job.status = item.label;
                job.detail = "";
            }
            // Ignore nested progress bars (e.g. ControlNet VAE preparation).
            const n = Number(info.value), total = Number(info.max);
            if (item.type !== sampler && item.type !== rife) continue;
            if (item.type === sampler && total !== job.steps) continue;
            if (!(total > 1 && n > 0 && n <= total && n / total > item.fraction)) continue;
            item.fraction = n / total;
            job.detail = (item.type === rife ? "Кадр " : "Шаг ") + n + " / " + total
                + " · " + Math.floor(n * 100 / total) + "%";
            // Do not count initial weight loading as the cost of each step.
            if (!item.first) item.first = { n, now };
            const delta = n - item.first.n;
            if (delta > 0 && now > item.first.now) {
                const perTick = (now - item.first.now) / delta;
                if (item.type === sampler) job.rate = perTick;
                else job.frameRateMs = perTick * total / item.weight;
            }
        }
    }
    let total = 0, done = 0, remaining = 0;
    for (const item of job.work.values()) {
        total += item.weight;
        done += item.fraction * item.weight;
        const unit = item.type === rife ? (job.frameRateMs ?? job.rate) : (job.rate ?? job.frameRateMs);
        remaining += item.weight * (1 - item.fraction) * (unit || 0);
    }
    job.percent = Math.min(99, Math.floor(100 * done / total));
    if (remaining > 0 && remaining !== job.lastEstimate) {
        job.lastEstimate = remaining;
        job.etaAt = now + remaining;
    }
}

function panel() {
    const host = document.createElement("div");
    host.id = "muse-h3-monitor";
    host.style.cssText = "position:fixed;left:72px;bottom:32px;z-index:90;pointer-events:none";
    host.hidden = true;
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `
    <style>
    *{box-sizing:border-box}
    section{--accent:#8fe8c2;background:#141d21f7;color:#e8eff2;border:1px solid #39474a;
      box-shadow:0 6px 24px #0005;border-radius:14px;padding:14px 16px;
      font:13px/1.45 system-ui,sans-serif;font-variant-numeric:tabular-nums;
      width:min(340px,calc(100vw - 90px));pointer-events:auto}
    section[data-state=error]{--accent:#ffad94}
    button{display:flex;align-items:center;width:100%;padding:0;gap:8px;
      color:inherit;background:none;border:0;cursor:pointer;font:inherit;text-align:left}
    b{color:var(--accent);font-weight:650}i{margin-left:auto;font-style:normal;color:var(--accent)}
    .row{display:flex;gap:12px;justify-content:space-between;align-items:center}
    .bar{height:5px;border-radius:6px;overflow:hidden;background:#374247;margin:11px 0}
    .bar div{height:100%;background:var(--accent);transition:width .25s ease}
    small{display:block;color:#a6b6bf;font-size:11px}strong{font-size:19px;font-weight:550}
    #detail{color:#c6d5dc;font-size:12px;text-align:right}
    section.folded{width:auto;padding:9px 13px}section.folded main{display:none}
    section:not(.folded) #short{display:none}
    @media(max-width:500px){strong{font-size:15px}}
    </style>
    <section class="folded">
      <button type="button" aria-expanded="false" title="Свернуть или развернуть монитор">
        <b id="name">H3</b><span id="status"></span><span id="short"></span><i id="percent"></i>
      </button>
      <main>
        <div class="bar" role="progressbar" aria-label="Оценка выполнения H3" aria-valuemin="0" aria-valuemax="100"><div></div></div>
        <div class="row"><div><small>Прошло</small><strong id="elapsed"></strong></div>
          <div><small>Осталось ≈</small><strong id="eta"></strong></div>
          <span id="detail"></span></div>
      </main>
    </section>`;
    document.body.append(host);
    const section = root.querySelector("section");
    const button = root.querySelector("button");
    const bar = root.querySelector(".bar");
    const fold = flag => {
        section.classList.toggle("folded", flag);
        button.setAttribute("aria-expanded", String(!flag));
    };
    button.onclick = () => fold(!section.classList.contains("folded"));
    const set = (key, value) => {
        const el = root.getElementById(key);
        if (el.textContent !== value) el.textContent = value;
    };
    let shown;
    return (job, offline) => {
        const now = performance.now();
        const active = job && job.end == null;
        host.hidden = !active && !isH3();
        if (host.hidden) return;
        if (job !== shown) { fold(!active); shown = job; }
        const percent = job?.success ? 100 : (job?.percent || 0);
        const elapsed = job ? clock((job.end ?? now) - job.start) : "00:00";
        const eta = job?.etaAt - now;
        section.dataset.state = job && !active && !job.success ? "error" : "normal";
        set("name", job?.profile === "Realism" ? "H3 Realism" : "H3");
        set("status", active && offline ? "Связь прервана" : job?.status || "Ожидание запуска");
        set("short", job ? elapsed : "");
        set("elapsed", elapsed);
        set("percent", !job ? "＋" : (percent === 100 ? "" : "≈ ") + percent + "%");
        set("detail", job?.detail || "");
        set("eta", !active || offline ? "—" : eta > 0 ? clock(Math.ceil(eta / 1000) * 1000) : "Уточняю");
        bar.setAttribute("aria-valuenow", String(percent));
        bar.firstElementChild.style.width = percent + "%";
    };
}

app.registerExtension({
    name: "Muse.H3.Monitor",
    setup() {
        const draw = panel();
        let visible = null, offline = false;
        const jobs = new Map();
        const refresh = () => draw(visible, offline);
        setInterval(refresh, 500);
        function dispatch(job, event, detail, now) {
            if (!job.work) { job.pending.push([event, detail, now]); return; }
            update(job, event, detail, now);
            if (job.end != null) jobs.delete(job.id);
            visible = [...jobs.values()].find(j => j.work) || job;
            refresh();
        }
        api.addEventListener("execution_start", async ({ detail: d }) => {
            const id = d.prompt_id;
            const job = { id, start: performance.now(), pending: [], status: "Подготовка" };
            jobs.set(id, job);
            try {
                const queue = await (await api.fetchApi("/queue", { signal: AbortSignal.timeout(6000) })).json();
                let row = queue.queue_running.find(r => r[1] === id);
                if (!row) {
                    const history = await (await api.fetchApi("/history/" + encodeURIComponent(id),
                        { signal: AbortSignal.timeout(6000) })).json();
                    row = history[id]?.prompt;
                }
                const graph = plan(row?.[2], row?.[4]);
                if (!graph) { jobs.delete(id); return; }
                Object.assign(job, graph);
                visible = job;
                for (const args of job.pending) dispatch(job, ...args);
                delete job.pending;
                refresh();
            } catch (error) {
                jobs.delete(id);
                console.warn("Muse H3 monitor: cannot read job", error);
            }
        });
        for (const type of ["progress_state", "progress", "execution_cached", ...Object.keys(terminal)]) {
            api.addEventListener(type, ({ detail }) => {
                const job = jobs.get(detail?.prompt_id);
                if (job) dispatch(job, type, detail, performance.now());
            });
        }
        api.addEventListener("reconnecting", () => { offline = true; refresh(); });
        api.addEventListener("reconnected", async () => {
            offline = false;
            for (const job of jobs.values()) {
                try {
                    const h = await (await api.fetchApi("/history/" + encodeURIComponent(job.id))).json();
                    const messages = h[job.id]?.status?.messages || [];
                    const end = messages.find(([event]) => terminal[event]);
                    const start = messages.find(([event]) => event === "execution_start");
                    if (end && jobs.has(job.id)) {
                        const duration = end[1].timestamp - start?.[1].timestamp;
                        dispatch(job, end[0], end[1], duration >= 0 ? job.start + duration : performance.now());
                    }
                } catch { /* subsequent websocket events still update the run */ }
            }
            refresh();
        });
    },
});
