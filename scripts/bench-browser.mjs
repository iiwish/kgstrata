// bench:layout --browser。只向浏览器提供内存里打包的库及其 Worker，不启动外部服务。
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { build } from 'vite'

async function bundle(dir) {
  const { output } = await build({
    configFile: false, logLevel: 'error', base: './',
    build: { write: false, rollupOptions: { input: resolve(dir, 'index.js'), preserveEntrySignatures: 'strict' } },
  })
  const files = new Map(output.map((file) => ['/' + file.fileName, file.code ?? file.source]))
  const entry = output.find((file) => file.isEntry).fileName
  return async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: `<body style="margin:0"><script type="module">import { Strata } from '/${entry}'; window.Strata = Strata</script>` })
    if (!files.has(path)) return route.abort()
    return route.fulfill({ contentType: 'text/javascript', body: files.get(path) })
  }
}

async function run(browser, route, data, worker, uploads, idle) {
  const page = await browser.newPage({ viewport: { width: 960, height: 640 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  try {
    await page.route('**/*', route)
    await page.goto('http://benchmark.test/')
    const result = idle ? await measureIdle(page, data) : await page.evaluate(uploads ? measureUploads : async ({ data, worker }) => {
      // 每次都在新页面内计数，不读取编译状态，以免在首帧前强制同步。
      let links = 0
      const proto = WebGL2RenderingContext.prototype
      const link = proto.linkProgram
      proto.linkProgram = function (program) {
        links++
        return link.call(this, program)
      }
      const begin = performance.now()
      const s = new window.Strata(document.body, { layoutWorker: worker, idleRotate: false })
      const nextFrame = () => new Promise((resolve) => {
        const off = s.on('tick', () => {
          off()
          resolve(performance.now())
        })
      })
      const start = performance.now()
      const issues = s.setData(data)
      const setData = performance.now() - start
      await s.ready()
      const prelinked = links
      const info = s.layoutInfo
      const frame = await nextFrame() - start
      const firstLinks = links
      const selected = performance.now()
      s.select('t0')
      const select = performance.now() - selected
      const selectFrame = await nextFrame() - selected
      // tick 只是提交。读回一个像素等待这一帧完成；首次选中可能还在等 WebGL 初始化，和连续选中分开记。
      const gl = document.querySelector('canvas').getContext('webgl2')
      const pixel = new Uint8Array(4)
      const finish = () => {
        gl.readPixels(480, 320, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
        if (gl.getError() !== gl.NO_ERROR || !pixel[3]) throw new Error('invalid frame')
        return performance.now()
      }
      const end = finish()
      const cold = end - selected
      const total = end - begin
      const selectLinks = links - firstLinks
      if (s.view.selected !== 't0') throw new Error('first selection mismatch')
      const warm = []
      const prefix = data.layers[0].id === 'graph' ? 'n' : 't'
      for (let i = 1; i <= 6; i++) {
        const id = prefix + i
        const t = performance.now()
        s.select(id)
        await nextFrame()
        const elapsed = finish() - t
        if (s.view.selected !== id) throw new Error('selection mismatch')
        if (i > 1) warm.push(elapsed)
      }
      const repeat = warm.sort((a, b) => a - b)[2]
      const expand = []
      for (let i = 0; i < 3; i++) {
        const t = performance.now()
        s.expand('t0')
        expand.push(performance.now() - t)
        if (!s.expanded.includes('t0')) throw new Error('not expanded')
        s.expand('t0', false)
      }
      s.dispose()
      return { issues, info, times: {
        init: start - begin, setData, frame, select, selectFrame, cold, total, repeat, expand: expand.sort((a, b) => a - b)[1],
        prelinked, firstLinks, selectLinks,
      } }
    }, { data, worker })
    assert.deepEqual(errors, [])
    assert.deepEqual(result.issues, [])
    assert.equal(result.info.worker, worker, 'unexpected worker fallback')
    assert.ok(!result.info.error)
    return result.times
  } finally {
    await page.close()
  }
}

export async function measureBrowser(cases, baseline, samples, { metal, uploads, idle }) {
  const builds = [{ name: 'current', route: await bundle('dist') }]
  if (baseline) builds.push({ name: 'baseline', route: await bundle(baseline) })
  const args = metal ? ['--enable-gpu', '--use-angle=metal'] : ['--enable-unsafe-swiftshader']
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args })
  try {
    const probe = await browser.newPage()
    const gpu = await probe.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2')
      if (!gl) throw new Error('WebGL 2 unavailable')
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      return { renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown', parallel: !!gl.getExtension('KHR_parallel_shader_compile') }
    })
    await probe.close()
    if (metal) assert.match(gpu.renderer, /Metal/i, 'Metal unavailable; refusing to measure fallback')
    console.log(gpu)
    console.log('Chromium', browser.version(), '960x640')
    if (idle) console.log('Worker; idle frames, draws, main thread CPU ms and GPU elapsed ms per second; wake = select through readPixels (ms), including scheduling (wait) and submission (submit)')
    else if (uploads) console.log('Worker; mean per frame: WebGL upload bytes/calls and renderer CPU submission ms (median across pages)')
    else console.log('frame = first tick after ready(); cold/repeat = select through readPixels; total = construction through first selection readback')
    const table = []
    for (const [graph, data] of cases) {
      const layer = data.layers[1].id
      if (!idle) for (let i = 0; i < 8; i++) data.nodes.push({ id: 'f' + i, layer, label: 'field' + i, parent: 't0' })
      for (const worker of uploads || idle ? [true] : [false, true]) {
        const rows = new Map(builds.map((b) => [b.name, []]))
        for (let i = 0; i <= samples; i++) {
          for (const b of builds) {
            const times = await run(browser, b.route, data, worker, uploads, idle)
            if (idle && b.name === 'current') {
              assert.equal(times.raf, 0, 'settled engine still requesting frames')
              assert.equal(times.frames, 0, 'settled renderer still running')
              assert.equal(times.draws, 0, 'unexpected idle WebGL draw')
            }
            if (uploads && b.name === 'current') {
              assert.equal(times.idle.calls, 0, 'stable frames should reuse all buffers and textures')
              assert.equal(times.camera.nodes + times.camera.edges, 0, 'camera movement changed world-space data')
              assert.ok(times.select.nodes && times.select.edges && times.select.atlas, 'missing selection uploads')
            }
            if (i) rows.get(b.name).push(times)
          }
          builds.reverse()
        }
        for (const [name, times] of rows) {
          for (const phase of uploads ? Object.keys(times[0]) : [null]) {
            const row = { graph, name, ...(phase ? { phase } : { worker }) }
            const series = phase ? times.map((t) => t[phase]) : times
            for (const key of Object.keys(series[0])) {
              const values = series.map((t) => t[key]).sort((a, b) => a - b)
              row[key] = values.includes(null) ? 'n/a' : Number(values[Math.floor(samples / 2)].toFixed(2))
            }
            table.push(row)
          }
        }
      }
    }
    console.table(table)
  } finally {
    await browser.close()
  }
}

// 不订阅 tick，否则会主动要求连续绘制。用原生 rAF 等待收敛，计时窗口内不轮询。
async function measureIdle(page, data) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const cpu = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics')
    return metrics.find((m) => m.name === 'ThreadTime').value
  }
  const result = await page.evaluate(async (data) => {
    const raf = window.requestAnimationFrame.bind(window)
    let now = 0
    let callbacks = 0
    window.requestAnimationFrame = (fn) => raf(() => {
      callbacks++
      fn(now += 50)
    })
    const s = new window.Strata(document.body, { layoutWorker: true, idleRotate: false })
    const issues = s.setData(data)
    await s.ready()
    const r = s.renderer
    const gl = r.gl.getContext()
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    const next = () => new Promise((resolve) => raf(resolve))
    for (let i = 0; i < 100; i++) await next()
    if (!s.core.looks || !r.width || !r.height || gl.getError()) throw Error('invalid initial frame')
    const queries = []
    let frames = 0
    let draws = 0
    let measuring = false
    for (const key of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const draw = gl[key].bind(gl)
      gl[key] = (...args) => {
        draws++
        return draw(...args)
      }
    }
    const render = r.frame.bind(r)
    r.frame = (...args) => {
      frames++
      if (!ext || !measuring) return render(...args)
      const q = gl.createQuery()
      queries.push(q)
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q)
      const moving = render(...args)
      gl.endQuery(ext.TIME_ELAPSED_EXT)
      return moving
    }
    window.measure = async () => {
      if (ext) gl.getParameter(ext.GPU_DISJOINT_EXT)
      callbacks = frames = draws = 0
      measuring = true
      const start = performance.now()
      await new Promise((resolve) => setTimeout(resolve, 1200))
      measuring = false
      const seconds = (performance.now() - start) / 1000
      return { seconds, raf: callbacks / seconds, frames: frames / seconds, draws: draws / seconds }
    }
    window.finish = async () => {
      frames = draws = 0
      let wait = 0
      const frame = s.plugins.frame.bind(s.plugins)
      s.plugins.frame = (dt) => {
        wait = performance.now() - start
        return frame(dt)
      }
      const start = performance.now()
      s.select('n1')
      await next()
      const submit = performance.now() - start - wait
      const pixel = new Uint8Array(4)
      gl.readPixels(480, 320, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      const wake = performance.now() - start
      if (!frames || !draws || !pixel[3] || gl.getError() || s.selected !== 'n1') throw Error('wake failed')
      let gpu = null
      if (ext) {
        const ready = () => queries.every((q) => gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE))
        for (let i = 0; i < 60 && !ready(); i++) await next()
        if (ready() && !gl.getParameter(ext.GPU_DISJOINT_EXT)) {
          gpu = queries.reduce((n, q) => n + gl.getQueryParameter(q, gl.QUERY_RESULT), 0) / 1e6
        }
        for (const q of queries) gl.deleteQuery(q)
      }
      s.dispose()
      return { wake, gpu, wait, submit }
    }
    return { info: s.layoutInfo, issues }
  }, data)
  const before = await cpu()
  const { seconds, raf, frames, draws } = await page.evaluate(() => window.measure())
  const cpuMs = (await cpu() - before) * 1000 / seconds
  const { wake, gpu, wait, submit } = await page.evaluate(() => window.finish())
  return { ...result, times: { nodes: result.info.nodes, raf, frames, draws, cpuMs, gpuMs: gpu === null ? null : gpu / seconds, wait, submit, wake } }
}

