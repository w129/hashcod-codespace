#!/usr/bin/env python3
"""Builds a real TensorFlow Lite FlatBuffer (.tflite) for a HIN mini neural network (Hashcod Codespace,
hin-lib.php), using only the `flatbuffers` + `tflite` (schema bindings) packages -- never the full
TensorFlow/Keras toolchain, which this environment never needs server-side just to emit weights.

Reads {"n": N, "regions": R, "A": [[..]], "v": [..], "b": float} as JSON on stdin (the reduced two-layer
form from hin-export-lib.php) and writes {"ok": true, "tflite_b64": "...", "bytes": N} to stdout.

Graph (3 ops, matching hinForward() exactly -- see hin-export-lib.php):
  FULLY_CONNECTED(input, W1)        fused activation TANH   -> s1       (no bias; W1 = A)
  FULLY_CONNECTED(s1, W2, B2)       fused activation NONE    -> logit    (W2 = v, B2 = [b])
  LOGISTIC(logit)                                            -> output  (TFLite's name for sigmoid)
"""
import argparse
import base64
import json
import struct
import sys

import flatbuffers
import tflite  # the generated Start/Add/End builder functions live flattened in the top-level package.
import tflite.ActivationFunctionType as ActivationFunctionType
import tflite.BuiltinOperator as BuiltinOperator
import tflite.BuiltinOptions as BuiltinOptions
import tflite.TensorType as TensorType

NO_TENSOR = -1  # the "optional input not present" sentinel (e.g. FULLY_CONNECTED with no bias).


def int32_vector(builder, start_fn, values):
    start_fn(builder, len(values))
    for v in reversed(values):
        builder.PrependInt32(v)
    return builder.EndVector()


def make_buffer(builder, float_values):
    """float_values=None -> an empty buffer (the TFLite convention for a tensor with no stored data)."""
    if float_values is None:
        tflite.BufferStart(builder)
        return tflite.BufferEnd(builder)
    raw = struct.pack("<%df" % len(float_values), *float_values)
    data_off = builder.CreateByteVector(raw)
    tflite.BufferStart(builder)
    tflite.BufferAddData(builder, data_off)
    return tflite.BufferEnd(builder)


def make_tensor(builder, name, shape, buffer_index):
    name_off = builder.CreateString(name)
    shape_off = int32_vector(builder, tflite.TensorStartShapeVector, shape)
    tflite.TensorStart(builder)
    tflite.TensorAddShape(builder, shape_off)
    tflite.TensorAddType(builder, TensorType.FLOAT32)
    tflite.TensorAddBuffer(builder, buffer_index)
    tflite.TensorAddName(builder, name_off)
    return tflite.TensorEnd(builder)


def make_fully_connected_options(builder, activation):
    tflite.FullyConnectedOptionsStart(builder)
    tflite.FullyConnectedOptionsAddFusedActivationFunction(builder, activation)
    return tflite.FullyConnectedOptionsEnd(builder)


def make_operator(builder, opcode_index, inputs, outputs, options_offset=0, options_type=BuiltinOptions.NONE):
    inputs_off = int32_vector(builder, tflite.OperatorStartInputsVector, inputs)
    outputs_off = int32_vector(builder, tflite.OperatorStartOutputsVector, outputs)
    tflite.OperatorStart(builder)
    tflite.OperatorAddOpcodeIndex(builder, opcode_index)
    tflite.OperatorAddInputs(builder, inputs_off)
    tflite.OperatorAddOutputs(builder, outputs_off)
    if options_offset:
        tflite.OperatorAddBuiltinOptionsType(builder, options_type)
        tflite.OperatorAddBuiltinOptions(builder, options_offset)
    return tflite.OperatorEnd(builder)


