"""静态解析 Python：声明、导入和能确定指向的引用。只读语法树，不导入也不执行被分析的代码。"""
import ast
import functools
import json
import re
import sys
import symtable
import time
import tokenize
from collections import Counter
from contextlib import contextmanager
from pathlib import PurePosixPath

if sys.version_info < (3, 10):
  print(json.dumps({'error': '需要 Python 3.10+，当前为 ' + sys.version.split()[0]}))
  sys.exit()

# -I 排除了脚本目录，只加入分析器自己的模块。
sys.path.insert(0, str(PurePosixPath(__file__).parent))
from loaders import imported_name, plugin_paths
from metrics import complexity, exclusions

PATH = re.compile(r'[\w./-]+\.(?:html?|css|js|py|jinja2?)')
HTML_CLASS = re.compile(r'class=["\']([^"\'{}<>]+)')

symbols, refs, links, classes, warnings, entries = [], [], [], [], [], []
packages, words, known = {}, set(), {}
mains, nested, dynamic, plugins = [], {}, {}, {}
trees = {}    # 文件 -> 语法树
locals_by_file = {}
names = {}    # 文件 -> 模块级名字 -> 目标；目标是文件、符号 id、('of', 类 id) 或 ('import', 模块, 成员)
exports, stars = {}, []  # 显式 __all__ 与星号导入
members = {}  # 类 id -> 成员名 -> 目标；('field', 表达式, 所在函数, 文件) 到用时才求值
bases = {}    # 类 id -> (基类表达式, 文件)
class_types = {}


def dotted(file):
  parts = PurePosixPath(file).with_suffix('').parts
  return '.'.join(parts[:-1] if parts[-1] == '__init__' else parts)


files = json.load(sys.stdin)
modules = {dotted(file): file for file in files}
regular = {str(PurePosixPath(file).parent) for file in files if file.endswith('__init__.py')}


@functools.cache
def search_path(here):
  """here 目录里的文件从哪里开始找绝对导入：包的上级优先，然后是这个目录，再逐级向上。"""
  top = here
  while str(top) in regular and str(top) != '.':
    top = top.parent
  order = [top, here, *here.parents]
  order += sorted({PurePosixPath(p).parent for p in regular if str(PurePosixPath(p).parent) not in regular})
  return list(dict.fromkeys(order))


def find(name, file):
  return find_from(name, PurePosixPath(file).parent) if name else None


@functools.cache
def find_from(name, here):
  places = search_path(here)
  if name.partition('.')[0] in sys.stdlib_module_names:
    places = places[:1]
  for place in places:
    prefix = '.'.join(place.parts)
    hit = modules.get(f'{prefix}.{name}' if prefix else name)
    if hit:
      return hit
  return None


def absolute(node, file):
  """把 from ..a import b 换算成从仓库根开始的模块名。"""
  if not node.level:
    return node.module or ''
  parts = PurePosixPath(file).parent.parts
  parts = parts[:len(parts) - node.level + 1]
  return '.'.join([*parts, *([node.module] if node.module else [])])


def add(file, node, kind, owner=None):
  name = f'{owner}.{node.name}' if owner else node.name
  key = f'{file}#{name}'
  if key in known:
    return key
  start = min([node.lineno, *(d.lineno for d in getattr(node, 'decorator_list', []))])
  # 带装饰器的函数多半由框架调用，例如路由和测试夹具
  called = bool(getattr(node, 'decorator_list', None))
  record = dict(id=key, file=file, name=name, kind=kind, line=start, end=node.end_lineno,
                exposed=not node.name.startswith('_'), external=called)
  if owner:
    record.update(owner=f'{file}#{owner}', member=node.name)
  if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
    record.update(complexity(node))
  known[key] = record
  symbols.append(record)
  return key


def assignment_targets(node):
  return node.targets if isinstance(node, ast.Assign) else [node.target]


