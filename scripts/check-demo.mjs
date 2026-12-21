// 对构建后的效果页跑真实的 WebGL、Worker、面板和命中测试。先 pnpm build:demo。
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'

const server = await preview({ root: 'demo', configFile: false, preview: { host: '127.0.0.1', port: 0 } })
const url = server.resolvedUrls.local[0]
const errors = []
let browser

async function open(width, height, query, reducedMotion = 'no-preference', keepFrame = false) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 900, reducedMotion })
  page.setDefaultTimeout(12_000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  if (keepFrame) {
    // 比较两次操作后的图像时，等面板更新完再取样。此时静止图已可能停帧，
    // 未保留的 WebGL 缓冲在送显后不保证可读。仅这个用例保留最近一帧。
    await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (kind, options) {
        return get.call(this, kind, kind === 'webgl2' ? { ...options, preserveDrawingBuffer: true } : options)
      }
    })
  }
  if (query.includes('stress=')) {
    await page.addInitScript(() => {
      // 每个上下文单独记，不读编译状态、不强制 GPU 同步。
      const proto = WebGL2RenderingContext.prototype
      const link = proto.linkProgram
      proto.linkProgram = function (program) {
        this.links = (this.links ?? 0) + 1
        return link.call(this, program)
      }
      for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
        const draw = proto[name]
        proto[name] = function (...args) {
          this.atFirstDraw ??= this.links
          this.draws = (this.draws ?? 0) + 1
          return draw.apply(this, args)
        }
      }
    })
  }
  await page.goto(url + '?' + query)
  await page.locator('.kgs-layer-eye').first().waitFor({ state: 'attached' })
  return page
}

// 直接取画布像素，不把覆盖其上的 HTML 面板当成图。
async function pixels(page, restore = false) {
  return page.locator('canvas').evaluate(async (canvas, restore) => {
    if (restore) {
      const ext = canvas.getContext('webgl2').getExtension('WEBGL_lose_context')
      if (!ext) return null
      // 在恢复事件的同一轮注册读回，静止画面可能只重绘这一帧。
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('WebGL 上下文恢复超时')), 8000)
        canvas.addEventListener('webglcontextlost', () => setTimeout(() => ext.restoreContext(), 0), { once: true })
        canvas.addEventListener('webglcontextrestored', () => {
          clearTimeout(timer)
          resolve()
        }, { once: true })
        ext.loseContext()
      })
    }
    await new Promise(requestAnimationFrame)
    const sample = document.createElement('canvas')
    sample.width = sample.height = 96
    const ctx = sample.getContext('2d')
    ctx.drawImage(canvas, 0, 0, 96, 96)
    const { data } = ctx.getImageData(0, 0, 96, 96)
    const colors = new Uint32Array(data.buffer)
    // 浅蓝渐变和盘沿本身就有许多颜色；另数明显着色的像素，防止只画出了底图。
    let ink = 0
    for (let i = 0; i < data.length; i += 4) {
      const low = Math.min(data[i], data[i + 1], data[i + 2])
      if (low < 180 && Math.max(data[i], data[i + 1], data[i + 2]) - low > 40) ink++
    }
    return { count: new Set(colors).size, ink, hash: colors.reduce((n, c) => (Math.imul(n, 31) + c) | 0, 0) }
  }, restore)
}

async function snapshot(page, name) {
  if (process.env.DEMO_SCREENSHOTS) await page.screenshot({ path: `${process.env.DEMO_SCREENSHOTS}/${name}.png`, animations: 'disabled' })
}

const programs = (page) => page.locator('canvas').evaluate((canvas) => {
  const { links, atFirstDraw } = canvas.getContext('webgl2')
  return { links, atFirstDraw }
})

async function checkControls(page, name) {
  const toggle = page.locator('.layer-toggle')
  if (await toggle.isVisible()) await toggle.click()
  const eye = page.locator('.kgs-layer-eye').last()
  const initial = name && await pixels(page)
  await eye.click()
  assert.equal(await eye.getAttribute('aria-pressed'), 'false')
  if (initial) {
    assert.ok(initial.count > 100, '画布没有画出图')
    assert.notEqual((await pixels(page)).hash, initial.hash, '隐藏图层后画布没有变化')
  }
  await eye.click()
  assert.equal(await eye.getAttribute('aria-pressed'), 'true')
  const blocked = await page.locator('.layers button, .cams button').evaluateAll((buttons) =>
    buttons.filter((b) => {
      const rect = b.getBoundingClientRect()
      return !b.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
    }).map((b) => b.textContent || b.title),
  )
  assert.deepEqual(blocked, [], '有控件被遮挡: ' + blocked.join(', '))
  if (name) await snapshot(page, name)
  if (await toggle.isVisible()) await toggle.click()
}

