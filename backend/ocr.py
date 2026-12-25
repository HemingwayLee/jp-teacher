"""Japanese OCR with the PP-OCR models converted to ONNX, run by onnxruntime (no PaddlePaddle).

Ported from ../pp-ocr-onnx (backend/pipeline.py + onnx_ocr_service.py). Three small networks:

    det.onnx  find text regions (DB, Differentiable Binarization)      Multilingual_PP-OCRv3_det
    cls.onnx  spot upside-down lines (0° / 180°)                         ch_ppocr_mobile_v2.0_cls
    rec.onnx  read each cropped line, decoded with CTC + dict.txt        japan_PP-OCRv4_rec

Everything around the networks (resizing, DB post-processing, cropping, CTC decoding) is NumPy and OpenCV.
The constants follow the PaddleOCR 2.x defaults the models were trained with, including BGR channel order.
`dict.txt` is PaddleOCR 2.7.3's japan_dict.txt (Apache-2.0); its line order must match the recognition
model's output classes, so don't edit it.
"""

from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import onnxruntime as ort

MODELS_DIR = Path(os.environ.get("OCR_MODELS_DIR", Path(__file__).parent / "ocr_models"))
LANG = os.environ.get("OCR_LANG", "japan")


class OCR:
    # Detection
    DET_SIZE = 960  # det.onnx was exported with a fixed 960 x 960 input
    DET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    DET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    DET_THRESH = 0.3  # pixel probability that counts as text
    DET_BOX_THRESH = 0.6  # minimum mean probability inside a box
    DET_UNCLIP = 1.5  # how far to grow the shrunken DB regions
    DET_MIN_SIZE = 3  # minimum box side, in model-input pixels
    DET_MAX_CANDIDATES = 1000

    # Angle classification
    CLS_HEIGHT, CLS_WIDTH = 48, 192
    CLS_THRESH = 0.9  # only rotate when at least this confident

    # Recognition
    REC_HEIGHT = 48  # rec.onnx only accepts height 48
    REC_MIN_WIDTH = 320
    REC_MIN_CONFIDENCE = 0.5

    BATCH_SIZE = 6

    def __init__(self, lang: str = LANG, models_dir: Path = MODELS_DIR) -> None:
        folder = models_dir / lang
        self.lang = lang
        # CTC blank, the dictionary, then a space. Not splitlines(): it would split on characters in the dict.
        lines = (folder / "dict.txt").read_text(encoding="utf-8").rstrip("\n").split("\n")
        self._chars = ["", *lines, " "]
        self._sessions = {
            kind: ort.InferenceSession(str(folder / f"{kind}.onnx"), providers=["CPUExecutionProvider"])
            for kind in ("det", "cls", "rec")
        }

    def _infer(self, kind: str, batch: np.ndarray) -> np.ndarray:
        """Run a network on an NHWC float32 batch (the ONNX models are channels-first)."""
        session = self._sessions[kind]
        return session.run(None, {session.get_inputs()[0].name: batch.transpose(0, 3, 1, 2)})[0]

    # ── Detection ─────────────────────────────────────────────────────────

    def _detect(self, image: np.ndarray) -> list[np.ndarray]:
        """Text boxes as 4 x 2 arrays (clockwise from top-left), in reading order."""
        height, width = image.shape[:2]
        # Shrink large images, then pad to the fixed input size (keeps the aspect ratio, origin top-left).
        scale = min(self.DET_SIZE / max(height, width), 1.0)
        new_w = max(round(width * scale), 1)
        new_h = max(round(height * scale), 1)
        resized = cv2.resize(image, (new_w, new_h)).astype(np.float32) / 255.0
        batch = np.zeros((1, self.DET_SIZE, self.DET_SIZE, 3), dtype=np.float32)
        batch[0, :new_h, :new_w] = (resized - self.DET_MEAN) / self.DET_STD

        prob = self._infer("det", batch)[0, 0, :new_h, :new_w]
        boxes = self._boxes_from_map(prob)
        for box in boxes:
            box[:, 0] = np.clip(np.round(box[:, 0] * width / new_w), 0, width - 1)
            box[:, 1] = np.clip(np.round(box[:, 1] * height / new_h), 0, height - 1)
        return self._reading_order(boxes)

    def _boxes_from_map(self, prob: np.ndarray) -> list[np.ndarray]:
        """DB post-processing: probability map -> rotated boxes."""
        binary = (prob > self.DET_THRESH).astype(np.uint8)
        contours, _ = cv2.findContours(binary, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        boxes = []
        for contour in contours[: self.DET_MAX_CANDIDATES]:
            center, (w, h), angle = cv2.minAreaRect(contour)
            if min(w, h) < self.DET_MIN_SIZE:
                continue
            if self._box_score(prob, cv2.boxPoints((center, (w, h), angle))) < self.DET_BOX_THRESH:
                continue
            # DB is trained on shrunken regions; push every side back out.
            grow = 2 * (w * h * self.DET_UNCLIP / (2 * (w + h)))
            boxes.append(self._order_corners(cv2.boxPoints((center, (w + grow, h + grow), angle))))
        return boxes

    @staticmethod
    def _box_score(prob: np.ndarray, box: np.ndarray) -> float:
        """Mean text probability inside the box."""
        height, width = prob.shape
        x0, y0 = np.floor(box.min(axis=0)).astype(int)
        x1, y1 = np.ceil(box.max(axis=0)).astype(int)
        x0, x1 = np.clip([x0, x1], 0, width - 1)
        y0, y1 = np.clip([y0, y1], 0, height - 1)
        mask = np.zeros((y1 - y0 + 1, x1 - x0 + 1), dtype=np.uint8)
        cv2.fillPoly(mask, [(box - [x0, y0]).astype(np.int32)], 1)
        return cv2.mean(prob[y0 : y1 + 1, x0 : x1 + 1], mask)[0]

    @staticmethod
    def _order_corners(box: np.ndarray) -> np.ndarray:
        """Corners top-left, top-right, bottom-right, bottom-left."""
        by_x = box[np.argsort(box[:, 0], kind="stable")]
        left = by_x[:2][np.argsort(by_x[:2, 1], kind="stable")]
        right = by_x[2:][np.argsort(by_x[2:, 1], kind="stable")]
        return np.array([left[0], right[0], right[1], left[1]], dtype=np.float32)

    @staticmethod
    def _reading_order(boxes: list[np.ndarray]) -> list[np.ndarray]:
        """Top to bottom; left to right within a line (tops within 10 px)."""
        boxes = sorted(boxes, key=lambda b: (b[0][1], b[0][0]))
        for i in range(1, len(boxes)):
            j = i
            while j > 0 and abs(boxes[j][0][1] - boxes[j - 1][0][1]) < 10 and boxes[j][0][0] < boxes[j - 1][0][0]:
                boxes[j - 1], boxes[j] = boxes[j], boxes[j - 1]
                j -= 1
        return boxes

    # ── Cropping and angle classification ─────────────────────────────────

    @staticmethod
    def _crop(image: np.ndarray, box: np.ndarray) -> np.ndarray:
        """Straighten a box into an upright crop; turn vertical text sideways."""
        tl, tr, br, bl = box
        w = max(int(max(np.linalg.norm(tl - tr), np.linalg.norm(bl - br))), 1)
        h = max(int(max(np.linalg.norm(tl - bl), np.linalg.norm(tr - br))), 1)
        target = np.array([[0, 0], [w, 0], [w, h], [0, h]], dtype=np.float32)
        matrix = cv2.getPerspectiveTransform(box.astype(np.float32), target)
        crop = cv2.warpPerspective(image, matrix, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
        return np.rot90(crop) if h / w >= 1.5 else crop

    @staticmethod
    def _line_batch(crops: list[np.ndarray], height: int, width: int) -> np.ndarray:
        """Scale crops to `height`, normalize to [-1, 1], right-pad to `width`."""
        batch = np.zeros((len(crops), height, width, 3), dtype=np.float32)
        for row, crop in zip(batch, crops):
            h, w = crop.shape[:2]
            new_w = min(int(np.ceil(height * w / h)), width)
            resized = cv2.resize(crop, (new_w, height)).astype(np.float32)
            row[:, :new_w] = resized / 127.5 - 1.0
        return batch

    def _fix_upside_down(self, crops: list[np.ndarray]) -> list[np.ndarray]:
        fixed = []
        for start in range(0, len(crops), self.BATCH_SIZE):
            chunk = crops[start : start + self.BATCH_SIZE]
            probs = self._infer("cls", self._line_batch(chunk, self.CLS_HEIGHT, self.CLS_WIDTH))
            for crop, (_, flipped) in zip(chunk, probs):
                fixed.append(cv2.rotate(crop, cv2.ROTATE_180) if flipped > self.CLS_THRESH else crop)
        return fixed

    # ── Recognition ───────────────────────────────────────────────────────

    def _recognize(self, crops: list[np.ndarray]) -> list[tuple[str, float]]:
        results: list[tuple[str, float]] = [("", 0.0)] * len(crops)
        ratios = [crop.shape[1] / crop.shape[0] for crop in crops]
        # Batch lines of similar length together to minimize padding.
        order = np.argsort(ratios, kind="stable").tolist()
        for start in range(0, len(order), self.BATCH_SIZE):
            chunk = order[start : start + self.BATCH_SIZE]
            width = max(int(self.REC_HEIGHT * ratios[chunk[-1]]), self.REC_MIN_WIDTH)
            probs = self._infer("rec", self._line_batch([crops[i] for i in chunk], self.REC_HEIGHT, width))
            for i, steps in zip(chunk, probs):
                results[i] = self._ctc_decode(steps)
        return results

    def _ctc_decode(self, steps: np.ndarray) -> tuple[str, float]:
        """Greedy CTC: best class per step, merge repeats, drop blanks (0)."""
        best = steps.argmax(axis=-1)
        keep = best != 0
        keep[1:] &= best[1:] != best[:-1]
        if not keep.any():
            return "", 0.0
        text = "".join(self._chars[i] for i in best[keep])
        return text, float(steps.max(axis=-1)[keep].mean())

    # ── Public API ────────────────────────────────────────────────────────

    def read(self, image: np.ndarray) -> dict[str, Any]:
        """Detection + recognition: {count, results: [{box, text, confidence}], hidden_count, elapsed_ms}.

        `hidden_count` is how many detected lines were left out as too unclear (confidence < 0.5).
        """
        start = time.perf_counter()
        boxes = self._detect(image)
        items = []
        if boxes:
            crops = self._fix_upside_down([self._crop(image, box) for box in boxes])
            items = [
                {"box": box.tolist(), "text": text, "confidence": round(confidence, 4)}
                for box, (text, confidence) in zip(boxes, self._recognize(crops))
                if confidence >= self.REC_MIN_CONFIDENCE
            ]
        return {
            "count": len(items),
            "results": items,
            "hidden_count": len(boxes) - len(items),
            "elapsed_ms": round((time.perf_counter() - start) * 1000),
        }


_ocr: OCR | None = None
_error: str | None = None


def load() -> None:
    """Load the models at startup; OCR endpoints answer 503 if they can't be loaded."""
    global _ocr, _error
    try:
        _ocr = OCR()
    except Exception as exc:  # missing files, bad model: the rest of the app still works
        _error = str(exc)


def engine() -> OCR | None:
    return _ocr


def status() -> dict[str, Any]:
    return {"available": _ocr is not None, "lang": LANG, "error": _error}


def decode(data: bytes) -> np.ndarray | None:
    """Image bytes -> BGR array (what the models expect), or None if it isn't a readable image."""
    return cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
