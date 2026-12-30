"""在同一棵 Python 语法树上计算分支分数，并标记重复代码检查可跳过的数据。"""
import ast
from collections import Counter


def simple_value(node, read=None):
  read = read or simple_value
  if isinstance(node, (ast.Constant, ast.Name)):
    return True
  if isinstance(node, ast.Attribute):
    return read(node.value)
  if isinstance(node, ast.UnaryOp):
    return isinstance(node.op, (ast.USub, ast.UAdd)) and read(node.operand)
  if isinstance(node, (ast.List, ast.Tuple, ast.Set)):
    return all(map(read, node.elts))
  if isinstance(node, ast.Dict):
    return all(map(read, node.keys)) and all(map(read, node.values))
  return False


def record(node):
  if simple_value(node, record):
    return True
  if isinstance(node, ast.Call):
    values = [*node.args, *(k.value for k in node.keywords)]
    return record(node.func) and any(isinstance(v, ast.Constant) for v in values) and all(map(record, values))
  return False


def exclusions(tree):
  """导入和表里的静态行不参与重复逻辑匹配。混有计算的表逐项判断。"""
  for node in ast.walk(tree):
    if isinstance(node, (ast.Import, ast.ImportFrom)):
      yield node.lineno, node.end_lineno
    elif isinstance(node, ast.Dict) and node.lineno != node.end_lineno:
      for key, value in zip(node.keys, node.values):
        if record(key) and record(value):
          yield key.lineno, value.end_lineno
    elif isinstance(node, (ast.List, ast.Tuple, ast.Set)) and node.lineno != node.end_lineno:
      for item in node.elts:
        if record(item):
          yield item.lineno, item.end_lineno


def mapping(node):
  """同一块里连续判等，直接返回数据或给同一变量赋值。"""
  if not isinstance(node, ast.If) or node.orelse or len(node.body) != 1:
    return
  test, action = node.test, node.body[0]
  if not (isinstance(test, ast.Compare) and len(test.ops) == 1 and isinstance(test.ops[0], (ast.Eq, ast.Is))
          and isinstance(test.left, ast.Name) and simple_value(test.comparators[0])):
    return
  if isinstance(action, ast.Return) and simple_value(action.value):
    return (test.left.id,)
  if isinstance(action, ast.Assign) and len(action.targets) == 1 and simple_value(action.value):
    target = action.targets[0]
    if isinstance(target, ast.Name):
      return (test.left.id, target.id)


def complexity(node):
  """子函数独立计分；elif 保持深度，else 下另写 if 才算嵌套。"""
  points = Counter()
  rows = set()
  loops = []
  decisions = 0

  def block(items, depth):
    previous = None
    for item in items:
      row = mapping(item)
      if not row or row != previous:
        walk(item, depth)
      previous = row

  def conditional(n, depth):
    points[n.lineno] += depth + 1
    while True:
      walk(n.test, depth)
      block(n.body, depth + 1)
      if not n.orelse:
        return
      other = n.orelse[0]
      points[other.lineno] += 1
      if isinstance(other, ast.If) and other.col_offset == n.col_offset:
        n = other
        continue
      block(n.orelse, depth + 1)
      return

  def control(n, depth):
    nonlocal decisions
    loop = isinstance(n, (ast.For, ast.AsyncFor))
    start = len(loops)
    if loop:
      loops.append((n.lineno, depth))
    else:
      decisions += 1
    before = decisions
    points[n.lineno] += depth + 1
    for _, value in ast.iter_fields(n):
      if isinstance(value, list):
        block(value, depth + 1)
      elif isinstance(value, ast.AST):
        walk(value, depth)
    # 纯遍历只保留最外层与父分支之间的嵌套加分。
    if loop and before == decisions:
      for line, extra in loops[start + 1:]:
        points[line] -= extra
      del loops[start + 1:]
    else:
      del loops[start:]

  def walk(n, depth=0, parent=None):
    nonlocal decisions
    if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)):
      return
    if isinstance(n, ast.If):
      decisions += 1
      return conditional(n, depth)
    if isinstance(n, ast.IfExp):
      if isinstance(parent, (ast.List, ast.Tuple, ast.Dict, ast.Set)) and all(
          map(simple_value, (n.test, n.body, n.orelse))):
        if parent in rows:
          return
        rows.add(parent)
      decisions += 1
      points[n.lineno] += depth + 1
      walk(n.test, depth)
      walk(n.body, depth + 1)
      walk(n.orelse, depth + 1)
      return
    if isinstance(n, (ast.For, ast.AsyncFor, ast.While, ast.Match, ast.ExceptHandler)):
      return control(n, depth)
    if isinstance(n, ast.BoolOp) and isinstance(n.op, ast.And) and not (
        isinstance(parent, ast.BoolOp) and isinstance(parent.op, ast.And)):
      decisions += 1
      points[n.lineno] += 1
    for child in ast.iter_child_nodes(n):
      walk(child, depth, n)

  if isinstance(node, ast.Lambda):
    walk(node.body)
  else:
    block(node.body, 0)
  result = {'cognitive': sum(points.values())}
  if result['cognitive'] >= 8:
    result['branches'] = [dict(line=line, points=score) for line, score in points.most_common(3)]
  return result