def declare_values(file, node):
  targets = assignment_targets(node)
  for target in (n for t in targets for n in ast.walk(t) if isinstance(n, ast.Name)):
    if not isinstance(target.ctx, ast.Store):
      continue
    if target.id == '__all__':
      exports[file] = [e.value for e in getattr(node.value, 'elts', [])
                       if isinstance(e, ast.Constant) and isinstance(e.value, str)]
    elif not target.id.startswith('__'):
      target.name, target.end_lineno = target.id, node.end_lineno
      key = names[file][target.id] = add(file, target, '变量')
      if target not in targets:
        known[key]['unpacked'] = True


# 只连接实际 import 经过的成员。命名空间包可以没有 __init__.py，本身不生成文件引用。
children = {}


def import_binding(file, part):
  target = find(part.name, file)
  if part.asname:
    return part.asname, target
  parts = part.name.split('.')
  if not target:
    return parts[0], find(parts[0], file)
  for i in range(len(parts) - 1, 0, -1):
    prefix = '.'.join(parts[:i])
    parent = find(prefix, file) or ('namespace', file, prefix)
    children[parent, parts[i]] = target
    target = parent
  return parts[0], target


def declare_from(file, node):
  base = absolute(node, file)
  for part in node.names:
    if part.name == '*':
      stars.append((file, base, node.level, module_of(base, node.level, file)))
    else:
      names[file][part.asname or part.name] = ('import', base, part.name, node.level)


def declare(file, body):
  for node in body:
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
      names[file][node.name] = add(file, node, '函数')
    elif isinstance(node, ast.ClassDef):
      declare_class(file, node)
    elif isinstance(node, (ast.Assign, ast.AnnAssign)):
      declare_values(file, node)
    elif isinstance(node, ast.Import):
      for part in node.names:
        name, target = import_binding(file, part)
        names[file][name] = target
    elif isinstance(node, ast.ImportFrom):
      declare_from(file, node)
    else:
      for field in ('body', 'orelse', 'finalbody'):
        declare(file, getattr(node, field, []))
      for handler in getattr(node, 'handlers', []):
        declare(file, handler.body)


def method_receiver(method):
  args = method.args.posonlyargs + method.args.args
  decorators = {d.id for d in method.decorator_list if isinstance(d, ast.Name)}
  if args and 'staticmethod' not in decorators:
    return args[0].arg, 'classmethod' in decorators


def instance_fields(method):
  receiver = method_receiver(method)
  if not receiver or receiver[1]:
    return
  for node in ast.walk(method):
    if not isinstance(node, (ast.Assign, ast.AnnAssign)) or node.value is None:
      continue
    for target in assignment_targets(node):
      if isinstance(target, ast.Attribute) and isinstance(target.value, ast.Name) and target.value.id == receiver[0]:
        yield target.attr, node.value


def declare_class(file, node):
  key = names[file][node.name] = add(file, node, '类')
  bases[key] = (node.bases, file)
  own = members[key] = {}
  for item in node.body:
    if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
      own[item.name] = add(file, item, '方法', node.name)
      for name, value in instance_fields(item):
        own.setdefault(name, ('field', value, item, file))
    elif isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name):
      own[item.target.id] = ('typed', item.annotation, file)


def module_of(base, level, file):
  return modules.get(base) if level else find(base, file)


def star_names(file):
  if file in exports:
    return exports[file]
  return [name for name in names.get(file, {}) if not name.startswith('_')]


@functools.cache
def settle(target, file):
  """展开惰性的导入目标，顺着 __init__.py 的转发一直走到真正的声明。"""
  for _ in range(12):
    if not (isinstance(target, tuple) and target[0] == 'import'):
      return target
    _, base, name, level = target
    source = module_of(base, level, file)
    full = f'{base}.{name}' if base else name
    found = names.get(source, {}).get(name)
    # 包在自己的 __init__.py 里 from . import 子模块，查到的还是这句导入本身
    target = found if found and found != target else module_of(full, level, file)
    if source:
      file = source
  return None


def member(target, name, depth=0, writing=False):
  if target is None or depth > 8:
    return None
  if target in names:
    value = names[target].get(name)
    if writing:
      return value if isinstance(value, str) else None
    if value:
      return settle(value, target)
    return children.get((target, name)) or modules.get(f'{dotted(target)}.{name}')
  if isinstance(target, tuple):
    if target[0] == 'namespace':
      return None if writing else children.get((target, name))
    target = target[1]
  if target in members:
    return class_member(target, name, depth, writing)


