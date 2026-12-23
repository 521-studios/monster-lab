import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { transform } from 'esbuild'

export async function load(url, context, next) {
  if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
  if (!url.endsWith('.jsx')) return next(url, context)
  const src = await readFile(fileURLToPath(url), 'utf8')
  const { code } = await transform(src, { loader: 'jsx', jsx: 'automatic', format: 'esm', sourcefile: url, sourcemap: 'inline' })
  return { format: 'module', source: code, shortCircuit: true }
}