async function checkStack(page) {
  const canvas = page.locator('canvas')
  const resets = await canvas.evaluateHandle((el) => {
    let n = 0
    const observer = new MutationObserver((records) => { n += records.length })
    observer.observe(el, { attributes: true, attributeFilter: ['width', 'height'] })
    return () => {
      observer.disconnect()
      return n
    }
  })
  const toggle = page.locator('.layer-toggle')
  await page.locator('.cams button').last().click()
  await toggle.click()
  await page.locator('.layers').waitFor()
  const open = await pixels(page)
  await toggle.click()
  await page.locator('.layers').waitFor({ state: 'hidden' })
  const closed = await pixels(page)
  assert.ok(open.count > 100 && closed.count > 100 && open.hash !== closed.hash, '面板开合没有更新叠看画面')
  assert.equal(await resets.evaluate((read) => read()), 0, '面板开合重置了画布尺寸')
  await resets.dispose()
  await snapshot(page, '390-stack')
  await page.setViewportSize({ width: 844, height: 390 })
  await page.waitForFunction(() => document.querySelector('canvas').width === 844)
  await snapshot(page, '844-stack')
  await checkControls(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForFunction(() => document.querySelector('canvas').width === 390)
  await page.locator('.cams button').first().click()
}

async function checkSearch() {
  const page = await open(390, 844, 'lang=zh&theme=light&hidden=person', 'reduce')
  const search = page.locator('.kgs-search')
  const input = search.locator('input')
  await search.getByRole('button', { name: '搜索节点' }).tap()
  await input.fill('曹')
  await search.locator('select').selectOption('person')
  const match = search.getByRole('option').filter({ hasText: '曹操' })
  await match.waitFor()
  assert.equal(await match.locator('[aria-label="隐藏图层"]').count(), 1)
  await snapshot(page, '390-search')
  await match.tap()
  await search.locator('[aria-label="返回定位前视图"]').waitFor()
  const eye = page.locator('.kgs-layer-eye').last()
  assert.equal(await eye.getAttribute('aria-pressed'), 'true')
  assert.equal(await input.inputValue(), '曹操')
  const panel = page.locator('.kgs-details')
  await panel.getByText('曹操', { exact: true }).waitFor()
  for (const [width, height] of [[320, 568], [640, 360], [390, 844]]) {
    await page.setViewportSize({ width, height })
    const usable = await panel.locator('.kgs-details-body').evaluate(el => el.clientHeight >= 100 && el.scrollWidth <= el.clientWidth)
    assert.ok(usable, width + 'px 下关系列表没有足够空间')
    await snapshot(page, width + '-details')
  }
  const y = (await panel.boundingBox()).y
  await panel.getByRole('button', { name: '属性' }).tap()
  await panel.getByText('p:caocao').waitFor()
  await panel.getByRole('button', { name: /跨层映射/ }).tap()
  assert.equal((await panel.boundingBox()).y, y, '切换详情页移动了图的取景区域')
  await panel.locator('.kgs-details-row[title="s:wei"]').tap()
  assert.equal(await input.inputValue(), '曹魏')
  await panel.locator('.kgs-details-row[title="s:shu"]').first().tap()
  assert.equal(await input.inputValue(), '蜀汉')
  await panel.getByRole('button', { name: '返回曹魏' }).tap()
  await panel.getByRole('button', { name: '返回曹操' }).tap()
  assert.equal(await input.inputValue(), '曹操')
  assert.match(await panel.locator('.kgs-details-tabs [aria-pressed=true]').innerText(), /跨层映射/)
  await page.keyboard.press('Control+k')
  await input.fill('诸亮')
  await input.press('Enter')
  assert.equal(await input.inputValue(), '诸葛亮')
  await search.getByRole('button', { name: '返回定位前视图' }).tap()
  await panel.waitFor({ state: 'detached' })
  assert.equal(await eye.getAttribute('aria-pressed'), 'false')
  assert.equal(await input.inputValue(), '')
  await page.close()
}

async function checkLens() {
  const page = await open(390, 844, 'lang=zh&theme=light', 'reduce')
  await page.locator('.cams button').last().click()
  // 镜头动画按每帧最多 50ms 推进；等待叠看机位收敛，不依赖软件 WebGL 的帧率。
  await page.evaluate(async () => {
    let elapsed = 0, last = performance.now()
    while (elapsed < 2000) {
      const now = await new Promise(requestAnimationFrame)
      elapsed += Math.min(50, now - last)
      last = now
    }
  })
  // 这个视口下官渡之战、袁绍军、袁氏在同一投影位置。
  const lens = page.locator('.kgs-lens')
  await page.touchscreen.tap(117, 460)
  await lens.waitFor()
  await page.waitForFunction(() => {
    const el = document.querySelector('.kgs-lens canvas')
    if (!el?.width || !el.height) return false
    const data = el.getContext('2d').getImageData(0, 0, el.width, el.height).data
    return new Set(new Uint32Array(data.buffer)).size > 50
  })
  const rect = await lens.boundingBox()
  assert.ok(rect && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= 390 && rect.y + rect.height <= 844)
  assert.equal(await lens.locator('.kgs-lens-pin').count(), 3)
  await snapshot(page, '390-lens')
  await page.keyboard.press('Escape')
  await lens.waitFor({ state: 'hidden' })
  await page.touchscreen.tap(117, 460)
  await lens.getByRole('button', { name: '袁绍军', exact: true }).tap()
  await lens.waitFor({ state: 'hidden' })
  await page.locator('.kgs-details-head').getByText('袁绍军').waitFor()
  await page.getByRole('button', { name: '关闭详情' }).tap()
  await page.locator('.kgs-details').waitFor({ state: 'detached' })
  await page.close()
}

async function checkDetails() {
  const page = await open(1280, 800, 'lang=en&data=shop', 'reduce')
  await page.getByRole('tab', { name: 'Audit' }).click()
  const compare = page.getByRole('button', { name: 'Compare ontology and joins' })
  await compare.click()
  assert.deepEqual(await page.locator('.shop-path li').allTextContents(), ['Customer → Order · customers → orders', 'Order → Coupon · Unreachable', 'Coupon → Promotion · Unmapped'])
  await compare.click()
  assert.equal(await page.locator('.shop-path li').count(), 0)
  await page.getByRole('tab', { name: 'Overview' }).click()
  await page.keyboard.press('Control+k')
  const input = page.locator('.kgs-search input')
  await input.fill('orders')
  await page.getByRole('listbox').getByRole('option').first().click()
  const panel = page.locator('.kgs-details')
  await panel.getByRole('button', { name: /Mappings/ }).click()
  assert.equal(await panel.locator('[title="c:order"] b').innerText(), '×11')
  await snapshot(page, '1280-mappings')
  await panel.getByRole('button', { name: 'Expand node' }).click()
  await panel.locator('[title="fld:orders.order_id"]').click()
  await panel.getByRole('button', { name: /Mappings/ }).click()
  assert.equal(await panel.locator('[title="c:order"] b').count(), 0)
  await panel.locator('[title="c:order"]').click()
  await panel.getByRole('button', { name: 'Back to order_id' }).click()
  await panel.getByRole('button', { name: 'Back to orders' }).click()
  await panel.getByRole('button', { name: 'Collapse node' }).click()
  await page.getByRole('tab', { name: 'Paths' }).click()
  await panel.waitFor({ state: 'detached' })
  await page.close()
}

async function checkSaved(page) {
  const saved = page.locator('.kgs-path-actions button[aria-pressed]')
  const library = page.getByRole('button', { name: '路径收藏' })
  const assertRoute = async () => {
    await page.locator('.kgs-route-shared').waitFor()
    assert.equal(await page.locator('.kgs-route-options button').nth(1).getAttribute('aria-pressed'), 'true')
    assert.deepEqual(await page.locator('.kgs-route li button').evaluateAll(rows => rows.map(r => r.title)), ['p:liubei', 's:wei', 'e:chibi'])
    const summary = await page.locator('.kgs-explore-filters button').textContent()
    assert.match(summary, /效力/)
    assert.match(summary, /牵涉/)
  }
  await saved.tap()
  assert.equal(await saved.getAttribute('aria-pressed'), 'true')
  // 复制失败时必须保留可手动复制的链接；测试不触碰系统剪贴板。
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  await page.getByRole('button', { name: '复制路径链接' }).tap()
  const link = new URL(await page.locator('.kgs-saved-popover input').inputValue())
  assert.ok(link.hash.startsWith('#kg-path=') && !link.searchParams.has('unrelated'))
  assert.equal(link.searchParams.get('data'), 'threekingdoms')
  await page.reload()
  await library.tap()
  await snapshot(page, '390-bookmarks')
  await page.locator('.kgs-saved-row button').first().tap()
  await assertRoute()
  assert.equal(await saved.getAttribute('aria-pressed'), 'true')
  await saved.tap()
  assert.equal(await saved.getAttribute('aria-pressed'), 'false')
  link.searchParams.set('worker', '1')
  await page.goto(link.href)
  await assertRoute()
  assert.equal(await saved.getAttribute('aria-pressed'), 'false')
  await checkPng(page, 'path', () => page.getByRole('button', { name: /导出高清 PNG/ }).tap())
  await assertRoute()
  await page.evaluate(() => { location.hash = 'kg-path=%broken' })
  await page.getByText(/路径无效或在当前图中已不可用/).waitFor()
  await assertRoute()
}

async function checkPng(page, kind, trigger) {
  const before = await page.locator('canvas').first().evaluate(el => [el.width, el.height])
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), trigger()])
  if (process.env.DEMO_SCREENSHOTS) await download.saveAs(`${process.env.DEMO_SCREENSHOTS}/${kind}-export.png`)
  const chunks = []
  for await (const chunk of await download.createReadStream()) chunks.push(chunk)
  const png = Buffer.concat(chunks)
  assert.equal(png.readUInt32BE(16), 2560)
  assert.equal(png.readUInt32BE(20), 1440)
  const ink = await page.evaluate(async b64 => {
    const data = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
    const image = await createImageBitmap(new Blob([data], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0, 640, 360)
    image.close()
    const count = (x, w) => ctx.getImageData(x, 0, w, 360).data.filter((v, i) => i % 4 === 0 && v < 130).length
    return [count(0, 450), count(450, 190)]
  }, png.toString('base64'))
  assert.ok(ink.every(n => n > 100), kind + ' 图或图例为空: ' + ink)
  assert.deepEqual(await page.locator('canvas').first().evaluate(el => [el.width, el.height]), before)
  return png
}

