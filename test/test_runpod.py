import asyncio
import base64
import io
import json
import struct
import tempfile
import unittest
import zlib
from pathlib import Path
from unittest.mock import patch

import accounts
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
    "secure": True, "price": {"secure": 1.09}, "availability": "HIGH",
}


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
        self.db = accounts.connect(Path(temp.name) / "db")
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

    async def test_shared_key_and_safe_projection(self):
        auth = await self.connect()
        state = await self.request("state")
        self.assertEqual(state["connection"], auth["connection"])
        self.assertEqual(state["balance"], 11.5)
        self.assertEqual([gpu["id"] for gpu in state["gpus"]], ["L40S"])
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
        self.assertEqual(payload["env"], {"WORKFLOW_ID": "ofm_nsfw"})
        self.assertEqual(payload["ports"], ["8188/http"])
        limited = dict(args, requestId=uid(), minutes=30)
        await self.request("create", **limited)
        self.assertIn("stopAt", self.requests[-1][1])
        previous = self.requests[-1]
        await self.request("create", **limited)
        self.assertEqual(self.requests[-1], previous)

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