def build_model(n, regions, a, v, b, name):
    w1 = [float(x) for row in a for x in row]   # [regions, n] row-major -- FULLY_CONNECTED expects [out, in], same orientation as A.
    w2 = [float(x) for x in v]                  # [1, regions]
    b2 = [float(b)]                              # [1]

    builder = flatbuffers.Builder(2048)

    # Buffers: index 0 MUST be the empty/no-data buffer (TFLite convention).
    buf_empty = make_buffer(builder, None)
    buf_w1 = make_buffer(builder, w1)
    buf_w2 = make_buffer(builder, w2)
    buf_b2 = make_buffer(builder, b2)
    buffers = [buf_empty, buf_w1, buf_w2, buf_b2]
    # Tensor.buffer is an INDEX into Model.buffers (the plain position below), never the flatbuffers
    # table offset make_buffer() returns -- those are two different numbers and must not be conflated.
    BUF_EMPTY, BUF_W1, BUF_W2, BUF_B2 = range(4)

    # Tensors. The real FULLY_CONNECTED kernel only supports NONE/RELU/RELU_N1_TO_1/RELU6 as a fused
    # activation (TANH is accepted by the schema's enum but rejected at prepare time by the kernel), so
    # TANH has to be its own op, not fused -- caught by actually running this against ai-edge-litert.
    t_input = make_tensor(builder, "input", [1, n], BUF_EMPTY)
    t_w1 = make_tensor(builder, "W1", [regions, n], BUF_W1)
    t_z1 = make_tensor(builder, "z1", [1, regions], BUF_EMPTY)
    t_s1 = make_tensor(builder, "s1", [1, regions], BUF_EMPTY)
    t_w2 = make_tensor(builder, "W2", [1, regions], BUF_W2)
    t_b2 = make_tensor(builder, "B2", [1], BUF_B2)
    t_logit = make_tensor(builder, "logit", [1, 1], BUF_EMPTY)
    t_output = make_tensor(builder, "output", [1, 1], BUF_EMPTY)
    tensors = [t_input, t_w1, t_z1, t_s1, t_w2, t_b2, t_logit, t_output]
    IDX_INPUT, IDX_W1, IDX_Z1, IDX_S1, IDX_W2, IDX_B2, IDX_LOGIT, IDX_OUTPUT = range(8)

    # Operators. Opcodes: 0 = FULLY_CONNECTED, 1 = LOGISTIC, 2 = TANH (see operator_codes below).
    fc1_opts = make_fully_connected_options(builder, ActivationFunctionType.NONE)
    op_fc1 = make_operator(builder, 0, [IDX_INPUT, IDX_W1, NO_TENSOR], [IDX_Z1], fc1_opts, BuiltinOptions.FullyConnectedOptions)
    op_tanh = make_operator(builder, 2, [IDX_Z1], [IDX_S1])
    fc2_opts = make_fully_connected_options(builder, ActivationFunctionType.NONE)
    op_fc2 = make_operator(builder, 0, [IDX_S1, IDX_W2, IDX_B2], [IDX_LOGIT], fc2_opts, BuiltinOptions.FullyConnectedOptions)
    op_sigmoid = make_operator(builder, 1, [IDX_LOGIT], [IDX_OUTPUT])
    operators = [op_fc1, op_tanh, op_fc2, op_sigmoid]

    # Vectors of table offsets (not plain ints) use the generic Start/Prepend/End pattern directly.
    tflite.SubGraphStartTensorsVector(builder, len(tensors))
    for t in reversed(tensors):
        builder.PrependUOffsetTRelative(t)
    tensors_off = builder.EndVector()

    tflite.SubGraphStartInputsVector(builder, 1)
    builder.PrependInt32(IDX_INPUT)
    inputs_off = builder.EndVector()

    tflite.SubGraphStartOutputsVector(builder, 1)
    builder.PrependInt32(IDX_OUTPUT)
    outputs_off = builder.EndVector()

    tflite.SubGraphStartOperatorsVector(builder, len(operators))
    for op in reversed(operators):
        builder.PrependUOffsetTRelative(op)
    operators_off = builder.EndVector()

    subgraph_name_off = builder.CreateString(name)
    tflite.SubGraphStart(builder)
    tflite.SubGraphAddTensors(builder, tensors_off)
    tflite.SubGraphAddInputs(builder, inputs_off)
    tflite.SubGraphAddOutputs(builder, outputs_off)
    tflite.SubGraphAddOperators(builder, operators_off)
    tflite.SubGraphAddName(builder, subgraph_name_off)
    subgraph = tflite.SubGraphEnd(builder)

    # Operator codes: 0 = FULLY_CONNECTED, 1 = LOGISTIC, 2 = TANH.
    tflite.OperatorCodeStart(builder)
    tflite.OperatorCodeAddDeprecatedBuiltinCode(builder, BuiltinOperator.FULLY_CONNECTED)
    tflite.OperatorCodeAddBuiltinCode(builder, BuiltinOperator.FULLY_CONNECTED)
    oc_fc = tflite.OperatorCodeEnd(builder)
    tflite.OperatorCodeStart(builder)
    tflite.OperatorCodeAddDeprecatedBuiltinCode(builder, BuiltinOperator.LOGISTIC)
    tflite.OperatorCodeAddBuiltinCode(builder, BuiltinOperator.LOGISTIC)
    oc_logistic = tflite.OperatorCodeEnd(builder)
    tflite.OperatorCodeStart(builder)
    tflite.OperatorCodeAddDeprecatedBuiltinCode(builder, BuiltinOperator.TANH)
    tflite.OperatorCodeAddBuiltinCode(builder, BuiltinOperator.TANH)
    oc_tanh = tflite.OperatorCodeEnd(builder)

    tflite.ModelStartOperatorCodesVector(builder, 3)
    builder.PrependUOffsetTRelative(oc_tanh)
    builder.PrependUOffsetTRelative(oc_logistic)
    builder.PrependUOffsetTRelative(oc_fc)
    operator_codes_off = builder.EndVector()

    tflite.ModelStartSubgraphsVector(builder, 1)
    builder.PrependUOffsetTRelative(subgraph)
    subgraphs_off = builder.EndVector()

    tflite.ModelStartBuffersVector(builder, len(buffers))
    for buf in reversed(buffers):
        builder.PrependUOffsetTRelative(buf)
    buffers_off = builder.EndVector()

    description_off = builder.CreateString("Hashcod Codespace HIN export (hin-lib.php)")

    tflite.ModelStart(builder)
    tflite.ModelAddVersion(builder, 3)
    tflite.ModelAddOperatorCodes(builder, operator_codes_off)
    tflite.ModelAddSubgraphs(builder, subgraphs_off)
    tflite.ModelAddDescription(builder, description_off)
    tflite.ModelAddBuffers(builder, buffers_off)
    model = tflite.ModelEnd(builder)

    builder.Finish(model, file_identifier=b"TFL3")
    return bytes(builder.Output())


def cmd_export_json(_):
    try:
        req = json.loads(sys.stdin.read())
        data = build_model(req["n"], req["regions"], req["A"], req["v"], req["b"], str(req.get("name", "hin")))
        print(json.dumps({"ok": True, "tflite_b64": base64.b64encode(data).decode("ascii"), "bytes": len(data)}))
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