async function checkSubgraph() {
  const page = await open(390, 844, 'lang=zh&theme=light', 'reduce')
  const enter = () => page.getByRole('tab', { name: '探索', exact: true }).tap()
  const panel = page.locator('.sg')
  const tap = name => panel.getByRole('button', { name, exact: typeof name === 'string' }).tap()
  const add = async (label, id) => {
    await panel.getByRole('searchbox').fill(label)
    await panel.locator(`[title="${id}"]`).tap()
  }
  const members = () => panel.locator('.sg-item').evaluateAll(rows => rows.map(r => [r.title, r.ariaPressed]))
  await enter()
  assert.equal(await panel.getByRole('button', { name: '保存子图' }).isDisabled(), true)
  await add('刘备', 'p:liubei')
  await add('曹操', 'p:caocao')
  await tap(/只看子图/)
  assert.equal(await panel.getByRole('button', { name: '分层', exact: true }).getAttribute('aria-pressed'), 'true')
  await tap('导出子图高清 PNG')
  const preview = panel.getByRole('dialog')
  await preview.getByRole('link').waitFor()
  assert.equal(await preview.getByRole('checkbox').count(), 1)
  await tap('关闭预览')
  assert.deepEqual(await members(), [['p:liubei', 'true'], ['p:caocao', 'true']])
  await tap(/扩展一跳/)
  const expanded = await members()
  assert.ok(expanded.length > 2 && expanded.slice(2).every(row => row[1] === 'true'))
  await tap('清空选择')
  await panel.locator('.sg-item').nth(2).tap()
  const chosen = await members()
  await tap('隐藏分支')
  const pruned = await members()
  assert.ok(pruned.length < chosen.length)
  await tap('撤销')
  assert.deepEqual(await members(), chosen)
  await tap('隐藏分支')
  await tap(/已隐藏/)
  assert.ok((await members()).some(([id]) => id === chosen[2][0]))
  await tap('返回')
  await panel.locator('.sg-item').first().tap()
  const snapshotRows = await members()
  await snapshot(page, '390-subgraph')
  await tap('保存子图')
  const name = panel.getByRole('textbox', { name: '子图名称' })
  await name.fill('  两位起点  ')
  const libraryKey = 'kgstrata:subgraphs:v1:threekingdoms:3'
  const stored = () => page.evaluate(key => localStorage.getItem(key), libraryKey)
  const seed = value => page.evaluate(([key, raw]) => localStorage.setItem(key, raw), [libraryKey, value])
  await seed('{broken')
  await tap('保存')
  assert.match(await panel.getByRole('alert').innerText(), /存储/)
  assert.equal(await stored(), '{broken')
  const unknown = [{ name: '未来', snapshot: { version: 2, extra: ['untouched'] } }, null, { snapshot: {} }]
  await seed(JSON.stringify(unknown))
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (!key.startsWith('kgstrata:subgraphs:')) return write.call(this, key, value)
      Storage.prototype.setItem = write
      throw new DOMException('Full', 'QuotaExceededError')
    }
  })
  await tap('保存')
  assert.match(await panel.getByRole('alert').innerText(), /存储/)
  assert.equal(await panel.locator('.sg-item').count(), 0)
  assert.equal(await stored(), JSON.stringify(unknown))
  await tap('保存')
  assert.match(await panel.getByRole('status').innerText(), /已保留/)
  assert.deepEqual(JSON.parse(await stored()).slice(1), unknown)
  await panel.locator('[title="两位起点"]').waitFor()
  const keys = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('kgstrata:')))
  assert.deepEqual(keys, ['kgstrata:subgraphs:v1:threekingdoms:3'])
  await name.fill('两位起点')
  await tap('保存')
  assert.match(await panel.getByRole('alert').innerText(), /名称已存在/)
  await tap('返回探索')
  await tap('新建子图')
  assert.deepEqual(await members(), [])
  await page.reload()
  await enter()
  await tap('我的子图')
  await panel.locator('[title="两位起点"]').tap()
  assert.deepEqual(await members(), snapshotRows)
  await panel.getByRole('button', { name: /已隐藏/ }).waitFor()
  assert.equal(await panel.getByRole('button', { name: /只看子图/ }).getAttribute('aria-pressed'), 'true')
  assert.equal(await panel.getByRole('button', { name: '分层', exact: true }).getAttribute('aria-pressed'), 'true')
  await page.setViewportSize({ width: 1280, height: 800 })
  const image = await pixels(page, true)
  if (image) assert.ok(image.count > 100 && image.ink > 0, '子图恢复后画布为空')
  await snapshot(page, '1280-subgraph-restored')
  await tap('我的子图')
  const exportGraph = async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), tap('导出 JSON')])
    const chunks = []
    for await (const chunk of await download.createReadStream()) chunks.push(chunk)
    return JSON.parse(Buffer.concat(chunks).toString())
  }
  const original = await exportGraph()
  const archive = await stored()
  const upload = async raw => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tap('导入 JSON')])
    await chooser.setFiles({ name: 'graph.json', mimeType: 'application/json', buffer: Buffer.from(raw) })
  }
  for (const [raw, message] of [
    ['{bad', 'JSON 已损坏'],
    [' '.repeat(512 * 1024 + 1), '文件过大'],
    ['null', '格式无效'],
    ['[]', '格式无效'],
    ['123', '格式无效'],
    [JSON.stringify({ ...original, version: 2 }), '版本'],
    [JSON.stringify({ ...original, dataset: 'shop:2' }), '不匹配'],
    [JSON.stringify({ ...original, roots: [] }), '格式无效'],
    [JSON.stringify({ ...original, excluded: ['unknown'] }), '找不到'],
  ]) {
    await upload(raw)
    await panel.getByRole('alert').filter({ hasText: message }).waitFor()
    assert.deepEqual(await exportGraph(), original)
    assert.equal(await stored(), archive)
  }
  await tap('返回探索')
  await tap('新建子图')
  await tap('我的子图')
  const json = JSON.stringify(original)
  await upload(json + ' '.repeat(512 * 1024 - Buffer.byteLength(json)))
  await panel.getByRole('searchbox').waitFor()
  assert.deepEqual(await members(), snapshotRows)
  assert.equal(await stored(), archive)
  await tap('我的子图')
  await tap('删除 两位起点')
  await tap('确认删除')
  await panel.getByText('暂无已保存的子图').waitFor()
  assert.deepEqual(JSON.parse(await stored()), unknown)
  await tap('返回探索')
  assert.deepEqual(await members(), snapshotRows)
  await page.getByRole('tab', { name: '全景' }).tap()
  assert.equal(await panel.count(), 0)
  await page.locator('.kgs-search-bar button').first().click()
  await page.locator('.kgs-search input').fill('曹操')
  await page.locator('.kgs-search [role="option"]').first().locator('[aria-label="收起的节点"]').waitFor()
  await page.close()
}

