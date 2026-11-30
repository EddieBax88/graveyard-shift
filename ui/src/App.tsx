import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import * as SDK from '@kirocrew/app-sdk'
import { useAppApi, useAppInfo, useChatLauncher } from '@kirocrew/app-sdk'
import {
  Badge,
  Btn,
  Card,
  CardTitle,
  EmptyState,
  PageHeader,
  Skeleton,
  StatCard,
} from '@kirocrew/app-sdk/ui'
import { BellRing, Moon } from 'lucide-react'

// Paths. The first group is this app's own backend through the gateway; the
// second is the host's cron list. All are listed in permissions.api in app.json.
const REPORT_PATH = '/apps/graveyard-shift/api/report'
const HISTORY_PATH = '/apps/graveyard-shift/api/history'
const ALARM_PATH = '/apps/graveyard-shift/api/alarm'
const TEST_ALARM_PATH = '/apps/graveyard-shift/api/test-alarm'
const CRONS_PATH = '/api/crons'
const JOB_NAME = 'graveyard-shift/night-rounds'
const AGENT = 'night-inspector'
const ROUND_MESSAGE =
  'Do one night round now. Follow the night-rounds skill, tasks A to F in order, and file the report.'
const COMMIT_URL = 'https://github.com/EddieBax88/sentinel-skeleton/commit/'
const REFRESH_MS = 60000

interface TaskLine {
  id?: string
  title?: string
  status?: string
  summary?: string
}

interface Failure {
  item?: string
  output?: string
}

interface Report {
  status?: string
  date?: string
  started?: string
  finished?: string
  commit?: string | null
  verdict?: string
  tasks?: TaskLine[]
}

interface Memory {
  source?: string
  thresholdMB?: number
  beforeMB: number | null
  afterMB: number | null
  waitedSeconds: number
  timedOut: boolean
  error: string | null
}

interface Night {
  date: string
  verdict: string
  commit: string | null
  durationSeconds: number | null
  tasks: TaskLine[]
  memory?: Memory | null
  failures: Failure[]
}

interface History {
  nights: Night[]
  streak: { verdict: string | null; count: number }
  total: number
}

interface Alarm {
  armed: boolean
  reason: string | null
}

// Only fields that GET /api/crons returns for a job.
interface CronJob {
  name?: string
  schedule?: string
  cron_expr?: string | null
  enabled?: boolean
  effective_tz?: string
  next_run_ts?: number | null
  last_run_ts?: number | null
  last_status?: string | null
  timeout_secs?: number
}

interface CronList {
  jobs?: CronJob[]
}

interface NoteItem {
  ts: string
  channel?: string
  title: string
  body?: string
}

interface NoteState {
  items: NoteItem[]
  unread: number
  status: 'loading' | 'error' | 'ready'
  ackAll: () => void
}

type Loaded<T> =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ok'; data: T }

// Pick the notifications hook once, at module load, so hook order never
// changes between renders. Below SDK level 4 the hook does not exist.
const sdkLevel = Number((SDK as unknown as { APP_SDK_LEVEL?: number }).APP_SDK_LEVEL ?? 0)
const hookFromSdk = (SDK as unknown as { useAppNotifications?: () => NoteState }).useAppNotifications
const useNotes: () => NoteState =
  sdkLevel >= 4 && typeof hookFromSdk === 'function'
    ? hookFromSdk
    : () => ({ items: [], unread: 0, status: 'error', ackAll: () => undefined })

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function whenOf(ts: number | null | undefined): string {
  return ts ? new Date(ts * 1000).toLocaleString() : 'none'
}

function localDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString()
}

function localDateTime(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString()
}

function noteMs(ts: string): number {
  return Date.parse(ts)
}

function noteTime(ts: string): string {
  const ms = noteMs(ts)
  return Number.isNaN(ms) ? ts : new Date(ms).toLocaleString()
}

function byNewest(a: NoteItem, b: NoteItem): number {
  const x = noteMs(a.ts)
  const y = noteMs(b.ts)
  if (Number.isNaN(x) && Number.isNaN(y)) return 0
  if (Number.isNaN(x)) return 1
  if (Number.isNaN(y)) return -1
  return y - x
}