@functools.cache
def base_classes(owner):
  expressions, file = bases[owner]
  return tuple(map(Resolver(file).resolve, expressions))


# 只用空类型表达继承关系，让 Python 计算 C3 顺序，不执行项目代码。
def class_type(owner):
  if owner in class_types:
    return class_types[owner]
  class_types[owner] = None  # 循环继承无法确定顺序
  parents = []
  for base in base_classes(owner):
    parent = class_type(base) if base in members else type('External', (), {})
    if parent is None:
      return None
    parents.append(parent)
  try:
    cls = type(owner, tuple(parents), {'fields': members[owner]})
  except TypeError:  # 重复基类或继承顺序冲突
    return None
  class_types[owner] = cls
  return cls


def class_member(owner, name, depth, writing):
  value = members[owner].get(name)
  if value is None:
    cls = class_type(owner)
    if cls is None:
      return None
    for base in cls.__mro__[1:]:
      fields = vars(base).get('fields')
      if fields is None:  # 到达外部基类，无法确认后面的同名成员是否被遮蔽
        return None
      value = fields.get(name)
      if value is not None:
        break
  if not isinstance(value, tuple):
    return value
  # 重绑属性不会改写属性原来指向的类或模块。
  if writing:
    return None
  if value[0] == 'typed':
    return Resolver(value[2]).instance(value[1])
  _, expression, function, file = value
  resolver = Resolver(file)
  resolver.scopes.append(arguments(function, resolver))
  return resolver.resolve(expression, depth + 1)


def local_bindings(table):
  """由 Python 决定局部名字，内部函数和推导式的绑定不会遮掉外层引用。"""
  for child in table.get_children():
    if isinstance(child, symtable.Function):
      yield (child.get_lineno(), child.get_name()), child.get_locals()
    yield from local_bindings(child)


def arguments(function, resolver):
  every = function.args.posonlyargs + function.args.args + function.args.kwonlyargs
  extra = [a for a in (function.args.vararg, function.args.kwarg) if a]
  return {a.arg: resolver.instance(a.annotation) for a in every} | {a.arg: None for a in extra}


class Resolver:
  def __init__(self, file):
    self.file = file
    self.scopes = []

  def instance(self, annotation):
    if isinstance(annotation, ast.Constant) and isinstance(annotation.value, str):
      try:
        annotation = ast.parse(annotation.value, mode='eval').body
      except SyntaxError:
        return None
    if isinstance(annotation, ast.BinOp):  # Foo | None
      return self.instance(annotation.left) or self.instance(annotation.right)
    if isinstance(annotation, ast.Subscript) and getattr(annotation.value, 'id', '') == 'Optional':
      return self.instance(annotation.slice)
    target = self.resolve(annotation) if annotation is not None else None
    return ('of', target) if isinstance(target, str) and target in members else None

  def binding(self, name):
    for scope in reversed(self.scopes):
      if name in scope:
        return scope[name]
    return names.get(self.file, {}).get(name)

  def resolve(self, node, depth=0):
    if isinstance(node, ast.Name):
      return settle(self.binding(node.id), self.file)
    if isinstance(node, ast.Attribute):
      return member(self.resolve(node.value, depth), node.attr, depth)
    if isinstance(node, ast.Call):
      target = self.resolve(node.func, depth)
      return ('of', target) if isinstance(target, str) and target in members else None
    if isinstance(node, (ast.Await, ast.NamedExpr)):
      return self.resolve(node.value, depth)
    return None


