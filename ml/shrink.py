"""Halves an ONNX file for the download: weights are stored as 16-bit floats and turned back into 32-bit when it is loaded.

python shrink.py in.onnx out.onnx
"""
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

model = onnx.load(sys.argv[1])
graph = model.graph
casts = []
# Some exports keep the weights in Constant nodes: same thing, written another way.
for node in [n for n in graph.node if n.op_type == "Constant" and n.attribute[0].name == "value"]:
    if node.attribute[0].t.data_type == TensorProto.FLOAT:
        tensor = node.attribute[0].t
        tensor.name = node.output[0]
        graph.initializer.append(tensor)
        graph.node.remove(node)
for tensor in list(graph.initializer):
    if tensor.data_type != TensorProto.FLOAT:
        continue
    values = numpy_helper.to_array(tensor)
    # Small or extreme values stay exact.
    if values.size < 64 or np.abs(values).max() > 60000:
        continue
    half = numpy_helper.from_array(values.astype(np.float16), tensor.name + "_half")
    graph.initializer.remove(tensor)
    graph.initializer.append(half)
    casts.append(helper.make_node("Cast", [half.name], [tensor.name], to=TensorProto.FLOAT))
for k, node in enumerate(casts):
    graph.node.insert(k, node)
# Weights that are also listed as inputs would hide the casts.
names = {n.output[0] for n in casts}
for value in [i for i in graph.input if i.name in names]:
    graph.input.remove(value)
onnx.checker.check_model(model)
onnx.save(model, sys.argv[2])
