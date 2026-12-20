"""Runpod REST v2. Shared connections are restored locally before any provider requests."""
import asyncio
import base64
import io
import json
import math
import os
from pathlib import Path
import secrets
import re
import time
import zipfile
import zlib
from urllib.parse import quote, unquote, urlsplit

import aiohttp

from common import ROOT, Problem, require, timestamp, uid
from secret_store import SecretStore

IMAGE = "jkhlk/comfyui-ready@sha256:0a90793be6dd28c730e97d1a6c2bd77f2a331ddf64a84c24a7c78b900cf6d456"
H3 = "h3_turbo"
H3_IMAGE = "runpod/comfyui:4.2.1-comfyuiv0.48.0-cuda13.2"
H3_ROOT = ROOT / "pipelines/h3"
H3_FILE = "Muse_H3_Turbo_Face_Body.json"
H3_INSTALL_FILES = ("install.py", "models.json", "muse_h3_fps/__init__.py",
                    "muse_h3_monitor/__init__.py", "muse_h3_monitor/web/monitor.js")
WORKFLOWS = {"animator_v21": 48, "animator_v25": 48, "ofm_nsfw": 24, H3: 96}
GRAPH_FILES = {"animator_v21": "animator_v21_OFM.json", "ofm_nsfw": "ofm_nsfw_OFM.json"}
TEMPLATES = {
    "ready": (IMAGE, "12.8"),
    "comfy": ("runpod/comfyui:4.1.1-comfyuiv0.46.0-cuda13.2", "13.2"),
}
MAX_ACTIVE = 2
ACTIVE = ("PROVISIONING", "STARTING", "RUNNING")
STOCK = ("HIGH", "MEDIUM", "LOW")


def configuration(data):
    template, count = data.get("template", "ready"), data.get("count", 1)
    require(isinstance(template, str) and template in TEMPLATES, "Неизвестный шаблон.")
    require(type(count) is int and 1 <= count <= 1024, "Проверьте количество GPU.")
    return template, count


def provider_session(timeout):
    # Respect the machine's proxy settings (including Windows Internet Settings).
    return aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=timeout), trust_env=True)


def normalize_key(value):
    require(isinstance(value, str), "Введите API-ключ Runpod.")
    value = value.strip().strip("\ufeff\u200b")
    value = re.sub(r"^(?:(?:authorization:\s*)?bearer\s+|(?:export\s+)?RUNPOD_API_KEY\s*=\s*)",
                   "", value, flags=re.I)
    value = re.sub(r"\s*This key expires on .+$", "", value, flags=re.I).strip()
    if len(value) > 1 and value[0] in "\"'" and value[0] == value[-1]:
        value = value[1:-1]
    require(re.fullmatch(r"[!-~]{12,512}", value) and not value.startswith(("hf_", "muse_")),
            "Вставьте один API-ключ из Runpod → Credentials → API Keys.")
    return value


def access_error(response, path, write):
    # Do not forward provider errors, which may contain the request or credentials.
    if response.content_type == "text/html":
        source = "Cloudflare" if response.headers.get("CF-Ray") else "Сетевой фильтр"
        return Problem(502, f"{source} вернул HTML вместо Runpod API (HTTP {response.status}). "
                       "Проверьте сеть и системный HTTPS-прокси на компьютере с Muse.")
    if response.status == 401:
        return Problem(403, "Runpod не принял ключ (HTTP 401). Проверьте срок действия и отзыв ключа в Credentials.")
    if write:
        scope, subject = "pods:write", "управление подом"
    elif path == "billing/balance":
        scope, subject = "billing:read", "чтение баланса"
    elif path.startswith("catalog/"):
        scope, subject = "catalog:read", "каталог оборудования"
    elif path == "network-volumes":
        scope, subject = "volumes:read", "просмотр сетевых дисков"
    else:
        scope, subject = "pods:read", "просмотр подов"
    return Problem(403, f"Runpod запретил {subject} (HTTP 403). Проверьте право {scope} у ключа и доступ к команде.")


def encode_graph(graph):
    require(isinstance(graph, dict) and isinstance(graph.get("nodes"), list) and graph["nodes"]
            and all(isinstance(n, dict) and isinstance(n.get("type"), str) for n in graph["nodes"]),
            "Выберите JSON графа ComfyUI с узлами, экспортированный через «Сохранить».")
    encoded = base64.b64encode(zlib.compress(json.dumps(graph, ensure_ascii=False).encode())).decode()
    require(len(encoded) <= 800000, "Граф слишком большой.")
    return encoded


def bundled_graphs():
    directory = os.getenv("MUSE_RUNPOD_WORKFLOWS")
    result = {}
    if (H3_ROOT / H3_FILE).is_file():
        result[H3] = encode_graph(json.loads((H3_ROOT / H3_FILE).read_text(encoding="utf-8")))
    if directory:
        for ident, name in GRAPH_FILES.items():
            path = Path(directory) / name
            try:
                if not path.is_symlink() and path.is_file() and path.stat().st_size <= 1500000:
                    result[ident] = encode_graph(json.loads(path.read_text(encoding="utf-8-sig")))
            except (OSError, ValueError, RecursionError, Problem):
                continue
    return result