class References(ast.NodeVisitor):
  def __init__(self, file):
    self.file = file
    self.resolver = Resolver(file)
    self.owner = file
    self.owner_class = None
    self.kind = '引用'
    self.typing = False
    self.imports = {'__import__': '__import__', 'sorted': 'sorted'}
    self.specs = set()
    self.counts = Counter()

  def add(self, target, node, kind, text, entry=None, **details):
    if isinstance(target, str) and target != self.owner:
      if self.typing:
        kind = '类型'
      ref = {'from': self.owner, 'to': target, 'type': kind, 'line': node.lineno, 'text': text, **details}
      # 转导保留实际经过的模块，调用和导入依然指向原声明。
      if entry in names and target in known and entry != known[target]['file'] and entry != self.file:
        ref['entry'] = entry
      if kind == '写入':
        ref['property'] = node.attr
      refs.append(ref)

  def visit_as(self, kind, *nodes):
    before, self.kind = self.kind, kind
    for node in nodes:
      if node is not None:
        self.visit(node)
    self.kind = before

  def visit_FunctionDef(self, node):
    self.visit_as('引用', *node.decorator_list, *node.args.defaults, *node.args.kw_defaults)
    every = [*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs, node.args.vararg, node.args.kwarg]
    self.visit_as('类型', node.returns, *(a.annotation for a in every if a))
    scope = dict.fromkeys(locals_by_file[self.file][node.lineno, node.name])
    scope.update(arguments(node, self.resolver))
    if self.owner_class and (receiver := method_receiver(node)):
      first, class_method = receiver
      scope[first] = self.owner_class if class_method else ('of', self.owner_class)
    self.nested(node, scope, node.body)

  visit_AsyncFunctionDef = visit_FunctionDef

  def visit_ClassDef(self, node):
    self.visit_as('引用', *node.decorator_list)
    before = self.owner_class
    key = f'{self.file}#{node.name}'
    nested = bool(self.resolver.scopes) or before
    self.owner_class = None if nested else key
    owner, self.owner = self.owner, key if not nested else self.owner
    self.visit_as('继承', *node.bases)
    for item in [*node.keywords, *node.body]:
      self.visit(item)
    self.owner_class, self.owner = before, owner

  def measure(self, node):
    metric = complexity(node)
    if not metric['cognitive']:
      return
    name = getattr(node, 'name', None)
    key = (self.owner, name or getattr(node, 'slot', None))
    self.counts[key] += 1
    count = self.counts[key]
    owner = known.get(self.owner)
    items = owner.setdefault('nested', []) if owner else nested.setdefault(self.file, [])
    display = (owner['name'] + ' › ' if owner else '') + (name or '回调') + (f'·{count}' if count > 1 else '')
    items.append(dict(id=json.dumps([*key, count], ensure_ascii=False, separators=(',', ':')),
                      name=display, line=node.lineno, end=node.end_lineno, **metric))

  def nested(self, node, scope, body):
    owner, owner_class = self.owner, self.owner_class
    if not self.resolver.scopes:
      self.owner = f"{self.owner_class or self.file + '#'}{'.' if self.owner_class else ''}{node.name}"
    else:
      self.measure(node)
    self.owner_class = None
    with self.scope(scope):
      for item in body:
        self.visit(item)
    self.owner, self.owner_class = owner, owner_class

  @contextmanager
  def scope(self, bindings):
    imports = self.imports
    self.imports = {k: v for k, v in imports.items() if k not in bindings}
    self.resolver.scopes.append(bindings)
    try:
      yield
    finally:
      self.resolver.scopes.pop()
      self.imports = imports

  def visit_Lambda(self, node):
    self.measure(node)
    self.visit_as('引用', *node.args.defaults, *node.args.kw_defaults)
    with self.scope(arguments(node, self.resolver)):
      self.visit(node.body)

  def visit_ListComp(self, node):
    # 只有第一个可迭代对象在外层求值，其余表达式共享推导式的局部作用域。
    first, *rest = node.generators
    self.visit(first.iter)
    local = {n.id: None for gen in node.generators for n in ast.walk(gen.target)
             if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store)}
    with self.scope(local):
      for part in [*first.ifs, *rest]:
        self.visit(part)
      if isinstance(node, ast.DictComp):
        self.visit(node.key)
        self.visit(node.value)
      else:
        self.visit(node.elt)

  visit_DictComp = visit_SetComp = visit_GeneratorExp = visit_ListComp

  def visit_If(self, node):
    self.visit(node.test)
    # 只按导入来源识别类型守卫，取反后仅 else 分支在运行时跳过。
    test = node.test
    negated = isinstance(test, ast.UnaryOp) and isinstance(test.op, ast.Not)
    name = imported_name(test.operand if negated else test, self.imports)
    guard = name in ('typing.TYPE_CHECKING', 'typing_extensions.TYPE_CHECKING')
    before = self.typing
    for items, skipped in ((node.body, not negated), (node.orelse, negated)):
      self.typing = before or (guard and skipped)
      for item in items:
        self.visit(item)
    self.typing = before

  def visit_Import(self, node):
    for part in node.names:
      target = find(part.name, self.file)
      name, binding = import_binding(self.file, part)
      if self.resolver.scopes:
        self.resolver.scopes[-1][name] = binding
      if not target:
        self.imports[name] = part.name if part.asname else name
        packages.setdefault(self.file, []).append(part.name.split('.')[0])
      self.add(target, node, '加载', part.name)

  def visit_ImportFrom(self, node):
    base = absolute(node, self.file)
    source = module_of(base, node.level, self.file)
    if not node.level and not source:
      for part in node.names:
        self.imports[part.asname or part.name] = base + '.' + part.name
    targets = [settle(('import', base, part.name, node.level), self.file) for part in node.names]
    # from . import a, b 要的是兄弟模块，不是包的 __init__.py
    if not all(target in names and target != source for target in targets):
      details = {'namedImport': True}
      if node.names[0].name == '*':
        own = (names[source].get(name) for name in star_names(source))
        details = {'reexports': [key for key in own if key in known and known[key]['file'] == source]}
      self.add(source, node, '加载', '.' * node.level + (node.module or ''), **details)
    found = bool(source) or any(targets)
    for part, target in zip(node.names, targets):
      if self.resolver.scopes:
        self.resolver.scopes[-1][part.asname or part.name] = ('import', base, part.name, node.level)
      self.add(target, node, '导入', part.name, source)
    if not found and not node.level:
      packages.setdefault(self.file, []).append(base.split('.')[0])

  def visit_Assign(self, node):
    self.visit(node.value)
    for target in node.targets:
      if isinstance(target, ast.Name) and self.resolver.scopes and target.id in self.resolver.scopes[-1]:
        self.resolver.scopes[-1][target.id] = self.resolver.resolve(node.value)
      self.visit(target)

  def visit_AnnAssign(self, node):
    self.visit_as('类型', node.annotation)
    if node.value:
      self.visit(node.value)
    if isinstance(node.target, ast.Name) and self.resolver.scopes:
      self.resolver.scopes[-1][node.target.id] = self.resolver.instance(node.annotation)
    self.visit(node.target)

  def visit_Call(self, node):
    if node.args:
      call = node.imported = imported_name(node.func, self.imports)
      if call in ('__import__', 'importlib.import_module'):
        module = node.args[0]
        if isinstance(module, ast.Constant) and isinstance(module.value, str):
          self.add(find(module.value, self.file), node, '加载', module.value)
        else:
          dynamic.setdefault(self.file, node.lineno)
      if call == 'importlib.util.spec_from_file_location' and len(node.args) > 1:
        self.specs.add(node)
    for index, arg in enumerate(node.args):
      if isinstance(arg, ast.Lambda):
        arg.slot = (ast.unparse(node.func), index)
    for keyword in node.keywords:
      if isinstance(keyword.value, ast.Lambda):
        keyword.value.slot = (ast.unparse(node.func), keyword.arg)
    self.visit_as('调用', node.func)
    self.visit_as('引用', *node.args, *(k.value for k in node.keywords))

  def visit_Name(self, node):
    if isinstance(node.ctx, ast.Load):
      value = self.resolver.binding(node.id)
      entry = module_of(value[1], value[3], self.file) if isinstance(value, tuple) and value[0] == 'import' else None
      self.add(settle(value, self.file), node, self.kind, node.id, entry)

  def visit_Attribute(self, node):
    receiver = self.resolver.resolve(node.value)
    writing = not isinstance(node.ctx, ast.Load)
    target = member(receiver, node.attr, writing=writing)
    if target is None or receiver not in names:
      words.add(node.attr)
    self.add(target, node, '写入' if writing else self.kind, ast.unparse(node), receiver)
    inner = node.value
    while isinstance(inner, ast.Attribute):
      inner = inner.value
    if target is None or not isinstance(inner, ast.Name):
      self.visit_as('引用', node.value)

  def visit_BinOp(self, node):
    # 拼接路径的末段不能单独解析为文件引用。
    self.visit(node.left)
    if not (isinstance(node.op, ast.Div) and isinstance(node.right, ast.Constant)):
      self.visit(node.right)

  def visit_Constant(self, node):
    if not isinstance(node.value, str) or len(node.value) > 20000:
      return
    if len(node.value) < 200 and PATH.fullmatch(node.value):
      links.append({'from': self.owner, 'file': self.file, 'path': node.value, 'line': node.lineno})
      return
    words.update(re.findall(r'[\w-]+', node.value))
    for found in HTML_CLASS.findall(node.value):
      classes.extend({'from': self.owner, 'file': self.file, 'name': name, 'line': node.lineno} for name in found.split())