function formatDuration(total: number): string {
  const s = Math.max(0, Math.floor(total))
  if (s < 60) return s + 's'
  if (s < 3600) return Math.floor(s / 60) + 'm ' + (s % 60) + 's'
  return Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm'
}

function secondsBetween(a?: string, b?: string): number | null {
  if (!a || !b) return null
  const x = Date.parse(a)
  const y = Date.parse(b)
  if (Number.isNaN(x) || Number.isNaN(y) || y < x) return null
  return Math.floor((y - x) / 1000)
}

// Materialize reveal. Only opacity, filter and transform animate, so nothing shifts.
// Every class here starts with gs-. Reduced motion turns the animation off.
const REVEAL_CSS =
  '@keyframes gs-in{from{opacity:0;filter:blur(6px);transform:translateY(4px)}to{opacity:1;filter:blur(0);transform:translateY(0)}}' +
  '.gs-new{animation:gs-in 420ms ease-out both}' +
  '.gs-night{animation:gs-in 220ms ease-out both}' +
  '@media (prefers-reduced-motion: reduce){.gs-new,.gs-night{animation:none}}'

type RevealMode = 'new' | 'night'
interface Reveal {
  mode: RevealMode
  key: string
}

// Start offset in ms for the item at a position. Positions count from 0 for the
// first revealed element. New report: 80 ms apart, last one done by 1500 ms.
// Night switch: 40 ms apart, last one done by 600 ms.
function revealDelay(mode: RevealMode, position: number): number {
  return mode === 'new' ? Math.min(position * 80, 1500 - 420) : Math.min(position * 40, 600 - 220)
}

function revealProps(mode: RevealMode, position: number): { className: string; style: CSSProperties } {
  return {
    className: mode === 'new' ? 'gs-new' : 'gs-night',
    style: { animationDelay: revealDelay(mode, position) + 'ms' },
  }
}

function gb(mb: number | null): string {
  return mb === null ? 'not recorded' : (mb / 1024).toFixed(1)
}

function memoryLine(m: Memory | null | undefined): string {
  if (!m) return 'Memory: not recorded.'
  if (m.error) return 'Memory: not recorded (' + m.error + ').'
  const after = m.afterMB === null ? 'after: not recorded' : gb(m.afterMB) + ' GB after'
  const tail = m.timedOut ? ' Ran anyway after the wait limit.' : ''
  return 'Memory: ' + gb(m.beforeMB) + ' GB free before Full verify, ' + after + '. Waited ' + formatDuration(m.waitedSeconds) + '.' + tail
}

const rowStyle: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }
const colStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '8px' }

function Verdict({ state }: { state: Loaded<Report> }) {
  let body
  if (state.kind === 'loading') {
    body = <Skeleton className="" />
  } else if (state.kind === 'error') {
    body = (
      <div>
        <p className="text-sm font-semibold">Report not available</p>
        <p className="text-sm text-muted">{state.message}</p>
      </div>
    )
  } else if (state.data.status === 'no-report') {
    body = (
      <EmptyState
        icon={<Moon size={24} />}
        title="No run yet"
        subtitle="Press Run night round now, or wait for tonight's round."
      />
    )
  } else {
    const r = state.data
    const secs = secondsBetween(r.started, r.finished)
    const first = revealProps('new', 0)
    body = (
      <div key={'verdict:' + (r.date ?? '')} style={{ ...rowStyle, ...first.style }} className={first.className}>
        <Badge variant={r.verdict === 'PASS' ? 'ok' : 'err'}>{r.verdict ?? 'unknown'}</Badge>
        <span className="text-sm">Last round {r.date ? localDateTime(r.date) : 'not in report'}</span>
        {r.commit ? (
          <span className="text-sm">
            Commit{' '}
            <a href={COMMIT_URL + r.commit} target="_blank" rel="noopener noreferrer">
              {r.commit.slice(0, 7)}
            </a>
          </span>
        ) : (
          <span className="text-sm">Commit none</span>
        )}
        <span className="text-sm">{secs === null ? 'Took: not recorded' : 'Took ' + formatDuration(secs)}</span>
      </div>
    )
  }
  return <Card>{body}</Card>
}

