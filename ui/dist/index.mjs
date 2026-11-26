import { jsxs, Fragment, jsx } from "react/jsx-runtime";
import { useState, useEffect } from "react";
import { useChatLauncher, useAppApi } from "@kirocrew/app-sdk";
import { PageHeader, Btn, Badge, Card, CardTitle } from "@kirocrew/app-sdk/ui";
const REPORT_PATH = "/apps/graveyard-shift/api/report";
const CRONS_PATH = "/api/crons";
const JOB_NAME = "graveyard-shift/night-rounds";
const AGENT = "night-inspector";
const ROUND_MESSAGE = "Do one night round now. Follow the night-rounds skill, tasks A to E in order, and write the report.";
function messageOf(e) {
  return e instanceof Error ? e.message : String(e);
}
function whenOf(ts) {
  return ts ? new Date(ts * 1e3).toLocaleString() : "none";
}
function LastReport() {
  const api = useAppApi();
  const [state, setState] = useState({ kind: "loading" });
  useEffect(() => {
    let live = true;
    api.get(REPORT_PATH).then((data) => live && setState({ kind: "ok", data })).catch((e) => live && setState({ kind: "error", message: messageOf(e) }));
    return () => {
      live = false;
    };
  }, [api]);
  let body;
  if (state.kind === "loading") {
    body = /* @__PURE__ */ jsx("p", { className: "text-sm text-muted", children: "Loading..." });
  } else if (state.kind === "error") {
    body = /* @__PURE__ */ jsxs("div", { children: [
      /* @__PURE__ */ jsx("p", { className: "text-sm font-semibold", children: "Report not available" }),
      /* @__PURE__ */ jsx("p", { className: "text-sm text-muted", children: state.message })
    ] });
  } else if (state.data.status === "no-report") {
    body = /* @__PURE__ */ jsx("p", { className: "text-sm", children: "No run yet" });
  } else {
    const r = state.data;
    body = /* @__PURE__ */ jsxs("div", { children: [
      /* @__PURE__ */ jsx("p", { className: "mb-2", children: /* @__PURE__ */ jsx(Badge, { variant: r.verdict === "PASS" ? "ok" : "err", children: r.verdict ?? "unknown" }) }),
      /* @__PURE__ */ jsxs("p", { className: "text-sm", children: [
        "Date and time: ",
        r.date ?? "not in report"
      ] }),
      /* @__PURE__ */ jsxs("p", { className: "text-sm mb-2", children: [
        "Commit: ",
        r.commit ?? "none"
      ] }),
      /* @__PURE__ */ jsx("ul", { className: "text-sm", children: (r.tasks ?? []).map((t, i) => /* @__PURE__ */ jsxs("li", { children: [
        "Task ",
        t.id,
        ": ",
        t.title,
        " - ",
        t.status,
        ". ",
        t.summary
      ] }, t.id ?? i)) })
    ] });
  }
  return /* @__PURE__ */ jsxs(Card, { children: [
    /* @__PURE__ */ jsx(CardTitle, { children: "Last report" }),
    body
  ] });
}
function Schedule() {
  const api = useAppApi();
  const [state, setState] = useState({ kind: "loading" });
  useEffect(() => {
    let live = true;
    api.get(CRONS_PATH).then((list) => {
      const job = (list.jobs ?? []).find((j) => j.name === JOB_NAME) ?? null;
      if (live) setState({ kind: "ok", data: job });
    }).catch((e) => live && setState({ kind: "error", message: messageOf(e) }));
    return () => {
      live = false;
    };
  }, [api]);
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
  const { openChat } = useChatLauncher();
  return /* @__PURE__ */ jsxs(Fragment, { children: [
    /* @__PURE__ */ jsx(
      PageHeader,
      {
        title: "Graveyard Shift",
        subtitle: "The crew that clocks in when you clock out."
      }
    ),
    /* @__PURE__ */ jsxs("div", { className: "px-6 pb-8 overflow-y-auto flex-1 min-h-0", children: [
      /* @__PURE__ */ jsx(LastReport, {}),
      /* @__PURE__ */ jsx(Schedule, {}),
      /* @__PURE__ */ jsx("div", { className: "mt-4", children: /* @__PURE__ */ jsx(Btn, { primary: true, onClick: () => openChat({ agent: AGENT, message: ROUND_MESSAGE }), children: "Run night round now" }) })
    ] })
  ] });
}
export {
  GraveyardShift as default
};