async function checkSubgraphLayout() {
  const page = await open(390, 844, 'lang=zh&theme=light&unrelated=omit', 'reduce')
  const panel = page.locator('.sg')
  const button = name => panel.getByRole('button', { name, exact: typeof name === 'string' })
  const wait = () => page.evaluate(async () => {
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame)
  })
  await page.getByRole('tab', { name: '探索' }).tap()
  await panel.getByRole('searchbox').fill('刘备')
  await panel.locator('[title="p:liubei"]').tap()
  await button(/只看子图/).tap()
  assert.equal(await button('分层').getAttribute('aria-pressed'), 'true')
  assert.equal(await button('重新排布').isDisabled(), true)
  await button('平面').tap()
  await wait()
  assert.equal(await button('平面').getAttribute('aria-pressed'), 'true')
  // 单节点在可视区中央。触控中止不能留下固定状态，一次完整拖动只占一个撤销步骤。
  const box = await panel.boundingBox()
  const x = 195, y = (104 + box.y - 6) / 2
  const session = await page.context().newCDPSession(page)
  const touch = (type, touchPoints = []) => session.send('Input.dispatchTouchEvent', { type, touchPoints })
  await touch('touchStart', [{ x, y }])
  await touch('touchMove', [{ x: x + 46, y: y - 35 }])
  await touch('touchCancel')
  await wait()
  assert.equal(await button('固定 刘备').getAttribute('aria-pressed'), 'false')
  await touch('touchStart', [{ x, y }])
  await touch('touchMove', [{ x: x + 38, y: y - 25 }])
  // 等拖动预览送显后再抬手，避免将移动、松手与下一次轻点合在同一帧。
  await wait()
  await touch('touchEnd')
  assert.equal(await button('取消固定 刘备').getAttribute('aria-pressed'), 'true')
  // 整段触控操作使用同一页的输入环境，避免中途断开 CDP 重置触摸模拟。
  await wait()
  const undo = button('撤销')
  await undo.evaluate(el => el.addEventListener('click', () => { window.undoClicked = true }, { once: true }))
  await undo.tap()
  await wait()
  assert.ok(await page.evaluate(() => window.undoClicked), '拖动后轻点撤销没有触发 click')
  assert.equal(await button('固定 刘备').getAttribute('aria-pressed'), 'false')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 52, y + 30, { steps: 5 })
  await page.mouse.up()
  await button('取消固定 刘备').waitFor()
  await button(/扩展一跳/).tap()
  await button('固定所选').tap()
  await button('取消固定所选').tap()
  await button('重新排布').tap()
  await button('分层').tap()
  assert.equal(await button('重新排布').isDisabled(), true)
  await button('平面').tap()
  assert.equal(await button('取消固定 刘备').getAttribute('aria-pressed'), 'true')
  await wait()
  await button('分组与标注').tap()
  await panel.getByRole('textbox', { name: '分组名称' }).fill('关联人物')
  await panel.getByRole('textbox', { name: /标注/ }).fill('与起点直接相连')
  await button('颜色 2').tap()
  await button('创建分组').tap()
  await button('只选 刘备').tap()
  await button('分组与标注').tap()
  await button('新建分组').tap()
  await panel.getByRole('textbox', { name: '分组名称' }).fill('关联人物')
  assert.equal(await button('创建分组').isDisabled(), true)
  assert.equal(await button('颜色 2').isDisabled(), true)
  await panel.getByRole('textbox', { name: '分组名称' }).fill('起点')
  await button('创建分组').tap()
  await button('分组与标注').tap()
  await button('编辑 关联人物').tap()
  await panel.getByRole('textbox', { name: '分组名称' }).fill('一跳邻域')
  await button('更新分组').tap()
  await button('分组与标注').tap()
  await button('将所选加入 一跳邻域').tap()
  await button('撤销').tap()
  await button('分组与标注').tap()
  await snapshot(page, '390-groups')
  await button('选中分组 一跳邻域').tap()
  await snapshot(page, '390-layout')
  await button('导出子图高清 PNG').tap()
  const preview = page.getByRole('dialog', { name: '导出子图' })
  await preview.getByRole('img').waitFor()
  await snapshot(page, '390-preview')
  await button('关闭预览').tap()
  await preview.waitFor({ state: 'hidden' })
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  await button('复制子图链接').tap()
  const url = new URL(await panel.getByRole('textbox', { name: '复制子图链接' }).inputValue())
  assert.ok(url.hash.startsWith('#kg-subgraph=') && !url.searchParams.has('unrelated'))
  const decode = hash => JSON.parse(decodeURIComponent(hash.slice('#kg-subgraph='.length)))
  const saved = decode(url.hash)
  assert.equal(saved.placement.mode, 'free')
  assert.deepEqual(saved.groups, [
    { name: '一跳邻域', color: 1, nodes: saved.selected, note: '与起点直接相连' },
    { name: '起点', color: 0, nodes: ['p:liubei'] },
  ])
  assert.deepEqual(saved.placement.pinned, ['p:liubei'])
  assert.ok(saved.placement.positions[0][0] < 0 && saved.placement.positions[0][1] > 0)
  await button('关闭').tap()
  await session.detach()
  // 在另一个没有收藏的浏览器上下文里等待 worker，恢复后重新分享应得到同一份数据。
  const other = await open(1280, 800, 'lang=zh&theme=light', 'reduce')
  await other.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async text => { window.copied = text } },
  }))
  url.searchParams.set('worker', '1')
  await other.goto(url.href)
  const graph = other.locator('.sg')
  await graph.getByRole('button', { name: '取消固定 刘备', exact: true }).waitFor()
  assert.equal(await other.evaluate(() => localStorage.length), 0)
  await snapshot(other, '1280-layout')
  await graph.getByRole('button', { name: '分组与标注' }).click()
  await graph.getByText('与起点直接相连').waitFor()
  await graph.getByRole('button', { name: '返回', exact: true }).click()
  // 打印状态与编辑状态分离：即使当前是平面编辑，默认输出也必须包含真实的图层名和分组标注。
  await other.evaluate(() => {
    window.printed = []
    const proto = CanvasRenderingContext2D.prototype, draw = proto.fillText
    proto.fillText = function (...args) {
      if (this.canvas.width === 2560 && this.canvas.height === 1440) {
        if (args[0] === 'kgstrata' && args[2] === 42) window.printed = []
        window.printed.push(args[0])
      }
      return draw.apply(this, args)
    }
  })
  await graph.getByRole('button', { name: '导出子图高清 PNG' }).click()
  const dialog = other.getByRole('dialog', { name: '导出子图' })
  const image = dialog.getByRole('img')
  const download = dialog.getByRole('link', { name: '下载 PNG' })
  await image.waitFor()
  assert.equal(await dialog.getByRole('button', { name: '分层图' }).getAttribute('aria-pressed'), 'true')
  const labels = await other.evaluate(() => window.printed.splice(0))
  for (const text of ['势力', '人物', '一跳邻域', '与起点直接相连', '刘备']) assert.ok(labels.includes(text), text)
  const counts = labels.find(text => text.includes('个图层'))
  assert.ok(counts?.includes('条关系'))
  assert.ok(!labels.includes('战役'))
  await snapshot(other, '1280-preview')
  const layered = await checkPng(other, 'subgraph', () => download.click())
  const previewBytes = await image.evaluate(async img => (await (await fetch(img.src)).blob()).size)
  assert.equal(previewBytes, layered.length)
  // 旧标题仍在编码时修改选项。旧图不能下载，晚到的回调不能替换最终图片。
  await other.evaluate(() => {
    const proto = HTMLCanvasElement.prototype, encode = proto.toBlob
    proto.toBlob = function (done, ...args) {
      if (this.width !== 2560 || this.height !== 1440) return encode.call(this, done, ...args)
      proto.toBlob = encode
      encode.call(this, blob => { window.finishOld = () => done(blob) }, ...args)
    }
  })
  const title = dialog.getByRole('textbox', { name: '图片标题' })
  const stats = dialog.getByRole('checkbox', { name: '统计' })
  const legend = dialog.getByRole('checkbox', { name: '分组图例' })
  await title.fill('草稿')
  await other.waitForFunction(() => window.finishOld)
  assert.equal(await dialog.locator('a').getAttribute('href'), null)
  await other.evaluate(() => window.printed.splice(0))
  await title.fill('  刘备与各方势力  ')
  await stats.uncheck()
  await legend.uncheck()
  await download.waitFor()
  const customUrl = await download.getAttribute('href')
  await other.evaluate(async () => {
    window.finishOld()
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
  })
  assert.equal(await download.getAttribute('href'), customUrl)
  const custom = await other.evaluate(() => window.printed.splice(0))
  assert.ok(custom.includes('刘备与各方势力') && custom.includes('势力'))
  for (const text of [counts, '一跳邻域', '与起点直接相连', '草稿']) assert.ok(!custom.includes(text), text)
  await snapshot(other, '1280-custom-preview')
  const clean = await checkPng(other, 'custom', () => download.click())
  assert.ok(!layered.equals(clean))
  await title.fill('  ')
  await stats.check()
  await download.waitFor()
  const restored = await other.evaluate(() => window.printed.splice(0))
  assert.ok(restored.includes(counts) && restored.includes('刘备') && !restored.includes('与起点直接相连'))
  await legend.check()
  await download.waitFor()
  await other.evaluate(() => window.printed.splice(0))
  await dialog.getByRole('button', { name: '平面图' }).click()
  await dialog.locator('a[download="kgstrata-free.png"][href]').waitFor()
  const flat = await checkPng(other, 'flat', () => download.click())
  assert.ok(!layered.equals(flat))
  assert.ok(!await other.evaluate(() => window.printed.includes('势力')))
  await other.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await other.evaluate(() => { location.hash = 'kg-subgraph=%broken' })
  await other.getByText(/子图链接无效/).waitFor()
  await graph.getByRole('button', { name: '复制子图链接' }).click()
  await other.waitForFunction(() => window.copied)
  assert.deepEqual(decode(new URL(await other.evaluate(() => window.copied)).hash), saved)
  await other.close()
  await page.close()
}

