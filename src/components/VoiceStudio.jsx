// Restored from the MAIG staging VoiceStudio-IehN8npj asset.
// Keep provider actions closed while the dedicated voice service is paused.
import t, * as a from "react";
import { accessToken } from "../lib/backend.js";
import "../styles/voiceStudio.css";
const ie = ["submitting", "queued", "processing"],
  se = { page: "1", per: "20" },
  fe = 24e6,
  P = () => crypto.randomUUID(),
  ce = (l) => ie.includes(l.status);
function ye(l, g, u, w) {
  return new Promise((E, y) => {
    const r = new XMLHttpRequest();
    (r.open("POST", "/api/voice/" + l),
      (r.timeout = 65e3),
      (r.responseType = "json"));
    for (const [o, p] of Object.entries(g)) r.setRequestHeader(o, p);
    ((r.upload.onprogress = (o) => {
      o.lengthComputable && w(Math.floor((100 * o.loaded) / o.total));
    }),
      (r.onload = () => {
        var o;
        r.status >= 200 && r.status < 300 && r.response
          ? E(r.response)
          : y(
              Object.assign(
                Error(
                  ((o = r.response) == null ? void 0 : o.message) ||
                    "The voice upload could not be completed.",
                ),
                {
                  status: r.status,
                  retryAfter: Number(r.getResponseHeader("Retry-After")) || 0,
                },
              ),
            );
      }),
      (r.onerror = r.ontimeout =
        () =>
          y(
            Error(
              "Upload delivery is uncertain. Check before uploading a new sample.",
            ),
          )),
      r.send(u));
  });
}
async function i(
  l,
  { json: g, audio: u, requestId: w, signal: E, progress: y } = {},
) {
  if (import.meta.env.VITE_PAID_VOICE_ENABLED !== "true")
    throw Error(
      "Paid voice services are paused. Attach your own recordings in Passenger departure.",
    );
  const o = { Authorization: "Bearer " + (await accessToken()) };
  if ((g && (o["Content-Type"] = "application/json"), u))
    return (
      (o["Content-Type"] = u.type || "application/octet-stream"),
      (o["X-Maig-Audio-Name"] = encodeURIComponent(u.name)),
      (o["X-Maig-Voice-Consent"] = "yes"),
      (o["X-Maig-Request-Id"] = w),
      ye(l, o, u, y ?? (() => {}))
    );
  const p = await fetch("/api/voice/" + l, {
      method: g ? "POST" : "GET",
      headers: o,
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      body: g ? JSON.stringify(g) : void 0,
      signal: E,
    }),
    h = await p.json().catch(() => null);
  if (!p.ok || !h)
    throw Object.assign(
      Error(
        (h == null ? void 0 : h.message) || "MAIG Voice Studio is unavailable.",
      ),
      {
        status: p.status,
        retryAfter: Number(p.headers.get("Retry-After")) || 0,
      },
    );
  return h;
}
function V({ url: l }) {
  return l
    ? t.createElement(
        "div",
        { className: "voice-clip" },
        t.createElement("audio", {
          controls: !0,
          preload: "none",
          src: l,
          "aria-label": "Generated or preview audio",
        }),
        t.createElement(
          "a",
          { href: l, download: !0, target: "_blank", rel: "noreferrer" },
          "Open audio to save a copy",
        ),
      )
    : null;
}
function ke() {
  const [l, g] = a.useState(null),
    [u, w] = a.useState(null),
    [E, y] = a.useState({ q: "", lang: "", gender: "", age: "", category: "" }),
    [r, o] = a.useState(se),
    [p, h] = a.useState([]),
    [m, j] = a.useState(null),
    [_, G] = a.useState(""),
    [B, ue] = a.useState(""),
    [F, me] = a.useState("1"),
    [J, de] = a.useState(!1),
    [k, H] = a.useState(null),
    [M, X] = a.useState(!1),
    [z, ge] = a.useState(""),
    [W, pe] = a.useState(""),
    [N, Q] = a.useState([]),
    [K, U] = a.useState(null),
    [c, I] = a.useState(""),
    [L, Y] = a.useState(null),
    [Z, $] = a.useState(""),
    [ee, A] = a.useState(""),
    [d, R] = a.useState(null),
    D = a.useRef(!1),
    v = a.useRef(null),
    C = a.useRef(null),
    q = a.useRef(null),
    te = a.useRef(new Map()),
    T = (e) => Q((n) => [e, ...n.filter((s) => s.id !== e.id)]),
    S = a.useCallback(async () => {
      const e = await i("account");
      g(e);
      const n = await i("voices");
      h(n.voices);
    }, []),
    f = a.useCallback(async (e) => {
      const n = await i("jobs", { signal: e });
      return (Q(n.jobs), n.jobs);
    }, []);
  a.useEffect(() => {
    const e = new AbortController();
    return (
      i("account", { signal: e.signal })
        .then(g)
        .catch((n) => {
          e.signal.aborted || A(n.message);
        }),
      f(e.signal).catch(() => {}),
      i("voices", { signal: e.signal })
        .then((n) => h(n.voices))
        .catch(() => {}),
      () => e.abort()
    );
  }, [f]);
  const x = N.some(ce);
  (a.useEffect(() => {
    if (!x) return;
    const e = new AbortController();
    let n;
    const s = Date.now() + 15e4;
    async function re() {
      let le = 3e3;
      try {
        if (!(await f(e.signal)).some(ce)) return;
      } catch (oe) {
        if (e.signal.aborted) return;
        le = Math.max(6e3, (oe.retryAfter || 0) * 1e3);
      }
      !e.signal.aborted && Date.now() < s && (n = setTimeout(re, le));
    }
    return (
      (n = setTimeout(re, 3e3)),
      () => {
        (clearTimeout(n), e.abort());
      }
    );
  }, [x, f]),
    a.useEffect(() => {
      const e = N.some(
        (n) => n.status === "completed" && ie.includes(te.current.get(n.id)),
      );
      ((te.current = new Map(N.map((n) => [n.id, n.status]))),
        e &&
          (S().catch(() => {}),
          i("history")
            .then((n) => U(n.history))
            .catch(() => {})));
    }, [N, S]));
  async function b(e, n) {
    if (!D.current) {
      ((D.current = !0), I(e), A(""), $(""));
      try {
        await n();
      } catch (s) {
        (A(s.message),
          s.status === 402 &&
            i("account")
              .then(g)
              .catch(() => {}),
          (e === "Generating" || e === "Cloning" || e === "Uploading") &&
            f().catch(() => {}));
      } finally {
        ((D.current = !1), I(""));
      }
    }
  }
  function O(e) {
    return b("Loading voices", async () => {
      const n = await i("library?" + new URLSearchParams(e));
      (w(n), o(e));
    });
  }
  function ne(e) {
    var n;
    (j({ ...e, catalog: e.source === "library" ? r : void 0 }),
      G(
        e.source === "personal" ||
          l.engines.some((s) => s.engine === e.engine && s.unlocked)
          ? e.engine
          : (((n = l.engines.find((s) => s.unlocked)) == null
              ? void 0
              : n.engine) ?? ""),
      ));
  }
  function he(e) {
    if ((e.preventDefault(), !!m))
      return b("Generating", async () => {
        q.current || (q.current = P());
        const n = await i("generate", {
          json: {
            requestId: q.current,
            input: B,
            source: m.source,
            voice_id: m.voice_id,
            catalog: m.catalog,
            engine: _,
            speed: Number(F),
            async: !J,
          },
        });
        (T(n),
          n.status === "completed" &&
            (S().catch(() => {}),
            i("history")
              .then((s) => U(s.history))
              .catch(() => {})),
          (q.current = null));
      });
  }
  function be(e) {
    if ((e.preventDefault(), !(!k || !M))) {
      if (k.size > fe) {
        A("Choose an audio sample smaller than 24 MB.");
        return;
      }
      return b("Uploading", async () => {
        (v.current || (v.current = P()), C.current || (C.current = P()), Y(0));
        const { id: n } = await i("upload", {
          audio: k,
          requestId: v.current,
          progress: Y,
        });
        I("Cloning");
        const s = await i("clone", {
          json: { uploadId: n, requestId: C.current, name: z, engine: W },
        });
        (T(s),
          $("Clone request submitted."),
          (v.current = null),
          (C.current = null),
          H(null),
          X(!1));
      });
    }
  }
  const ae = (l == null ? void 0 : l.engines.filter((e) => e.unlocked)) ?? [];
  return t.createElement(
    "section",
    { className: "voice-studio", "aria-labelledby": "maig-voice-title" },
    t.createElement("h2", { id: "maig-voice-title" }, "Voice Studio"),
    ee &&
      t.createElement("p", { role: "alert", className: "collector-error" }, ee),
    (c || Z) && t.createElement("p", { role: "status" }, c ? c + "…" : Z),
    c === "Uploading" &&
      L !== null &&
      t.createElement(
        t.Fragment,
        null,
        t.createElement("progress", {
          value: L,
          max: "100",
          "aria-label": "Voice sample upload progress",
        }),
        L === 100 &&
          t.createElement(
            "p",
            null,
            "Waiting for the provider to confirm the upload.",
          ),
      ),
    t.createElement(
      "div",
      { className: "voice-actions" },
      t.createElement(
        "button",
        {
          type: "button",
          className: "btn-secondary",
          disabled: !!c,
          onClick: () =>
            b("Checking connection", async () => {
              (await S(), await f());
            }),
        },
        "Check connection",
      ),
      l &&
        t.createElement(
          "span",
          null,
          "Connected · ",
          l.plan,
          " · Shared credits: ",
          l.credits ?? "Unavailable",
        ),
    ),
    l &&
      t.createElement(
        t.Fragment,
        null,
        t.createElement(
          "section",
          null,
          t.createElement("h3", null, "Explore voices"),
          t.createElement(
            "form",
            {
              className: "voice-controls",
              onSubmit: (e) => {
                (e.preventDefault(),
                  O({
                    ...se,
                    ...Object.fromEntries(
                      Object.entries(E).filter(([, n]) => n.trim()),
                    ),
                  }));
              },
            },
            Object.keys(E).map((e) =>
              t.createElement(
                "label",
                { key: e },
                { q: "Search", lang: "Language" }[e] ?? e,
                t.createElement("input", {
                  type: "text",
                  maxLength: 100,
                  value: E[e],
                  onChange: (n) => y((s) => ({ ...s, [e]: n.target.value })),
                }),
              ),
            ),
            t.createElement(
              "button",
              { className: "btn-secondary", disabled: !!c },
              "Search voices",
            ),
          ),
          u &&
            t.createElement(
              t.Fragment,
              null,
              t.createElement(
                "ul",
                { className: "voice-list" },
                u.voices.map((e) =>
                  t.createElement(
                    "li",
                    { key: e.voice_id },
                    t.createElement(
                      "button",
                      {
                        type: "button",
                        className: "btn-subtle",
                        onClick: () => ne(e),
                        disabled: !!c,
                      },
                      e.name,
                    ),
                    t.createElement(V, { url: e.preview }),
                  ),
                ),
              ),
              u.voices.length === 0 &&
                t.createElement("p", null, "No voices match this search."),
              t.createElement(
                "div",
                { className: "voice-actions" },
                t.createElement(
                  "button",
                  {
                    className: "btn-secondary",
                    disabled: !!c || Number(r.page) <= 1,
                    onClick: () =>
                      O({ ...r, page: String(Number(r.page) - 1) }),
                  },
                  "Previous",
                ),
                t.createElement(
                  "span",
                  null,
                  "Page ",
                  u.page ?? r.page,
                  u.pages ? " of " + u.pages : "",
                ),
                t.createElement(
                  "button",
                  {
                    className: "btn-secondary",
                    disabled: !!c || !(Number(r.page) < u.pages),
                    onClick: () =>
                      O({ ...r, page: String(Number(r.page) + 1) }),
                  },
                  "Next",
                ),
              ),
            ),
        ),
        t.createElement(
          "section",
          null,
          t.createElement("h3", null, "Text to speech"),
          t.createElement(
            "p",
            null,
            m
              ? "Selected voice: " + m.name
              : "Choose an Explore voice or one of your personal voices.",
          ),
          t.createElement(
            "form",
            { onSubmit: he },
            t.createElement(
              "label",
              null,
              "Engine",
              t.createElement(
                "select",
                { required: !0, value: _, onChange: (e) => G(e.target.value) },
                t.createElement("option", { value: "" }, "Choose an engine"),
                ae
                  .filter(
                    (e) =>
                      (m == null ? void 0 : m.source) !== "personal" ||
                      e.engine === m.engine,
                  )
                  .map((e) =>
                    t.createElement(
                      "option",
                      { value: e.engine, key: e.engine },
                      e.name,
                    ),
                  ),
              ),
            ),
            t.createElement(
              "label",
              null,
              "Text",
              t.createElement("textarea", {
                required: !0,
                rows: 4,
                value: B,
                maxLength: l.chars_per_generation,
                onChange: (e) => ue(e.target.value),
              }),
            ),
            t.createElement(
              "p",
              null,
              B.length,
              " / ",
              l.chars_per_generation,
              " characters",
            ),
            t.createElement(
              "label",
              null,
              "Speed",
              t.createElement("input", {
                type: "number",
                min: "0.5",
                max: "2",
                step: "0.1",
                required: !0,
                value: F,
                onChange: (e) => me(e.target.value),
              }),
            ),
            t.createElement(
              "label",
              { className: "voice-check" },
              t.createElement("input", {
                type: "checkbox",
                checked: J,
                onChange: (e) => de(e.target.checked),
              }),
              " Wait for short audio",
            ),
            t.createElement(
              "button",
              { className: "btn-primary", disabled: !!c || x || !m || !_ },
              "Generate speech",
            ),
          ),
        ),
        t.createElement(
          "section",
          null,
          t.createElement("h3", null, "My voices"),
          t.createElement(
            "ul",
            { className: "voice-list" },
            p.map((e) =>
              t.createElement(
                "li",
                { key: e.voice_id },
                t.createElement(
                  "button",
                  {
                    type: "button",
                    className: "btn-subtle",
                    onClick: () => ne(e),
                    disabled: !!c,
                  },
                  e.name,
                ),
                t.createElement(
                  "button",
                  {
                    type: "button",
                    className: "btn-secondary",
                    onClick: () => R({ voice: e, name: e.name, deleting: !1 }),
                  },
                  "Rename",
                ),
                t.createElement(
                  "button",
                  {
                    type: "button",
                    className: "btn-secondary",
                    onClick: () => R({ voice: e, deleting: !0 }),
                  },
                  "Delete",
                ),
              ),
            ),
          ),
          d &&
            t.createElement(
              "form",
              {
                onSubmit: (e) => {
                  (e.preventDefault(),
                    b(
                      d.deleting ? "Deleting voice" : "Renaming voice",
                      async () => {
                        (await i(d.deleting ? "delete" : "rename", {
                          json: {
                            voice_id: d.voice.voice_id,
                            name: d.name,
                            confirm: d.deleting,
                          },
                        }),
                          d.deleting &&
                            (m == null ? void 0 : m.voice_id) ===
                              d.voice.voice_id &&
                            j(null),
                          R(null),
                          await S());
                      },
                    ));
                },
              },
              d.deleting
                ? t.createElement(
                    "p",
                    null,
                    "Delete ",
                    d.voice.name,
                    "? This action is permanent.",
                  )
                : t.createElement(
                    "label",
                    null,
                    "New name",
                    t.createElement("input", {
                      value: d.name,
                      maxLength: 60,
                      required: !0,
                      onChange: (e) =>
                        R((n) => ({ ...n, name: e.target.value })),
                    }),
                  ),
              t.createElement(
                "button",
                { className: "btn-primary", disabled: !!c },
                d.deleting ? "Confirm deletion" : "Save name",
              ),
              t.createElement(
                "button",
                {
                  type: "button",
                  className: "btn-secondary",
                  onClick: () => R(null),
                },
                "Cancel",
              ),
            ),
          t.createElement(
            "form",
            { onSubmit: be },
            t.createElement(
              "label",
              null,
              "Audio sample (up to 24 MB)",
              t.createElement("input", {
                type: "file",
                required: !k,
                accept: ".mp3,.wav,.m4a,.ogg,.opus,.flac,.aac",
                onChange: (e) => {
                  (H(e.target.files[0] ?? null),
                    (v.current = null),
                    (C.current = null));
                },
              }),
            ),
            t.createElement(
              "label",
              null,
              "Voice name",
              t.createElement("input", {
                required: !0,
                maxLength: 60,
                value: z,
                onChange: (e) => ge(e.target.value),
              }),
            ),
            t.createElement(
              "label",
              null,
              "Clone engine",
              t.createElement(
                "select",
                { required: !0, value: W, onChange: (e) => pe(e.target.value) },
                t.createElement("option", { value: "" }, "Choose an engine"),
                ae.map((e) =>
                  t.createElement(
                    "option",
                    { value: e.engine, key: e.engine },
                    e.name,
                  ),
                ),
              ),
            ),
            t.createElement(
              "label",
              { className: "voice-check" },
              t.createElement("input", {
                type: "checkbox",
                checked: M,
                onChange: (e) => X(e.target.checked),
                required: !0,
              }),
              " I own this voice or have permission to clone it.",
            ),
            t.createElement(
              "button",
              { className: "btn-primary", disabled: !!c || x || !M || !k },
              "Upload and start clone",
            ),
          ),
        ),
      ),
    t.createElement(
      "section",
      null,
      t.createElement("h3", null, "Jobs and history"),
      t.createElement(
        "ul",
        { className: "voice-list" },
        N.map((e) =>
          t.createElement(
            "li",
            { key: e.id },
            t.createElement(
              "strong",
              null,
              e.kind === "clone" ? "Voice clone" : "Speech generation",
              " · ",
              e.status,
            ),
            e.message && t.createElement("p", null, e.message),
            t.createElement(V, { url: e.audio_url }),
            e.status === "unknown" &&
              t.createElement(
                t.Fragment,
                null,
                t.createElement(
                  "button",
                  {
                    className: "btn-secondary",
                    disabled: !!c,
                    onClick: () =>
                      b("Checking job", async () =>
                        T(await i("resume", { json: { id: e.id } })),
                      ),
                  },
                  "Check again",
                ),
                t.createElement(
                  "button",
                  {
                    className: "btn-subtle",
                    disabled: !!c,
                    onClick: () => {
                      window.confirm(
                        "Release this job only after checking the provider history or voices. The upstream outcome may still be unknown.",
                      ) &&
                        b("Releasing job", async () =>
                          T(
                            await i("resume", {
                              json: { id: e.id, confirmRelease: !0 },
                            }),
                          ),
                        );
                    },
                  },
                  "Release after review",
                ),
              ),
          ),
        ),
      ),
      t.createElement(
        "button",
        {
          className: "btn-secondary",
          disabled: !!c,
          onClick: () =>
            b("Loading history", async () => {
              const e = await i("history");
              (U(e.history), await f(), await S());
            }),
        },
        "Refresh history",
      ),
      l &&
        t.createElement(
          "p",
          null,
          "The provider retains up to ",
          l.history_kept,
          " history entries for the shared account. Save audio you want to keep.",
        ),
      K &&
        t.createElement(
          "ul",
          { className: "voice-list" },
          K.map((e) =>
            t.createElement(
              "li",
              { key: e.id },
              t.createElement(
                "span",
                null,
                e.voice_name ?? e.engine,
                " ",
                e.ts && new Date(e.ts).toLocaleString(),
              ),
              t.createElement(V, { url: e.audio_url }),
            ),
          ),
        ),
    ),
  );
}
export { ke as default };
