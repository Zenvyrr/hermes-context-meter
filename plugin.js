/**
 * context-meter — Claude-style context window meter next to the composer.
 * Shows how full the focused chat's context is (from Hermes' live usage
 * stats). When the local llama-server is in use it also shows what the model
 * is doing right now: "reading 12K/21K", "writing 41 tok/s", "idle", "offline".
 * Turn it off in Settings → Plugins.
 */
import { COMPOSER_AREAS, Tip, host, useValue } from '@hermes/plugin-sdk'
import { useEffect, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const ID = 'context-meter'
const LOCAL = 'http://127.0.0.1:8080'

const k = n => (n >= 1000 ? `${Math.round(n / 100) / 10}K`.replace('.0K', 'K') : String(n ?? 0))

function isLocalModel(model) {
  const s = typeof model === 'string' ? model : JSON.stringify(model ?? '')
  return /unbound|local-unbound|127\.0\.0\.1:8080|localhost:8080/i.test(s)
}

// Poll llama-server only while a local model is selected.
function useLocalServer(enabled) {
  const [state, setState] = useState(null)
  const last = useRef({ t: 0, decoded: 0 })
  useEffect(() => {
    if (!enabled) { setState(null); return }
    let alive = true
    const tick = async () => {
      try {
        const r = await fetch(`${LOCAL}/slots`, { cache: 'no-store' })
        const slots = await r.json()
        const s = Array.isArray(slots) ? slots[0] : null
        if (!alive) return
        if (!s || !s.is_processing) { last.current = { t: 0, decoded: 0 }; setState({ phase: 'idle' }); return }
        const total = s.n_prompt_tokens ?? 0
        const done = s.n_prompt_tokens_processed ?? 0
        const decoded = s.n_decoded ?? 0
        const now = performance.now()
        let tps = null
        if (decoded > 0 && last.current.t && decoded >= last.current.decoded) {
          tps = ((decoded - last.current.decoded) * 1000) / (now - last.current.t)
        }
        last.current = { t: now, decoded }
        if (decoded === 0 && total && done < total) {
          setState({ phase: 'reading', done, total, cached: s.n_prompt_tokens_cache ?? 0 })
        } else {
          setState({ phase: 'writing', tps, decoded, cached: s.n_prompt_tokens_cache ?? 0, total })
        }
      } catch {
        if (alive) setState({ phase: 'offline' })
      }
    }
    tick()
    const id = setInterval(tick, 1500)
    return () => { alive = false; clearInterval(id) }
  }, [enabled])
  return state
}

function Ring({ pct }) {
  const r = 6, c = 2 * Math.PI * r
  const color = pct >= 85 ? 'var(--ui-danger, #e5484d)' : pct >= 65 ? 'var(--ui-warning, #f5a524)' : 'var(--ui-accent)'
  return jsxs('svg', {
    width: 16, height: 16, viewBox: '0 0 16 16', style: { flex: 'none' },
    children: [
      jsx('circle', { cx: 8, cy: 8, r, fill: 'none', stroke: 'var(--ui-stroke-secondary)', strokeWidth: 2 }),
      jsx('circle', {
        cx: 8, cy: 8, r, fill: 'none', stroke: color, strokeWidth: 2, strokeLinecap: 'round',
        strokeDasharray: `${(c * Math.min(pct, 100)) / 100} ${c}`, transform: 'rotate(-90 8 8)'
      })
    ]
  })
}

function Meter() {
  const usage = useValue(host.state.focusedUsage)
  const model = useValue(host.state.model)
  const local = isLocalModel(model)
  const srv = useLocalServer(local)

  const used = usage?.context_used ?? 0
  const max = usage?.context_max ?? 0
  const pct = max ? Math.round((used / max) * 100) : 0

  let live = null
  if (srv?.phase === 'reading') live = `reading ${k(srv.done)}/${k(srv.total)}`
  else if (srv?.phase === 'writing') live = srv.tps ? `writing ${Math.round(srv.tps)} tok/s` : 'writing…'
  else if (srv?.phase === 'offline') live = 'local AI offline'

  if (!max && !live) return null

  const lines = [
    max ? `Context: ${used.toLocaleString()} / ${max.toLocaleString()} tokens (${pct}%)` : 'Context: not reported yet',
    usage?.context_estimated ? '(estimated)' : null,
    usage?.compressions ? `Compressed ${usage.compressions}× this chat` : null,
    usage?.cache_hit_pct != null ? `Cache hit: ${usage.cache_hit_pct}%` : null,
    usage?.avg_tps != null ? `Avg speed: ${usage.avg_tps} tok/s` : null,
    local && srv ? `Local server: ${srv.phase}${srv.phase === 'reading' ? ` (${k(srv.cached)} reused from cache)` : ''}` : null,
    pct >= 80 ? 'Tip: start a new chat to keep replies fast.' : null
  ].filter(Boolean).join('\n')

  return jsx(Tip, {
    label: jsx('div', { style: { whiteSpace: 'pre-line' }, children: lines }),
    children: jsxs('div', {
      className: 'inline-flex h-7 items-center gap-1.5 px-1.5 text-[0.6875rem] tabular-nums text-(--ui-text-tertiary)',
      'aria-label': lines,
      children: [
        max ? jsx(Ring, { pct }) : null,
        max ? jsx('span', { children: `${pct}%` }) : null,
        live ? jsx('span', { className: srv?.phase === 'offline' ? 'text-(--ui-text-quaternary)' : '', children: `· ${live}` }) : null
      ]
    })
  })
}

export default {
  id: ID,
  name: 'Context meter',
  register(ctx) {
    ctx.register({
      id: 'meter',
      area: COMPOSER_AREAS?.microActions ?? 'composer.microActions',
      order: 5,
      render: () => jsx(Meter, {})
    })
  }
}
