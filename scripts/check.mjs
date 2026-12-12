/**
 * Offline checks for the Workspace status bundle.
 *
 * Verifies the manifest, patch, locale resources, and icon, then loads the
 * browser half in a stubbed module-loader/React environment to exercise the
 * activity aggregation, the badge markup, the locale wiring, and the DOM
 * positioner against fake sidebar rows. A browser run is still required to
 * verify how the badges look; this script catches logic and packaging breaks.
 */
import { readFileSync, existsSync, statSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFileSync(resolve(root, file), 'utf8')
const errors = []
const check = (condition, message) => {
  if (!condition) errors.push(message)
}

// ----------------------------------------------------------------- manifest

const pkg = JSON.parse(read('package.json'))
check(typeof pkg.name === 'string' && pkg.name.length > 0, 'package.json: missing name')
check(/^0\.\d+\.\d+$/.test(String(pkg.version)), `package.json: unexpected version ${pkg.version}`)
check(pkg.type === 'module', 'package.json: type must be "module"')
check(typeof pkg.dsh?.bundle?.patch === 'string', 'package.json: missing dsh.bundle.patch')
check(pkg.dsh?.client?.platform === 'web', 'package.json: dsh.client.platform must be "web"')
check(Array.isArray(pkg.dsh?.client?.inject), 'package.json: dsh.client.inject must be an array')
check(existsSync(resolve(root, pkg.dsh?.bundle?.patch ?? '')), 'package.json: dsh.bundle.patch file is missing')
for (const [subpath, target] of Object.entries(pkg.exports ?? {})) {
  const files = target.includes('*') ? [target.replace('*', 'en')] : [target]
  for (const file of files) check(existsSync(resolve(root, file)), `package.json: export ${subpath} -> ${file} is missing`)
}
for (const required of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'LICENSE', 'CHANGELOG.md', 'SECURITY.md', 'INSTALL.md', 'scripts', 'assets/icon-180.png']) {
  check((pkg.files ?? []).includes(required), `package.json: files must include ${required}`)
}
for (const required of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'LICENSE', 'CHANGELOG.md', 'SECURITY.md', 'INSTALL.md']) {
  check(existsSync(resolve(root, required)), `missing repository file: ${required}`)
}

const patch = read('cordis.patch.yml')
check(patch.includes('- insert:'), 'cordis.patch.yml: missing insert list')
check(/^\s+-\s+id:\s+\S+/m.test(patch), 'cordis.patch.yml: missing row id')
check(patch.includes(`name: '${pkg.name}'`), `cordis.patch.yml: row name must be ${pkg.name}`)

// ------------------------------------------------------------------ locales

const localeIds = ['en', 'zh']
const locales = {}
for (const id of localeIds) {
  const file = `locale/${id}.json`
  check(existsSync(resolve(root, file)), `missing locale file: ${file}`)
  if (!existsSync(resolve(root, file))) continue
  let parsed
  try {
    parsed = JSON.parse(read(file))
  } catch (error) {
    errors.push(`${file}: invalid JSON (${error.message})`)
    continue
  }
  locales[id] = parsed
  check(typeof parsed.meta?.title === 'string' && parsed.meta.title.length > 0, `${file}: meta.title is required`)
  check(typeof parsed.meta?.description === 'string' && parsed.meta.description.length > 56, `${file}: meta.description is required`)
  check(parsed.meta?.detail === undefined, `${file}: meta.detail is only for bundles with a feature image`)
}
const metaKeys = new Set(Object.keys(locales.en?.meta ?? {}))
for (const id of localeIds) {
  for (const key of metaKeys) check(key in (locales[id]?.meta ?? {}), `locale/${id}.json: meta.${key} missing`)
}

// --------------------------------------------------------------------- icon

const iconPath = resolve(root, 'icon.svg')
if (existsSync(iconPath)) {
  const svg = readFileSync(iconPath, 'utf8')
  check(/^<svg[\s>]/.test(svg.trim()), 'icon.svg: not an SVG document')
  check(/width="36"\s+height="36"/.test(svg), 'icon.svg: expected a 36x36 canvas')
  for (const forbidden of ['<script', '<style', '<image', 'foreignObject', 'onload=']) {
    check(!svg.includes(forbidden), `icon.svg: must not contain ${forbidden}`)
  }
  check(statSync(iconPath).size <= 256 * 1024, 'icon.svg: exceeds 256 KiB')
}