async function checkExplore() {
  const page = await open(390, 844, 'lang=zh&theme=light&unrelated=test', 'reduce', true)
  await page.locator('.kgs-search-bar button').tap()
  const input = page.locator('.kgs-search input')
  await input.fill('刘备')
  await input.press('Enter')
  const panel = page.locator('.kgs-details')
  const modes = panel.locator('.kgs-explore')
  const body = panel.locator('.kgs-explore-list')
  const change = async name => {
    const button = modes.getByRole('button', { name, exact: true })
    await button.tap()
    assert.equal(await button.getAttribute('aria-pressed'), 'true')
  }
  await change('一跳')
  assert.equal(await body.locator('[title="e:chibi"]').count(), 0)
  await body.locator('[title="s:shu"]').waitFor()
  const one = await pixels(page)
  await change('两跳')
  await body.locator('input').fill('赤壁')
  await body.locator('[title="e:chibi"]').waitFor()
  const two = await pixels(page)
  assert.ok(one.count > 100 && two.count > 100 && one.hash !== two.hash, JSON.stringify({ one, two }))
  await snapshot(page, '390-two-hops')
  await change('找路径')
  await body.locator('input').fill('赤壁')
  await body.locator('input').press('Enter')
  const steps = panel.locator('.kgs-route li')
  const routeIds = () => steps.locator('button').evaluateAll(rows => rows.map(row => row.title))
  const choices = body.locator('.kgs-route-options button')
  assert.deepEqual(await routeIds(), ['p:liubei', 's:shu', 'e:chibi'])
  assert.deepEqual(await choices.locator('small').allTextContents(), ['蜀汉', '曹魏', '诸葛亮'])
  assert.equal(await steps.locator('.lucide-arrow-up').count(), 1)
  assert.equal(await input.inputValue(), '刘备')
  const first = await pixels(page)
  await snapshot(page, '390-found-path')
  await choices.nth(1).tap()
  assert.deepEqual(await routeIds(), ['p:liubei', 's:wei', 'e:chibi'])
  const second = await pixels(page)
  assert.ok(first.count > 100 && second.count > 100 && first.hash !== second.hash)
  await snapshot(page, '390-compare')
  const compare = body.getByRole('button', { name: '对比路径' })
  await compare.tap()
  await body.getByText('共用节点 3 · 共用关系 1').waitFor()
  assert.equal(await compare.getAttribute('aria-pressed'), 'true')
  assert.deepEqual(await routeIds(), ['p:liubei', 's:wei', 'e:chibi'])
  const combined = await pixels(page)
  assert.ok(combined.count > 100 && combined.hash !== second.hash)
  await choices.nth(2).tap()
  assert.equal(await steps.count(), 4)
  assert.equal(await steps.last().locator('small .kgs-route-members').getAttribute('aria-label'), '所属路径：1, 3')
  await snapshot(page, '390-path-overlay')
  await choices.nth(1).tap()
  await steps.nth(1).locator('button').tap()
  assert.equal(await input.inputValue(), '曹魏')
  await panel.getByRole('button', { name: '返回刘备' }).tap()
  assert.equal(await choices.nth(1).getAttribute('aria-pressed'), 'true')
  assert.equal(await compare.getAttribute('aria-pressed'), 'true')
  assert.deepEqual(await routeIds(), ['p:liubei', 's:wei', 'e:chibi'])
  await compare.tap()
  assert.equal(await body.locator('.kgs-route-members').count(), 0)
  assert.equal(await choices.nth(1).getAttribute('aria-pressed'), 'true')
  await compare.tap()
  const direction = body.getByRole('combobox', { name: '关系方向' })
  await direction.selectOption('outgoing')
  await body.getByText(/没有通往赤壁之战的路径/).waitFor()
  assert.equal(await choices.count(), 0)
  assert.equal(await compare.count(), 0)
  await direction.selectOption('both')
  assert.equal(await compare.getAttribute('aria-pressed'), 'false')
  assert.equal(await choices.first().getAttribute('aria-pressed'), 'true')
  const types = body.locator('.kgs-explore-filters button')
  await types.tap()
  await body.getByRole('checkbox', { name: '效力', exact: true }).tap()
  await body.getByText(/没有通往赤壁之战的路径/).waitFor()
  await body.getByRole('checkbox', { name: '牵涉', exact: true }).tap()
  await steps.last().waitFor()
  assert.deepEqual(await body.locator('.kgs-route li > small').allTextContents(), ['效力', '牵涉'])
  assert.equal(await choices.first().locator('small').textContent(), '蜀汉')
  await snapshot(page, '390-relationship-types')
  await types.tap()
  await compare.tap()
  await choices.nth(1).tap()
  await checkSaved(page)
  await compare.tap()
  await types.tap()
  await body.locator('.kgs-explore-types button').tap()
  await types.tap()
  assert.equal(await choices.count(), 3)
  await panel.getByRole('button', { name: '更换终点' }).tap()
  await body.locator('input').fill('不存在的节点')
  await body.getByText('没有匹配的节点').waitFor()
  await change('全图')
  await panel.locator('.kgs-details-tabs').waitFor()
  await page.locator('.layer-toggle').tap()
  await page.locator('.kgs-layer-eye').nth(1).tap()
  await page.locator('.layer-toggle').tap()
  await change('找路径')
  await body.locator('input').fill('赤壁')
  await body.locator('[title="e:chibi"]').tap()
  await body.getByText(/没有通往赤壁之战的路径/).waitFor()
  assert.equal(await steps.count(), 0)
  await body.locator('input').fill('关羽')
  await body.locator('[title="p:guanyu"]').tap()
  await panel.locator('.kgs-route').waitFor()
  await page.getByRole('tab', { name: '路径', exact: true }).tap()
  await page.getByRole('tab', { name: '全景' }).tap()
  assert.equal(await page.locator('.kgs-explore-list').count(), 0)
  await page.close()
}