// 在页面内按实际 WebGL 调用计数。用固定动画步长让两份构建经历相同的层高缓动和标签淡入。
async function measureUploads({ data, worker }) {
  const raf = window.requestAnimationFrame.bind(window)
  let now = 0
  window.requestAnimationFrame = (fn) => raf(() => fn(now += 50))
  const s = new window.Strata(document.body, { layoutWorker: worker, idleRotate: false })
  const issues = s.setData(data)
  await s.ready()
  const info = s.layoutInfo
  const tick = () => new Promise((resolve) => {
    const off = s.on('tick', () => { off(); resolve() })
  })
  // 持续订阅以固定动画步长；自然休眠另用 --idle 测量。
  s.on('tick', () => {})
  for (let i = 0; i < 110; i++) await tick()
  const r = s.renderer
  const gl = document.querySelector('canvas').getContext('webgl2')
  const nodes = new Set(Object.values(r.nodes.mesh.geometry.attributes).map((a) => a.array))
  const edges = new Set(Object.values(r.edges.mesh.geometry.attributes).map((a) => a.array))
  let stats
  const wrap = (key, count) => {
    const fn = gl[key].bind(gl)
    gl[key] = (...args) => {
      stats.calls++
      count(...args)
      fn(...args)
    }
  }
  const buffer = (src, start = 0, length = 0) => {
    const bytes = length ? length * src.BYTES_PER_ELEMENT : src.byteLength - start * src.BYTES_PER_ELEMENT
    stats[nodes.has(src) ? 'nodes' : edges.has(src) ? 'edges' : 'other'] += bytes
  }
  wrap('bufferData', (_, src, usage, ...range) => { if (typeof src !== 'number') buffer(src, ...range) })
  wrap('bufferSubData', (_, offset, ...args) => buffer(...args))
  // 测量阶段的纹理只有 RGBA 浮点边数据和 RGBA8 标签；遇到别的格式立即报错。
  for (const key of ['texSubImage2D', 'texImage2D']) wrap(key, (...args) => {
    const sub = key === 'texSubImage2D'
    const src = args.length >= 9 ? args[8] : args.at(-1)
    if (src == null) return
    const [format, type] = args.slice(args.length >= 9 ? 6 : sub ? 4 : 3)
    if (format !== gl.RGBA || (type !== gl.FLOAT && type !== gl.UNSIGNED_BYTE)) throw Error('unexpected texture format')
    const [w, h] = args.length >= 9 ? args.slice(sub ? 4 : 3) : [src.width, src.height]
    stats[type === gl.FLOAT ? 'edges' : 'atlas'] += w * h * (type === gl.FLOAT ? 16 : 4)
  })
  const draw = r.frame.bind(r)
  r.frame = (...args) => {
    const start = performance.now()
    const moving = draw(...args)
    stats.submitMs += performance.now() - start
    return moving
  }
  const pixel = new Uint8Array(4)
  const times = {}
  const measure = async (name, action) => {
    stats = { nodes: 0, edges: 0, atlas: 0, other: 0, calls: 0, submitMs: 0 }
    for (let i = 0; i < 8; i++) {
      action(i)
      await tick()
    }
    gl.readPixels(480, 320, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
    if (gl.getError() || !pixel[3]) throw Error('invalid frame')
    stats.bytes = stats.nodes + stats.edges + stats.atlas + stats.other
    times[name] = Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, v / 8]))
  }
  const id = (i) => (data.layers[0].id === 'graph' ? 'n' : 't') + (i + 1)
  await measure('idle', () => {})
  await measure('select', (i) => s.select(id(i)))
  await measure('revisit', (i) => s.select(id(i)))
  if (s.view.selected !== id(7)) throw Error('selection mismatch')
  const { position, target } = s.view.camera
  s.setView({ camera: { position: [position[2], position[1], -position[0]], target } })
  await measure('camera', () => {})
  s.shot('top')
  await measure('stack', () => {})
  s.dispose()
  return { issues, info, times }
}
