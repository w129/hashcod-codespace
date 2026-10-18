#!/usr/bin/env python3
"""Builds a real ONNX model for a HIN mini neural network (Hashcod Codespace, hin-lib.php).

Reads {"n": N, "regions": R, "A": [[..]], "v": [..], "b": float, "name": str} as JSON on stdin (the
reduced two-layer form from hin-export-lib.php: Gemm(N->R, no bias) -> Tanh -> Gemm(R->1, bias) -> Sigmoid)
and writes {"ok": true, "onnx_b64": "...", "bytes": N} to stdout. onnx.checker.check_model() runs before
anything is emitted, so a malformed graph never reaches a caller as a "valid" file.
"""
import argparse
import base64
import json
import sys

from onnx import TensorProto, checker, helper


def build_model(n, regions, a, v, b, name):
    w1 = [float(x) for row in a for x in row]          # [regions, n], row-major
    w2 = [float(x) for x in v]                          # [1, regions]
    b2 = [float(b)]                                     # [1]

    input_tensor = helper.make_tensor_value_info("input", TensorProto.FLOAT, ["batch", n])
    output_tensor = helper.make_tensor_value_info("output", TensorProto.FLOAT, ["batch", 1])

    w1_init = helper.make_tensor("W1", TensorProto.FLOAT, [regions, n], w1)
    w2_init = helper.make_tensor("W2", TensorProto.FLOAT, [1, regions], w2)
    b2_init = helper.make_tensor("B2", TensorProto.FLOAT, [1], b2)

    n1 = helper.make_node("Gemm", ["input", "W1"], ["z1"], transB=1, name="hin_regions")
    n2 = helper.make_node("Tanh", ["z1"], ["s1"], name="hin_tanh")
    n3 = helper.make_node("Gemm", ["s1", "W2", "B2"], ["logit"], transB=1, name="hin_output")
    n4 = helper.make_node("Sigmoid", ["logit"], ["output"], name="hin_sigmoid")

    graph = helper.make_graph(
        [n1, n2, n3, n4], name, [input_tensor], [output_tensor],
        initializer=[w1_init, w2_init, b2_init],
    )
    model = helper.make_model(graph, producer_name="hashcod-codespace-hin-lib", opset_imports=[helper.make_opsetid("", 17)])
    model.ir_version = 8
    checker.check_model(model)
    return model


def cmd_export_json(_):
    try:
        req = json.loads(sys.stdin.read())
        model = build_model(req["n"], req["regions"], req["A"], req["v"], req["b"], str(req.get("name", "hin")))
        onnx_bytes = model.SerializeToString()
        print(json.dumps({"ok": True, "onnx_b64": base64.b64encode(onnx_bytes).decode("ascii"), "bytes": len(onnx_bytes)}))
        return 0
    except Exception as e:
        print(json.dumps({"ok": False, "error": type(e).__name__ + ": " + str(e)}))
        return 2


def main():
    p = argparse.ArgumentParser()
    s = p.add_subparsers(dest="cmd", required=True)
    pe = s.add_parser("export-json")
    pe.set_defaults(fn=cmd_export_json)
    a = p.parse_args()
    raise SystemExit(a.fn(a))


if __name__ == "__main__":
    main()
