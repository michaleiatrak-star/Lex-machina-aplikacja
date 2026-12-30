"""Backend safety checks without Paddle/ONNX dependencies or model downloads."""
import contextlib
import io
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import onnx_accel as accel


class Options:
    def __init__(self):
        self.config = {}

    def add_session_config_entry(self, key, value):
        self.config[key] = value


class Session:
    def __init__(self, fail=False):
        self.fail = fail
        self.calls = 0

    def get_inputs(self):
        return [SimpleNamespace(name="image")]

    def run(self, outputs, inputs):
        self.calls += 1
        if self.fail:
            raise RuntimeError("inference failed")
        return [inputs["image"]]


class BackendTests(unittest.TestCase):
    def test_coreml_session_uses_mlprogram_and_bounded_cpu_pools(self):
        seen = {}

        def create(path, **kwargs):
            seen.update(kwargs)
            return Session()

        ort = SimpleNamespace(
            get_available_providers=lambda: list(accel.PROVIDERS.values()),
            SessionOptions=Options, InferenceSession=create,
        )
        with patch.object(accel, "onnxruntime", return_value=ort), patch.object(accel.sys, "platform", "darwin"):
            accel.session_for(Path("recognizer.onnx"), accel.PROVIDERS["coreml"])
        options = seen["sess_options"]
        self.assertEqual(options.intra_op_num_threads, 1)
        self.assertEqual(options.inter_op_num_threads, 1)
        self.assertEqual(options.config["session.intra_op.allow_spinning"], "0")
        self.assertEqual(options.config["session.inter_op.allow_spinning"], "0")
        self.assertEqual(seen["providers"], [
            ("CoreMLExecutionProvider", {"ModelFormat": "MLProgram", "MLComputeUnits": "ALL"}),
            "CPUExecutionProvider",
        ])

    def test_openvino_reads_on_the_processor_and_goes_back_to_paddle(self):
        """The same calls as an ONNX session, full precision, no pinning; never reported as the card."""
        import sys
        import numpy as np
        seen = {}

        class Request:
            broken = False

            def infer(self, feed):
                if self.broken:
                    raise RuntimeError("inference failed")
                self.feed = feed

            def get_output_tensor(self, index):
                return SimpleNamespace(data=self.feed["x"])

        request = Request()
        model = SimpleNamespace(create_infer_request=lambda: request, inputs=[SimpleNamespace(get_any_name=lambda: "x")], outputs=[0])

        class Core:
            def compile_model(self, path, device, config):
                seen.update(config, device=device)
                return model

        with patch.dict(sys.modules, {"openvino": SimpleNamespace(Core=Core)}), patch.object(accel.OpenVinoSession, "core", None), \
                patch.dict(accel.os.environ, {"LEX_OCR_THREADS": "3", "LEX_OCR_ACCEL": "openvino"}), patch.object(accel, "run_failed", False):
            self.assertEqual(accel.wanted_provider(), "OpenVINO")
            self.assertIn("OpenVINO", accel.ON_PROCESSOR)
            runner = accel.OrtRunner(accel.session_for(Path("m.onnx"), "OpenVINO"), lambda x: ["paddle"], "m")
            page = np.ones((1, 2))
            first = runner([page])[0]
            page[:] = 7
            self.assertEqual(first.tolist(), [[1, 1]])
            request.broken = True
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(runner([page]), ["paddle"])
        self.assertEqual((seen["device"], seen["INFERENCE_NUM_THREADS"], seen["INFERENCE_PRECISION_HINT"], seen["ENABLE_CPU_PINNING"]), ("CPU", 3, "f32", False))

    def test_folded_page_reader_shares_the_card_session(self):
        session = Session()
        own = SimpleNamespace(model_name="PP-OCRv6_medium_rec", runner=accel.OrtRunner(session, lambda x: ["cpu"], "PP-OCRv6_medium_rec"))
        ocr = SimpleNamespace(paddlex_pipeline=SimpleNamespace(text_det_model=None, text_rec_model=own))
        second = SimpleNamespace(model_name="PP-OCRv6_medium_rec", runner=lambda x: ["cpu"])
        other = SimpleNamespace(model_name="UVDoc", runner=lambda x: ["cpu"])
        self.assertTrue(accel.share_runner(ocr, second))
        self.assertFalse(accel.share_runner(ocr, other))
        self.assertEqual(second.runner(["line"]), ["line"])
        self.assertEqual(session.calls, 1)
        self.assertEqual(other.runner(["line"]), ["cpu"])

    def test_a_network_that_left_the_card_is_reported(self):
        with patch.object(accel, "run_failed", False), contextlib.redirect_stderr(io.StringIO()):
            runner = accel.OrtRunner(Session(fail=True), lambda x: ["cpu"], "rec")
            self.assertEqual(runner(["line"]), ["cpu"])
            self.assertTrue(accel.run_failed)

    def test_directml_keeps_its_execution_contract(self):
        seen = {}
        ort = SimpleNamespace(
            get_available_providers=lambda: list(accel.PROVIDERS.values()),
            SessionOptions=Options, ExecutionMode=SimpleNamespace(ORT_SEQUENTIAL="sequential"),
            InferenceSession=lambda path, **kwargs: seen.update(kwargs),
        )
        with patch.object(accel, "onnxruntime", return_value=ort), patch.object(accel.sys, "platform", "win32"):
            accel.session_for(Path("detector.onnx"), accel.PROVIDERS["dml"])
        self.assertFalse(seen["sess_options"].enable_mem_pattern)
        self.assertEqual(seen["sess_options"].execution_mode, "sequential")
        self.assertEqual(seen["providers"], ["DmlExecutionProvider", "CPUExecutionProvider"])

    def test_detection_stays_off_coreml_and_orientation_stays_in_paddle(self):
        names = ["PP-OCRv6_medium_det", "PP-OCRv6_medium_rec", "latin_PP-OCRv5_mobile_rec", "PP-LCNet_x1_0_doc_ori"]
        fallback = lambda *, x: x
        models = [SimpleNamespace(runner=fallback) for _ in names]
        selected = []
        with tempfile.TemporaryDirectory() as temp:
            for name in names:
                (Path(temp) / (name + ".onnx")).touch()
            with patch.object(accel, "wanted_provider", return_value="CoreMLExecutionProvider"), \
                 patch.object(accel, "predictors", return_value=list(zip(names, models))), \
                 patch.object(accel, "session_for", side_effect=lambda path, provider: selected.append((path.stem, provider)) or Session()), \
                 contextlib.redirect_stderr(io.StringIO()) as log:
                self.assertEqual(accel.accelerate(object(), temp), "CoreMLExecutionProvider")
        self.assertIsInstance(models[0].runner, accel.OrtRunner)
        self.assertIs(models[3].runner, fallback)
        self.assertEqual(selected, [(names[0], "CPUExecutionProvider"), (names[1], "CoreMLExecutionProvider"), (names[2], "CPUExecutionProvider")])
        self.assertIn("LEX_OCR_ACCEL CoreMLExecutionProvider 1", log.getvalue())

    def test_detector_cpu_pool_is_bounded_by_worker_threads(self):
        seen = []
        ort = SimpleNamespace(
            get_available_providers=lambda: list(accel.PROVIDERS.values()),
            SessionOptions=Options,
            InferenceSession=lambda path, **kwargs: seen.append(kwargs) or Session(),
        )
        with patch.object(accel, "onnxruntime", return_value=ort), patch.object(accel.sys, "platform", "darwin"), \
             patch.object(accel.os, "cpu_count", return_value=10):
            for limit, expected in [("", 8), ("2", 2), ("1", 1), ("16", 8), ("invalid", 8)]:
                with patch.dict(accel.os.environ, {"LEX_OCR_THREADS": limit}):
                    accel.session_for(Path("PP-OCRv6_medium_det.onnx"), "CPUExecutionProvider")
                self.assertEqual(seen[-1]["sess_options"].intra_op_num_threads, expected)
                self.assertEqual(seen[-1]["providers"], ["CPUExecutionProvider"])
                self.assertFalse(seen[-1]["sess_options"].enable_cpu_mem_arena)
                self.assertFalse(seen[-1]["sess_options"].enable_mem_pattern)
            with patch.object(accel.os, "cpu_count", return_value=2), patch.dict(accel.os.environ, {"LEX_OCR_THREADS": "16"}):
                accel.session_for(Path("PP-OCRv6_medium_det.onnx"), "CPUExecutionProvider")
                self.assertEqual(seen[-1]["sess_options"].intra_op_num_threads, 2)

    def test_cpu_only_swap_does_not_claim_coreml_usage(self):
        model = SimpleNamespace(runner=lambda *, x: x)
        original = model.runner
        with tempfile.TemporaryDirectory() as temp:
            (Path(temp) / "latin_PP-OCRv5_mobile_rec.onnx").touch()
            with patch.object(accel, "wanted_provider", return_value="CoreMLExecutionProvider"), \
                 patch.object(accel, "predictors", return_value=[("latin_PP-OCRv5_mobile_rec", model)]), \
                 patch.object(accel, "session_for", return_value=Session()), \
                 contextlib.redirect_stderr(io.StringIO()) as log:
                self.assertIsNone(accel.accelerate(object(), temp))
        self.assertIs(model.runner, original)
        self.assertNotIn("LEX_OCR_ACCEL CoreMLExecutionProvider", log.getvalue())

    def test_failed_model_setup_leaves_original_runners(self):
        fallback = lambda *, x: x
        models = [SimpleNamespace(runner=fallback), SimpleNamespace(runner=fallback)]
        names = ["PP-OCRv6_medium_rec", "latin_PP-OCRv5_mobile_rec"]
        with tempfile.TemporaryDirectory() as temp:
            for name in names:
                (Path(temp) / (name + ".onnx")).touch()
            with patch.object(accel, "wanted_provider", return_value="CoreMLExecutionProvider"), \
                 patch.object(accel, "predictors", return_value=list(zip(names, models))), \
                 patch.object(accel, "session_for", side_effect=[Session(), RuntimeError("load failed")]), \
                 contextlib.redirect_stderr(io.StringIO()):
                self.assertIsNone(accel.accelerate(object(), temp))
        self.assertTrue(all(model.runner is fallback for model in models))

    def test_inference_failure_permanently_returns_to_paddle(self):
        calls = []
        session = Session(fail=True)
        runner = accel.OrtRunner(session, lambda *, x: calls.append(x) or ["paddle"], "rec")
        with contextlib.redirect_stderr(io.StringIO()) as log:
            self.assertEqual(runner(["first"]), ["paddle"])
            self.assertEqual(runner(["second"]), ["paddle"])
        self.assertEqual(session.calls, 1)
        self.assertEqual(calls, [["first"], ["second"]])
        self.assertIn("LEX_OCR_ACCEL_RUN_FAILED:rec", log.getvalue())

    def test_large_photo_uses_original_pixels_and_does_not_disable_smaller_pages(self):
        large = SimpleNamespace(shape=(1, 3, 4000, 3000))
        small = SimpleNamespace(shape=(1, 3, 2560, 1824))
        calls = []
        session = Session()
        runner = accel.OrtRunner(session, lambda *, x: calls.append(x) or ["paddle"], "PP-OCRv6_medium_det")
        with patch.object(accel.sys, "platform", "darwin"):
            self.assertEqual(runner([large]), ["paddle"])
            self.assertEqual(runner([small]), [small])
        self.assertIs(calls[0][0], large)
        self.assertEqual(session.calls, 1)
        self.assertIs(runner.session, session)


if __name__ == "__main__":
    unittest.main()
