import asyncio
import base64
import io
import json
import os
import struct
import tempfile
import unittest
import zipfile
import zlib
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import accounts
from pipelines.h3 import boot, install
import pod_lora
import runpod
from common import Problem, uid


POD = {
    "id": "testpod", "name": "Demo", "status": "RUNNING", "ports": ["8188/http"],
    "actions": ["stop"], "cost": 1.09, "gpu": {"id": "L40S", "count": 1},
    "startedAt": "2026-01-01T10:00:00Z", "env": {"PASSWORD": "test-secret", "WORKFLOW_ID": "animator_v21"},
}
GPU = {
    "id": "L40S", "name": "L40S", "manufacturer": "NVIDIA", "memory": 48,
    "maxCount": {"secure": 4}, "minRam": 94, "minVcpuCount": 16,
    "dataCenters": [{"id": "EU-NL-1", "name": "Netherlands", "availability": "HIGH"}],
    "cudaVersions": [{"available": True, "version": "13.2"}, {"available": False, "version": "13.1"}],
    "secure": True, "price": {"secure": 1.09}, "availability": "HIGH",
}


class ConnectionTests(unittest.IsolatedAsyncioTestCase):
    def test_h3_boot_starts_weights_before_comfy_and_preserves_userdata(self):
        payload = {"env": {}}
        runpod.h3_setup(payload)
        with tempfile.TemporaryDirectory() as tmp:
            workspace = Path(tmp)
            package = workspace / "trusted"
            root = workspace / "runpod-slim/ComfyUI"
            state = workspace / "muse-h3"
            state.mkdir()
            (state / "done").touch()
            existing = root / "input/example.png"
            existing.parent.mkdir(parents=True)
            existing.write_bytes(b"untouched")
            order = []

            def start_download(args, **kw):
                self.assertEqual(args[-2:], [str(root), str(state)])
                self.assertTrue((root / "custom_nodes/muse_h3_fps/__init__.py").is_file())
                self.assertTrue((root / "custom_nodes/muse_h3_monitor/web/monitor.js").is_file())
                self.assertFalse((state / "done").exists())
                self.assertFalse(any(k.startswith("MUSE_H3_BUNDLE_") for k in os.environ))
                order.append("download")

            with patch.dict(os.environ, payload["env"]), patch("tempfile.mkdtemp", return_value=str(package)), \
                    patch("subprocess.Popen", side_effect=start_download), \
                    patch("os.execv", side_effect=lambda path, args: order.append(path)):
                boot.launch(workspace, "/start.sh")
            self.assertEqual(order, ["download", "/start.sh"])
            self.assertEqual(existing.read_bytes(), b"untouched")
            self.assertFalse((state / "failed").exists())

    def test_h3_readiness_requires_editor_catalog_and_all_weights(self):
        nodes = dict.fromkeys(["MuseH3Finish", "MuseH3Prepare", "MuseH3Canvas"], {})
        records = [{"name": "weights.safetensors"}]
        responses = [io.BytesIO(json.dumps(data).encode()) for data in
                     (nodes, {**nodes, "UNETLoader": ["weights.safetensors"]})]
        with patch.object(install, "urlopen", side_effect=responses) as get, patch.object(install.time, "sleep"):
            install.wait_for_editor(records)
        self.assertEqual(get.call_count, 2)

    async def test_comfy_probe_rejects_proxy_pages_and_never_uses_a_key(self):
        async def chunks(body):
            yield body

        with patch("aiohttp.ClientSession") as session:
            get = session.return_value.__aenter__.return_value.get = MagicMock()
            response = get.return_value.__aenter__.return_value
            response.content.iter_chunked = MagicMock()
            for code, mime, body, expected in [
                (503, "text/html", b"", "waiting"), (403, "text/html", b"", "restricted"),
                (200, "text/html", b"<html>proxy</html>", "waiting"),
                (200, "application/json", b"{}", "waiting"),
                (200, "application/json", b'{"system": {}, "devices": []}', "ready"),
            ]:
                response.status, response.content_type = code, mime
                response.content.iter_chunked.return_value = chunks(body)
                self.assertEqual(await runpod.comfy_status("testpod"), expected)
            get.assert_called_with("https://testpod-8188.proxy.runpod.net/system_stats", allow_redirects=False)

    async def test_runpod_uses_system_proxy_and_keeps_secret_in_header(self):
        with patch("aiohttp.ClientSession") as session:
            request = session.return_value.__aenter__.return_value.request = MagicMock()
            response = request.return_value.__aenter__.return_value
            response.status = 200
            response.json.return_value = {"pods": []}
            result = await runpod.Client("example-test-key").call("pods")
            self.assertEqual(result, {"pods": []})
            self.assertTrue(session.call_args.kwargs["trust_env"])
            self.assertEqual(request.call_args.args, ("GET", "https://api.runpod.io/v2/pods"))
            self.assertEqual(request.call_args.kwargs["headers"]["Authorization"], "Bearer example-test-key")
            self.assertFalse(request.call_args.kwargs["allow_redirects"])

    def test_errors_distinguish_network_token_and_permission(self):
        response = SimpleNamespace(status=403, content_type="text/html", headers={"CF-Ray": "example"})
        blocked = runpod.access_error(response, "pods", False)
        self.assertEqual(blocked.status, 502)
        self.assertIn("Cloudflare", str(blocked))
        response.content_type = "application/json"
        for path, write, scope in [("pods", False, "pods:read"), ("pods", True, "pods:write"),
                                   ("billing/balance", False, "billing:read"), ("catalog/gpus", False, "catalog:read")]:
            self.assertIn(scope, str(runpod.access_error(response, path, write)))
        response.status = 401
        denied = runpod.access_error(response, "pods", False)
        self.assertIn("401", str(denied))
        self.assertNotEqual(denied.status, 401)  # Keep the Muse session signed in.

    def test_pasted_key_formats(self):
        for value in ["Bearer example-test-key", ' RUNPOD_API_KEY="example-test-key" ',
                      "example-test-key This key expires on 30 Jan 2027."]:
            self.assertEqual(runpod.normalize_key(value), "example-test-key")
        for value in ["hf_example-invalid", "two keys at once", " ", None]:
            with self.assertRaises(Problem):
                runpod.normalize_key(value)