def h3_setup(payload):
    # Only ship the reviewed installer. User graphs are transferred separately as data.
    bundle = io.BytesIO()
    with zipfile.ZipFile(bundle, "w", zipfile.ZIP_DEFLATED) as archive:
        for name in H3_INSTALL_FILES:
            archive.write(H3_ROOT / name, name)
    encoded = base64.b64encode(bundle.getvalue()).decode()
    for i in range(0, len(encoded), 3000):
        payload["env"][f"MUSE_H3_BUNDLE_{i//3000:03d}"] = encoded[i:i+3000]
    # Keep the official image's init and auth proxy. The installer starts before /start.sh.
    payload["entrypoint"] = ["/usr/bin/tini", "-s", "-g", "--", "/usr/bin/python3", "-I", "-c"]
    payload["cmd"] = [(H3_ROOT / "boot.py").read_text(encoding="utf-8")]


class Library:
    def __init__(self, db):
        self.db = db
        db.execute("""CREATE TABLE IF NOT EXISTS comfy_workflows (
            id TEXT PRIMARY KEY, login TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL,
            filename TEXT NOT NULL, memory INTEGER NOT NULL, profile TEXT NOT NULL, graph TEXT NOT NULL
        ) STRICT""")

        db.execute("""CREATE TABLE IF NOT EXISTS comfy_presets (
            id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL, duration TEXT NOT NULL,
            description TEXT NOT NULL, memory INTEGER NOT NULL, filename TEXT, graph TEXT
        ) STRICT""")

    def replacements(self):
        return dict(self.db.execute("SELECT id,graph FROM comfy_presets WHERE graph IS NOT NULL"))

    def presets(self):
        rows = self.db.execute("""SELECT id,title AS name,kind,duration AS time,description,memory,
                                  filename AS file FROM comfy_presets""")
        return [dict(row) for row in rows]

    def list(self):
        rows = self.db.execute("""SELECT id,title AS name,description,filename AS file,memory,profile
                                  FROM comfy_workflows ORDER BY rowid DESC""")
        return [dict(row) for row in rows]

    def get(self, ident):
        require(isinstance(ident, str))
        row = self.db.execute("SELECT * FROM comfy_workflows WHERE id=?", (ident,)).fetchone()
        require(row, "Флоу не найден в общей библиотеке.", 404)
        return row

    def change(self, login, data):
        ident = data.get("id")
        require(ident is None or isinstance(ident, str))
        builtin = ident in WORKFLOWS
        if builtin:
            previous = self.db.execute("SELECT filename,graph FROM comfy_presets WHERE id=?", (ident,)).fetchone()
        else:
            previous = self.get(ident) if ident is not None else None
        with self.db:
            if data["action"] == "resetFlow":
                require(builtin and previous and data.get("confirm") is True)
                self.db.execute("DELETE FROM comfy_presets WHERE id=?", (ident,))
                return {"id": ident}
            if data["action"] == "deleteFlow":
                require(not builtin, "Встроенный флоу можно только сбросить.")
                require(previous and data.get("confirm") is True)
                self.db.execute("DELETE FROM comfy_workflows WHERE id=?", (ident,))
                return {}
            title, description = data.get("name"), data.get("description")
            memory = data.get("memory")
            profile = ident if builtin else data.get("profile")
            require(isinstance(title, str) and 0 < len(title.strip()) <= 80 and
                    isinstance(description, str) and len(description) <= 6000, "Проверьте название и описание.")
            require(isinstance(profile, str) and (not profile or profile in WORKFLOWS))
            require(type(memory) is int and WORKFLOWS.get(profile, 1) <= memory <= 256,
                    "Проверьте минимальный объём видеопамяти для профиля.")
            if "graph" not in data and (builtin or previous):
                graph = previous["graph"] if previous else None
                filename = previous["filename"] if previous else None
            else:
                graph = encode_graph(data.get("graph"))
                filename = data.get("file")
                require(isinstance(filename, str) and filename.lower().endswith(".json") and len(filename)<=255)
            if builtin:
                kind, duration = data.get("kind"), data.get("time")
                require(isinstance(kind, str) and len(kind) <= 120 and
                        isinstance(duration, str) and len(duration) <= 40, "Проверьте подпись и время.")
                self.db.execute("""INSERT OR REPLACE INTO comfy_presets
                    (id,title,kind,duration,description,memory,filename,graph) VALUES (?,?,?,?,?,?,?,?)""",
                    (ident, title.strip(), kind.strip(), duration.strip(), description.strip(), memory, filename, graph))
                return {"id": ident}
            ident = ident or uid()
            self.db.execute("""INSERT OR REPLACE INTO comfy_workflows
                (id,login,title,description,filename,memory,profile,graph) VALUES (?,?,?,?,?,?,?,?)""",
                (ident, login, title.strip(), description.strip(), filename, memory, profile, graph))
        return {"id": ident}


def amount(value):
    return value if type(value) in (int, float) and math.isfinite(value) else None


