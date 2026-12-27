import { createHash } from 'node:crypto'
import process from 'node:process'
import { execFileSync } from 'node:child_process'
import { mkdir, copyFile, readdir, writeFile, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { download } from '../../tools/install/download.mjs'

const cwd = path.dirname(fileURLToPath(import.meta.url))
const out = path.resolve(process.argv[2] ?? 'out/helpers')
await mkdir(out, { recursive: true })
const args = [
  'build',
  '--build-system',
  'native',
  '--disable-automatic-resolution',
  '-c',
  'release',
  '--product',
  'kettu-tts',
]
execFileSync('swift', args, { cwd, stdio: 'inherit' })
const bin = execFileSync('swift', [...args, '--show-bin-path'], { cwd, encoding: 'utf8' }).trim()
// mlx-swift 0.33.1 embeds MLX 0.32.5. Only extract its Metal library, built for macOS 14.
const archive = path.join(cwd, '.build', 'metal.zip')
const sha256 = 'c662c3543b9c5da2cbe121269cdf099d14447a48dac2d4d3e96965df3629c787'
const cached = await readFile(archive).catch(() => null)
if (!cached || createHash('sha256').update(cached).digest('hex') !== sha256) {
  await writeFile(
    archive,
    await download(
      'https://files.pythonhosted.org/packages/82/9f/de0f97f5f59cef6335c5a22ce9f262da0f1743f70e7ab080286f5fb3bdee/mlx_metal-0.32.5-py3-none-macosx_14_0_arm64.whl',
      { sha256 },
    ),
  )
}
execFileSync('/usr/bin/unzip', ['-oj', archive, '*/mlx.metallib', '-d', out])
const root = path.join(cwd, '.build', 'checkouts')
const notices = []
for (const name of [
  ...(await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name),
  'mlx-swift/Source/Cmlx/mlx',
  'mlx-swift/Source/Cmlx/mlx-c',
]) {
  const folder = path.join(root, name)
  for (const file of await readdir(folder)) {
    if (/^(license|notice|copying)(\.(txt|md))?$/i.test(file))
      notices.push(name + '\n' + (await readFile(path.join(folder, file), 'utf8')))
  }
}
await writeFile(path.join(out, 'kettu-tts-notices.txt'), notices.join('\n\n'))
await copyFile(path.join(bin, 'kettu-tts'), path.join(out, 'kettu-tts'))
