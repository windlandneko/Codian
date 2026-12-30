const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')

if (require.main === module) {
  const { fixture } = require('./fixture.js')
  require('node:test').test('VS Code 打开画板、折叠卡片并保存', () => {
    const { root } = fixture({
      'demo/main.js': 'export const n = 1',
      'demo/.codian/demo.md': '# Demo\n## App\n- main.js\n',
    })
    const args = [
      '--extensionDevelopmentPath=' + process.cwd(),
      '--extensionTestsPath=' + __filename,
      '--user-data-dir=' + join(root, 'profile'),
      '--extensions-dir=' + join(root, 'extensions'),
      '--wait',
      '--disable-workspace-trust',
      '--skip-welcome',
      join(root, 'demo'),
    ]
    execFileSync('code', args, { stdio: 'inherit', shell: process.platform === 'win32' })
    assert.match(readFileSync(join(root, 'demo/.codian/demo.md'), 'utf8'), /## App \{fold\}/)
  })
}

exports.run = async () => {
  const { commands, workspace, Uri } = require('vscode')
  const file = Uri.joinPath(workspace.workspaceFolders[0].uri, '.codian', 'demo.md')
  const doc = await workspace.openTextDocument(file)
  await commands.executeCommand('vscode.openWith', file, 'codian.canvas')
  for (let i = 0; i < 100 && !doc.isDirty; i++) {
    await commands.executeCommand('codian.collapseCards')
    await wait(100)
  }
  assert.ok(doc.isDirty, '画板未响应折叠命令')
  await doc.save()
}