def main_guard(node):
  if not isinstance(node, ast.If) or not isinstance(node.test, ast.Compare):
    return False
  test = node.test
  if len(test.ops) != 1 or not isinstance(test.ops[0], ast.Eq):
    return False
  pair = (test.left, test.comparators[0])
  return (any(isinstance(x, ast.Name) and x.id == '__name__' for x in pair) and
          any(isinstance(x, ast.Constant) and x.value == '__main__' for x in pair))


# 仅画布启动的子进程有独立进度管道。标准输出始终只写完整分析结果。
progress = open(3, 'w', encoding='utf-8', buffering=1) if sys.argv[1:] == ['--progress'] else None


def tracked(stage, items):
  if not progress or not items:
    yield from items
    return
  total = len(items)
  print(stage, 0, total, sep='\t', file=progress)
  last = time.monotonic()
  for done, item in enumerate(items, 1):
    yield item
    now = time.monotonic()
    if done == total or now - last >= 0.08:
      print(stage, done, total, sep='\t', file=progress)
      last = now


for file in tracked('解析Python语法', files):
  names[file] = {}
  try:
    with tokenize.open(file) as stream:
      text = stream.read()
    locals_by_file[file] = dict(local_bindings(symtable.symtable(text, file, 'exec')))
    trees[file] = ast.parse(text, filename=file)
  except (SyntaxError, UnicodeError, ValueError) as error:
    warnings.append({'file': file, 'line': getattr(error, 'lineno', None) or 1, 'text': str(error)})

