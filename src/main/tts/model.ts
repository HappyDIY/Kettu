import { app } from 'electron'
import { createHash } from 'node:crypto'
import { createReadStream, constants } from 'node:fs'
import { copyFile, mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import files from './manifest.json'

const model = 'mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-4bit'
const version = 'f35faf19b0cc2160865af64ecf0f22f83d335135'
type Asset = (typeof files)[number]
export const total = files.reduce((n, f) => n + f.size, 0)

async function size(file: string) {
  return (await stat(file).catch(() => null))?.size ?? 0
}

async function valid(file: string, asset: Asset, signal: AbortSignal) {
  if ((await size(file)) !== asset.size) return false
  // The Hub records Git blob IDs for metadata and SHA-256 for LFS weights.
  const git = asset.hash.length === 40
  const hash = createHash(git ? 'sha1' : 'sha256')
  if (git) hash.update('blob ' + asset.size + '\0')
  for await (const chunk of createReadStream(file, { signal, highWaterMark: 512 * 1024 }))
    hash.update(chunk)
  return hash.digest('hex') === asset.hash
}

async function fetchAsset(
  file: string,
  asset: Asset,
  signal: AbortSignal,
  progress: (bytes: number) => void,
) {
  let start = await size(file)
  if (start >= asset.size) start = 0
  const response = await fetch(
    'https://huggingface.co/' + model + '/resolve/' + version + '/' + asset.name,
    {
      headers: start ? { Range: 'bytes=' + start + '-' } : {},
      signal: AbortSignal.any([signal, AbortSignal.timeout(30 * 60_000)]),
    },
  )
  if (!response.ok || !response.body) throw new Error('Model unavailable')
  if (response.status !== 206) start = 0
  const handle = await open(file, start ? 'a' : 'w')
  try {
    const reader = response.body.getReader()
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        start += value.length
        if (start > asset.size) throw new Error('Unexpected model size')
        await handle.writeFile(value)
        progress(start)
      }
    } finally {
      await reader.cancel()
    }
  } finally {
    await handle.close()
  }
  if (start < asset.size) throw new Error('Incomplete download')
  if (!(await valid(file, asset, signal))) {
    await rm(file, { force: true })
    throw new Error('Invalid model')
  }
}

export async function prepareModel(
  download: boolean,
  signal: AbortSignal,
  progress: (bytes: number, total: number) => void,
) {
  const root = path.join(app.getPath('userData'), 'tts', version)
  const cache = path.join(
    process.env.HF_HUB_CACHE ??
      path.join(
        process.env.HF_HOME ?? path.join(app.getPath('home'), '.cache', 'huggingface'),
        'hub',
      ),
    'models--' + model.replace('/', '--'),
    'snapshots',
    version,
  )
  await mkdir(path.join(root, 'speech_tokenizer'), { recursive: true })
  const missing: Asset[] = []
  for (const asset of files) {
    signal.throwIfAborted()
    const file = path.join(root, asset.name)
    if (await valid(file, asset, signal)) continue
    const source = path.join(cache, asset.name)
    if ((await size(source)) === asset.size) {
      // The Swift tokenizer writes to its model folder. Never give it the shared snapshot.
      const temp = file + '.clone'
      await copyFile(source, temp, constants.COPYFILE_FICLONE)
      if (await valid(temp, asset, signal)) {
        await rename(temp, file)
        continue
      }
      await rm(temp, { force: true })
    }
    missing.push(asset)
  }
  const required = missing.reduce((sum, f) => sum + f.size, 0)
  progress(0, required)
  if (required && !download) return null
  let received = 0
  for (const asset of missing) {
    const file = path.join(root, asset.name)
    await fetchAsset(file + '.partial', asset, signal, (bytes) =>
      progress(received + bytes, required),
    )
    await rename(file + '.partial', file)
    received += asset.size
  }
  const config = JSON.parse(await readFile(path.join(root, 'config.json'), 'utf8'))
  const voices = Object.keys(config.talker_config.spk_id)
  return { root, voices }
}