// The market storefront requires a GitHub-hosted raster icon beside the source.
const iconPngPath = resolve(root, 'assets/icon-180.png')
if (existsSync(iconPngPath)) {
  const bytes = readFileSync(iconPngPath)
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  check(bytes.length > 24 && bytes.subarray(0, 8).equals(pngSignature), 'assets/icon-180.png: not a PNG')
  if (bytes.length > 24) {
    const width = bytes.readUInt32BE(16)
    const height = bytes.readUInt32BE(20)
    check(width === 180 && height === 180, `assets/icon-180.png: expected 180x180, got ${width}x${height}`)
  }
  check(bytes.length <= 256 * 1024, 'assets/icon-180.png: exceeds 256 KiB')
} else {
  errors.push('missing market icon: assets/icon-180.png')
}

// ---------------------------------------------------------------- host half

const host = await import(pathToFileURL(resolve(root, 'index.js')).href)
check(typeof host.apply === 'function', 'index.js: must export apply()')

// -------------------------------------------------------------- client half

let loaded = null
globalThis.window = {
  __ModuleLoader__: {
    load(config) {
      loaded = config
    },
  },
}
await import(pathToFileURL(resolve(root, 'client.js')).href)
check(loaded !== null, 'client.js: must call window.__ModuleLoader__.load')
check(loaded?.id === pkg.name, `client.js: loader id ${String(loaded?.id)} must equal package name ${pkg.name}`)

const fakeReact = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children }
  },
  useMemo(fn) {
    return fn()
  },
  useRef(initial) {
    return { current: initial }
  },
  useEffect() {
    return undefined
  },
  useLayoutEffect() {
    return undefined
  },
}
const fakeRequire = (specifier) => {
  if (specifier === 'react') return fakeReact
  throw new Error(`client.js: unexpected require(${JSON.stringify(specifier)})`)
}
const plugin = loaded.factory(fakeRequire)
check(Array.isArray(plugin.inject), 'client.js: plugin must declare inject')
check(plugin.inject?.includes('slots'), 'client.js: plugin must inject "slots"')
check(plugin.inject?.includes('locale'), 'client.js: plugin must inject "locale"')
check(typeof plugin.apply === 'function', 'client.js: plugin must expose apply()')
const internals = plugin.__internals ?? {}
check(typeof internals.collectActivities === 'function', 'client.js: internals.collectActivities missing')
check(typeof internals.badgeLabel === 'function', 'client.js: internals.badgeLabel missing')
check(typeof internals.createPositioner === 'function', 'client.js: internals.createPositioner missing')

// ----------------------------------------------------------- apply wiring

const styleNodes = []
globalThis.document = {
  head: { appendChild(node) { styleNodes.push(node) } },
  createElement() {
    return { dataset: {}, style: {}, textContent: '', remove() { this.removed = true } }
  },
  addEventListener() {},
  removeEventListener() {},
  querySelector() { return null },
  querySelectorAll() { return [] },
  activeElement: null,
  body: null,
}