function streakText(h: History | null): string {
  if (!h || !h.streak.verdict || h.streak.count < 1) return 'None yet'
  return h.streak.count + ' ' + h.streak.verdict + ' in a row'
}

function currentNight(history: Loaded<History>, selected: string | null): string | null {
  const nights = history.kind === 'ok' ? history.data.nights : []
  return selected && nights.some((n) => n.date === selected) ? selected : nights.length ? nights[nights.length - 1].date : null
}

function NightLog({
  history,
  selected,
  onSelect,
  reveal,
}: {
  history: Loaded<History>
  selected: string | null
  onSelect: (date: string) => void
  reveal: Reveal
}) {
  const nights = history.kind === 'ok' ? history.data.nights : []
  const current = currentNight(history, selected)
  const night = nights.find((n) => n.date === current) ?? null

  let log
  if (history.kind === 'loading') {
    log = <Skeleton className="" />
  } else if (history.kind === 'error') {
    log = (
      <div>
        <p className="text-sm font-semibold">Night log not available</p>
        <p className="text-sm text-muted">{history.message}</p>
      </div>
    )
  } else if (nights.length === 0) {
    log = <p className="text-sm">No rounds logged yet.</p>
  } else {
    log = (
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
        {nights.map((n) => (
          <button
            key={n.date}
            type="button"
            aria-label={localDate(n.date) + ': ' + n.verdict}
            title={localDate(n.date) + ': ' + n.verdict}
            onClick={() => onSelect(n.date)}
            style={{
              width: '18px',
              height: '26px',
              padding: 0,
              border: 'none',
              cursor: 'pointer',
              borderRadius: '7px 7px 2px 2px',
              background: n.verdict === 'PASS' ? 'var(--ok)' : 'var(--danger)',
              outline: n.date === current ? '2px solid var(--accent)' : 'none',
              outlineOffset: '1px',
            }}
          />
        ))}
      </div>
    )
  }

  return (
    <>
      <Card>
        <CardTitle>Night log</CardTitle>
        <p className="text-sm text-muted mb-2">Last 30 rounds, oldest to newest. Select a night to see its tasks.</p>
        {log}
      </Card>
      {night ? <RoundDetail key={reveal.key} night={night} mode={reveal.mode} /> : null}
    </>
  )
}

function RoundDetail({ night, mode }: { night: Night; mode: RevealMode }) {
  // The memory line is the first revealed element here. For a new report the
  // verdict contents come before it, so its position there is 1.
  const first = mode === 'new' ? 1 : 0
  const mem = revealProps(mode, first)
  return (
    <Card>
      <CardTitle>Round of {localDate(night.date)}</CardTitle>
      <p className={'text-sm text-muted ' + mem.className} style={mem.style}>
        {memoryLine(night.memory)}
      </p>
      <div style={colStyle}>
        {night.tasks.map((t, i) => (
          <div key={t.id ?? i} style={{ ...rowStyle, ...revealProps(mode, first + 1 + i).style }} className={revealProps(mode, 0).className}>
            <span className="text-sm font-semibold">Task {t.id}</span>
            <span className="text-sm">{t.title}</span>
            <Badge variant={t.status === 'ok' ? 'ok' : 'err'}>{t.status === 'ok' ? 'ok' : 'failed'}</Badge>
            <span className="text-sm text-muted">{t.summary}</span>
          </div>
        ))}
      </div>
      {night.failures.length > 0 ? (
        <div>
          <p className="text-sm font-semibold mt-4">Exact output</p>
          {night.failures.map((f, i) => (
            <div key={i}>
              <p className="text-sm mb-2">{f.item}</p>
              <pre
                style={{
                  fontFamily: 'var(--mono)',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  maxHeight: '240px',
                  overflowY: 'auto',
                  margin: 0,
                  padding: '8px',
                  background: 'var(--panel)',
                  border: '1px solid var(--border)',
                }}
              >
                {f.output}
              </pre>
            </div>
          ))}
        </div>
      ) : null}
    </Card>
  )
}

