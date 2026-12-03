import { readdir, readFile, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { Script } from 'node:vm';

const root = new URL('../', import.meta.url);
const source = new URL('src/', root);
const demo = process.argv.includes('--demo');
const output = demo ? 'tenshin-ranman-demo.html' : 'tenshin-ranman-playtest.html';

const chunks = [];
for (const name of (await readdir(source, { recursive: true })).filter(file => file.endsWith('.ts')).sort()) {
  const id = name.replaceAll(path.sep, '/');
  const raw = await readFile(new URL(id, source), 'utf8');
  const exported = [];
  const js = stripTypeScriptTypes(raw).replace(/[^\S\r\n]+$/gm, '')
    .replace(/^import '\.\/style\.css';\s*$/m, '')
    .replace(/^import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+\.ts)['"];?/gm, (_, bindings, relative) => {
      const dependency = path.posix.normalize(path.posix.join(path.posix.dirname(id), relative));
      return 'const {' + bindings.replace(/\bas\b/g, ':') + '} = load(' + JSON.stringify(dependency) + ');';
    })
    .replace(/^export (const|function|class) (\w+)/gm, (_, kind, identifier) => {
      exported.push(identifier);
      return kind + ' ' + identifier;
    });
  chunks.push(JSON.stringify(id) + ': (load) => {\n' + js + '\nreturn {' + exported.join(', ') + '};\n}');
}

const js = [
  '(() => {',
  '"use strict";',
  'const modules = {' + chunks.join(',\n') + '};',
  'const loaded = Object.create(null);',
  'const load = id => loaded[id] ?? (loaded[id] = modules[id](load));',
  'load("main.ts");',
  '})();',
].join('\n');
new Script(js, { filename: output });

const css = await readFile(new URL('style.css', source), 'utf8');
const template = await readFile(new URL('index.html', root), 'utf8');
const html = (demo ? template.replace('<main id="app">', '<main id="app" data-edition="demo">') : template)
  .replace('</head>', () => '<style>\n' + css + '\n</style>\n  </head>')
  .replace('<script type="module" src="/src/main.ts"></script>',
    () => '<script>\n' + js.replace(/<\/script/gi, '<\\/script') + '\n</script>');
await writeFile(new URL(output, root), html, 'utf8');
console.log(output);