for file, tree in tracked('分析Python声明', trees.items()):
  declare(file, tree.body)
  if any(map(main_guard, tree.body)):
    mains.append(file)
  # 顶层执行语句可能是脚本入口。
  if any(isinstance(node, (ast.For, ast.While, ast.With, ast.If)) or
         isinstance(node, ast.Expr) and isinstance(node.value, ast.Call) for node in tree.body):
    entries.append(file)
# 星号转导可能串联或互相引用，直到没有新增名字。
changed = True
while changed:
  changed = False
  for file, base, level, source in stars:
    for name in star_names(source):
      if name not in names[file]:
        names[file][name] = ('import', base, name, level)
        changed = True
for file, public in exports.items():
  for name in public:
    key = names[file].get(name)
    if key in known:
      known[key]['external'] = True
# 外部基类可能通过回调使用派生类的方法。
external_bases = {key for key in bases if any(base not in members for base in base_classes(key))}
if external_bases:
  for symbol in symbols:
    if symbol.get('owner') in external_bases:
      symbol['external'] = True
for file, tree in tracked('追踪Python引用', trees.items()):
  visitor = References(file)
  visitor.visit(tree)
  if visitor.specs:
    plugins[file] = plugin_paths(file, tree, visitor.specs, dynamic)

excluded = {file: list(exclusions(tree)) for file, tree in tracked('标记Python数据行', trees.items())}
packages = {file: sorted(set(names) - sys.stdlib_module_names) for file, names in packages.items()}
sys.stdout.write(json.dumps(dict(symbols=symbols, refs=refs, links=links, classes=classes, warnings=warnings, entries=entries,
                                 packages=packages, words=sorted(words), mains=mains, nested=nested, dynamic=dynamic,
                                 plugins=plugins, exclusions=excluded)))

# 在解释器清理模块前释放整批语法树，避免退出时长时间占着输出管道。
trees.clear()
