"""Player pose without Ultralytics: YOLOX finds people, RTMPose reads their joints (Apache-2.0, 2026-11-29).

Replaces the YOLOv8n-pose export (AGPL-3.0) behind pod_driver.POSE. Three TorchScript files from
scripts/export_topdown_torchscript.py, all loadable with the pod's torch 2.1 alone: YOLOX-m for the whole
frame, YOLOX-s for the far close-up (finds the same far players at 2.3x the speed), RTMPose-s (17 COCO
joints from a 192x256 cut-out of each person, so a far player is enlarged before their joints are read).

Same interface and output as src/pose.PoseModel: prepare (CPU threads) / infer (GPU), BGR frames in, per
frame a list of (box, kps 17x[x, y, score]) in frame pixels. Everything after the frame upload runs on the
GPU: letterbox (to a multiple of 32, not a square: YOLOX is fully convolutional), decode, NMS, an optional
feet-near-court filter, roi_align cut-outs, RTMPose, SimCC argmax. passes() gives the hit finder its two
passes (whole frame + far close-up) run in one GPU round.
"""
import copy

import numpy as np

DET_CONF = 0.3                 # person score = objectness x "person"
NMS_IOU = 0.45
PAD_VALUE = 114.0              # YOLOX's own letterbox (top-left, no normalisation, BGR 0-255)
DET_SIDE = 640                 # the longer side is resized to this
POSE_WH = (192, 256)
POSE_BATCH = 16                # the RTMPose trace's fixed batch (export_topdown_torchscript.POSE_BATCH)
MEAN = np.array([123.675, 116.28, 103.53], np.float32)   # RTMPose, RGB
STD = np.array([58.395, 57.12, 57.375], np.float32)
SIMCC_SPLIT = 2.0              # SimCC bins per pixel
COURT_MARGIN_FT = 30.0         # passes(): read joints only for people whose feet are this close to the court