const cleanups = []
let registration = null
let injectedKey = null
const dictionaries = {}
const translate = (ns, key, params) => {
  // `register(ns, dicts)` stores the whole { zh, en } map; render in Chinese here.
  const template = dictionaries[ns]?.zh?.[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
}
const ctx = {
  effect(fn) {
    const dispose = fn()
    if (typeof dispose === 'function') cleanups.push(dispose)
    return dispose
  },
  locale: {
    register(ns, dicts) {
      dictionaries[ns] = dicts
      return () => {}
    },
    bind(ns) {
      return (key, params) => translate(ns, key, params)
    },
  },
  slots: {
    inject(key, install) {
      injectedKey = key
      const dispose = install()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return dispose
    },
    register(options, component) {
      registration = { options, component }
      return () => {}
    },
  },
}
plugin.apply(ctx)
check(injectedKey === 'shell.overlay', `client.js: must contribute to shell.overlay, got ${String(injectedKey)}`)
check(registration?.options?.name === 'shell.overlay', 'client.js: registration name must be shell.overlay')
check(typeof registration?.options?.id === 'string' && registration.options.id.length > 0, 'client.js: registration id missing')
check(typeof registration?.options?.order === 'number', 'client.js: registration order must be a number')
check(registration?.options?.locale === internals.constants?.NS, 'client.js: registration locale namespace mismatch')
check(typeof registration?.component === 'function', 'client.js: registration component missing')
check(Object.keys(dictionaries[internals.constants?.NS] ?? {}).length === 2, 'client.js: expected zh and en dictionaries')
for (const localeId of localeIds) {
  const dict = dictionaries[internals.constants?.NS]?.[localeId]
  check(dict !== undefined, `client.js: missing ${localeId} dictionary`)
  if (dict === undefined) continue
  for (const key of ['ariaRunning', 'ariaWaiting', 'ariaDone', 'ariaSummary', 'ariaUngrouped', 'ariaSeparator']) {
    check(typeof dict[key] === 'string' && dict[key].length > 0, `client.js: ${localeId} missing dictionary key ${key}`)
  }
}
const placeholderSet = (value) => new Set([...String(value).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort())
const zhKeys = dictionaries[internals.constants.NS].zh
const enKeys = dictionaries[internals.constants.NS].en
check(
  JSON.stringify(Object.keys(zhKeys).sort()) === JSON.stringify(Object.keys(enKeys).sort()),
  'client.js: zh and en dictionaries must have the same keys',
)
for (const key of Object.keys(zhKeys)) {
  check(
    JSON.stringify([...placeholderSet(zhKeys[key])]) === JSON.stringify([...placeholderSet(enKeys[key])]),
    `client.js: placeholder mismatch for ${key}`,
  )
}

// The badge chrome must use theme tokens only; literal colors belong to artwork.
const css = internals.css ?? ''
check(!/#[0-9a-fA-F]{3,8}\b/.test(css), 'client.js: CSS must not contain literal hex colors')
check(!/rgba?\(/i.test(css), 'client.js: CSS must not contain literal rgb()/rgba() colors')
check(css.includes('--dsw-specific-sidebar-fill'), 'client.js: badge should use the sidebar fill token')
check(css.includes('--dsw-alias-state-warn-primary'), 'client.js: waiting dot must use the warn token')
check(css.includes('--dsw-alias-state-success-primary'), 'client.js: done dot must use the success token')

// The browser half must not import other Harness Client packages.
const clientSource = read('client.js')
check(!/require\(\s*['"]@deepseek-ai\//.test(clientSource), 'client.js: must not require Harness Client packages')
check(!/^\s*import\s/m.test(clientSource), 'client.js: must stay a single self-contained module')

// ---------------------------------------------------- aggregation fixtures

const workspaces = {
  items: [
    { workspaceId: 'wsA', title: '项目A', sessionIds: ['s1', 's2', 's3', 's4', 's5', 's6'] },
    { workspaceId: 'wsB', title: '项目B', sessionIds: ['s7'] },
  ],
  archivedSessionIds: ['s6'],
  pinnedSessionIds: [],
  state: 'idle',
  phase: 'ready',
}
const byId = {
  s1: { id: 's1', running: true, blank: false, updatedAt: 1 },
  s2: { id: 's2', running: true, blank: false, updatedAt: 2 },
  s3: { id: 's3', running: false, blank: false, updatedAt: 3 },
  s4: { id: 's4', running: true, blank: false, origin: 'subagent', updatedAt: 4 },
  s5: { id: 's5', running: false, blank: true, updatedAt: 5 },
  s6: { id: 's6', running: true, blank: false, updatedAt: 6 },
  s7: { id: 's7', running: false, blank: false, updatedAt: 7 },
  s8: { id: 's8', running: false, blank: false, updatedAt: 8 },
  s9: { id: 's9', running: true, blank: false, updatedAt: 9 },
  s10: { id: 's10', running: true, blank: false, origin: 'subagent', updatedAt: 10 },
}
const list = {
  ids: ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10'],
  byId,
  projectionsBySession: {
    s8: { values: { subagentCatalog: [{ id: 's10' }] } },
  },
  phase: 'ready',
}
const statuses = new Map([
  ['s1', { running: true, pendingInteraction: undefined, completionUnread: false }],
  ['s2', { running: true, pendingInteraction: { kind: 'approval' }, completionUnread: false }],
  ['s3', { running: false, pendingInteraction: undefined, completionUnread: true }],
  ['s4', { running: true, pendingInteraction: undefined, completionUnread: false }],
  ['s6', { running: true, pendingInteraction: undefined, completionUnread: false }],
  ['s7', { running: false, pendingInteraction: undefined, completionUnread: false }],
  ['s8', { running: false, pendingInteraction: undefined, completionUnread: false }],
  ['s9', { running: true, pendingInteraction: undefined, completionUnread: false }],
  ['s10', { running: true, pendingInteraction: undefined, completionUnread: false }],
])
const activities = internals.collectActivities(workspaces, list, statuses)
const activityOf = (key) => activities.find((activity) => activity.key === key)
const wsA = activityOf('wsA')
check(wsA?.waiting === 1, `aggregation: wsA waiting expected 1, got ${wsA?.waiting}`)
check(wsA?.running === 1, `aggregation: wsA running expected 1, got ${wsA?.running}`)
check(wsA?.done === 1, `aggregation: wsA done expected 1, got ${wsA?.done}`)
check(activityOf('wsB') === undefined || activityOf('wsB').running + activityOf('wsB').waiting + activityOf('wsB').done === 0,
  'aggregation: idle workspace must have no activity')
const ungroupedActivity = activityOf('')
check(ungroupedActivity?.running === 2, `aggregation: ungrouped running expected 2 (own + running child), got ${ungroupedActivity?.running}`)
check(ungroupedActivity?.ungrouped === true, 'aggregation: ungrouped bucket must be marked')

const zhT = (key, params) => translate(internals.constants.NS, key, params)
const label = internals.badgeLabel(zhT, wsA)
check(label === '项目A：1 个会话等待你处理，1 个会话运行中，1 个会话已完成未读', `badgeLabel: unexpected label ${label}`)
const ungroupedLabel = internals.badgeLabel(zhT, ungroupedActivity)
check(ungroupedLabel.startsWith('未分组会话：'), `badgeLabel: ungrouped label must name the bucket: ${ungroupedLabel}`)

// ------------------------------------------------------------- render tree

const props = {
  useWorkspaces: (selector) => selector(workspaces),
  useSessions: (selector) => selector(list),
  useSessionStatus: (selector) => selector(statuses),
  t: zhT,
}
const tree = registration.component(props)
check(tree.props?.className === 'dsws-layer', 'render: layer root missing')
const badges = (tree.children[0] ?? []).filter(Boolean)
check(badges.length === 2, `render: expected 2 badges (project A and Ungrouped), got ${badges.length}`)
const badgeFor = (key) => badges.find((badge) => badge.props['data-workspace-key'] === key)
const badgeA = badgeFor('wsA')
check(badgeA !== undefined, 'render: missing badge for wsA')
check(badgeA?.props['data-state'] === 'waiting', 'render: wsA badge state must be "waiting"')
check(badgeA?.props.role === 'status', 'render: badge must expose role="status"')
const badgeChildren = (badgeA?.children ?? []).flat(Infinity).filter(Boolean)
const srLabel = badgeChildren.find((child) => child?.props?.className === 'dsws-sr')
check(srLabel?.children?.[0] === label, 'render: badge must carry the localized summary as its accessible text')
const segments = badgeChildren.filter((child) => child?.props?.className !== 'dsws-sr')
check(segments.length === 2, `render: wsA badge expected 2 segments (waiting+running), got ${segments.length}`)
check(segments.map((segment) => segment.props.state).join(',') === 'waiting,running', 'render: segment order must be waiting then running')
check(segments.map((segment) => segment.props.count).join(',') === '1,1', 'render: segment counts mismatch')
const renderedSegments = segments.map((segment) => segment.type(segment.props))
check(renderedSegments.every((segment) => segment.props['aria-hidden'] === 'true'), 'render: visual segments must be aria-hidden')
check(badgeFor('') !== undefined, 'render: missing badge for the Ungrouped row')
check(badgeFor('wsB') === undefined, 'render: idle workspace must not render a badge')
const doneOnlySegments = internals.badgeSegments({ waiting: 0, running: 0, done: 2 })
check(doneOnlySegments.length === 1 && doneOnlySegments[0].state === 'done' && doneOnlySegments[0].count === 2,
  'render: a finished-only workspace shows one done segment')
const mixedSegments = internals.badgeSegments({ waiting: 1, running: 2, done: 3 })
check(mixedSegments.map((segment) => segment.state).join(',') === 'waiting,running',
  'render: finished count yields to in-progress states in the visible pill')

// -------------------------------------------------------------- positioner

const ROW_SELECTOR = internals.constants.ROW_SELECTOR
const rowRect = (top, height = 32) => ({ left: 0, right: 240, top, bottom: top + height, width: 240, height })
const makeRow = (key, rect, options = {}) => {
  const buttons = options.buttons ?? []
  return {
    getAttribute: (name) => (name === 'data-row-key' ? key : null),
    getBoundingClientRect: () => rect,
    matches: (selector) => (selector === ':hover' ? options.hover === true : false),
    contains: () => options.focused === true,
    closest: () => null,
    querySelectorAll: (selector) => (selector === 'button' ? buttons : []),
  }
}
const visibleButton = () => ({ offsetParent: {}, getBoundingClientRect: () => ({ left: 196, right: 220, top: 100, bottom: 124, width: 24, height: 24 }) })
const hiddenButton = () => ({ offsetParent: null, getBoundingClientRect: () => ({ width: 0, height: 0, left: 0, right: 0, top: 0, bottom: 0 }) })
const areaRect = { left: 0, right: 240, top: 80, bottom: 500, width: 240, height: 420 }
const area = {
  getBoundingClientRect: () => areaRect,
  querySelectorAll: () => rows,
}
let rows = []
globalThis.document = {
  querySelector: (selector) => (selector === internals.constants.LIST_AREA_SELECTOR ? area : null),
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
  activeElement: null,
  body: null,
  head: { appendChild() {} },
}
globalThis.window = {
  innerWidth: 800,
  innerHeight: 600,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: () => {},
  addEventListener() {},
  removeEventListener() {},
  performance: { now: () => 0 },
}
const badgeElement = () => {
  const element = {
    style: { display: 'none', left: '', top: '' },
    offsetWidth: 40,
  }
  return element
}
const badgeAElement = badgeElement()
const badgeUngroupedElement = badgeElement()
const badgesMap = new Map([['wsA', badgeAElement], ['', badgeUngroupedElement]])
const positioner = internals.createPositioner(badgesMap)

rows = [
  makeRow('workspace:wsA', rowRect(100)),
  makeRow('workspace:', rowRect(140)),
  makeRow('session:s1', rowRect(180)),
]
positioner.refresh()
check(badgeAElement.style.display === 'flex', 'positioner: wsA badge should be shown')
check(badgeAElement.style.transform === 'translate3d(192px, 107px, 0)',
  `positioner: wsA badge transform expected translate3d(192px, 107px, 0), got ${badgeAElement.style.transform}`)
check(badgeUngroupedElement.style.display === 'flex', 'positioner: Ungrouped badge should be shown')

// Hovering a row must keep its badge: the user clicks the row to fold the group
// and the status has to stay visible while the pointer rests there.
rows = [makeRow('workspace:wsA', rowRect(100), { hover: true })]
positioner.refresh()
check(badgeAElement.style.display === 'flex', 'positioner: hovered row must keep its badge')
check(badgeAElement.style.transform === 'translate3d(192px, 107px, 0)',
  `positioner: hovered row without actions keeps the resting position, got ${badgeAElement.style.transform}`)
check(badgeUngroupedElement.style.display === 'none', 'positioner: missing row must hide its badge')

// A visible action strip (hover on a hover-capable device, an open row menu, or
// controls on hoverless devices) pushes the badge left instead of hiding it.
rows = [makeRow('workspace:wsA', rowRect(100), { hover: true, buttons: [visibleButton()] })]
positioner.refresh()
check(badgeAElement.style.display === 'flex', 'positioner: visible row actions must keep the badge')
check(badgeAElement.style.transform === 'translate3d(142px, 107px, 0)',
  `positioner: badge must sit left of the action strip, got ${badgeAElement.style.transform}`)

// Hidden buttons (the normal resting state on hover-capable devices) keep it.
rows = [makeRow('workspace:wsA', rowRect(100), { buttons: [hiddenButton()] })]
positioner.refresh()
check(badgeAElement.style.display === 'flex', 'positioner: hidden row actions must keep the badge')
check(badgeAElement.style.transform === 'translate3d(192px, 107px, 0)',
  `positioner: hidden actions keep the resting position, got ${badgeAElement.style.transform}`)

// A row sliding under the list viewport's top edge stops at the clipping bound.
rows = [makeRow('workspace:wsA', rowRect(70))]
positioner.refresh()
check(badgeAElement.style.display === 'none', 'positioner: a row mostly outside the visible area must hide its badge')

// A narrow row (rail / drawer edge) hides.
rows = [makeRow('workspace:wsA', { left: 0, right: 60, top: 100, bottom: 132, width: 60, height: 32 })]
positioner.refresh()
check(badgeAElement.style.display === 'none', 'positioner: a narrow row must hide its badge')

// A closed drawer keeps rows in the DOM off the left edge; their badges must hide.
rows = [makeRow('workspace:wsA', { left: -300, right: -60, top: 100, bottom: 132, width: 240, height: 32 })]
positioner.refresh()
check(badgeAElement.style.display === 'none', 'positioner: an off-screen row must hide its badge')

// A workspace row missing from the tree (flat/search view) hides its badge.
rows = []
positioner.refresh()
check(badgeAElement.style.display === 'none', 'positioner: missing rows must hide badges')

// Disposers must release the injected style and listeners without throwing.
for (const dispose of cleanups.reverse()) dispose()
check(styleNodes[0]?.removed === true, 'client.js: style cleanup must remove the injected stylesheet')

// ---------------------------------------------------------------- reporting

if (errors.length > 0) {
  console.error(errors.map((error) => `- ${error}`).join('\n'))
  process.exitCode = 1
} else {
  console.log(`check ok: ${pkg.name}@${pkg.version} — manifest, ${localeIds.length} locales, aggregation, badges, positioner`)
}