def pod_info(pod):
    # Never forward environment, SSH configuration, logs or complete provider responses.
    ident = pod.get("id")
    require(isinstance(ident, str) and re.fullmatch("[a-zA-Z0-9-]+", ident), "Нет ID пода.", 502)
    gpu = pod.get("gpu") or {}
    flow = (pod.get("env") or {}).get("WORKFLOW_ID", "")
    volumes = (pod.get("mounts") or {}).get("network") or []
    return {
        "id": ident, "name": pod.get("name") or ident, "status": pod.get("status"),
        "workflow": flow if flow in WORKFLOWS else None,
        "rate": amount(pod.get("cost")), "gpu": gpu.get("id"), "count": gpu.get("count"),
        "region": pod.get("dataCenterId"), "cloud": pod.get("cloud"), "cuda": pod.get("cudaVersion"),
        "volume": ", ".join(v["volumeId"] for v in volumes),
        "disk": pod.get("disk"), "image": pod.get("image", "").split("@")[0],
        "startedAt": pod.get("startedAt"), "stopAt": pod.get("stopAt"),
        "uptime": amount((pod.get("runtime") or {}).get("uptime")),
        "canStop": "stop" in (pod.get("actions") or []) and not pod.get("locked"),
        "comfy": "8188/http" in (pod.get("ports") or []),
    }


async def comfy_status(ident, password=None):
    # Only pod_info-validated IDs from Runpod may form a proxy hostname.
    # This request must never carry a provider key or follow a redirect.
    url = f"https://{ident}-8188.proxy.runpod.net/system_stats"
    options = {"headers": {"Authorization": "Bearer " + password}} if password else {}
    try:
        async with provider_session(4) as http:
            async with http.get(url, allow_redirects=False, **options) as response:
                if response.status in (401, 403):
                    return "restricted"
                if response.status != 200 or response.content_type != "application/json":
                    return "waiting"
                body = bytearray()
                async for chunk in response.content.iter_chunked(8192):
                    body.extend(chunk)
                    if len(body) > 65536:
                        return "waiting"
                stats = json.loads(body)
                if (isinstance(stats, dict) and isinstance(stats.get("system"), dict)
                        and isinstance(stats.get("devices"), list)):
                    return "ready"
    except (aiohttp.ClientError, TimeoutError, ValueError, RecursionError):
        pass
    return "waiting"


async def has_workflow(ident, filename):
    # Reconnect to an existing OFM session without uploading or replacing files.
    url = f"https://{ident}-8188.proxy.runpod.net/api/userdata/workflows%2F{filename}"
    try:
        async with provider_session(4) as http:
            async with http.get(url, allow_redirects=False) as response:
                return response.status == 200 and response.content_type == "application/json"
    except (aiohttp.ClientError, TimeoutError):
        return False


def hub_file(value):
    require(isinstance(value, str) and len(value) <= 1024)
    try:
        url = urlsplit(value.strip())
    except ValueError:
        raise Problem(400, "Проверьте ссылку Hugging Face.") from None
    parts = unquote(url.path).split("/")
    require(url.scheme == "https" and url.netloc == "huggingface.co"
            and not url.fragment and url.query in ("", "download=true", "download=1")
            and len(parts) >= 6 and parts[3] in ("blob", "resolve")
            and all(re.fullmatch(r"[\w .()+-]{1,140}", p) and p.strip(" .") for p in parts[1:])
            and parts[-1].lower().endswith(".safetensors"),
            "Укажите ссылку на файл .safetensors на huggingface.co без токена в URL.")
    parts[3] = "resolve"
    return "https://huggingface.co" + quote("/".join(parts)), parts[-1]


async def hub_request(token, url=None):
    headers = {"Authorization": "Bearer " + token}
    try:
        async with provider_session(15) as http:
            async with http.get(url or "https://huggingface.co/api/whoami-v2", headers=headers,
                                allow_redirects=False) as response:
                require(response.status not in (401, 403, 404),
                        "Hugging Face отклонил запрос. Проверьте токен, ссылку и доступ к модели.", 403)
                if url is None:
                    require(response.status == 200, "Нет ответа от Hugging Face.", 502)
                    user = (await response.json()).get("name")
                    require(isinstance(user, str) and user, "Не удалось определить аккаунт.", 502)
                    return user
                location = response.headers.get("Location", "")
                dest = urlsplit(location)
                require(response.status in (301, 302, 303, 307, 308) and dest.scheme == "https"
                        and (dest.hostname or "").endswith((".hf.co", ".huggingface.co"))
                        and not dest.username and token not in location and len(location) <= 4096,
                        "Hugging Face не выдал временную ссылку на файл модели.", 502)
                return location
    except (aiohttp.ClientError, TimeoutError, ValueError):
        raise Problem(502, "Не удалось связаться с Hugging Face.") from None


