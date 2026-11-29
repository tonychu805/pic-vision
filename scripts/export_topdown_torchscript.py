"""Export YOLOX (m or s) and RTMPose-m as TorchScript, the format src/pose.PoseModel already loads (src/pose_topdown_torch.py).

Run under the pod's PyTorch (2.1) so the files load there. YOLOX: Megvii's
own PyTorch code and yolox_{m,s}.pth (both Apache-2.0), raw head output as the
official ONNX export. RTMPose-m: the official OpenMMLab ONNX through onnx2torch;
its shapes are folded for a
fixed batch (onnxsim) and its two one-sided Clip ops (clamp with only a minimum) are rewritten as Max,
which onnx2torch can convert; the trace takes exactly POSE_BATCH people per call. Neither the YOLOX source nor onnx2torch is needed
to load the result.
  python scripts/export_topdown_torchscript.py --yolox-src DIR --yolox-pth P --rtmpose-onnx P --out DIR
"""
import argparse
import os
import sys
import types

import torch

POSE_BATCH = 16   # onnx2torch turns RTMPose's Shape ops into constants, so the trace fixes its batch size


YOLOX_SIZES = {"m": (0.67, 0.75), "s": (0.33, 0.50)}   # (depth, width), Megvii's exps/default/yolox_{m,s}.py


def yolox(src, pth, size):
    sys.modules.setdefault("thop", types.SimpleNamespace(profile=None))   # imported by yolox.utils for profiling only
    sys.path.insert(0, src)
    from yolox.models import YOLOX, YOLOPAFPN, YOLOXHead
    depth, width = YOLOX_SIZES[size]
    model = YOLOX(YOLOPAFPN(depth, width, act="silu"), YOLOXHead(80, width, act="silu"))
    model.load_state_dict(torch.load(pth, map_location="cpu")["model"])
    model.head.decode_in_inference = False
    return model.eval()


def rtmpose_m(path, fp32_norm=False):
    import onnx
    import onnx2torch
    from onnxsim import simplify
    # Fold the shape arithmetic for a fixed batch: left in, onnx2torch reads a shape back to the CPU in the
    # middle of the network, which blocks CUDA graph capture.
    m, ok = simplify(onnx.load(path), overwrite_input_shapes={"input": [POSE_BATCH, 3, 256, 192]})
    assert ok, "onnxsim could not validate the simplified RTMPose"
    for n in m.graph.node:
        if n.op_type == "Clip" and len(n.input) >= 2 and n.input[1] and (len(n.input) < 3 or not n.input[2]):
            n.op_type = "Max"
            del n.input[2:]
    gm = constant_reshapes(onnx2torch.convert(m).eval())
    return fp32_norms(gm) if fp32_norm else gm


def fp32_norms(gm):
    """RTMPose's ScaleNorm, v / max(sqrt(sum(v * v)) * scale, eps), in fp32: in fp16 sum(v * v) overflows for
    RTMPose-s (every joint came out at one point with confidence 0). Only the norm runs in fp32."""
    done = 0
    for node in list(gm.graph.nodes):
        if node.op != "call_module" or not str(node.target).startswith("ReduceSum"):   # onnx2torch keeps ONNX node names
            continue
        sq = node.args[0]
        if sq.op != "call_module" or len(sq.args) != 2 or sq.args[0] is not sq.args[1]:
            continue
        v = sq.args[0]
        div, cur = None, node
        for _ in range(5):                                  # ReduceSum -> Sqrt -> Mul(scale) -> Max(eps) -> Div(v, .)
            users = [u for u in cur.users]
            if len(users) != 1:
                break
            cur = users[0]
            if cur.op == "call_module" and "Div" in str(cur.target) and cur.args[0] is v:
                div = cur
                break
        if div is None:
            continue
        with gm.graph.inserting_before(sq):
            # copy=True: the trace runs in fp32, where a plain .float() returns v itself and the tracer would
            # then record every later use of v as this cast.
            vf = gm.graph.call_method("to", (v, torch.float32), {"copy": True})
        sq.args = (vf, vf)
        with gm.graph.inserting_after(div):
            back = gm.graph.call_method("type_as", (div, v))
        div.replace_all_uses_with(back)
        back.args = (div, v)
        done += 1
    gm.recompile()
    print(f"fp32 norms: {done}")
    return gm


def constant_reshapes(gm):
    """Reshapes whose target shape is a stored tensor read it back to the CPU on every call (blocking CUDA graph
    capture); write those shapes into the graph as plain ints instead."""
    from onnx2torch.node_converters.reshape import OnnxReshape
    for node in list(gm.graph.nodes):
        if node.op != "call_module" or not isinstance(gm.get_submodule(node.target), OnnxReshape):
            continue
        x, shape = node.args
        if shape.op != "get_attr":
            continue
        dims = [int(v) for v in gm.get_buffer(shape.target).tolist()]
        assert 0 not in dims, f"{node.target}: a 0 (copy this dim) needs the input's shape"
        with gm.graph.inserting_after(node):
            new = gm.graph.call_function(torch.reshape, (x, tuple(dims)))
        node.replace_all_uses_with(new)
        gm.graph.erase_node(node)
    gm.graph.eliminate_dead_code()
    gm.recompile()
    return gm


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--yolox-src", required=True)
    ap.add_argument("--yolox-pth", required=True)
    ap.add_argument("--yolox-size", choices=sorted(YOLOX_SIZES), default="m")
    ap.add_argument("--rtmpose-onnx", required=True)
    ap.add_argument("--rtmpose-size", choices=["m", "s"], default="m", help="names the output file only")
    ap.add_argument("--fp32-norm", action="store_true", help="RTMPose's ScaleNorm in fp32 (needed by RTMPose-s in fp16)")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    tag = f"torch{torch.__version__.split('+')[0].replace('.', '')[:2]}"
    with torch.no_grad():
        # Traced on the GPU: onnx2torch builds some constants where the input lives, and a CPU trace
        # leaves them on the CPU. torch.jit.load(map_location=...) moves them for any other device.
        det = torch.jit.trace(yolox(a.yolox_src, a.yolox_pth, a.yolox_size).cuda(), torch.rand(1, 3, 640, 640, device="cuda") * 255)
        pose = torch.jit.trace(rtmpose_m(a.rtmpose_onnx, a.fp32_norm).cuda(), torch.randn(POSE_BATCH, 3, 256, 192, device="cuda"))
    for name, m in ((f"yolox_{a.yolox_size}-640-{tag}.torchscript", det), (f"rtmpose_{a.rtmpose_size}-256x192-b{POSE_BATCH}-{tag}.torchscript", pose)):
        torch.jit.save(m, os.path.join(a.out, name))
        print("saved", name)


if __name__ == "__main__":
    main()
