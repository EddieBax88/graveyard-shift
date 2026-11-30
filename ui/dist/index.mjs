import { jsxs, Fragment, jsx } from "react/jsx-runtime";
import { useRef, useState, useCallback, useEffect } from "react";
import * as SDK from "@kirocrew/app-sdk";
import { useAppApi, useAppInfo, useChatLauncher } from "@kirocrew/app-sdk";
import { PageHeader, Badge, Btn, StatCard, Card, CardTitle, Skeleton, EmptyState } from "@kirocrew/app-sdk/ui";
import { BellRing, Moon } from "lucide-react";
const REPORT_PATH = "/apps/graveyard-shift/api/report";
const HISTORY_PATH = "/apps/graveyard-shift/api/history";
const ALARM_PATH = "/apps/graveyard-shift/api/alarm";
const TEST_ALARM_PATH = "/apps/graveyard-shift/api/test-alarm";
const CRONS_PATH = "/api/crons";
const JOB_NAME = "graveyard-shift/night-rounds";
const AGENT = "night-inspector";
const ROUND_MESSAGE = "Do one night round now. Follow the night-rounds skill, tasks A to F in order, and file the report.";
const COMMIT_URL = "https://github.com/EddieBax88/sentinel-skeleton/commit/";
const REFRESH_MS = 6e4;
const sdkLevel = Number(SDK.APP_SDK_LEVEL ?? 0);
const hookFromSdk = SDK.useAppNotifications;
const useNotes = sdkLevel >= 4 && typeof hookFromSdk === "function" ? hookFromSdk : () => ({ items: [], unread: 0, status: "error", ackAll: () => void 0 });
function messageOf(e) {
  return e instanceof Error ? e.message : String(e);
}
function whenOf(ts) {
  return ts ? new Date(ts * 1e3).toLocaleString() : "none";
}
function localDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString();
}
function localDateTime(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}
function noteMs(ts) {
  return Date.parse(ts);
}
function noteTime(ts) {
  const ms = noteMs(ts);
  return Number.isNaN(ms) ? ts : new Date(ms).toLocaleString();
}
function byNewest(a, b) {
  const x = noteMs(a.ts);
  const y = noteMs(b.ts);
  if (Number.isNaN(x) && Number.isNaN(y)) return 0;
  if (Number.isNaN(x)) return 1;
  if (Number.isNaN(y)) return -1;
  return y - x;
}
function formatDuration(total) {
  const s = Math.max(0, Math.floor(total));
  if (s < 60) return s + "s";
  if (s < 3600) return Math.floor(s / 60) + "m " + s % 60 + "s";
  return Math.floor(s / 3600) + "h " + Math.floor(s % 3600 / 60) + "m";
}
function secondsBetween(a, b) {
  if (!a || !b) return null;
  const x = Date.parse(a);
  const y = Date.parse(b);
  if (Number.isNaN(x) || Number.isNaN(y) || y < x) return null;
  return Math.floor((y - x) / 1e3);
}
const REVEAL_CSS = "@keyframes gs-in{from{opacity:0;filter:blur(6px);transform:translateY(4px)}to{opacity:1;filter:blur(0);transform:translateY(0)}}.gs-new{animation:gs-in 420ms ease-out both}.gs-night{animation:gs-in 220ms ease-out both}@media (prefers-reduced-motion: reduce){.gs-new,.gs-night{animation:none}}";
function revealDelay(mode, position) {
  return mode === "new" ? Math.min(position * 80, 1500 - 420) : Math.min(position * 40, 600 - 220);
}
function revealProps(mode, position) {
  return {
    className: mode === "new" ? "gs-new" : "gs-night",
    style: { animationDelay: revealDelay(mode, position) + "ms" }
  };
}
function gb(mb) {
  return mb === null ? "not recorded" : (mb / 1024).toFixed(1);
}
function memoryLine(m) {
  if (!m) return "Memory: not recorded.";
  if (m.error) return "Memory: not recorded (" + m.error + ").";
  const after = m.afterMB === null ? "after: not recorded" : gb(m.afterMB) + " GB after";
  const tail = m.timedOut ? " Ran anyway after the wait limit." : "";
  return "Memory: " + gb(m.beforeMB) + " GB free before Full verify, " + after + ". Waited " + formatDuration(m.waitedSeconds) + "." + tail;
}
const rowStyle = { display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "center" };
const colStyle = { display: "flex", flexDirection: "column", gap: "8px" };
function Verdict({ state }) {
  let body;
  if (state.kind === "loading") {
    body = /* @__PURE__ */ jsx(Skeleton, { className: "" });
  } else if (state.kind === "error") {
    body = /* @__PURE__ */ jsxs("div", { children: [
      /* @__PURE__ */ jsx("p", { className: "text-sm font-semibold", children: "Report not available" }),
      /* @__PURE__ */ jsx("p", { className: "text-sm text-muted", children: state.message })
    ] });
  } else if (state.data.status === "no-report") {
    body = /* @__PURE__ */ jsx(
      EmptyState,
      {
        icon: /* @__PURE__ */ jsx(Moon, { size: 24 }),
        title: "No run yet",
        subtitle: "Press Run night round now, or wait for tonight's round."
      }
    );
  } else {
    const r = state.data;
    const secs = secondsBetween(r.started, r.finished);
    const first = revealProps("new", 0);
    body = /* @__PURE__ */ jsxs("div", { style: { ...rowStyle, ...first.style }, className: first.className, children: [
      /* @__PURE__ */ jsx(Badge, { variant: r.verdict === "PASS" ? "ok" : "err", children: r.verdict ?? "unknown" }),
      /* @__PURE__ */ jsxs("span", { className: "text-sm", children: [
        "Last round ",
        r.date ? localDateTime(r.date) : "not in report"
      ] }),
      r.commit ? /* @__PURE__ */ jsxs("span", { className: "text-sm", children: [
        "Commit",
        " ",
        /* @__PURE__ */ jsx("a", { href: COMMIT_URL + r.commit, target: "_blank", rel: "noopener noreferrer", children: r.commit.slice(0, 7) })
      ] }) : /* @__PURE__ */ jsx("span", { className: "text-sm", children: "Commit none" }),
      /* @__PURE__ */ jsx("span", { className: "text-sm", children: secs === null ? "Took: not recorded" : "Took " + formatDuration(secs) })
    ] }, "verdict:" + (r.date ?? ""));
  }
  return /* @__PURE__ */ jsx(Card, { children: body });
}
function streakText(h) {
  if (!h || !h.streak.verdict || h.streak.count < 1) return "None yet";
  return h.streak.count + " " + h.streak.verdict + " in a row";
}
function currentNight(history, selected) {
  const nights = history.kind === "ok" ? history.data.nights : [];
  return selected && nights.some((n) => n.date === selected) ? selected : nights.length ? nights[nights.length - 1].date : null;
}
function NightLog({
  history,
  selected,
  onSelect,
  reveal
}) {
  const nights = history.kind === "ok" ? history.data.nights : [];
  const current = currentNight(history, selected);
  const night = nights.find((n) => n.date === current) ?? null;
  let log;
  if (history.kind === "loading") {
    log = /* @__PURE__ */ jsx(Skeleton, { className: "" });
  } else if (history.kind === "error") {
    log = /* @__PURE__ */ jsxs("div", { children: [
      /* @__PURE__ */ jsx("p", { className: "text-sm font-semibold", children: "Night log not available" }),
      /* @__PURE__ */ jsx("p", { className: "text-sm text-muted", children: history.message })
    ] });
  } else if (nights.length === 0) {
    log = /* @__PURE__ */ jsx("p", { className: "text-sm", children: "No rounds logged yet." });
  } else {
    log = /* @__PURE__ */ jsx("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" }, children: nights.map((n) => /* @__PURE__ */ jsx(
      "button",
      {
        type: "button",
        "aria-label": localDate(n.date) + ": " + n.verdict,
        title: localDate(n.date) + ": " + n.verdict,
        onClick: () => onSelect(n.date),
        style: {
          width: "18px",
          height: "26px",
          padding: 0,
          border: "none",
          cursor: "pointer",
          borderRadius: "7px 7px 2px 2px",
          background: n.verdict === "PASS" ? "var(--ok)" : "var(--danger)",
          outline: n.date === current ? "2px solid var(--accent)" : "none",
          outlineOffset: "1px"
        }
      },
      n.date
    )) });
  }
  return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsxs(Card, { children: [
      /* @__PURE__ */ jsx(CardTitle, { children: "Night log" }),
      /* @__PURE__ */ jsx("p", { className: "text-sm text-muted mb-2", children: "Last 30 rounds, oldest to newest. Select a night to see its tasks." }),
      log
    ] }),
    night ? /* @__PURE__ */ jsx(RoundDetail, { night, mode: reveal.mode }, reveal.key) : null
  ] });
}
function RoundDetail({ night, mode }) {
  const first = mode === "new" ? 1 : 0;
  const mem = revealProps(mode, first);
  return /* @__PURE__ */ jsxs(Card, { children: [
    /* @__PURE__ */ jsxs(CardTitle, { children: [
      "Round of ",
      localDate(night.date)
    ] }),
    /* @__PURE__ */ jsx("p", { className: "text-sm text-muted " + mem.className, style: mem.style, children: memoryLine(night.memory) }),
    /* @__PURE__ */ jsx("div", { style: colStyle, children: night.tasks.map((t, i) => /* @__PURE__ */ jsxs("div", { style: { ...rowStyle, ...revealProps(mode, first + 1 + i).style }, className: revealProps(mode, 0).className, children: [
      /* @__PURE__ */ jsxs("span", { className: "text-sm font-semibold", children: [
        "Task ",
        t.id
      ] }),
      /* @__PURE__ */ jsx("span", { className: "text-sm", children: t.title }),
      /* @__PURE__ */ jsx(Badge, { variant: t.status === "ok" ? "ok" : "err", children: t.status === "ok" ? "ok" : "failed" }),
      /* @__PURE__ */ jsx("span", { className: "text-sm text-muted", children: t.summary })
    ] }, t.id ?? i)) }),
    night.failures.length > 0 ? /* @__PURE__ */ jsxs("div", { children: [
      /* @__PURE__ */ jsx("p", { className: "text-sm font-semibold mt-4", children: "Exact output" }),
      night.failures.map((f, i) => /* @__PURE__ */ jsxs("div", { children: [
        /* @__PURE__ */ jsx("p", { className: "text-sm mb-2", children: f.item }),
        /* @__PURE__ */ jsx(
          "pre",
          {
            style: {
              fontFamily: "var(--mono)",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              maxHeight: "240px",
              overflowY: "auto",
              margin: 0,
              padding: "8px",
              background: "var(--panel)",
              border: "1px solid var(--border)"
            },
            children: f.output
          }
        )
      ] }, i))
    ] }) : null
  ] });
}
function AlarmList({ children }) {
  const notes = useNotes();
  const items = [...notes.items].sort(byNewest);
  let list;
  if (notes.status === "error") {
    list = /* @__PURE__ */ jsx("p", { className: "text-sm text-muted", children: "Alarm list not available on this Crew version." });
  } else if (items.length === 0) {
    list = /* @__PURE__ */ jsx("p", { className: "text-sm", children: "No alarms. The sidebar badge lights up when a round fails." });
  } else {
    list = /* @__PURE__ */ jsx("div", { style: colStyle, children: items.map((n, i) => /* @__PURE__ */ jsxs("div", { children: [
      /* @__PURE__ */ jsx("p", { className: "text-sm font-semibold", children: n.title }),
      n.body ? /* @__PURE__ */ jsx("p", { className: "text-sm", children: n.body }) : null,
      /* @__PURE__ */ jsx("p", { className: "text-sm text-muted", children: noteTime(n.ts) })
    ] }, n.ts + ":" + i)) });
  }
  return /* @__PURE__ */ jsxs(Fragment, { children: [
    list,
    /* @__PURE__ */ jsxs("div", { style: { ...rowStyle, marginTop: "12px" }, children: [
      /* @__PURE__ */ jsx(Btn, { disabled: notes.unread === 0 || notes.status === "error", onClick: () => notes.ackAll(), children: "Mark all read" }),
      children
    ] })
  ] });
}
function Alarms({ alarm, listKey, onSent }) {
  const api = useAppApi();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const sendTest = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await api.post(TEST_ALARM_PATH, {});
      setResult(r && r.ok ? "Test alarm sent." : "Test alarm not sent: " + (r && r.error ? r.error : "unknown error"));
    } catch (e) {
      setResult("Test alarm not sent: " + messageOf(e));
    } finally {
      setBusy(false);
      onSent();
    }
  };
  return /* @__PURE__ */ jsxs(Card, { children: [
    /* @__PURE__ */ jsxs(CardTitle, { children: [
      /* @__PURE__ */ jsx(BellRing, { size: 16 }),
      " Alarms"
    ] }),
    alarm.kind === "ok" && !alarm.data.armed ? /* @__PURE__ */ jsxs("p", { className: "text-sm mb-2", children: [
      "Alarm line not armed: ",
      alarm.data.reason
    ] }) : null,
    /* @__PURE__ */ jsx(AlarmList, { children: /* @__PURE__ */ jsx(Btn, { busy, disabled: busy, onClick: sendTest, children: "Send test alarm" }) }, listKey),
    result ? /* @__PURE__ */ jsx("p", { className: "text-sm mb-2 mt-4", children: result }) : null
  ] });
}
function Schedule({ state }) {
  let body;
  if (state.kind === "loading") {
    body = /* @__PURE__ */ jsx("p", { className: "text-sm text-muted", children: "Loading..." });
  } else if (state.kind === "error") {
    body = /* @__PURE__ */ jsxs("div", { children: [
      /* @__PURE__ */ jsx("p", { className: "text-sm font-semibold", children: "Schedule not available" }),
      /* @__PURE__ */ jsx("p", { className: "text-sm text-muted", children: state.message })
    ] });
  } else if (state.data === null) {
    body = /* @__PURE__ */ jsx("p", { className: "text-sm", children: "Not scheduled" });
  } else {
    const j = state.data;
    body = /* @__PURE__ */ jsxs("ul", { className: "text-sm", children: [
      /* @__PURE__ */ jsxs("li", { children: [
        "Job: ",
        j.name
      ] }),
      /* @__PURE__ */ jsxs("li", { children: [
        "Schedule: ",
        j.schedule
      ] }),
      /* @__PURE__ */ jsxs("li", { children: [
        "Zone: ",
        j.effective_tz
      ] }),
      /* @__PURE__ */ jsxs("li", { children: [
        "Enabled: ",
        j.enabled ? "yes" : "no"
      ] }),
      /* @__PURE__ */ jsxs("li", { children: [
        "Next run: ",
        whenOf(j.next_run_ts)
      ] }),
      /* @__PURE__ */ jsxs("li", { children: [
        "Last run: ",
        whenOf(j.last_run_ts)
      ] }),
      /* @__PURE__ */ jsxs("li", { children: [
        "Last status: ",
        j.last_status ?? "none"
      ] }),
      /* @__PURE__ */ jsxs("li", { children: [
        "Time limit: ",
        j.timeout_secs,
        " seconds"
      ] })
    ] });
  }
  return /* @__PURE__ */ jsxs(Card, { children: [
    /* @__PURE__ */ jsx(CardTitle, { children: "Schedule" }),
    body
  ] });
}
function GraveyardShift() {
  const api = useAppApi();
  const info = useAppInfo();
  const { openChat } = useChatLauncher();
  const apiRef = useRef(api);
  apiRef.current = api;
  const [report, setReport] = useState({ kind: "loading" });
  const [history, setHistory] = useState({ kind: "loading" });
  const [alarm, setAlarm] = useState({ kind: "loading" });
  const [cron, setCron] = useState({ kind: "loading" });
  const [selected, setSelected] = useState(null);
  const [listKey, setListKey] = useState(0);
  const refreshAlarm = useCallback(() => {
    apiRef.current.get(ALARM_PATH).then((data) => setAlarm({ kind: "ok", data })).catch((e) => setAlarm({ kind: "error", message: messageOf(e) }));
  }, []);
  const alarmSent = useCallback(() => {
    refreshAlarm();
    setListKey((k) => k + 1);
  }, [refreshAlarm]);
  const refresh = useCallback(() => {
    const a = apiRef.current;
    a.get(REPORT_PATH).then((data) => setReport({ kind: "ok", data })).catch((e) => setReport({ kind: "error", message: messageOf(e) }));
    a.get(HISTORY_PATH).then((data) => setHistory({ kind: "ok", data })).catch((e) => setHistory({ kind: "error", message: messageOf(e) }));
    a.get(CRONS_PATH).then((list) => setCron({ kind: "ok", data: (list.jobs ?? []).find((j) => j.name === JOB_NAME) ?? null })).catch((e) => setCron({ kind: "error", message: messageOf(e) }));
    refreshAlarm();
  }, [refreshAlarm]);
  useEffect(() => {
    let live = true;
    const run = () => {
      if (live) refresh();
    };
    run();
    const onFocus = () => run();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        run();
        setListKey((k) => k + 1);
      }
    }, REFRESH_MS);
    window.addEventListener("focus", onFocus);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);
  const latestDate = report.kind === "ok" && report.data.status !== "no-report" && report.data.date ? report.data.date : null;
  const currentDate = currentNight(history, selected);
  const revealRef = useRef({
    latest: null,
    current: null,
    mode: "new",
    key: "new:"
  });
  const rv = revealRef.current;
  if (latestDate !== rv.latest) {
    rv.mode = "new";
    rv.key = "new:" + latestDate;
  } else if (currentDate !== rv.current && rv.current !== null && currentDate !== null) {
    rv.mode = "night";
    rv.key = "night:" + latestDate + ":" + currentDate;
  }
  rv.latest = latestDate;
  rv.current = currentDate;
  const reveal = { mode: rv.mode, key: rv.key };
  const h = history.kind === "ok" ? history.data : null;
  const nextRun = cron.kind === "ok" && cron.data && cron.data.next_run_ts ? whenOf(cron.data.next_run_ts) : "Not scheduled";
  const armed = alarm.kind === "ok" && alarm.data.armed ? "Armed" : "Not armed";
  return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx("style", { children: REVEAL_CSS }),
    /* @__PURE__ */ jsx(
      PageHeader,
      {
        title: "Graveyard Shift",
        subtitle: "The crew that clocks in when you clock out.",
        actions: /* @__PURE__ */ jsxs(Fragment, { children: [
          /* @__PURE__ */ jsx(Badge, { variant: "muted", children: "v" + info.version }),
          /* @__PURE__ */ jsx(Btn, { primary: true, onClick: () => openChat({ agent: AGENT, message: ROUND_MESSAGE }), children: "Run night round now" })
        ] })
      }
    ),
    /* @__PURE__ */ jsx("div", { className: "px-6 pb-8 overflow-y-auto flex-1 min-h-0", children: /* @__PURE__ */ jsxs("div", { style: { display: "flex", flexDirection: "column", gap: "12px" }, children: [
      /* @__PURE__ */ jsx(Verdict, { state: report }),
      /* @__PURE__ */ jsxs("div", { style: { display: "flex", flexWrap: "wrap", gap: "12px" }, children: [
        /* @__PURE__ */ jsx(StatCard, { label: "Streak", value: streakText(h) }),
        /* @__PURE__ */ jsx(StatCard, { label: "Nights logged", value: h ? h.total : null }),
        /* @__PURE__ */ jsx(StatCard, { label: "Next round", value: nextRun }),
        /* @__PURE__ */ jsx(StatCard, { label: "Alarm line", value: armed })
      ] }),
      /* @__PURE__ */ jsx(NightLog, { history, selected, onSelect: setSelected, reveal }),
      /* @__PURE__ */ jsx(Alarms, { alarm, listKey, onSent: alarmSent }),
      /* @__PURE__ */ jsx(Schedule, { state: cron })
    ] }) })
  ] });
}
export {
  GraveyardShift as default
};
