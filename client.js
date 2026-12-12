/**
 * Client half of the Workspace status bundle.
 *
 * Draws a small activity badge on every Workspace folder row of the sidebar
 * (`[data-row-key^="workspace:"]`), so a folded Workspace group still shows
 * whether sessions inside it are running, waiting for the user, or finished
 * but unread. Workspaces without any of those states render nothing.
 *
 * Why the frame-wide overlay: the sidebar Workspace browser exposes per-Session
 * row seats (`sidebar.session.row.*`) but no seat on a Workspace header row,
 * and replacing `sidebar.workspaces` would shadow the shipped browser. The
 * `shell.overlay` list is the additive, click-through frame layer meant for
 * badges and status pills, so the badges render there and are positioned over
 * the header rows measured from the live DOM. Badges follow scrolling, layout
 * changes, and the list's row animations; if the host stops rendering those
 * rows (rail, flat list, search) the badges simply disappear.
 *
 * Data arrives through the slot's standard hooks (`useWorkspaces`,
 * `useSessions`, `useSessionStatus`); the badge reads the same live status the
 * Session rows render and retains no Session.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-workspace-status',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'workspace-status'
    /** Sidebar Workspace header rows; the group key follows the colon. */
    const ROW_SELECTOR = '[data-row-key^="workspace:"]'
    const ROW_KEY_PREFIX = 'workspace:'
    /** Stable marker the Workspace browser puts on its own scroll container. */
    const LIST_AREA_SELECTOR = '[data-sidebar-list-area]'
    /** Badge height in CSS pixels; keep in sync with `.dsws-badge`. */
    const BADGE_HEIGHT = 18
    /** Right inset from the row edge, matching the row's own 8px trailing padding. */
    const ROW_RIGHT_INSET = 8
    /** Gap kept between the badge and a visible row action strip. */
    const ROW_ACTION_GAP = 6
    /** A badge needs this much of its row on screen to be worth drawing. */
    const MIN_VISIBLE_HEIGHT = BADGE_HEIGHT + 2
    /** Lower bound on a rendered badge width before its first layout measurement. */
    const ESTIMATED_BADGE_WIDTH = 34
    /** Minimum visible row width for a badge; narrower means the rail or a drawer edge. */
    const MIN_VISIBLE_WIDTH = 80
    /** How long a trigger keeps re-measuring so row/layout animations are followed. */
    const BURST_MS = 700
    /** Hard cap on one measurement burst, whatever keeps changing. */
    const MAX_BURST_MS = 2000
    /** Consecutive identical frames that settle a burst. */
    const STABLE_FRAMES = 4
    /** Pending-interaction kinds the shipped sidebar renders as an amber dot. */
    const PENDING_KINDS = new Set(['approval', 'plan-review', 'question'])

    // ----------------------------------------------------------------- locale

    const ZH = {
      ariaRunning: '{n} 个会话运行中',
      ariaWaiting: '{n} 个会话等待你处理',
      ariaDone: '{n} 个会话已完成未读',
      ariaSummary: '{name}：{states}',
      ariaUngrouped: '未分组会话',
      ariaSeparator: '，',
    }

    const EN = {
      ariaRunning: '{n} running',
      ariaWaiting: '{n} waiting for you',
      ariaDone: '{n} finished, unread',
      ariaSummary: '{name}: {states}',
      ariaUngrouped: 'Ungrouped sessions',
      ariaSeparator: ', ',
    }

    const ALL_LOCALES = { zh: ZH, en: EN }

    // -------------------------------------------------------------------- css

    /**
     * Badge chrome follows the sidebar fill and the shared status-dot colors
     * and spinner shape (copied from the host's StateDot primitive so the mark
     * reads as native chrome). Only theme tokens are referenced.
     */
    const CSS = `
      .dsws-layer {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 0;
      }
      .dsws-badge {
        position: fixed;
        top: 0;
        left: 0;
        display: none;
        box-sizing: border-box;
        align-items: center;
        gap: 5px;
        height: ${BADGE_HEIGHT}px;
        padding: 0 5px;
        border: .5px solid var(--dsw-alias-border-l1);
        border-radius: 999px;
        background: var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-base));
        color: var(--dsw-alias-label-secondary);
        font-family: inherit;
        font-size: 10px;
        line-height: 1;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        pointer-events: none;
        contain: layout style;
      }
      .dsws-seg {
        display: inline-flex;
        align-items: center;
        gap: 3px;
      }
      .dsws-count {
        color: var(--dsw-alias-label-secondary);
        font-weight: 600;
      }
      .dsws-dot {
        position: relative;
        display: inline-block;
        flex: none;
        width: 10px;
        height: 10px;
      }
      .dsws-dot::after {
        content: "";
        position: absolute;
        inset: 20%;
        border-radius: 50%;
        corner-shape: round;
        background: currentColor;
      }
      .dsws-dot[data-state="waiting"] { color: var(--dsw-alias-state-warn-primary); }
      .dsws-dot[data-state="done"] { color: var(--dsw-alias-state-success-primary); }
      .dsws-spinner {
        flex: none;
        color: var(--dsw-alias-label-tertiary);
      }
      .dsws-spinner-motion {
        transform-origin: center;
        animation: dsws-spin 1.5s linear infinite;
      }
      .dsws-spinner-track,
      .dsws-spinner-arc {
        fill: none;
        stroke: currentColor;
        stroke-width: 2;
        stroke-linecap: round;
      }
      .dsws-spinner-track { opacity: .25; }
      .dsws-spinner-arc {
        stroke-dasharray: 12 150;
        animation: dsws-dash 1.5s ease-in-out infinite;
      }
      @keyframes dsws-spin { to { transform: rotate(360deg); } }
      @keyframes dsws-dash {
        0% { stroke-dasharray: 12 150; stroke-dashoffset: 0; }
        50% { stroke-dasharray: 24 150; stroke-dashoffset: -6; }
        100% { stroke-dasharray: 12 150; stroke-dashoffset: 0; }
      }
      /* The measured label is the badge's accessible name; the marks are decorative. */
      .dsws-sr {
        position: absolute;
        width: 1px;
        height: 1px;
        margin: -1px;
        padding: 0;
        overflow: hidden;
        clip: rect(0 0 0 0);
        clip-path: inset(50%);
        white-space: nowrap;
        border: 0;
      }
      @media (prefers-reduced-motion: reduce) {
        .dsws-spinner-motion,
        .dsws-spinner-arc { animation: none; }
        .dsws-spinner-arc { stroke-dasharray: 18 150; stroke-dashoffset: -3; }
      }
    `

    // --------------------------------------------------------------- activity

    /** @param {unknown} kind @returns {boolean} whether the shipped row shows a warning dot for it. */
    function isPendingKind(kind) {
      return typeof kind === 'string' && PENDING_KINDS.has(kind)
    }

    /**
     * Running direct subagents of one Session, read from the list projection the
     * sidebar itself uses. A parent row shows the loader while a child runs, so a
     * Workspace badge must count that activity too.
     * @param {object|null} list Session list snapshot.
     * @param {string} parentId Session identity.
     * @param {Map|null} statuses unified UI status snapshot.
     * @returns {number} running child count.
     */
    function countRunningChildren(list, parentId, statuses) {
      const projections = list && list.projectionsBySession
      const values = projections ? projections[parentId] : undefined
      const catalog = values ? values.values : undefined
      const children = catalog ? catalog.subagentCatalog : undefined
      if (!Array.isArray(children)) return 0
      let running = 0
      for (const child of children) {
        if (child === null || typeof child !== 'object' || typeof child.id !== 'string') continue
        const status = statuses && typeof statuses.get === 'function' ? statuses.get(child.id) : undefined
        const summary = list && list.byId ? list.byId[child.id] : undefined
        const state = status ? status.running : undefined
        const value = state === undefined ? (summary ? summary.running : undefined) : state
        if (value === true) running += 1
      }
      return running
    }

    /**
     * Bucket every visible sidebar Session into its Workspace group by the one
     * status its row would show (pending interaction, then live activity, then
     * finished-but-unread). Subagent-origin, blank, and archived Sessions are not
     * rows, so they do not count.
     * @param {object|null} workspaces Workspace snapshot.
     * @param {object|null} list Session list snapshot.
     * @param {Map|null} statuses unified UI status snapshot.
     * @returns {Array<{ key: string, title: string, ungrouped: boolean, running: number, waiting: number, done: number }>}
     */
    function collectActivities(workspaces, list, statuses) {
      const items = workspaces && Array.isArray(workspaces.items) ? workspaces.items : []
      const byId = list && list.byId ? list.byId : {}
      const ids = list && Array.isArray(list.ids) ? list.ids : []
      const archived = new Set(workspaces && Array.isArray(workspaces.archivedSessionIds)
        ? workspaces.archivedSessionIds
        : [])
      const entries = new Map()
      const entry = (key) => {
        let value = entries.get(key)
        if (value === undefined) {
          value = { key, title: '', ungrouped: false, running: 0, waiting: 0, done: 0 }
          entries.set(key, value)
        }
        return value
      }
      const consider = (summary, key) => {
        if (summary === null || typeof summary !== 'object') return
        if (summary.origin === 'subagent' || summary.blank === true) return
        if (archived.has(summary.id)) return
        const status = statuses && typeof statuses.get === 'function' ? statuses.get(summary.id) : undefined
        const bucket = entry(key)
        const pendingKind = status ? (status.pendingInteraction ? status.pendingInteraction.kind : undefined) : undefined
        if (isPendingKind(pendingKind)) {
          bucket.waiting += 1
          return
        }
        const running = status && status.running !== undefined ? status.running : summary.running
        if (running === true || countRunningChildren(list, summary.id, statuses) > 0) {
          bucket.running += 1
          return
        }
        if (status && status.completionUnread === true) bucket.done += 1
      }
      const accounted = new Set()
      for (const workspace of items) {
        if (workspace === null || typeof workspace !== 'object') continue
        const bucket = entry(workspace.workspaceId)
        if (typeof workspace.title === 'string') bucket.title = workspace.title
        const members = Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []
        for (const id of members) {
          accounted.add(id)
          consider(byId[id], workspace.workspaceId)
        }
      }
      // Sessions outside every registered Workspace belong to the Ungrouped row.
      for (const id of ids) {
        if (accounted.has(id)) continue
        const summary = byId[id]
        if (summary === null || typeof summary !== 'object') continue
        const bucket = entry('')
        bucket.ungrouped = true
        consider(summary, '')
      }
      return [...entries.values()]
    }

    /**
     * Accessible summary of one badge; the visual dots and counts are decorative
     * because this label carries the whole meaning.
     * @param {(key: string, params?: object) => string} t translate function.
     * @param {object} activity aggregated group activity.
     * @returns {string} localized label.
     */
    function badgeLabel(t, activity) {
      const states = []
      if (activity.waiting > 0) states.push(t('ariaWaiting', { n: activity.waiting }))
      if (activity.running > 0) states.push(t('ariaRunning', { n: activity.running }))
      if (activity.done > 0) states.push(t('ariaDone', { n: activity.done }))
      const joined = states.join(t('ariaSeparator'))
      const name = activity.ungrouped ? t('ariaUngrouped') : activity.title
      return name === '' ? joined : t('ariaSummary', { name, states: joined })
    }

    // ------------------------------------------------------------- positioning

    /** Current monotonic time, from the frame clock when available. */
    function nowMs() {
      const performance = typeof window === 'undefined' ? undefined : window.performance
      if (performance && typeof performance.now === 'function') return performance.now()
      return Date.now()
    }

    /** Viewport rectangle of an element, or null when it cannot be measured. */
    function rectOf(element) {
      if (element === null || element === undefined || typeof element.getBoundingClientRect !== 'function') return null
      const rect = element.getBoundingClientRect()
      if (rect === null || typeof rect !== 'object') return null
      return rect
    }

    /**
     * Track one badge per Workspace key and keep it over that Workspace's header
     * row. The frame loop only runs in short bursts: `start` measures once,
     * `kick` re-measures for {@link BURST_MS} until positions settle, and every
     * host change (scroll, resize, row mount/fold, pointer or focus entering a
     * row) kicks a burst.
     * @param {Map<string, HTMLElement>} badges Workspace key to badge element.
     * @returns {{ start: () => void, stop: () => void, kick: () => void, refresh: () => string }}
     */
    function createPositioner(badges) {
      const doc = typeof document === 'undefined' ? null : document
      const win = typeof window === 'undefined' ? null : window
      let frame = 0
      let burstStart = 0
      let burstUntil = 0
      let stableFrames = 0
      let lastSignature = ''
      let areaObserver = null
      let resizeObserver = null
      let bodyObserver = null
      let observedArea = null
      let stopped = false
      const widths = new WeakMap()

      const nextFrame = (callback) => {
        if (win === null || typeof win.requestAnimationFrame !== 'function') return 0
        return win.requestAnimationFrame(callback)
      }
      const cancelFrame = (id) => {
        if (win !== null && id !== 0 && typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(id)
      }
      const hide = (badge) => {
        if (badge.style.display !== 'none') badge.style.display = 'none'
      }
      const show = (badge, left, top) => {
        if (badge.style.display !== 'flex') badge.style.display = 'flex'
        // Transform keeps position changes on the compositor while row and
        // drawer animations move the anchor.
        const transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`
        if (badge.style.transform !== transform) badge.style.transform = transform
      }
      const rowOfNode = (node) => {
        if (node === null || node === undefined || typeof node.closest !== 'function') return null
        return node.closest(ROW_SELECTOR)
      }

      /** Keep the observed scroller in step with the sidebar as the browser mounts and unmounts. */
      const observeArea = (area) => {
        if (area === observedArea) return
        observedArea = area
        if (areaObserver !== null) {
          areaObserver.disconnect()
          areaObserver = null
        }
        if (resizeObserver !== null) {
          resizeObserver.disconnect()
          resizeObserver = null
        }
        if (bodyObserver !== null) {
          bodyObserver.disconnect()
          bodyObserver = null
        }
        if (typeof MutationObserver !== 'function') return
        if (area !== null) {
          areaObserver = new MutationObserver(() => { kick() })
          // `class` catches the row menu opening/closing (buttons become visible
          // without a pointer event); aria-expanded catches folds.
          areaObserver.observe(area, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['aria-expanded', 'class'],
          })
          if (typeof ResizeObserver === 'function') {
            resizeObserver = new ResizeObserver(() => { kick() })
            resizeObserver.observe(area)
          }
          return
        }
        // The sidebar is not mounted yet (or is being replaced): wait for its list
        // area to appear, then switch to the narrow observer above.
        if (doc.body === null) return
        bodyObserver = new MutationObserver(() => {
          if (doc.querySelector(LIST_AREA_SELECTOR) !== null) kick()
        })
        bodyObserver.observe(doc.body, { childList: true, subtree: true })
      }

      /**
       * Left edge of a Workspace row's currently visible action buttons (the
       * hover strip, an open row menu, or the always-visible controls on
       * hoverless devices), or null when the strip is hidden.
       */
      const rowActionsLeft = (row) => {
        if (typeof row.querySelectorAll !== 'function') return null
        const buttons = row.querySelectorAll('button')
        let left = null
        for (const button of buttons) {
          // `offsetParent` is null for display:none / unmounted buttons.
          if (button.offsetParent === null) continue
          const rect = rectOf(button)
          if (rect === null || rect.width <= 0) continue
          left = left === null ? rect.left : Math.min(left, rect.left)
        }
        return left
      }

      /** One synchronous measurement pass; returns a position signature for burst settling. */
      const measure = () => {
        if (doc === null) return ''
        const area = doc.querySelector(LIST_AREA_SELECTOR)
        const root = area === null ? doc : area
        const rows = typeof root.querySelectorAll === 'function' ? root.querySelectorAll(ROW_SELECTOR) : []
        const rowByKey = new Map()
        for (const row of rows) {
          const rowKey = row.getAttribute('data-row-key')
          if (rowKey === null || !rowKey.startsWith(ROW_KEY_PREFIX)) continue
          rowByKey.set(rowKey.slice(ROW_KEY_PREFIX.length), row)
        }
        const areaRect = rectOf(area)
        const viewportHeight = win === null ? 0 : win.innerHeight
        const viewportWidth = win === null ? 0 : win.innerWidth
        const plans = []
        for (const [key, badge] of badges) {
          const row = rowByKey.get(key)
          if (row === undefined) {
            plans.push({ badge, visible: false })
            continue
          }
          const rowRect = rectOf(row)
          if (rowRect === null || rowRect.width < MIN_VISIBLE_WIDTH || rowRect.height <= 0) {
            plans.push({ badge, visible: false })
            continue
          }
          const top = Math.max(rowRect.top, areaRect === null ? 0 : areaRect.top)
          const bottom = Math.min(rowRect.bottom, areaRect === null ? viewportHeight : areaRect.bottom)
          // The row's own right end, moved left of its visible action buttons so
          // collapsing the group (or opening its menu) never hides the badge.
          let right = Math.min(rowRect.right, areaRect === null ? rowRect.right : areaRect.right)
          const actionsLeft = rowActionsLeft(row)
          if (actionsLeft !== null) right = Math.min(right, actionsLeft - ROW_ACTION_GAP)
          const visibleHeight = bottom - top
          // A row sliding out of the scroll viewport keeps its badge only while
          // most of the row is visible, so badges never float over the toolbar.
          if (visibleHeight < MIN_VISIBLE_HEIGHT || visibleHeight < rowRect.height * 0.75) {
            plans.push({ badge, visible: false })
            continue
          }
          if (right - rowRect.left < MIN_VISIBLE_WIDTH) {
            plans.push({ badge, visible: false })
            continue
          }
          const measured = badge.offsetWidth
          if (measured > 0) widths.set(badge, measured)
          const width = measured > 0 ? measured : (widths.get(badge) ?? ESTIMATED_BADGE_WIDTH)
          const left = right - ROW_RIGHT_INSET - width
          // Off-screen sidebars (a closed drawer, a hidden desktop sidebar) keep
          // scrollable rows in the DOM; only an on-screen badge is worth drawing.
          if (left < 0 || left + width > viewportWidth) {
            plans.push({ badge, visible: false })
            continue
          }
          plans.push({
            badge,
            visible: true,
            left,
            top: top + (visibleHeight - BADGE_HEIGHT) / 2,
          })
        }
        let signature = ''
        for (const plan of plans) {
          if (!plan.visible) {
            hide(plan.badge)
            signature += 'x;'
            continue
          }
          show(plan.badge, plan.left, plan.top)
          signature += `${Math.round(plan.left)},${Math.round(plan.top)};`
        }
        observeArea(area)
        return signature
      }

      function tick() {
        frame = 0
        if (stopped) return
        const signature = measure()
        if (signature === lastSignature) stableFrames += 1
        else {
          stableFrames = 0
          lastSignature = signature
        }
        const now = nowMs()
        if (now - burstStart > MAX_BURST_MS) return
        if (now < burstUntil || stableFrames < STABLE_FRAMES) frame = nextFrame(tick)
      }

      function kick() {
        if (stopped || doc === null || win === null) return
        const now = nowMs()
        burstStart = now
        burstUntil = now + BURST_MS
        stableFrames = 0
        if (frame === 0) frame = nextFrame(tick)
      }

      /** Whether a scroll event can move the sidebar list (the area itself or an ancestor scroller). */
      const scrollerIsRelevant = (target) => {
        if (observedArea === null) return true
        if (target === null || target === undefined) return true
        if (target === observedArea) return true
        if (target === doc || target === doc.documentElement || target === doc.body) return true
        return typeof target.contains === 'function' && target.contains(observedArea)
      }
      const onScroll = (event) => {
        if (scrollerIsRelevant(event === undefined ? undefined : event.target)) kick()
      }
      const onResize = () => { kick() }
      const onPointerEdge = (event) => {
        const from = rowOfNode(event.relatedTarget)
        const to = rowOfNode(event.target)
        if (from !== to) kick()
      }
      const onFocusEdge = (event) => {
        const target = event === undefined ? undefined : event.target
        const related = event === undefined ? undefined : event.relatedTarget
        // Drawer rows are not tab stops, so focus only matters when a row or its
        // own actions are involved; other app focus changes need no re-measure.
        if (rowOfNode(target) !== null || rowOfNode(related) !== null) kick()
      }
      // Sidebar drawer slides and row motion are CSS transitions/animations on
      // elements outside the list area; follow them while they run. Unrelated
      // app-wide transitions (buttons, chat rows) must not start a burst.
      const motionIsRelevant = (target) => {
        if (target === null || target === undefined) return false
        if (rowOfNode(target) !== null) return true
        if (typeof target.closest === 'function' && target.closest(LIST_AREA_SELECTOR) !== null) return true
        return observedArea !== null && typeof target.contains === 'function' && target.contains(observedArea)
      }
      const onMotion = (event) => {
        if (motionIsRelevant(event === undefined ? undefined : event.target)) kick()
      }

      function start() {
        if (doc === null || win === null) return
        // First paint happens before the browser's first frame, so measure now.
        lastSignature = measure()
        doc.addEventListener('scroll', onScroll, true)
        doc.addEventListener('mouseover', onPointerEdge, true)
        doc.addEventListener('mouseout', onPointerEdge, true)
        doc.addEventListener('focusin', onFocusEdge, true)
        doc.addEventListener('focusout', onFocusEdge, true)
        doc.addEventListener('transitionrun', onMotion, true)
        doc.addEventListener('transitionend', onMotion, true)
        doc.addEventListener('animationstart', onMotion, true)
        doc.addEventListener('animationend', onMotion, true)
        win.addEventListener('resize', onResize)
        kick()
      }

      function stop() {
        stopped = true
        cancelFrame(frame)
        frame = 0
        if (doc !== null) {
          doc.removeEventListener('scroll', onScroll, true)
          doc.removeEventListener('mouseover', onPointerEdge, true)
          doc.removeEventListener('mouseout', onPointerEdge, true)
          doc.removeEventListener('focusin', onFocusEdge, true)
          doc.removeEventListener('focusout', onFocusEdge, true)
          doc.removeEventListener('transitionrun', onMotion, true)
          doc.removeEventListener('transitionend', onMotion, true)
          doc.removeEventListener('animationstart', onMotion, true)
          doc.removeEventListener('animationend', onMotion, true)
        }
        if (win !== null) win.removeEventListener('resize', onResize)
        if (areaObserver !== null) areaObserver.disconnect()
        if (resizeObserver !== null) resizeObserver.disconnect()
        if (bodyObserver !== null) bodyObserver.disconnect()
        areaObserver = null
        resizeObserver = null
        bodyObserver = null
        observedArea = null
      }

      /** Run one measurement pass outside a burst; used by tests and first paint. */
      function refresh() {
        lastSignature = measure()
        stableFrames = 0
        return lastSignature
      }

      return { start, stop, kick, refresh }
    }

    // ------------------------------------------------------------- components

    /** Running mark: the host's ongoing-state spinner, copied from its dot primitive. */
    function SpinnerMark({ size = 14 }) {
      return h('svg', {
        className: 'dsws-spinner',
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        'aria-hidden': 'true',
        focusable: 'false',
      }, h('g', { className: 'dsws-spinner-motion' },
        h('circle', { className: 'dsws-spinner-track', cx: 12, cy: 12, r: 9.5 }),
        h('circle', { className: 'dsws-spinner-arc', cx: 12, cy: 12, r: 9.5 })))
    }

    /** One colored dot, matching the sidebar's status-dot states. */
    function DotMark({ state }) {
      return h('span', { className: 'dsws-dot', 'data-state': state, 'aria-hidden': 'true' })
    }

    /** One status segment: marker plus the number of sessions in that state. */
    function Segment({ state, count }) {
      return h('span', { className: 'dsws-seg', 'data-state': state, 'aria-hidden': 'true' },
        state === 'running' ? h(SpinnerMark) : h(DotMark, { state }),
        h('span', { className: 'dsws-count' }, String(count)))
    }

    /**
     * Visible segments for one badge: the two in-progress states side by side,
     * while a finished-but-unread count alone only appears when nothing runs.
     * Finished sessions are already visible on their own rows, so a badge never
     * grows wider than two segments.
     * @param {object} activity aggregated group activity.
     * @returns {Array<{ state: string, count: number }>}
     */
    function badgeSegments(activity) {
      const segments = []
      if (activity.waiting > 0) segments.push({ state: 'waiting', count: activity.waiting })
      if (activity.running > 0) segments.push({ state: 'running', count: activity.running })
      if (segments.length === 0 && activity.done > 0) segments.push({ state: 'done', count: activity.done })
      return segments
    }

    /**
     * The whole overlay: one badge per Workspace group that has active Sessions.
     * Badges with no activity are omitted, so quiet Workspaces stay untouched.
     * @param {object} props slot props: standard hooks, injected translate, owner share.
     * @returns {object} the frame-wide layer element.
     */
    function WorkspaceStatusLayer(props) {
      // Standard slot seats: every root slot receives these, but degrade to an
      // empty layer instead of crashing the slot if a future host omits them.
      const useWorkspaces = typeof props.useWorkspaces === 'function' ? props.useWorkspaces : null
      const useSessions = typeof props.useSessions === 'function' ? props.useSessions : null
      const useSessionStatus = typeof props.useSessionStatus === 'function' ? props.useSessionStatus : null
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const workspaces = useWorkspaces === null ? null : useWorkspaces((state) => state)
      const sessions = useSessions === null ? null : useSessions((state) => state)
      const statuses = useSessionStatus === null ? null : useSessionStatus((state) => state)
      const activities = React.useMemo(
        () => collectActivities(workspaces, sessions, statuses),
        [workspaces, sessions, statuses],
      )
      const active = React.useMemo(
        () => activities.filter((activity) => activity.running + activity.waiting + activity.done > 0),
        [activities],
      )
      const layerRef = React.useRef(null)
      const badgeRefs = React.useRef(new Map())
      const refCallbacks = React.useRef(new Map())
      const positionerRef = React.useRef(null)
      const useLayoutEffect = React.useLayoutEffect ?? React.useEffect
      const badgeRef = (key) => {
        let callback = refCallbacks.current.get(key)
        if (callback === undefined) {
          callback = (element) => {
            if (element === null || element === undefined) badgeRefs.current.delete(key)
            else badgeRefs.current.set(key, element)
          }
          refCallbacks.current.set(key, callback)
        }
        return callback
      }

      useLayoutEffect(() => {
        const positioner = createPositioner(badgeRefs.current)
        positionerRef.current = positioner
        positioner.start()
        return () => {
          positioner.stop()
          positionerRef.current = null
        }
      }, [])

      React.useEffect(() => {
        const positioner = positionerRef.current
        if (positioner !== null) positioner.kick()
      }, [activities])

      return h('div', {
        ref: layerRef,
        className: 'dsws-layer',
        'data-dsh-workspace-status': '',
        style: { pointerEvents: 'none' },
      }, active.map((activity) => {
        const key = activity.key === '' ? 'ungrouped' : activity.key
        const label = badgeLabel(t, activity)
        const segments = badgeSegments(activity)
        return h('div', {
          key,
          ref: badgeRef(activity.key),
          className: 'dsws-badge',
          'data-workspace-key': activity.key,
          'data-state': activity.waiting > 0 ? 'waiting' : activity.running > 0 ? 'running' : 'done',
          role: 'status',
        },
        // The live region's text is the full localized summary, so an update
        // announces "项目A：2 个会话运行中" instead of a bare number.
        h('span', { key: 'label', className: 'dsws-sr' }, label),
        segments.map((segment) => h(Segment, {
          key: segment.state,
          state: segment.state,
          count: segment.count,
        })))
      }))
    }

    // ------------------------------------------------------------------ plugin

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => {
          const style = document.createElement('style')
          style.dataset.plugin = 'dsh-workspace-status'
          style.textContent = CSS
          document.head.appendChild(style)
          return () => style.remove()
        }, 'dsh-workspace-status: styles')

        ctx.effect(() => ctx.locale.register(NS, ALL_LOCALES), 'dsh-workspace-status: dictionaries')
        const t = ctx.locale.bind(NS)

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'workspace-status.badges',
          // Early in the list so later overlay entries (toasts, cards, menus)
          // paint above the badges; badges still sit above the sidebar columns.
          order: -100,
          locale: NS,
          inject: () => ({ t }),
        }, WorkspaceStatusLayer))
      },
      // Exposed for this bundle's offline check script; the loader ignores it.
      __internals: {
        collectActivities,
        badgeLabel,
        badgeSegments,
        createPositioner,
        dictionaries: ALL_LOCALES,
        css: CSS,
        constants: { NS, ROW_SELECTOR, LIST_AREA_SELECTOR, BADGE_HEIGHT },
      },
    }
  },
})
