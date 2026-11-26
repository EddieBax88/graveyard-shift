import { useEffect, useState } from 'react'
import { useAppApi, useChatLauncher } from '@kirocrew/app-sdk'
import { Badge, Btn, Card, CardTitle, PageHeader } from '@kirocrew/app-sdk/ui'

// Paths. The first is this app's own backend through the gateway; the second
// is the host's cron list. Both are listed in permissions.api in app.json.
const REPORT_PATH = '/apps/graveyard-shift/api/report'
const CRONS_PATH = '/api/crons'
const JOB_NAME = 'graveyard-shift/night-rounds'
const AGENT = 'night-inspector'
const ROUND_MESSAGE =
  'Do one night round now. Follow the night-rounds skill, tasks A to E in order, and write the report.'

interface TaskLine {
  id?: string
  title?: string
  status?: string
  summary?: string
}

interface Report {
  status?: string
  date?: string
  commit?: string | null
  verdict?: string
  tasks?: TaskLine[]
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

type Loaded<T> =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ok'; data: T }

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function whenOf(ts: number | null | undefined): string {
  return ts ? new Date(ts * 1000).toLocaleString() : 'none'
}

function LastReport() {
  const api = useAppApi()
  const [state, setState] = useState<Loaded<Report>>({ kind: 'loading' })

  useEffect(() => {
    let live = true
    api
      .get<Report>(REPORT_PATH)
      .then((data) => live && setState({ kind: 'ok', data }))
      .catch((e) => live && setState({ kind: 'error', message: messageOf(e) }))
    return () => {
      live = false
    }
  }, [api])

  let body
  if (state.kind === 'loading') {
    body = <p className="text-sm text-muted">Loading...</p>
  } else if (state.kind === 'error') {
    body = (
      <div>
        <p className="text-sm font-semibold">Report not available</p>
        <p className="text-sm text-muted">{state.message}</p>
      </div>
    )
  } else if (state.data.status === 'no-report') {
    body = <p className="text-sm">No run yet</p>
  } else {
    const r = state.data
    body = (
      <div>
        <p className="mb-2">
          <Badge variant={r.verdict === 'PASS' ? 'ok' : 'err'}>{r.verdict ?? 'unknown'}</Badge>
        </p>
        <p className="text-sm">Date and time: {r.date ?? 'not in report'}</p>
        <p className="text-sm mb-2">Commit: {r.commit ?? 'none'}</p>
        <ul className="text-sm">
          {(r.tasks ?? []).map((t, i) => (
            <li key={t.id ?? i}>
              Task {t.id}: {t.title} - {t.status}. {t.summary}
            </li>
          ))}
        </ul>
      </div>
    )
  }

  return (
    <Card>
      <CardTitle>Last report</CardTitle>
      {body}
    </Card>
  )
}

function Schedule() {
  const api = useAppApi()
  const [state, setState] = useState<Loaded<CronJob | null>>({ kind: 'loading' })

  useEffect(() => {
    let live = true
    api
      .get<CronList>(CRONS_PATH)
      .then((list) => {
        const job = (list.jobs ?? []).find((j) => j.name === JOB_NAME) ?? null
        if (live) setState({ kind: 'ok', data: job })
      })
      .catch((e) => live && setState({ kind: 'error', message: messageOf(e) }))
    return () => {
      live = false
    }
  }, [api])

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
  const { openChat } = useChatLauncher()

  return (
    <>
      <PageHeader
        title="Graveyard Shift"
        subtitle="The crew that clocks in when you clock out."
      />
      <div className="px-6 pb-8 overflow-y-auto flex-1 min-h-0">
        <LastReport />
        <Schedule />
        <div className="mt-4">
          <Btn primary onClick={() => openChat({ agent: AGENT, message: ROUND_MESSAGE })}>
            Run night round now
          </Btn>
        </div>
      </div>
    </>
  )
}