class RunpodTests(unittest.IsolatedAsyncioTestCase):
    def test_worker_accepts_complete_files_only_and_never_replaces(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root)
            (path / "models").mkdir()
            header = json.dumps({"layer": {"data_offsets": [0, 4], "dtype": "F32", "shape": [1]}}).encode()
            model = struct.pack("<Q", len(header)) + header + bytes(4)
            def local(p):
                return path / ("models/loras" if p.endswith("loras") else Path(p).name)
            with patch("pod_lora.Path", side_effect=local), patch("urllib.request.build_opener") as opener:
                opener.return_value.open.side_effect = [io.BytesIO(model[:-1]), io.BytesIO(model)]
                target = path / "models/loras/test.safetensors"
                for expected in ["error", "done", "exists"]:
                    pod_lora.download("https://huggingface.co/example", target.name, "mock")
                    self.assertEqual((path / "muse-mock").read_text(), expected)
                    self.assertEqual(target.exists(), expected != "error")
                self.assertEqual(target.read_bytes(), model)
                self.assertEqual(list(target.parent.glob("*.part")), [])

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "db"
        self.enterContext(patch.dict(os.environ, MUSE_CONNECTION_KEY_FILE=""))
        self.db = accounts.connect(self.path)
        self.addCleanup(self.db.close)
        self.provider = runpod.Runpod(self.db)
        self.requests = []
        self.enterContext(patch("runpod.Client.call", side_effect=self.api))
        self.enterContext(patch("aiohttp.ClientSession", side_effect=AssertionError("network forbidden")))

    async def api(self, path, payload=None, params=None, request_id=None):
        self.requests.append((path, payload, params, request_id))
        if path == "pods" and not payload:
            if "cursor" not in params:
                return {"pods": [], "pagination": {"hasNextPage": True, "nextCursor": "page2"}}
            return {"pods": [POD]}
        if path == "billing/balance":
            return {"balanceAmount": 11.5, "billingMode": "PREPAID"}
        if path == "catalog/datacenters":
            return {"dataCenters": [{"id": "EU-NL-1", "compliance": ["GDPR"], "networkVolumeTypes": ["STANDARD"],
                                     "podDiskPrice": {"containerDiskPerGbMonth": 0.1}}]}
        if path == "network-volumes":
            return {"networkVolumes": [{"id": "vol", "name": "Models", "dataCenter": "EU-NL-1", "size": 50},
                                       {"id": "other", "name": "Data", "dataCenter": "US-TX-4", "size": 50}]}
        if path == "catalog/gpus":
            return {"gpus": [GPU, dict(GPU, id="busy", availability="NONE")]}
        if path == "pods/testpod/action":
            return dict(POD, status="EXITED", actions=["start"])
        if path == "pods/testpod/exec":
            return {"exitCode": 0, "stdout": "done"}
        if path in ("pods/testpod", "pods"):
            return POD
        raise AssertionError(path)

    async def request(self, action, user="second", **data):
        return await self.provider.handle(dict(data, action=action), lambda: None, user)

    async def connect(self):
        state = await self.request("connect", user="first", key="fake-runpod-key")
        return {"connection": state["connection"], "confirm": True}

    async def test_startup_checks_account_and_editor_separately(self):
        auth = await self.connect()
        with patch("runpod.comfy_status", return_value="ready") as probe:
            with self.assertRaises(Problem):
                await self.request("startup", id="../bad", **auth)
            with self.assertRaises(Problem):
                await self.request("startup", id="testpod", connection="other")
            with patch.dict(POD, status="STARTING"):
                starting = await self.request("startup", id="testpod", **auth)
                self.assertNotIn("editor", starting)
            probe.assert_not_awaited()
            ready = await self.request("startup", id="testpod", **auth)
            probe.assert_awaited_once_with("testpod")
            self.assertEqual(ready["editor"], "ready")
            self.assertNotIn("test-secret", json.dumps(ready))

    async def test_shared_key_and_safe_projection(self):
        auth = await self.connect()
        state = await self.request("state")
        self.assertEqual(state["connection"], auth["connection"])
        self.assertEqual(state["balance"], 11.5)
        self.assertEqual([gpu["id"] for gpu in state["gpus"] if gpu["stock"] != "NONE"], ["L40S"])
        self.assertEqual(state["gpus"][0]["cuda"], ["13.2"])
        self.assertTrue(state["locations"][0]["gdpr"])
        self.assertTrue(state["locations"][0]["network"])
        self.assertEqual(state["volumes"][0]["size"], 50)
        self.assertEqual(state["pods"][0]["workflow"], "animator_v21")
        self.assertNotIn("test-secret", json.dumps(state))
        self.assertNotIn("fake-runpod-key", json.dumps(state))
        with self.assertRaises(Problem):
            await self.request("stop", **auth, id="../testpod")
        with self.assertRaises(Problem):
            await self.request("stop", **auth, id="testpod", startedAt="stale")
        stopped = await self.request("stop", **auth, id="testpod", startedAt=POD["startedAt"])
        self.assertEqual(stopped["status"], "EXITED")
        self.assertEqual(self.requests[-1][1], {"action": "stop"})
        await self.request("disconnect", **auth)
        self.assertIsNone((await self.request("state", user="first"))["connection"])
        with self.assertRaises(Problem):
            await self.request("stop", **auth, id="testpod", startedAt=POD["startedAt"])

    def restart(self):
        self.db.close()
        self.db = accounts.connect(self.path)
        self.addCleanup(self.db.close)
        self.provider = runpod.Runpod(self.db)

    async def test_encrypted_connections_survive_restart_until_disconnected(self):
        auth = await self.connect()
        with patch("runpod.hub_request", return_value="owner"):
            await self.request("hubConnect", key="hf_dummy_token")
        self.requests.clear()
        self.restart()
        self.assertEqual(self.requests, [])
        state = await self.request("state", partial=True)
        self.assertNotEqual(state["connection"], auth["connection"])
        self.assertEqual(state["hub"], "owner")
        self.assertEqual(self.provider.client.key, "fake-runpod-key")
        self.assertEqual(self.provider.hf_token, "hf_dummy_token")
        for secret in ("fake-runpod-key", "hf_dummy_token"):
            self.assertNotIn(secret, json.dumps(state))
            self.assertNotIn(secret.encode(), self.path.read_bytes())
        with self.assertRaises(Problem):
            await self.request("disconnect", **auth)
        await self.request("disconnect", connection=state["connection"])
        self.restart()
        self.assertEqual(await self.request("state"), {"connection": None, "hub": "owner"})
        await self.request("hubDisconnect", hub="owner")
        self.restart()
        self.assertEqual(await self.request("state"), {"connection": None, "hub": None})
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM provider_secrets").fetchone()[0], 0)

    async def test_server_key_file_and_damaged_credentials(self):
        key = self.path.with_name("server.key")
        key.touch(mode=0o600)
        key.write_bytes(os.urandom(32))
        with patch.dict(os.environ, MUSE_CONNECTION_KEY_FILE=str(key)):
            self.restart()
            await self.connect()
            self.restart()
            self.assertEqual(self.provider.client.key, "fake-runpod-key")
            first = key.read_bytes()
            key.write_bytes(os.urandom(32))
            self.restart()
            self.assertEqual((await self.request("state"))["unreadable"], ["Runpod"])
            self.assertIsNone(self.provider.client)
            key.write_bytes(first)
            self.restart()
            self.assertEqual(self.provider.client.key, "fake-runpod-key")
            with self.db:
                self.db.execute("UPDATE provider_secrets SET encrypted=zeroblob(45)")
            self.restart()
            self.assertIsNone(self.provider.client)
            self.assertEqual((await self.request("state", partial=True))["unreadable"], ["Runpod"])
            await self.connect()
            self.assertNotIn("unreadable", await self.request("state", partial=True))

    async def test_failed_validation_or_storage_does_not_connect(self):
        with patch("runpod.Client.sessions", side_effect=Problem(403, "denied")), self.assertRaises(Problem):
            await self.request("connect", key="fake-runpod-key", partial=True)
        with patch("runpod.hub_request", side_effect=Problem(403, "denied")), self.assertRaises(Problem):
            await self.request("hubConnect", key="hf_dummy_token")
        with patch.dict(os.environ, MUSE_CONNECTION_KEY_FILE=str(self.path.with_name("missing"))):
            self.restart()
            with self.assertRaises(Problem):
                await self.connect()
            self.assertIsNone(self.provider.client)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM provider_secrets").fetchone()[0], 0)

    async def test_partial_state_is_local_and_sections_are_independent(self):
        auth = await self.connect()
        self.requests.clear()
        info = await self.request("state", partial=True, **auth)
        self.assertTrue(info["partial"])
        self.assertEqual(self.requests, [])
        self.assertEqual((await self.request("sessions", **auth))["maxActive"], 2)
        self.assertTrue(all(path == "pods" for path, *_ in self.requests))
        self.assertEqual((await self.request("balance", **auth))["balance"], 11.5)
        self.assertTrue((await self.request("locations", **auth))["locations"][0]["gdpr"])
        self.assertEqual((await self.request("volumes", **auth))["volumes"][0]["size"], 50)

    async def test_ambiguous_request_reserves_slot_and_fails_closed(self):
        auth = await self.connect()
        args = dict(auth, workflow="ofm_nsfw", gpu="L40S", rate=1.09)
        writes = []
        async def uncertain(path, payload=None, **kw):
            if path == "pods" and payload:
                writes.append(payload)
                raise Problem(502, "HTTP 400")
            return await self.api(path, payload, **kw)
        with patch.object(self.provider.client, "call", side_effect=uncertain), patch("runpod.asyncio.sleep"):
            for name in ("studio", "studio", "different"):
                with self.assertRaises(Problem):
                    await self.request("create", **args, name=name, requestId=uid())
            self.assertEqual(len(writes), 1)
            self.assertEqual((await self.request("sessions", **auth))["pending"], 1)

    async def test_create_resolves_http_400_when_pod_appears_and_reuses_it(self):
        auth = await self.connect()
        args = dict(auth, workflow="ofm_nsfw", gpu="L40S", rate=1.09, requestId=uid())
        live = []
        writes = []
        async def late(path, payload=None, **kw):
            if path != "pods":
                return await self.api(path, payload, **kw)
            if payload is None:
                return {"pods": live}
            writes.append(payload)
            live.append(dict(POD, id="late", env=payload["env"], name=payload["name"]))
            raise Problem(502, "Runpod вернул HTTP 400. Обновите список подов.")
        with patch.object(self.provider.client, "call", side_effect=late):
            result = await self.request("create", **args)
            self.assertEqual(result["id"], "late")
            again = await self.request("create", **dict(args, requestId=uid()))
            self.assertEqual(again["id"], "late")
            self.assertEqual(len(writes), 1)

    async def test_two_slots_shared_between_logins_include_starting_and_unlisted(self):
        auth = await self.connect()
        args = dict(auth, workflow="ofm_nsfw", gpu="L40S", rate=1.09)
        pending = dict(POD, id="first", status="PROVISIONING")
        writes = []
        async def lag(path, payload=None, **kw):
            if path != "pods":
                return await self.api(path, payload, **kw)
            if not payload:
                return {"pods": [pending, dict(POD, id="old", status="EXITED")]}
            writes.append(payload)
            return dict(POD, id="second", name=payload["name"], env=payload["env"])
        with patch.object(self.provider.client, "call", side_effect=lag):
            results = await asyncio.gather(*(self.request("create", user=k, name=k, requestId=uid(), **args)
                                             for k in ("first", "second")), return_exceptions=True)
            self.assertEqual(len(writes), 1)
            self.assertEqual(sum(isinstance(r, Problem) and r.status == 409 for r in results), 1)

    async def test_create_rechecks_price_and_confirmation_and_uses_optional_deadline(self):
        auth = await self.connect()
        args = dict(auth, workflow="ofm_nsfw", gpu="L40S", rate=1.09, requestId=uid())
        for invalid in [dict(rate=0.1), dict(confirm=False), dict(minutes=-1), dict(gpu="busy")]:
            with self.assertRaises(Problem):
                await self.request("create", **(args | invalid))
        self.assertFalse(any(path == "pods" and body for path, body, *_ in self.requests))
        await self.request("create", **args)
        payload = self.requests[-1][1]
        self.assertNotIn("stopAt", payload)
        self.assertEqual(payload["env"]["WORKFLOW_ID"], "ofm_nsfw")
        self.assertEqual(payload["env"]["MUSE_LAUNCH_ID"], args["requestId"])
        self.assertEqual(payload["ports"], ["8188/http"])
        limited = dict(args, requestId=uid(), minutes=30)
        await self.request("create", **limited)
        self.assertIn("stopAt", self.requests[-1][1])
        previous = sum(path=="pods" and bool(body) for path, body, *_ in self.requests)
        result = await self.request("create", **limited)
        self.assertTrue(result["duplicate"])
        self.assertEqual(sum(path=="pods" and bool(body) for path, body, *_ in self.requests), previous)

    async def test_region_volume_and_template_are_checked_before_paid_launch(self):
        auth = await self.connect()
        args = dict(auth, name="studio", workflow="animator_v21", gpu="L40S", rate=1.09,
                    template="comfy", count=2, disk=150, diskPrice=0.1, center="EU-NL-1", volume="vol", requestId=uid())
        for invalid in [dict(volume="other"), dict(center="US-TX-4"), dict(center=None), dict(disk=-1), dict(diskPrice=0.01),
                        dict(count=5), dict(count=True), dict(template="custom"), dict(name="  ")]:
            with self.assertRaises(Problem):
                await self.request("create", **(args | invalid))
        self.assertFalse(any(path == "pods" and body for path, body, *_ in self.requests))
        await self.request("create", **args)
        payload = self.requests[-1][1]
        params = next(r[2] for r in reversed(self.requests) if r[0] == "catalog/gpus")
        self.assertEqual(params["minCudaVersion"], "13.2")
        self.assertEqual(params["count"], 2)
        self.assertEqual(payload["gpu"], {"id": "L40S", "minCudaVersion": "13.2", "count": 2})
        self.assertEqual(payload["dataCenterIds"], ["EU-NL-1"])
        self.assertEqual(payload["mounts"], {"network": [{"volumeId": "vol", "path": "/workspace"}]})
        self.assertEqual(payload["name"], "studio")
        self.assertEqual(payload["disk"], 150)
        password = payload["env"]["COMFYUI_PASSWORD"]
        self.assertGreaterEqual(len(password), 12)
        self.assertNotIn(password, json.dumps(await self.request("state", **auth)))
        self.assertEqual((await self.request("editorPassword", id="testpod", **auth))["password"], password)
        with patch("runpod.comfy_status", return_value="ready") as probe:
            info = await self.request("startup", id="testpod", **auth)
            probe.assert_awaited_once_with("testpod", password)
            self.assertTrue(info["hasPassword"])
            self.assertNotIn(password, json.dumps(info))
        self.assertEqual(payload["image"], "runpod/comfyui:4.1.1-comfyuiv0.46.0-cuda13.2")

    async def test_h3_installs_bundled_graph_and_trusted_nodes_only(self):
        auth = await self.connect()
        args = dict(auth, workflow=runpod.H3, gpu="L40S", rate=1.09, requestId=uid(),
                    template="comfy", disk=150)
        with self.assertRaises(Problem):
            await self.request("create", **args)
        with patch.dict(GPU, memory=96):
            for change in (dict(template="ready"), dict(count=2), dict(disk=149), dict(bundle=True)):
                with self.assertRaises(Problem):
                    await self.request("create", **(args | change))
            pod = await self.request("create", **args)
        payload = self.requests[-1][1]
        self.assertEqual(payload["image"], runpod.H3_IMAGE)
        self.assertEqual(payload["env"]["WORKFLOW_ID"], runpod.H3)
        self.assertEqual(payload["gpu"]["minRamPerGpu"], 80)
        self.assertNotIn(payload["env"]["COMFYUI_PASSWORD"], json.dumps(pod))
        await asyncio.gather(*self.provider.client.tasks)
        graph, = [body["command"] for path, body, *_ in self.requests if path.endswith("/exec")]
        self.assertEqual(graph[3], runpod.H3_FILE)
        workflow = json.loads(zlib.decompress(base64.b64decode("".join(graph[4:]))))
        nodes = {n["id"]: n for n in workflow["nodes"]}
        for ident in (718, 727, 174):
            self.assertFalse(nodes[ident]["widgets_values"][0])
        self.assertIn("<Picture 2>", nodes[138]["widgets_values"][0])
        self.assertEqual(payload["entrypoint"][-3:], ["/usr/bin/python3", "-I", "-c"])
        compile(payload["cmd"][0], "<installer>", "exec")
        encoded = "".join(v for k, v in sorted(payload["env"].items()) if k.startswith("MUSE_H3_BUNDLE_"))
        with zipfile.ZipFile(io.BytesIO(base64.b64decode(encoded))) as bundle:
            self.assertEqual(set(bundle.namelist()), {"models.json", "install.py", "muse_h3_fps/__init__.py",
                "muse_h3_monitor/__init__.py", "muse_h3_monitor/web/monitor.js"})
            self.assertEqual(len(json.loads(bundle.read("models.json"))), 9)
        with patch("runpod.comfy_status", return_value="ready"):
            info = await self.request("startup", id="testpod", **auth)
        self.assertEqual(info["models"], "done")
        self.assertTrue(info["hasPassword"])
        self.assertEqual(info["filename"], runpod.H3_FILE)
        self.assertNotIn("preload", info)

    async def test_two_ofm_tabs_install_before_link(self):
        graph = {"nodes": [{"type": "Test"}]}
        with tempfile.TemporaryDirectory() as directory:
            for name in runpod.GRAPH_FILES.values():
                (Path(directory) / name).write_text(json.dumps(graph))
            with patch.dict("os.environ", MUSE_RUNPOD_WORKFLOWS=directory):
                self.provider.files = runpod.bundled_graphs()
        self.assertCountEqual((await self.request("library"))["bundled"], ["animator_v21", "ofm_nsfw", runpod.H3])
        auth = await self.connect()
        args = dict(auth, workflow="ofm_nsfw", gpu="L40S", rate=1.09, requestId=uid(), bundle=True, template="ready")
        with patch.dict(GPU, memory=24), self.assertRaises(Problem):
            await self.request("create", **args)
        pod = await self.request("create", **args)
        self.assertNotIn("preload", pod)
        self.assertEqual(self.requests[-1][1]["env"]["WORKFLOW_ID"], "animator_v21,ofm_nsfw")
        await asyncio.gather(*self.provider.client.tasks)
        commands = [payload["command"] for path, payload, *_ in self.requests if path.endswith("/exec")]
        self.assertEqual([cmd[3] for cmd in commands], ["animator_v21.json", "ofm_nsfw.json"])
        for command in commands:
            compile(command[2], "<pod>", "exec")
        with patch("runpod.comfy_status", return_value="ready"):
            info = await self.request("startup", id="testpod", **auth)
        self.assertEqual(info["preload"], ["animator_v21", "ofm_nsfw"])
        self.assertEqual(info["workflow"], "ofm_nsfw")
        self.assertEqual(info["models"], "done")
        with self.assertRaises(Problem):
            await self.request("editorPassword", id="testpod", **auth)

    async def test_builtin_edits_preserve_and_restore_the_graph(self):
        ident = "animator_v21"
        original = runpod.encode_graph({"nodes": [{"type": "Test"}]})
        self.provider.files = {ident: original, "ofm_nsfw": original}
        meta = dict(id=ident, name="Studio", kind="Dance", time="15 min", memory=48, description="Notes")
        await self.request("saveFlow", **meta)
        self.assertEqual(self.provider.available_graphs()[ident], original)
        updated = {"nodes": [{"type": "LoadImage"}]}
        await self.request("saveFlow", user="first", file="dance.json", graph=updated, **meta)
        meta.update(description="Changed", memory=64)
        await self.request("saveFlow", **meta)
        with self.assertRaises(Problem):
            await self.request("saveFlow", file="broken.json", graph={"nodes": []}, **meta)
        preset, = (await self.request("library"))["presets"]
        self.assertEqual(preset, dict(meta, file="dance.json"))
        self.assertEqual(self.provider.available_graphs()[ident], runpod.encode_graph(updated))
        auth = await self.connect()
        for bundle in (True, False):
            with self.assertRaises(Problem):
                await self.request("create", **auth, workflow=ident, gpu="L40S", rate=1.09,
                                   requestId=uid(), bundle=bundle, template="ready", attach=True)
        for action, confirm in (("deleteFlow", True), ("resetFlow", False)):
            with self.assertRaises(Problem):
                await self.request(action, id=ident, confirm=confirm)
        self.assertEqual((await self.request("resetFlow", id=ident, confirm=True))["presets"], [])
        self.assertEqual(self.provider.available_graphs()[ident], original)

    async def test_builtin_without_file_can_receive_a_new_graph(self):
        meta = dict(id="animator_v25", name="Studio", kind="Dance", time="15 min", memory=48, description="")
        result = await self.request("saveFlow", **meta)
        self.assertNotIn(meta["id"], result["bundled"])
        graph = {"nodes": [{"type": "LoadImage"}]}
        await self.request("saveFlow", **meta, file="new.json", graph=graph)
        await self.request("saveFlow", **dict(meta, description="Edited"))
        auth = await self.connect()
        await self.request("create", **auth, workflow=meta["id"], gpu="L40S", rate=1.09,
                           requestId=uid(), attach=True, template="ready")
        await asyncio.gather(*self.provider.client.tasks)
        command = self.requests[-1][1]["command"]
        self.assertEqual(command[3], "animator_v25.json")
        self.assertEqual(json.loads(zlib.decompress(base64.b64decode("".join(command[4:])))), graph)

    async def test_shared_custom_flow_transferred_after_launch(self):
        graph = {"nodes": [{"id": 1, "type": "LoadImage"}]}
        flow = await self.request("saveFlow", user="first", name="Studio", graph=graph,
                                  file="studio.json", memory=48, profile="animator_v25", description="demo")
        self.assertEqual((await self.request("library"))["flows"], flow["flows"])
        self.assertNotIn("graph", flow["flows"][0])
        auth = await self.connect()
        await self.request("create", **auth, workflow=flow["id"], gpu="L40S", rate=1.09, requestId=uid())
        await asyncio.gather(*self.provider.client.tasks)
        command = self.requests[-1][1]["command"]
        self.assertEqual(json.loads(zlib.decompress(base64.b64decode("".join(command[4:])))), graph)
        state = await self.request("state", **auth)
        self.assertEqual(state["pods"][0]["transfer"], "done")

    async def test_shared_private_hub_uses_temporary_link_and_never_passes_keys(self):
        auth = await self.connect()
        link = "https://huggingface.co/test/repo/blob/main/model.safetensors"
        with patch("runpod.hub_request", side_effect=["owner", "https://cdn-lfs.hf.co/signed"]) as hub:
            await self.request("hubConnect", user="first", key="hf_dummy_token")
            self.assertEqual((await self.request("state"))["hub"], "owner")
            result = await self.request("lora", **auth, id="testpod", url=link)
            hub.assert_awaited_with("hf_dummy_token", link.replace("/blob/", "/resolve/"))
        command = self.requests[-1][1]["command"]
        self.assertIn("https://cdn-lfs.hf.co/signed", command)
        self.assertNotIn("hf_dummy_token", str(command))
        self.assertNotIn("fake-runpod-key", str(command))
        self.assertLessEqual(max(map(len, command)), 4096)
        self.assertEqual((await self.request("progress", **auth, id="testpod", job=result["job"]))["status"], "done")
        for invalid in (link + "?token=bad", link.replace("huggingface.co", "localhost"),
                        link.replace("main/", "main/../"), link.replace(".safetensors", ".pt")):
            with self.assertRaises(Problem):
                await self.request("lora", **auth, id="testpod", url=invalid)