class Client:
    def __init__(self, key):
        self.key = key
        self.id = uid()
        self.lock = asyncio.Lock()
        self.jobs = {}
        self.launches = {}
        self.transfers = {}
        self.editor_passwords = {}
        self.install_checks = {}
        self.tasks = set()

    async def call(self, path, payload=None, *, params=None, request_id=None):
        headers = {"Authorization": "Bearer " + self.key, "Accept": "application/json"}
        if request_id:
            headers["Idempotency-Key"] = request_id
        try:
            async with provider_session(30) as client:
                async with client.request("GET" if payload is None else "POST",
                                          "https://api.runpod.io/v2/" + path, params=params,
                                          headers=headers, json=payload, allow_redirects=False) as response:
                    if response.status in (401, 403):
                        raise access_error(response, path, payload is not None)
                    if response.status == 429:
                        raise Problem(429, "Лимит Runpod. Повторите через минуту.")
                    if path == "pods" and payload is not None and response.status >= 400:
                        # Map known failures locally. The provider may echo credentials in details.
                        messages = {
                            400: "Runpod отклонил размещение. Проверьте конфигурацию и доступность GPU в регионе.",
                            402: "Недостаточно средств на балансе Runpod.",
                            409: "Проверьте лимит GPU аккаунта и предыдущий запуск.",
                            422: "Runpod отклонил параметры пода.",
                        }
                        detail = messages.get(response.status, "Runpod не подтвердил создание пода.")
                        if response.status in (400, 422):
                            try:
                                body = await response.json(content_type=None)
                                fields = ("gpu", "dataCenterIds", "disk", "image", "mounts", "ports", "stopAt", "name")
                                if isinstance(body, dict):
                                    errors = str(body.get("errors", []))
                                    invalid = [name for name in fields if re.search(r"\b" + name + r"\b", errors)]
                                    if invalid:
                                        detail = "Проверьте параметры " + ", ".join(invalid) + "."
                                    elif re.search("no (available|capacity)|insufficient capacity|out of stock|no instances",
                                                   str(body.get("detail", "")), re.I):
                                        detail = "Не хватило свободных GPU. Выберите другую карту или площадку."
                            except (ValueError, aiohttp.ClientError):
                                pass
                        raise Problem(502, f"HTTP {response.status} · {detail}")
                    require(200 <= response.status < 300,
                            f"Runpod вернул HTTP {response.status}. Обновите список подов.", 502)
                    result = await response.json()
                    require(isinstance(result, dict), "Некорректный ответ Runpod.", 502)
                    return result
        except (aiohttp.ClientProxyConnectionError, aiohttp.ClientHttpProxyError):
            raise Problem(502, "Не удалось подключиться через системный прокси Muse. Проверьте настройки сети.") from None
        except (aiohttp.ClientError, TimeoutError, ValueError):
            raise Problem(502, "Нет ответа Runpod. Перед повторным запуском обновите список подов.") from None

    async def rows(self, path, key, **params):
        rows = {}
        cursors = set()
        while True:
            page = await self.call(path, params=dict(params, limit=100))
            require(isinstance(page.get(key), list), "Некорректный список Runpod.", 502)
            for row in page[key]:
                rows[row["id"]] = row
            pagination = page.get("pagination") or {}
            if not pagination.get("hasNextPage"):
                return list(rows.values())
            cursor = pagination.get("nextCursor")
            require(cursor and cursor not in cursors, "Не удалось получить все страницы Runpod.", 502)
            cursors.add(cursor)
            params["cursor"] = cursor

    async def catalog(self, template, count):
        page = await self.call("catalog/gpus", params={
            "include": "AVAILABILITY", "product": "POD", "cloud": "SECURE",
            "minCudaVersion": TEMPLATES[template][1], "count": count})
        require(isinstance(page.get("gpus"), list), "Некорректный каталог GPU.", 502)
        result = []
        for row in page["gpus"]:
            rate = amount((row.get("price") or {}).get("secure"))
            if not row.get("secure") or not rate or rate <= 0 or not row.get("memory"):
                continue
            result.append({
                "id": row["id"], "gpu": row["name"], "memory": row["memory"], "rate": rate,
                "manufacturer": row.get("manufacturer"), "stock": row.get("availability") or "NONE",
                "max": (row.get("maxCount") or {}).get("secure") or 1,
                "ram": row.get("minRam"), "vcpu": row.get("minVcpuCount"),
                "cuda": [v["version"] for v in row.get("cudaVersions") or [] if v.get("available")],
                "centers": [{"id": dc["id"], "name": dc["name"], "stock": dc["availability"]}
                            for dc in row.get("dataCenters") or [] if dc.get("availability") in STOCK],
            })
        return sorted(result, key=lambda g: g["rate"])

    async def locations(self):
        page = await self.call("catalog/datacenters")
        require(isinstance(page.get("dataCenters"), list), "Нет данных о площадках.", 502)
        return [{"id": dc["id"], "region": dc.get("region"), "gdpr": "GDPR" in (dc.get("compliance") or []),
                 "network": bool(dc.get("networkVolumeTypes")),
                 "diskPrice": amount((dc.get("podDiskPrice") or {}).get("containerDiskPerGbMonth"))}
                for dc in page["dataCenters"]]

    async def volumes(self):
        return [{k: row[k] for k in ("id", "name", "size", "dataCenter")}
                for row in await self.rows("network-volumes", "networkVolumes")]

    async def cpus(self):
        page = await self.call("catalog/cpus", params={"include": "AVAILABILITY", "product": "POD"})
        require(isinstance(page.get("cpus"), list), "Нет данных о CPU.", 502)
        return [{"name": c["name"], "group": c["group"], "min": c["vcpu"]["min"], "max": c["vcpu"]["max"],
                 "ram": c["ramGbPerVcpu"], "rate": c["price"]["securePerVcpu"], "stock": c.get("availability")}
                for c in page["cpus"]]

    async def sessions(self):
        pods = await self.pod_rows()
        return {"pods": [self.present(p) for p in pods if p["status"] != "TERMINATED"],
                "pending": sum(r["id"] is None for r in self.launches.values()), "maxActive": MAX_ACTIVE}

    async def snapshot(self, catalog, template="ready", count=1):
        result = {"connection": self.id, **await self.sessions()}
        try:
            balance = await self.call("billing/balance")
            result.update(balance=amount(balance.get("balanceAmount")), billing=balance.get("billingMode"))
        except Problem as error:
            result["billingError"] = str(error)
        if catalog:
            async def include(key, request):
                try:
                    result[key] = await request
                except Problem as error:
                    result[key] = []
                    result[key + "Error"] = str(error)

            await asyncio.gather(include("gpus", self.catalog(template, count)),
                                 include("locations", self.locations()), include("volumes", self.volumes()))
        return result

    async def create(self, data, check, custom, files, minimums):
        flow, minutes = data.get("workflow"), data.get("minutes")
        profile = custom["profile"] if custom else flow
        memory = custom["memory"] if custom else minimums[flow]
        graphs = [(None, custom["graph"])] if custom else []
        if data.get("bundle"):
            require(data["bundle"] is True and not custom and flow in GRAPH_FILES
                    and data.get("template") == "ready" and all(k in files for k in GRAPH_FILES),
                    "Для двух вкладок нужны оба JSON и шаблон OFM.")
            graphs = [(k, files[k]) for k in GRAPH_FILES]
            profile = ",".join(GRAPH_FILES)
            memory = max(minimums[k] for k in GRAPH_FILES)
        elif flow == H3:
            require(H3 in files, "Граф H3 отсутствует на сервере Muse.", 503)
            graphs = [(Path(H3_FILE).stem, files[H3])]
        elif data.get("attach"):
            require(not custom and flow in files, "Файл флоу недоступен. Обновите страницу.")
            graphs = [(flow, files[flow])]
        require(minutes is None or type(minutes) is int and 1 <= minutes <= 1440)
        nonce = data.get("requestId")
        require(isinstance(nonce, str) and re.fullmatch("[a-f0-9-]{36}", nonce))
        template, count = configuration(data)
        image, cuda = TEMPLATES[template]
        name = data.get("name", "muse-" + (flow[:8] if custom else flow))
        disk, center, volume = data.get("disk", 150), data.get("center"), data.get("volume")
        require(isinstance(name, str) and 1 <= len(name.strip()) <= 100 and name.isprintable(),
                "Введите имя пода длиной до 100 символов.")
        require(type(disk) is int and disk >= 1, "Проверьте размер диска.")
        if profile == H3:
            require(all((H3_ROOT / name).is_file() for name in (*H3_INSTALL_FILES, "boot.py")),
                    "На сервере Muse отсутствуют файлы установки H3.", 503)
            require(template == "comfy" and count == 1 and disk >= 150,
                    "Для H3 выберите ComfyUI 0.48.0, одну GPU и диск от 150 ГБ.")
            image = H3_IMAGE
        gpu = next((g for g in await self.catalog(template, count) if g["id"] == data.get("gpu")), None)
        require(gpu and gpu["manufacturer"] == "NVIDIA" and gpu["stock"] in STOCK and count <= gpu["max"]
                and gpu["memory"] >= memory and gpu["rate"] == amount(data.get("rate")),
                "Тариф или доступность GPU изменились. Обновите список и подтвердите заново.", 409)
        payload = {"name": name.strip(), "image": image, "cloud": "SECURE", "disk": disk,
                   "gpu": {"id": gpu["id"], "count": count, "minCudaVersion": cuda},
                   "ports": ["8188/http"], "env": {"WORKFLOW_ID": profile} if profile and template == "ready" else {}}
        if template == "comfy":
            payload["env"]["COMFYUI_PASSWORD"] = secrets.token_urlsafe(24)
        if profile == H3:
            payload["gpu"]["minRamPerGpu"] = 80
            payload["env"]["WORKFLOW_ID"] = H3
            h3_setup(payload)
        if center is not None:
            require(any(dc["id"] == center for dc in gpu["centers"]),
                    "В этом дата-центре нет выбранной конфигурации. Обновите список.", 409)
            payload["dataCenterIds"] = [center]
        if "diskPrice" in data:
            locations = await self.locations()
            price = next((dc["diskPrice"] for dc in locations if not center or dc["id"] == center), None)
            require(price is not None and price == amount(data["diskPrice"]),
                    "Тариф диска изменился. Обновите список и подтвердите заново.", 409)
        if volume is not None:
            require(center and any(v["id"] == volume and v["dataCenter"] == center for v in await self.volumes()),
                    "Сетевой диск недоступен в этом дата-центре.", 409)
            payload["mounts"] = {"network": [{"volumeId": volume, "path": "/workspace"}]}
        if minutes:
            payload["stopAt"] = timestamp(time.time() + minutes * 60)
        # Serialized with every other create and stop on the shared client.
        # Always read the account immediately before spending, including external pods.
        signature = (flow, template, profile, gpu["id"], count, center, disk, volume, name.strip())
        rows = await self.pod_rows()
        active = [p for p in rows if p["status"] in ACTIVE]
        for row in active:
            marker = (row.get("env") or {}).get("MUSE_LAUNCH_ID")
            record = self.launches.get(marker)
            same = (row.get("name") == name.strip() and (row.get("gpu") or {}).get("id") == gpu["id"]
                    and (row.get("env") or {}).get("WORKFLOW_ID") == profile and profile)
            if (marker == nonce or self.launches.get(nonce, {}).get("id") == row["id"]
                    or (record and record["signature"] == signature) or same):
                return dict(self.present(row), duplicate=True)
        for key, record in self.launches.items():
            if record["id"] is not None or (key != nonce and record["signature"] != signature):
                continue
            raise Problem(409, "Предыдущий запуск ещё проверяется. Подождите и обновите сеансы.")
        require(nonce not in self.launches, "Этот запрос уже обработан. Обновите сеансы.", 409)
        reserved = sum(r["id"] is None for r in self.launches.values())
        require(len(active) + reserved < MAX_ACTIVE,
                "Лимит Muse — 2 пода. Выключите один из активных подов или дождитесь проверки запуска.", 409)
        check()
        payload["env"]["MUSE_LAUNCH_ID"] = nonce
        self.launches[nonce] = {"id": None, "signature": signature, "created": time.monotonic(),
                                "graphs": graphs, "password": payload["env"].get("COMFYUI_PASSWORD")}
        try:
            row = await self.call("pods", payload, request_id=nonce)
        except Problem as error:
            if error.status in (403, 429):
                self.launches.pop(nonce, None)
                raise
            # A failed HTTP response does not establish whether the pod exists.
            for delay in (0, 1, 2):
                if delay:
                    await asyncio.sleep(delay)
                try:
                    matches = await self.pod_rows()
                except Problem:
                    break
                for row in matches:
                    if (row.get("env") or {}).get("MUSE_LAUNCH_ID") == nonce:
                        return dict(self.present(row), recovered=True)
            raise Problem(error.status, f"{error} Статус запуска уточняется. Muse проверит сеансы автоматически.") from None
        self.observe(row, nonce)
        return self.present(row)

    def present(self, row):
        pod = pod_info(row)
        pod.update(self.transfers.get(pod["id"], {}))
        return pod

    async def pod_rows(self):
        rows = await self.rows("pods", "pods")
        seen = {row["id"] for row in rows}
        for row in rows:
            self.observe(row, (row.get("env") or {}).get("MUSE_LAUNCH_ID"))
        for key, record in list(self.launches.items()):
            # Count successful creates even when the list is eventually consistent.
            if record["id"] and record["id"] not in seen and not record.get("ended"):
                if time.monotonic()-record["created"] < 120:
                    rows.append(record["row"])
                else:
                    record["ended"] = True
            if (not record["id"] and time.monotonic()-record["created"] > 120) or record.get("ended"):
                self.launches.pop(key, None)
        return rows

    def observe(self, row, nonce):
        record = self.launches.get(nonce)
        if not record:
            env = row.get("env") or {}
            if (nonce and row.get("image") == H3_IMAGE and env.get("WORKFLOW_ID") == H3
                    and row.get("status") in ACTIVE and env.get("COMFYUI_PASSWORD")):
                ident = pod_info(row)["id"]
                self.editor_passwords[ident] = env["COMFYUI_PASSWORD"]
                self.transfers.setdefault(ident, {"h3": True, "hasPassword": True, "models": "waiting"})
            return
        pod = pod_info(row)
        if record["id"] and record["id"] != pod["id"]:
            return
        record["id"] = pod["id"]
        record["row"] = dict(row, env={"MUSE_LAUNCH_ID": nonce})
        if pod["status"] not in ACTIVE:
            record["ended"] = True
            return
        flow, template, profile = record["signature"][:3]
        graphs = record.pop("graphs", [])
        ident = pod["id"]
        if ident not in self.transfers:
            state = self.transfers[ident] = {"workflow": flow}
            if template == "comfy":
                self.editor_passwords[ident] = record.pop("password")
                state["hasPassword"] = True
                if profile == H3:
                    state.update(h3=True, models="waiting")
            elif profile:
                state["models"] = "waiting"
            if graphs:
                state["transfer"] = "waiting"
                task = asyncio.create_task(self.install(ident, graphs, template == "ready"))
                self.tasks.add(task)
                task.add_done_callback(self.tasks.discard)

    async def install(self, ident, graphs, preload):
        state = self.transfers[ident]
        names = []
        for _ in range(120):
            try:
                pod = await self.call("pods/" + ident)
                if pod["status"] in ("ERROR", "TERMINATED", "EXITED"):
                    break
                if pod["status"] == "RUNNING":
                    while len(names) < len(graphs):
                        key, encoded = graphs[len(names)]
                        names.append(await self.write_graph(ident, encoded, key))
                    state.update(transfer="done", filename=", ".join(names))
                    if preload:
                        state.update(preload=[n[:-5] for n in names], preloadAt=int(time.time()))
                    return
            except Problem as error:
                if error.status == 403:
                    break
            await asyncio.sleep(15)
        state["transfer"] = "error"

    async def execute(self, ident, args):
        result = await self.call(f"pods/{ident}/exec", {"command": ["python3", "-c", *args], "timeoutSeconds": 12})
        require(result.get("exitCode") == 0 and not result.get("timedOut"),
                "Не удалось выполнить операцию. Проверьте готовность ComfyUI и права ключа.", 502)
        return result.get("stdout", "").strip()

    async def write_graph(self, ident, encoded, key=None):
        filename = (key or "Muse-" + uid()[:8]) + ".json"
        await self.execute(ident, [
            "import sys,base64,zlib,pathlib; root=pathlib.Path('/workspace/runpod-slim/ComfyUI'); "
            "p=(root if root.is_dir() else pathlib.Path('/workspace/ComfyUI'))/'user/default/workflows'; "
            "assert p.parents[2].is_dir(); "
            "p.mkdir(exist_ok=True,parents=True); "
            "target=p/sys.argv[1]; data=zlib.decompress(base64.b64decode(''.join(sys.argv[2:]))); "
            "target.open('xb').write(data) if not target.exists() else sys.exit(int(target.read_bytes()!=data))",
            filename, *[encoded[i:i+4000] for i in range(0, len(encoded), 4000)]])
        return filename

    async def model_status(self, ident):
        state = self.transfers.get(ident, {})
        if state.get("models") != "waiting" or time.monotonic() < self.install_checks.get(ident, 0):
            return
        self.install_checks[ident] = time.monotonic() + 15
        try:
            if state.get("h3"):
                status = await self.execute(ident, [
                    "from pathlib import Path; p=Path('/workspace/muse-h3'); log=p/'install.log'; "
                    "names={line for line in log.read_text().splitlines() if line.startswith('verified ')} "
                    "if log.exists() else set(); "
                    "print('error' if (p/'failed').exists() else 'done' if (p/'done').exists() else len(names))"])
                if status in ("done", "error"):
                    state["models"] = status
                elif len(status) == 1 and status in "0123456789":
                    state["verifiedModels"] = int(status)
                return
            status = await self.execute(ident, [
                "import os; f=open('/workspace/install.log','rb'); "
                "f.seek(max(0,os.fstat(f.fileno()).st_size-16384)); text=f.read(); "
                "print('done' if b'Downloads:' in text and b'0 failed' in text else "
                "'error' if b'Install aborted:' in text or b'ComfyUI did not start' in text else 'waiting')"])
            if status in ("done", "error"):
                state["models"] = status
        except Problem as error:
            if error.status == 403:
                state["models"] = "unknown"

    async def upload(self, ident, data, hf_token, check):
        if data["action"] == "graph":
            return {"filename": await self.write_graph(ident, encode_graph(data.get("graph")))}

        url, filename = hub_file(data.get("url"))
        if hf_token:
            url = await hub_request(hf_token, url)
        check()
        job = uid()
        worker = (ROOT / "pod_lora.py").read_text(encoding="utf-8")
        await self.execute(ident, [
            "import subprocess as sp,sys; sp.Popen([sys.executable,'-c',*sys.argv[1:]],"
            "stdin=sp.DEVNULL,stdout=sp.DEVNULL,stderr=sp.DEVNULL,start_new_session=True)",
            worker, url, filename, job])
        self.jobs[job] = ident
        return {"job": job, "filename": filename}

    async def action(self, data, check, hf_token):
        action = data.get("action")
        ident = data.get("id")
        require(isinstance(ident, str) and re.fullmatch("[a-zA-Z0-9-]{1,80}", ident))
        if action == "progress":
            job = data.get("job")
            require(isinstance(job, str) and self.jobs.get(job) == ident)
            status = await self.execute(ident, [
                "from pathlib import Path; import sys; f=Path('/tmp/muse-'+sys.argv[1]); "
                "print(f.read_text() if f.exists() else '0')", job])
            require(status in ("done", "error", "exists") or re.fullmatch("[0-9]{0,12}", status),
                    "Нет статуса загрузки.", 502)
            return {"status": status or "0"}
        require(action in ("stop", "lora", "graph"))
        pod = pod_info(await self.call("pods/" + ident))
        require(pod["id"] == ident, "Под изменился. Обновите список.", 409)
        check()
        if action == "stop":
            require(pod["canStop"] and data.get("startedAt") == pod["startedAt"],
                    "Статус изменился. Обновите список.", 409)
            return pod_info(await self.call(f"pods/{ident}/action", {"action": "stop"}))
        require(pod["status"] == "RUNNING" and pod["comfy"], "Дождитесь запуска пода ComfyUI.", 409)
        return await self.upload(ident, data, hf_token, check)