function AlarmList({ children }: { children: ReactNode }) {
  const notes = useNotes()
  const items = [...notes.items].sort(byNewest)
  let list
  if (notes.status === 'error') {
    list = <p className="text-sm text-muted">Alarm list not available on this Crew version.</p>
  } else if (items.length === 0) {
    list = <p className="text-sm">No alarms. The sidebar badge lights up when a round fails.</p>
  } else {
    list = (
      <div style={colStyle}>
        {items.map((n, i) => (
          <div key={n.ts + ':' + i}>
            <p className="text-sm font-semibold">{n.title}</p>
            {n.body ? <p className="text-sm">{n.body}</p> : null}
            <p className="text-sm text-muted">{noteTime(n.ts)}</p>
          </div>
        ))}
      </div>
    )
  }
  return (
    <>
      {list}
      <div style={{ ...rowStyle, marginTop: '12px' }}>
        <Btn disabled={notes.unread === 0 || notes.status === 'error'} onClick={() => notes.ackAll()}>
          Mark all read
        </Btn>
        {children}
      </div>
    </>
  )
}

function Alarms({ alarm, listKey, onSent }: { alarm: Loaded<Alarm>; listKey: number; onSent: () => void }) {
  const api = useAppApi()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)

  const sendTest = async () => {
    setBusy(true)
    setResult(null)
    try {
      const r = await api.post<{ ok?: boolean; error?: string | null }>(TEST_ALARM_PATH, {})
      setResult(r && r.ok ? 'Test alarm sent.' : 'Test alarm not sent: ' + (r && r.error ? r.error : 'unknown error'))
    } catch (e) {
      setResult('Test alarm not sent: ' + messageOf(e))
    } finally {
      setBusy(false)
      onSent()
    }
  }

  return (
    <Card>
      <CardTitle>
        <BellRing size={16} /> Alarms
      </CardTitle>
      {alarm.kind === 'ok' && !alarm.data.armed ? (
        <p className="text-sm mb-2">Alarm line not armed: {alarm.data.reason}</p>
      ) : null}
      <AlarmList key={listKey}>
        <Btn busy={busy} disabled={busy} onClick={sendTest}>
          Send test alarm
        </Btn>
      </AlarmList>
      {result ? <p className="text-sm mb-2 mt-4">{result}</p> : null}
    </Card>
  )
}

function Schedule({ state }: { state: Loaded<CronJob | null> }) {
  let body
  if (state.kind === 'loading') {
    body = <p className="text-sm text-muted">Loading...</p>
  } else if (state.kind === 'error') {
    body = (
      <div>
        <p className="text-sm font-semibold">Schedule not available</p>
        <p className="text-sm text-muted">{state.message}</p>
      </div>
    )
  } else if (state.data === null) {
    body = <p className="text-sm">Not scheduled</p>
  } else {
    const j = state.data
    body = (
      <ul className="text-sm">
        <li>Job: {j.name}</li>
        <li>Schedule: {j.schedule}</li>
        <li>Zone: {j.effective_tz}</li>
        <li>Enabled: {j.enabled ? 'yes' : 'no'}</li>
        <li>Next run: {whenOf(j.next_run_ts)}</li>
        <li>Last run: {whenOf(j.last_run_ts)}</li>
        <li>Last status: {j.last_status ?? 'none'}</li>
        <li>Time limit: {j.timeout_secs} seconds</li>
      </ul>
    )
  }
  return (
    <Card>
      <CardTitle>Schedule</CardTitle>
      {body}
    </Card>
  )
}

