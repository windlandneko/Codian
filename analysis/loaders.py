"""静态追踪 Python 模块加载器接收的路径。"""
import ast
from pathlib import PurePosixPath


def imported_name(node, imports):
  attrs = []
  while isinstance(node, ast.Attribute):
    attrs.append(node.attr)
    node = node.value
  if isinstance(node, ast.Name) and node.id in imports:
    return '.'.join([imports[node.id], *reversed(attrs)])


def plugin_paths(file, tree, specs, dynamic):
  """只展开交给文件加载器的常量路径、列表和 glob。支持模块内转交同一参数的函数。"""
  delegated = {}
  for fn in tree.body:
    if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
      continue
    params = [a.arg for a in fn.args.posonlyargs + fn.args.args]
    for call in specs.intersection(ast.walk(fn)):
      path = call.args[1]
      if isinstance(path, ast.Name) and path.id in params:
        delegated[fn.name] = params.index(path.id)

  patterns = set()

  def scan(block):
    values = {'__file__': [file]}

    def read(node):
      if isinstance(node, ast.Name):
        return values.get(node.id, [])
      if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return [node.value]
      if isinstance(node, (ast.Tuple, ast.List)):
        return [x.value for x in node.elts if isinstance(x, ast.Constant) and isinstance(x.value, str)]
      if not isinstance(node, ast.Call) or not node.args:
        return []
      call = node.imported
      base = read(node.args[0])
      if call in ('os.path.realpath', 'os.path.abspath', 'glob.glob', 'sorted'):
        return base
      if call == 'os.path.dirname':
        return [str(PurePosixPath(path).parent) for path in base]
      if call == 'os.path.join':
        for arg in node.args[1:]:
          if len(base) != 1:
            return []
          base = [str(PurePosixPath(base[0], part)) for part in read(arg)]
        return base
      return []

    def collect(node):
      for call in ast.walk(node):
        if not isinstance(call, ast.Call):
          continue
        pos = 1 if call in specs else delegated.get(getattr(call.func, 'id', None))
        if pos is not None and len(call.args) > pos:
          paths = read(call.args[pos])
          patterns.update(paths)
          if call in specs and not paths:
            dynamic[file] = min(call.lineno, dynamic.get(file, call.lineno))

    for node in block.body:
      if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
        scan(node)
        continue
      if isinstance(node, ast.Assign):
        for target in node.targets:
          if isinstance(target, ast.Name):
            values[target.id] = read(node.value)
      if isinstance(node, ast.For) and isinstance(node.target, ast.Name):
        values[node.target.id] = read(node.iter)
      collect(node)
  scan(tree)
  return sorted(patterns)