class Runpod:
    def __init__(self, db):
        self.library = Library(db)
        self.files = bundled_graphs()
        self.secrets = SecretStore(db)
        runpod = self.secrets.load("Runpod")
        hub = self.secrets.load("Hugging Face")
        self.client = Client(runpod["key"]) if runpod else None
        self.hf_token = hub["key"] if hub else None
        self.hub = hub["name"] if hub else None

    def available_graphs(self):
        graphs = dict(self.files)
        for row in self.library.list():
            profile = row["profile"]
            if (profile not in graphs and row["file"] == GRAPH_FILES.get(profile)
                    and row["memory"] == WORKFLOWS[profile]):
                graphs[profile] = self.library.get(row["id"])["graph"]
        # Replacements take precedence without modifying the original JSON files.
        graphs.update(self.library.replacements())
        return graphs

    async def handle(self, data, check, login):
        action = data.get("action")
        if action in ("library", "saveFlow", "deleteFlow", "resetFlow"):
            result = {} if action == "library" else self.library.change(login, data)
            return dict(result, flows=self.library.list(), presets=self.library.presets(),
                        bundled=list(self.available_graphs()))
        client = self.client
        warning = {"unreadable": sorted(self.secrets.unreadable)} if self.secrets.unreadable else {}
        if action == "hubConnect":
            token = data.get("key")
            require(isinstance(token, str) and re.fullmatch("hf_[A-Za-z0-9_-]{8,500}", token),
                    "Проверьте токен Hugging Face.")
            name = await hub_request(token)
            check()
            require(self.hub is None, "Hugging Face уже подключён. Обновите страницу.", 409)
            self.secrets.save("Hugging Face", key=token, name=name)
            self.hf_token, self.hub = token, name
            return {"hub": name}
        if action == "hubDisconnect":
            require(self.hub and data.get("hub") == self.hub, "Подключение изменилось.", 409)
            self.secrets.remove("Hugging Face")
            self.hf_token = self.hub = None
            return {"hub": None}
        if action == "connect":
            new = Client(normalize_key(data.get("key")))
            state = (dict(await new.sessions(), connection=new.id, partial=True)
                     if data.get("partial") is True else await new.snapshot(True))
            check()
            require(self.client is None, "Runpod уже подключён. Обновите страницу.", 409)
            self.secrets.save("Runpod", key=new.key)
            self.client = new
            return dict(state, hub=self.hub)
        if action == "state" and client is None:
            return {"connection": None, "hub": self.hub, **warning}
        require(client and (action == "state" or data.get("connection") == client.id),
                "Подключение изменилось или истекло. Обновите страницу.", 409)
        if action == "disconnect":
            require(not client.lock.locked(), "Дождитесь окончания операции с подом.", 409)
            self.secrets.remove("Runpod")
            for task in client.tasks:
                task.cancel()
            self.client = None
            return {"connection": None, "hub": self.hub}
        if action == "state":
            if data.get("partial") is True:
                return {"connection": client.id, "hub": self.hub, "partial": True, **warning}
            try:
                state = await client.snapshot(data.get("catalog") is True or data.get("connection") != client.id,
                                              *configuration(data))
            except Problem as error:
                return {"connection": client.id, "hub": self.hub, "error": str(error), **warning}
            check()
            require(self.client is client, "Подключение изменилось. Обновите страницу.", 409)
            return dict(state, hub=self.hub, **warning)

        def current():
            check()
            require(self.client is client, "Подключение изменилось.", 409)

        if action in ("sessions", "balance", "locations", "volumes"):
            if action == "sessions":
                result = await client.sessions()
            elif action == "balance":
                balance = await client.call("billing/balance")
                result = {"balance": amount(balance.get("balanceAmount")), "billing": balance.get("billingMode")}
            elif action == "locations":
                result = {"locations": await client.locations()}
            else:
                result = {"volumes": await client.volumes()}
            current()
            return result

        if action == "editorPassword":
            ident = data.get("id")
            require(isinstance(ident, str) and ident in client.editor_passwords,
                    "Пароль недоступен. Откройте настройки пода в Runpod.", 404)
            return {"password": client.editor_passwords[ident]}

        if action == "startup":
            ident = data.get("id")
            require(isinstance(ident, str) and re.fullmatch("[a-zA-Z0-9-]{1,80}", ident))
            raw = await client.call("pods/" + ident)
            pod = pod_info(raw)
            require(pod["id"] == ident, "Под изменился. Обновите список.", 409)
            current()
            if pod["comfy"] and pod["status"] == "RUNNING":
                password = client.editor_passwords.get(ident)
                pod["editor"] = await comfy_status(ident, password) if password else await comfy_status(ident)
                pod["containerPending"] = (raw.get("runtime") is None and pod["editor"] == "waiting"
                                           and client.transfers.get(ident, {}).get("transfer") != "done")
                if not pod["containerPending"]:
                    await client.model_status(ident)
                if (pod["editor"] == "ready" and ident not in client.transfers
                        and pod["image"] == IMAGE.split("@")[0] and pod["workflow"] in WORKFLOWS):
                    filename = pod["workflow"] + ".json"
                    if await has_workflow(ident, filename):
                        client.transfers[ident] = {"transfer": "done", "filename": filename,
                                                   "preload": [pod["workflow"]], "preloadAt": int(time.time())}
            pod.update(client.transfers.get(ident, {}))
            current()
            return pod

        if action in ("catalog", "cpus"):
            result = ({"cpus": await client.cpus()} if action == "cpus" else
                      {"gpus": await client.catalog(*configuration(data))})
            current()
            return result

        async with client.lock:
            current()
            if action != "progress":
                require(data.get("confirm") is True, "Подтвердите действие.")
            if action == "create":
                flow = data.get("workflow")
                require(isinstance(flow, str))
                custom = None if flow in WORKFLOWS else self.library.get(flow)
                minimums = dict(WORKFLOWS)
                minimums.update({p["id"]: p["memory"] for p in self.library.presets()})
                return await client.create(data, current, custom, self.available_graphs(), minimums)
            return await client.action(data, current, self.hf_token)