export default function GraveyardShift() {
  const api = useAppApi()
  const info = useAppInfo()
  const { openChat } = useChatLauncher()
  const apiRef = useRef(api)
  apiRef.current = api

  const [report, setReport] = useState<Loaded<Report>>({ kind: 'loading' })
  const [history, setHistory] = useState<Loaded<History>>({ kind: 'loading' })
  const [alarm, setAlarm] = useState<Loaded<Alarm>>({ kind: 'loading' })
  const [cron, setCron] = useState<Loaded<CronJob | null>>({ kind: 'loading' })
  const [selected, setSelected] = useState<string | null>(null)
  const [listKey, setListKey] = useState(0)

  const refreshAlarm = useCallback(() => {
    apiRef.current
      .get<Alarm>(ALARM_PATH)
      .then((data) => setAlarm({ kind: 'ok', data }))
      .catch((e) => setAlarm({ kind: 'error', message: messageOf(e) }))
  }, [])

  const alarmSent = useCallback(() => {
    refreshAlarm()
    setListKey((k) => k + 1)
  }, [refreshAlarm])

  const refresh = useCallback(() => {
    const a = apiRef.current
    a.get<Report>(REPORT_PATH)
      .then((data) => setReport({ kind: 'ok', data }))
      .catch((e) => setReport({ kind: 'error', message: messageOf(e) }))
    a.get<History>(HISTORY_PATH)
      .then((data) => setHistory({ kind: 'ok', data }))
      .catch((e) => setHistory({ kind: 'error', message: messageOf(e) }))
    a.get<CronList>(CRONS_PATH)
      .then((list) => setCron({ kind: 'ok', data: (list.jobs ?? []).find((j) => j.name === JOB_NAME) ?? null }))
      .catch((e) => setCron({ kind: 'error', message: messageOf(e) }))
    refreshAlarm()
  }, [refreshAlarm])

  useEffect(() => {
    let live = true
    const run = () => {
      if (live) refresh()
    }
    run()
    const onFocus = () => run()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        run()
        setListKey((k) => k + 1)
      }
    }, REFRESH_MS)
    window.addEventListener('focus', onFocus)
    return () => {
      live = false
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [refresh])

  // Decide which reveal applies. A changed latest report date means a new report.
  // A changed selected night, after one was already shown, means a night switch.
  // The key changes only on those two events, so the 60 s refresh never replays.
  const latestDate = report.kind === 'ok' && report.data.status !== 'no-report' && report.data.date ? report.data.date : null
  const currentDate = currentNight(history, selected)
  const revealRef = useRef<{ latest: string | null; current: string | null; mode: RevealMode; key: string }>({
    latest: null,
    current: null,
    mode: 'new',
    key: 'new:',
  })
  const rv = revealRef.current
  if (latestDate !== rv.latest) {
    rv.mode = 'new'
    rv.key = 'new:' + latestDate
  } else if (currentDate !== rv.current && rv.current !== null && currentDate !== null) {
    rv.mode = 'night'
    rv.key = 'night:' + latestDate + ':' + currentDate
  }
  rv.latest = latestDate
  rv.current = currentDate
  const reveal: Reveal = { mode: rv.mode, key: rv.key }

  const h = history.kind === 'ok' ? history.data : null
  const nextRun = cron.kind === 'ok' && cron.data && cron.data.next_run_ts ? whenOf(cron.data.next_run_ts) : 'Not scheduled'
  const armed = alarm.kind === 'ok' && alarm.data.armed ? 'Armed' : 'Not armed'

  return (
    <>
      <style>{REVEAL_CSS}</style>
      <PageHeader
        title="Graveyard Shift"
        subtitle="The crew that clocks in when you clock out."
        actions={
          <>
            <Badge variant="muted">{'v' + info.version}</Badge>
            <Btn primary onClick={() => openChat({ agent: AGENT, message: ROUND_MESSAGE })}>
              Run night round now
            </Btn>
          </>
        }
      />
      <div className="px-6 pb-8 overflow-y-auto flex-1 min-h-0">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <Verdict state={report} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            <StatCard label="Streak" value={streakText(h)} />
            <StatCard label="Nights logged" value={h ? h.total : null} />
            <StatCard label="Next round" value={nextRun} />
            <StatCard label="Alarm line" value={armed} />
          </div>
          <NightLog history={history} selected={selected} onSelect={setSelected} reveal={reveal} />
          <Alarms alarm={alarm} listKey={listKey} onSent={alarmSent} />
          <Schedule state={cron} />
        </div>
      </div>
    </>
  )
}