try {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ['--enable-unsafe-swiftshader'],
  })
  await checkSearch()
  await checkLens()
  await checkDetails()
  await checkExplore()
  await checkSubgraph()
  await checkSubgraphLayout()
  for (const [w, h, lang, theme] of [[390, 844, 'zh', 'light'], [1280, 800, 'en', 'dark']]) {
    const page = await open(w, h, `lang=${lang}&theme=${theme}`)
    const tabs = page.getByRole('tab')
    await checkControls(page, `${w}-layers`)
    await snapshot(page, `${w}-overview`)
    if (w === 390) await checkStack(page)
    for (const [index, panel] of [[1, 'paths'], [3, 'audit'], [2, 'diff']]) {
      await tabs.nth(index).click()
      const side = page.locator('.kgs-' + panel)
      await side.waitFor()
      await snapshot(page, `${w}-${panel}`)
      await checkControls(page)
      await side.waitFor()
      await page.locator('.cams button').first().click()
    }
    if (w === 390) {
      for (const [width, height] of [[844, 390], [768, 1024], [360, 740]]) {
        await page.setViewportSize({ width, height })
        await checkControls(page)
        await snapshot(page, `${width}-diff`)
      }
    }
    await page.close()
  }
  const page = await open(360, 740, 'lang=en&stress=300&worker=1')
  await page.locator('[data-layout="done"]').waitFor()
  assert.match(await page.locator('[data-layout]').innerText(), /worker/)
  assert.equal(await page.getByRole('tab', { name: 'Changes' }).count(), 0)
  const overview = await pixels(page)
  assert.ok(overview.count > 100, '大图没有画出图形')
  const initial = await programs(page)
  assert.ok(initial.links <= 13, '暗色大图首帧程序数量超出预算: ' + initial.links)
  await page.getByRole('tab', { name: 'Paths' }).click()
  await page.locator('.kgs-path-question').first().click()
  await page.locator('.kgs-step.kgs-lit').first().waitFor()
  assert.equal(await page.locator('.kgs-step.kgs-skipped').count(), 0)
  const lit = await pixels(page)
  assert.ok(lit.count > 100, '大图选中路径后画布为空')
  assert.notEqual(lit.hash, overview.hash, '大图选中路径后画布没有变化')
  assert.deepEqual(await programs(page), initial, '选中路径时触发额外的程序链接')
  await snapshot(page, 'stress-path')
  await page.close()
  const light = await open(960, 640, 'lang=en&theme=light&stress=300&worker=0', 'reduce')
  await light.locator('[data-layout="done"]').waitFor()
  const first = await pixels(light)
  assert.ok(first.count > 100 && first.ink > 10, '亮色大图首帧缺少有对比度的图形')
  const markerShadow = () => light.locator('.kgs-layer-mark').first().evaluate((el) => getComputedStyle(el).boxShadow)
  assert.equal(await markerShadow(), 'none')
  const paper = await programs(light)
  assert.ok(paper.atFirstDraw >= 5, '首次绘制前没有预编译场景和标签')
  assert.ok(paper.links <= 9, '亮色主题不需要泛光程序')
  // 路径、审计、比较插件都已安装。没有闲置旋转时应自然停下，不通过 tick 订阅驱动渲染。
  const settled = await light.locator('canvas').evaluate(async (canvas) => {
    const gl = canvas.getContext('webgl2')
    let stable = 0
    for (let i = 0; i < 240; i++) {
      const n = gl.draws
      await new Promise(requestAnimationFrame)
      stable = gl.draws === n ? stable + 1 : 0
      if (n && stable === 6) return n
    }
    throw Error('静止总览持续重绘')
  })
  await light.setViewportSize({ width: 984, height: 644 })
  await light.waitForFunction((n) => {
    const canvas = document.querySelector('canvas')
    return canvas.clientWidth === 984 && canvas.getContext('webgl2').draws > n
  }, settled)
  await light.locator('.theme-toggle').click()
  await light.locator('html[data-theme="dark"]').waitFor()
  assert.ok((await pixels(light)).count > 100, '预热后切换主题画布为空')
  assert.ok((await programs(light)).links > paper.links, '切换到暗色主题时没有启用泛光')
  assert.notEqual(await markerShadow(), 'none')
  const restored = await pixels(light, true)
  if (restored) assert.ok(restored.count > 100, '上下文还原后首帧为空')
  else console.warn('没有 WEBGL_lose_context，跳过上下文恢复检查')
  await light.getByRole('tab', { name: 'Audit' }).click()
  await light.locator('.kgs-audit').waitFor()
  assert.equal(await light.locator('.shop-path').count(), 0)
  await light.close()
  assert.deepEqual(errors, [])
  console.log('check:demo 通过')
} finally {
  await browser?.close()
  await server.close()
}
