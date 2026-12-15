import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

// 库的构建（效果页的配置在 demo/vite.config.ts）。十个入口各出一个 ESM 文件到 dist/，共用的代码落到 dist/chunks/。
// 核心六个（index、headless、internals、path、diff、audit），React 的四个（react/index、react/path、react/diff、react/audit）。
// 类型声明另由 tsc -p tsconfig.build.json 输出（逐文件，保证模块增强成立）。
const src = (p: string) => fileURLToPath(new URL(`./src/${p}`, import.meta.url))

// fuzzysort 只提供 UMD，随核心构建，避免调用方的 Rollup 额外需要 CommonJS 插件。
const EXTERNAL = /^(three|d3-force|@kgdiff\/[^/]+|react|react-dom)(\/.*)?$/

/** React 面板的样式表原样拷到 dist/react/styles.css（再配一个空的类型声明）：js 不引入它（可选），由用的人自己 import */
function copyStyles(): Plugin {
  return {
    name: 'kgstrata:react-styles',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'react/styles.css', source: readFileSync(src('react/styles.css'), 'utf8') })
      // 给 TypeScript 看的空声明：import 'kgstrata/react/styles.css' 在没配 vite/client 的项目里也不报“找不到模块”
      this.emitFile({ type: 'asset', fileName: 'react/styles.d.ts', source: '// kgstrata/react/styles.css: styles only, no exports\nexport {}\n' })
    },
  }
}

/**
 * 布局 worker 的地址写回最朴素的样子：base 设成 './' 时 Vite 产出的是套了两层的
 * new URL(new URL("../layout/worker.js", import.meta.url).href, "" + import.meta.url)，
 * 用的人的打包器（webpack、Parcel、Rollup 的插件……）只认 new Worker(new URL('字面量', import.meta.url))。
 * 换不掉就让构建失败，免得悄悄退回主线程
 */
function plainWorkerUrl(): Plugin {
  const NESTED = /new URL\(\s*\/\* @vite-ignore \*\/\s*new URL\(("[^"]+"), import\.meta\.url\)\.href,\s*"" \+ import\.meta\.url\s*\)/g
  return {
    name: 'kgstrata:plain-worker-url',
    renderChunk(code) {
      if (!code.includes('new Worker(')) return null
      const out = code.replace(NESTED, 'new URL($1, import.meta.url)')
      if (!/new Worker\(new URL\("\.\.\/layout\/worker\.js", import\.meta\.url\)/.test(out)) this.error('布局 worker 的地址不是 new Worker(new URL("../layout/worker.js", import.meta.url))：Vite 的产出变了，改 plainWorkerUrl')
      return { code: out, map: null }
    },
    // 压缩器可能将引号改成模板字符串。部分下游打包器只收普通字符串字面量。
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue
        chunk.code = chunk.code.replace('new Worker(new URL(`../layout/worker.js`,import.meta.url),{type:`module`',
          'new Worker(new URL("../layout/worker.js",import.meta.url),{type:"module"')
      }
    },
  }
}

export default defineConfig({
  publicDir: false,
  // 产物里的路径都相对 import.meta.url（布局 worker 的地址），不写死成站点根下的 /assets/
  base: './',
  plugins: [copyStyles(), plainWorkerUrl()],
  // 布局的 Web Worker（src/layout/worker.ts）：单独打成一个 ESM 文件，d3-force 打在里面，不再引别的文件。
  // 用的人的打包器看到 new Worker(new URL('../layout/worker.js', import.meta.url)) 时把它当一个文件拷走（或再打一遍）就行
  worker: {
    format: 'es',
    // 打包器可能直接复制整个 worker，完整压缩这份自包含文件。
    rolldownOptions: { output: { entryFileNames: 'layout/worker.js', minify: true } },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2023',
    minify: false,
    sourcemap: false,
    lib: {
      entry: {
        index: src('index.ts'),
        headless: src('headless.ts'),
        internals: src('internals.ts'),
        'path/index': src('path/index.ts'),
        'diff/index': src('diff/index.ts'),
        'audit/index': src('audit/index.ts'),
        'react/index': src('react/index.ts'),
        'react/path': src('react/path.tsx'),
        'react/diff': src('react/diff.tsx'),
        'react/audit': src('react/audit.tsx'),
      },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
    rolldownOptions: {
      external: (id) => EXTERNAL.test(id),
      output: {
        // 压缩内部标识符和空白，保留公开导出和调试堆栈中的函数名、类名。
        minify: { compress: true, mangle: { toplevel: true, keepNames: true }, codegen: true },
        // API 注释随声明文件发布，JS 保留许可证和打包器标注。
        comments: { legal: true, annotation: true, jsdoc: false },
        chunkFileNames: 'chunks/[name]-[hash].js',
        // React 的四个入口标成客户端组件：Next.js App Router 里从服务端组件直接引 <StrataCanvas> 和面板就不报错
        // （它们用了 hooks 和 context）。只标入口：入口引的共用块跟着算在客户端那一边
        banner: (chunk) => (chunk.isEntry && chunk.name.startsWith('react/') ? "'use client';" : ''),
        footer: chunk => {
          const notice = (id: string) => '/*! ' + id + '\n' + readFileSync(new URL('./node_modules/' + id + '/LICENSE', import.meta.url), 'utf8') + '\n*/'
          if (chunk.name === 'react/index') return notice('lucide-react')
          if (chunk.moduleIds.some(id => id.endsWith('/fuzzysort/fuzzysort.js'))) return notice('fuzzysort')
          return ''
        },
      },
    },
  },
})
