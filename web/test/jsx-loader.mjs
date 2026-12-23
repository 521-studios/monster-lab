// `node --import ./test/jsx-loader.mjs`: lets node --test load the app's .jsx
// (compiled by esbuild, the same JSX transform Vite uses) and ignore .css
// imports, so component tests can render with react-dom/server. No DOM.
import { register } from 'node:module'

register('./jsx-hooks.mjs', import.meta.url)
