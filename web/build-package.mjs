// Builds the editor for other apps into ../dist: lab.js, without React, pfsrd2-display and
// the engine, and lab.css, which only touches what's inside the editor. npm runs it when an app installs
// this repo, so it needs nothing but esbuild.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))
const target = ['chrome120', 'firefox121', 'safari17']
const [css, inRow] = await Promise.all(['editor', 'in-row'].map((name) => readFile(`${root}web/src/${name}.css`, 'utf8')))
await Promise.all([
  build({
    absWorkingDir: root,
    entryPoints: { lab: 'web/src/components/Lab.jsx' },
    outdir: 'dist',
    bundle: true,
    format: 'esm',
    jsx: 'automatic',
    target,
    external: ['react', 'react-dom', '@521studios/pfsrd2-display', './web/src/engine.js'],
    define: { 'import.meta.env': '{}' }, // same origin, as the app it's in
  }),
  // :where() adds no weight, so .Monster__* rules still win over the ones for plain elements.
  build({
    stdin: { contents: `:where(.lab) { background: var(--bg); color: var(--fg); font: 16px/1.5 Roboto, system-ui, sans-serif;\n:is(h1, h2, h3, legend) { color: inherit; opacity: 1; }\n${css.replaceAll(':root', '&')} }\n${inRow}`, loader: 'css' },
    outfile: `${root}dist/lab.css`,
    target: ['chrome111', 'firefox113', 'safari16.4'], // before nesting: writes each rule out in full
  }),
])