def _grids(hw, strides=(8, 16, 32)):
    grids, steps = [], []
    for s in strides:
        gy, gx = np.meshgrid(np.arange(hw[0] // s), np.arange(hw[1] // s), indexing="ij")
        grids.append(np.stack([gx, gy], -1).reshape(-1, 2))
        steps.append(np.full((grids[-1].shape[0], 1), s))
    return np.concatenate(grids).astype(np.float32), np.concatenate(steps).astype(np.float32)


class TorchTopDownModel:
    def __init__(self, det_path, pose_path, far_det_path=None, device="cuda"):
        import torch
        self.torch, self.device = torch, device
        torch.backends.cudnn.benchmark = True
        # fp16 + channels_last: ~20% faster for both networks on the pod's Ada cards (2026-11-26).
        self.cl = torch.channels_last
        load = lambda p: torch.jit.load(p, map_location=device).eval().half().to(memory_format=self.cl)
        self.det, self.pose = load(det_path), load(pose_path)
        self.far_det = load(far_det_path) if far_det_path else self.det
        self.mean = torch.tensor(MEAN[::-1].copy(), device=device).view(1, 3, 1, 1)   # cut-outs are BGR until normalised
        self.std = torch.tensor(STD[::-1].copy(), device=device).view(1, 3, 1, 1)
        self._grids = {}
        self.court = None   # (H input pixels -> court ft, margin ft), set on a copy by on_court()

    def on_court(self, H, margin_ft=COURT_MARGIN_FT, offset=(0, 0), far=False):
        """A copy (same networks) that reads joints only for people whose feet are within margin_ft of the
        20 x 44 ft court; offset is a crop's top-left; far=True uses the far close-up's detector."""
        m = copy.copy(self)
        if far:
            m.det = self.far_det
        shifted = np.asarray(H, np.float64) @ np.array([[1, 0, offset[0]], [0, 1, offset[1]], [0, 0, 1]], np.float64)
        m.court = (self.torch.tensor(shifted, dtype=self.torch.float32, device=self.device), margin_ft)
        return m

    def passes(self, H, box):
        """{"full", "far"} models for pose_video_passes: the whole frame and the close-up `box`, in one GPU round."""
        return Passes(self.on_court(H), self.on_court(H, offset=box[:2], far=True), box).models()

    def __call__(self, frames):
        return self.infer(self.prepare(frames))

    def prepare(self, frames):
        """Pinned, so the upload in infer is a fast asynchronous copy."""
        return self.torch.from_numpy(np.stack(frames)).pin_memory()

    def infer(self, prepared):
        return infer_passes([(self, prepared, (0, 0))])[0]

    def detect(self, frames):
        """Launch the detector on uploaded uint8 NCHW frames, without waiting for it."""
        torch = self.torch
        n, _, h, w = frames.shape
        r = min(DET_SIDE / h, DET_SIDE / w)
        nh, nw = round(h * r), round(w * r)
        dh, dw = -(-nh // 32) * 32, -(-nw // 32) * 32
        x = torch.full((n, 3, dh, dw), PAD_VALUE, device=self.device, dtype=torch.half)
        x[:, :, :nh, :nw] = torch.nn.functional.interpolate(frames.half(), size=(nh, nw), mode="bilinear", align_corners=False)
        return self.det(x.contiguous(memory_format=self.cl)), r, (dh, dw)

    def decode(self, out, r, dims):
        """Boxes (this model's input pixels) and their frame index: per frame NMS, then the court filter."""
        torch = self.torch
        from torchvision.ops import batched_nms
        if dims not in self._grids:
            g, st = _grids(dims)
            self._grids[dims] = (torch.from_numpy(g).to(self.device), torch.from_numpy(st).to(self.device))
        grid, stride = self._grids[dims]
        out = out.float()
        score = out[..., 4] * out[..., 5]
        fi, ai = torch.nonzero(score >= DET_CONF, as_tuple=True)
        o = out[fi, ai]
        xy = (o[:, :2] + grid[ai]) * stride[ai]
        wh = torch.exp(o[:, 2:4]) * stride[ai]
        boxes = torch.cat([xy - wh / 2, xy + wh / 2], 1) / r
        keep = batched_nms(boxes, score[fi, ai], fi, NMS_IOU)
        keep = keep[torch.sort(fi[keep], stable=True).indices]          # by frame; within one, by score
        boxes, fi = boxes[keep], fi[keep]
        if self.court is not None and len(boxes):
            Hm, m = self.court
            feet = torch.stack([(boxes[:, 0] + boxes[:, 2]) / 2, boxes[:, 3], torch.ones_like(boxes[:, 0])], 1) @ Hm.T
            cx, cy = feet[:, 0] / feet[:, 2], feet[:, 1] / feet[:, 2]
            on = (cx >= -m) & (cx <= 20 + m) & (cy >= -m) & (cy <= 44 + m)
            boxes, fi = boxes[on], fi[on]
        return boxes, fi

    def crops(self, frames, boxes, fi):
        """Each person's normalised 192x256 RTMPose input, and (x0, y0, kx, ky) mapping its pixels back."""
        torch = self.torch
        from torchvision.ops import roi_align
        pw, ph = POSE_WH
        c = (boxes[:, :2] + boxes[:, 2:]) / 2
        bw, bh = (boxes[:, 2] - boxes[:, 0]) * 1.25, (boxes[:, 3] - boxes[:, 1]) * 1.25
        wide = bw / bh > pw / ph
        bh = torch.where(wide, bw * ph / pw, bh)
        bw = torch.where(wide, bw, bh * pw / ph)
        x0, y0, kx, ky = c[:, 0] - bw / 2, c[:, 1] - bh / 2, bw / pw, bh / ph
        # roi_align(aligned=True) samples x0' + (i + 0.5) * k - 0.5; RTMPose's affine crop samples x0 + i * k.
        ax, ay = x0 - 0.5 * kx + 0.5, y0 - 0.5 * ky + 0.5
        rois = torch.stack([fi.float(), ax, ay, ax + pw * kx, ay + ph * ky], 1)
        # fp32 here: half-precision cut-outs moved 5% of joints by half a body height (2026-11-26).
        x = roi_align(frames.float(), rois, (ph, pw), spatial_scale=1.0, sampling_ratio=1, aligned=True)
        x = ((x - self.mean) / self.std).flip(1).half().contiguous(memory_format=self.cl)   # BGR -> RGB
        return x, torch.stack([x0, y0, kx, ky], 1)

    def read_joints(self, crops, place):
        """RTMPose in calls of exactly POSE_BATCH (the last padded), SimCC argmax, joints mapped back."""
        torch = self.torch
        k, b = len(crops), POSE_BATCH
        if k % b:
            crops = torch.cat([crops, crops.new_zeros((b - k % b, *crops.shape[1:]))])
        parts = [self.pose(crops[i:i + b]) for i in range(0, len(crops), b)]
        sx = torch.cat([p[0] for p in parts])[:k].float()
        sy = torch.cat([p[1] for p in parts])[:k].float()
        vx, ix = sx.max(-1)
        vy, iy = sy.max(-1)
        x0, y0, kx, ky = (place[:, i:i + 1] for i in range(4))
        return torch.stack([x0 + ix / SIMCC_SPLIT * kx, y0 + iy / SIMCC_SPLIT * ky,
                            torch.minimum(torch.minimum(vx, vy), torch.ones_like(vx))], -1)


def infer_passes(jobs):
    """Passes over one batch: [(model, prepared, (dx, dy)), ...] -> per pass, per frame [(box, kps)] in frame
    pixels ((dx, dy) = a crop's top-left). Every detector is launched before any is read back, all passes'
    people share one pose call (the models must share their pose network), one copy back to the CPU."""
    import torch
    if len({id(m.pose) for m, _, _ in jobs}) != 1:
        raise ValueError("passes must share one pose network")
    with torch.no_grad():
        frames = [p.to(m.device, non_blocking=True).permute(0, 3, 1, 2) for m, p, _ in jobs]
        launched = [m.detect(f) for (m, _, _), f in zip(jobs, frames)]
        found = [m.decode(*d) for (m, _, _), d in zip(jobs, launched)]
        counts = [len(b) for b, _ in found]
        res = [[[] for _ in range(len(f))] for f in frames]
        if not sum(counts):
            return res
        cut = [m.crops(f, b, fi) for (m, _, _), f, (b, fi) in zip(jobs, frames, found) if len(b)]
        kps = jobs[0][0].read_joints(torch.cat([c for c, _ in cut]), torch.cat([pl for _, pl in cut]))
        shift = torch.tensor([[dx, dy] for (_, _, (dx, dy)), n in zip(jobs, counts) for _ in range(n)],
                             device=kps.device, dtype=kps.dtype)
        boxes = torch.cat([b for b, _ in found]) + shift.repeat(1, 2)
        kps[..., :2] += shift[:, None, :]
        which = torch.cat([torch.full_like(fi, j) for j, (_, fi) in enumerate(found)])
        boxes, kps, fi, which = (t.cpu().numpy() for t in (boxes, kps, torch.cat([fi for _, fi in found]), which))
    for j in range(len(boxes)):
        res[which[j]][fi[j]].append((boxes[j], kps[j]))
    return res


class Passes:
    """The hit finder's whole-frame + far close-up passes for pose_video_passes, run together.

    pose_video_passes runs "full" then "far" on each batch: the full pass prepares both inputs, runs both
    (infer_passes) and keeps the far result, which the far pass then returns. Same output as
    {"full": full_model, "far": CropModel(far_model, box)} (2026-11-29: 10,422 people, 0.000 px apart)."""

    def __init__(self, full_model, far_model, box):
        self.full_model, self.far_model, self.box = full_model, far_model, box
        self.pending = None

    def models(self):
        return {"full": _FullPass(self), "far": _FarPass(self)}


class _FullPass:
    def __init__(self, pair):
        self.pair = pair

    def prepare(self, frames):
        x0, y0, x1, y1 = self.pair.box
        return self.pair.full_model.prepare(frames), self.pair.far_model.prepare([f[y0:y1, x0:x1] for f in frames])

    def infer(self, prepared):
        p = self.pair
        full, p.pending = infer_passes([(p.full_model, prepared[0], (0, 0)), (p.far_model, prepared[1], p.box[:2])])
        return full

    def __call__(self, frames):
        return self.infer(self.prepare(frames))


class _FarPass:
    def __init__(self, pair):
        self.pair = pair

    def prepare(self, frames):
        return None

    def infer(self, _prepared):
        far, self.pair.pending = self.pair.pending, None
        if far is None:
            raise RuntimeError("the far pass ran before the whole-frame pass for this batch")
        return far

    def __call__(self, frames):
        return self.infer(None)
