"use strict";

/* ===========================================================
   Watch: a calm, filtered YouTube page.
   Personal settings (keys, blocklist, tab words) live only in
   this browser's storage, never in this public code.
   =========================================================== */

const PAGE = 15;                       // videos shown per "Show more"
const SEARCH_TTL = 6 * 3600e3;         // reuse topic results for 6 hours
const SUBS_TTL = 60 * 60e3;            // reuse subscription feed for 1 hour
const SCOPE = "https://www.googleapis.com/auth/youtube.readonly";

// Built-in keys, so a cleared phone only needs "Sign in".
// The API key only works from juszisholtz.github.io and only for YouTube.
// A Client ID is public by design.
const BUILT_IN = {
  apiKey: "AIzaSyDHf0jLLPYbNm8rkPrSALcxM7Zab81OjZw",
  clientId: "57978273331-4idohgqs2bhdl8m3s5l5tb174ajn9dge.apps.googleusercontent.com"
};

const DEFAULTS = {
  apiKey: "",
  clientId: "",
  minMinutes: 2,
  openOnYouTube: false,        // true = play on youtube.com (saves history, leaves the app)
  tabs: [
    { id: "subs",  name: "Subscriptions", type: "subs" },
    { id: "docs",  name: "Documentaries", type: "search", duration: "long", days: 0,
      q: "history documentary\nscience documentary\nnature documentary\neducational documentary" },
    { id: "ai",    name: "AI", type: "channels",
      channels: "@raycfu\n@nicksaraev\n@nateherk\n@indydevdan\n@ColeMedin\n@AIJasonZ\n@mreflow" },
    { id: "torah", name: "Torah", type: "search", days: 45,
      q: "parsha shiur\nhalacha shiur\ndaf yomi\nhashkafa shiur" },
    { id: "photo", name: "Photography", type: "search", days: 365,
      q: "Lightroom tutorial\nphotography tips\nSony a7R III" }
  ],
  blockWords: "",
  blockChannels: []            // [{ id, name }]
};

// A short built-in safety list. Strict SafeSearch does most of the work;
// your own words are added in Settings and stay on your phone.
const BUILTIN_BLOCK = [
  "sexy", "sexiest", "nsfw", "18+", "onlyfans", "bikini", "lingerie", "swimsuit",
  "twerk", "twerking", "nude", "nudity", "naked", "erotic", "seductive", "porn",
  "hot girl", "hot girls", "thirst trap", "stripper", "strip club", "playboy",
  "try on haul", "explicit content", "adult content"
];

/* ---------- small helpers ---------- */
const $ = (s) => document.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}
const store = {
  get(k, d) { try { const v = localStorage.getItem("watch." + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem("watch." + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem("watch." + k); } catch {} }
};
function toast(msg, ms = 2600, action) {
  const t = $("#toast");
  t.replaceChildren(msg);
  if (action) t.append(h("button", { class: "toast-action", onclick: () => { t.hidden = true; action.fn(); } }, action.label));
  t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, ms);
}
function parseDuration(iso) {
  const m = /P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?/.exec(iso || "") || [];
  return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0);
}
function fmtDuration(s) {
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (n) => String(n).padStart(2, "0");
  return hh ? `${hh}:${p(mm)}:${p(ss)}` : `${mm}:${p(ss)}`;
}
function ago(date) {
  const s = (Date.now() - new Date(date).getTime()) / 1000;
  const units = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [u, n] of units) {
    const v = Math.floor(s / n);
    if (v >= 1) return `${v} ${u}${v > 1 ? "s" : ""} ago`;
  }
  return "just now";
}
function decodeEntities(str) {
  const t = document.createElement("textarea");
  t.innerHTML = str || "";
  return t.value;
}
async function pool(items, size, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const item = items[i++]; await fn(item); }
  });
  await Promise.all(workers);
}

/* ---------- settings ---------- */
let S = loadSettings();
function loadSettings() {
  const saved = store.get("settings", {});
  const s = Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), saved);
  if (!Array.isArray(s.tabs) || !s.tabs.length) s.tabs = JSON.parse(JSON.stringify(DEFAULTS.tabs));
  if (!Array.isArray(s.blockChannels)) s.blockChannels = [];
  if (!s.aiChannelsV1) {               // switch the AI tab to hand-picked channels once
    const ai = s.tabs.find((t) => t.id === "ai");
    const def = DEFAULTS.tabs.find((t) => t.id === "ai");
    if (ai) { ai.type = "channels"; ai.channels = def.channels; }
    s.aiChannelsV1 = true;
  }
  if (!s.playHereV2) { s.openOnYouTube = false; s.playHereV2 = true; }   // switch everyone back to playing in the app once
  return withBuiltIn(s);
}
function withBuiltIn(s) {
  if (!s.apiKey) s.apiKey = BUILT_IN.apiKey;
  if (!s.clientId) s.clientId = BUILT_IN.clientId;
  return s;
}
function saveSettings() { store.set("settings", S); buildFilter(); }

/* ---------- filtering ---------- */
let blockRegex = null, blockedIds = new Set();
function buildFilter() {
  const own = (S.blockWords || "").split(/[\n,]/).map((w) => w.trim().toLowerCase()).filter(Boolean);
  const words = [...new Set([...BUILTIN_BLOCK, ...own])];
  const esc = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  blockRegex = esc.length ? new RegExp(`(?:^|[^a-z0-9])(?:${esc.join("|")})(?=$|[^a-z0-9])`, "i") : null;
  blockedIds = new Set(S.blockChannels.map((c) => c.id));
}
function allowed(v) {
  if (!v) return false;
  if (v.seconds < (Number(S.minMinutes) || 0) * 60) return false;
  if (/#shorts?\b/i.test(v.title + " " + v.text)) return false;
  if (blockedIds.has(v.channelId)) return false;
  if (blockRegex && blockRegex.test(`${v.title} ${v.channel} ${v.text}`)) return false;
  return true;
}

/* ---------- Google sign-in (redirect, works from the Home Screen) ---------- */
function redirectUri() {
  let path = location.pathname.replace(/index\.html$/, "");
  if (!path.endsWith("/")) path += "/";
  return location.origin + path;   // always https://juszisholtz.github.io/yt/
}
function getToken() {
  const t = store.get("token");
  return t && t.exp > Date.now() + 60e3 ? t.value : null;
}
function signIn() {
  if (!S.clientId) { toast("Add your Google Client ID in Settings first."); openSettings(); return; }
  const st = Math.random().toString(36).slice(2) + Date.now().toString(36);
  store.set("oauthState", st);
  const p = new URLSearchParams({
    client_id: S.clientId, redirect_uri: redirectUri(), response_type: "token",
    scope: SCOPE, include_granted_scopes: "true", state: st, prompt: "select_account"
  });
  location.href = "https://accounts.google.com/o/oauth2/v2/auth?" + p;
}
function signOut() { store.del("token"); toast("Signed out. Your feed stays saved."); }
function handleRedirect() {
  if (!location.hash || location.hash.length < 2) return false;
  const p = new URLSearchParams(location.hash.slice(1));
  if (!p.has("access_token") && !p.has("error")) return false;
  const expected = store.get("oauthState");
  store.del("oauthState");
  history.replaceState(null, "", location.pathname + location.search);
  if (p.has("error")) { toast("Sign-in was cancelled."); return false; }
  if (!expected || p.get("state") !== expected) { toast("Sign-in didn't match. Please try again."); return false; }
  store.set("token", { value: p.get("access_token"), exp: Date.now() + (Number(p.get("expires_in")) || 3600) * 1000 });
  return true;
}

/* ---------- YouTube API ---------- */
class ApiError extends Error {
  constructor(msg, status, reason) { super(msg); this.status = status; this.reason = reason; }
}
async function yt(path, params, auth = false) {
  const url = new URL("https://www.googleapis.com/youtube/v3/" + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v);
  const headers = {};
  if (auth) {
    const t = getToken();
    if (!t) throw new ApiError("Please sign in again.", 401, "auth");
    headers.Authorization = "Bearer " + t;
  } else {
    url.searchParams.set("key", S.apiKey);
  }
  let res;
  try { res = await fetch(url, { headers }); }
  catch { throw new ApiError("No connection. Check your internet and try again.", 0, "network"); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const reason = data?.error?.errors?.[0]?.reason || data?.error?.status || "";
    throw new ApiError(data?.error?.message || "Something went wrong.", res.status, reason);
  }
  return data;
}
function friendly(e) {
  const r = String(e.reason || "");
  if (/quota/i.test(r)) return "You've hit today's free YouTube limit. It resets around 3 AM.";
  if (e.status === 401 || r === "auth") { store.del("token"); return "Your sign-in expired. Tap Sign in to continue."; }
  if (/keyInvalid|API_KEY|referer|forbidden|accessNotConfigured/i.test(r + " " + e.message)) return "Your Google key isn't working. Check it in Settings.";
  return e.message || "Something went wrong.";
}

async function details(ids) {
  const out = [];
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 50) {
    const r = await yt("videos", { part: "snippet,contentDetails,status", id: unique.slice(i, i + 50).join(","), maxResults: 50 });
    for (const it of r.items || []) {
      const sn = it.snippet || {};
      if (sn.liveBroadcastContent && sn.liveBroadcastContent !== "none") continue;
      const th = sn.thumbnails || {};
      out.push({
        id: it.id,
        title: decodeEntities(sn.title),
        channel: decodeEntities(sn.channelTitle),
        channelId: sn.channelId,
        published: sn.publishedAt,
        seconds: parseDuration(it.contentDetails?.duration),
        thumb: (th.high || th.medium || th.default || {}).url || "",
        embeddable: it.status?.embeddable !== false,
        text: ((sn.tags || []).join(" ") + " " + (sn.description || "").slice(0, 300)).toLowerCase()
      });
    }
  }
  return out;
}

async function searchPage(q, opts, pageToken) {
  const params = {
    part: "snippet", type: "video", q, maxResults: 25, safeSearch: "strict",
    videoEmbeddable: "true", relevanceLanguage: "en", pageToken
  };
  if (opts.duration) params.videoDuration = opts.duration;
  if (opts.channelId) { params.channelId = opts.channelId; delete params.relevanceLanguage; }
  if (opts.days) params.publishedAfter = new Date(Date.now() - opts.days * 864e5).toISOString();
  const r = await yt("search", params);
  const ids = (r.items || []).map((i) => i.id?.videoId).filter(Boolean);
  const vids = ids.length ? await details(ids) : [];
  const order = new Map(ids.map((id, i) => [id, i]));
  vids.sort((a, b) => order.get(a.id) - order.get(b.id));
  return { items: vids, next: r.nextPageToken || null };
}

async function refreshChannelList() {
  const channels = [];
  let pageToken;
  do {
    const r = await yt("subscriptions", { part: "snippet", mine: "true", maxResults: 50, order: "alphabetical", pageToken }, true);
    for (const it of r.items || []) channels.push({ id: it.snippet.resourceId.channelId, name: decodeEntities(it.snippet.title), thumb: it.snippet.thumbnails?.default?.url || "" });
    pageToken = r.nextPageToken;
  } while (pageToken);
  store.set("subs", { channels, time: Date.now() });
  return channels;
}

async function subsFeed() {
  const subs = store.get("subs");
  if (!subs || !subs.channels.length) return { items: [], next: null };
  const ids = [];
  const channels = subs.channels.filter((c) => !blockedIds.has(c.id));
  await pool(channels, 6, async (c) => {
    try {
      const r = await yt("playlistItems", { part: "contentDetails", playlistId: "UU" + c.id.slice(2), maxResults: 6 });
      for (const it of r.items || []) if (it.contentDetails?.videoId) ids.push(it.contentDetails.videoId);
    } catch (e) {
      if (/quota/i.test(String(e.reason))) throw e;   // stop on quota, ignore missing channels
    }
  });
  const vids = await details(ids);
  vids.sort((a, b) => new Date(b.published) - new Date(a.published));
  return { items: vids, next: null };
}

async function channelUploads(id, pageToken) {
  const r = await yt("playlistItems", { part: "contentDetails", playlistId: "UU" + id.slice(2), maxResults: 50, pageToken });
  const ids = (r.items || []).map((i) => i.contentDetails?.videoId).filter(Boolean);
  const vids = ids.length ? await details(ids) : [];
  vids.sort((a, b) => new Date(b.published) - new Date(a.published));
  return { items: vids, next: r.nextPageToken || null };
}

function channelLines(t) {
  return (t.channels || "").split("\n").map((l) => l.split("#")[0].trim()).filter(Boolean);
}
async function resolveChannel(line) {
  const cache = store.get("handles", {});
  if (cache[line]) return cache[line];
  let r;
  if (/^UC[\w-]{22}$/.test(line)) r = await yt("channels", { part: "snippet", id: line });
  else r = await yt("channels", { part: "snippet", forHandle: line.replace(/^@/, "") });
  const it = r.items && r.items[0];
  if (!it) return null;
  const c = { id: it.id, name: decodeEntities(it.snippet.title), thumb: it.snippet.thumbnails?.default?.url || "" };
  const fresh = store.get("handles", {});   // re-read: other lookups may have saved meanwhile
  fresh[line] = c; store.set("handles", fresh);
  return c;
}
const unresolved = new Set();
async function channelsFeed(t) {
  const ids = [];
  await pool(channelLines(t), 6, async (line) => {
    try {
      const c = await resolveChannel(line);
      if (!c) { unresolved.add(line); return; }
      unresolved.delete(line);
      if (blockedIds.has(c.id)) return;
      const r = await yt("playlistItems", { part: "contentDetails", playlistId: "UU" + c.id.slice(2), maxResults: 10 });
      for (const it of r.items || []) if (it.contentDetails?.videoId) ids.push(it.contentDetails.videoId);
    } catch (e) {
      if (/quota/i.test(String(e.reason))) throw e;
      unresolved.add(line);
    }
  });
  const vids = await details(ids);
  vids.sort((a, b) => new Date(b.published) - new Date(a.published));
  return { items: vids, next: null };
}
function addChannelToTab(tabId, c) {
  const t = tabById(tabId);
  if (!t || t.type !== "channels") return;
  const cache = store.get("handles", {});
  const already = channelLines(t).some((l) => l === c.id || (cache[l] && cache[l].id === c.id));
  if (already) { toast(`${c.name} is already in ${t.name}`); return; }
  t.channels = (t.channels ? t.channels.replace(/\s*$/, "") + "\n" : "") + `${c.id} # ${c.name}`;
  saveSettings();
  store.del("cache." + t.id); delete state.lists[t.id];
  toast(`Added ${c.name} to ${t.name}`);
  render();
}
function tabHasChannel(t, id) {
  const cache = store.get("handles", {});
  return channelLines(t).some((l) => l === id || (cache[l] && cache[l].id === id));
}

/* ---------- state ---------- */
const state = {
  tab: store.get("lastTab", "subs"),
  lists: {},          // key -> { items, next, shown, time }
  search: null,       // { q }
  loading: null,
  error: null,
  watchKey: null,
  channel: null,      // { id, name, thumb } when a channel page is open
  subsView: store.get("subsView", "latest"),   // "latest" | "channels"
  subsFilter: ""
};
let ignorePop = false;
function activeKey() {
  if (state.channel) return (state.search ? "chs:" : "ch:") + state.channel.id;
  return state.search ? "search" : state.tab;
}
const tabById = (id) => S.tabs.find((t) => t.id === id);
function tabQuery(t) { return (t.q || "").split("\n").map((s) => s.trim()).filter(Boolean).join("|"); }

async function load(key, { force = false, more = false } = {}) {
  let L = state.lists[key];
  if (!L && !force && tabById(key)) {
    const c = store.get("cache." + key);
    const ttl = key === "subs" ? SUBS_TTL : SEARCH_TTL;
    if (c && Date.now() - c.time < ttl) L = state.lists[key] = { ...c, shown: PAGE };
  }
  if (L && !force && !more) { render(); return; }

  if (!S.apiKey) { render(); return; }
  state.loading = key; state.error = null; render();
  try {
    let res;
    if (key === "subs") {
      if (getToken() && (force || !store.get("subs"))) await refreshChannelList();
      res = await subsFeed();
    } else if (key.startsWith("ch:")) {
      res = await channelUploads(key.slice(3), more ? L?.next : undefined);
    } else if (key.startsWith("chs:")) {
      res = await searchPage(state.search.q, { channelId: key.slice(4) }, more ? L?.next : undefined);
    } else if (key === "search") {
      res = await searchPage(state.search.q, {}, more ? L?.next : undefined);
    } else {
      const t = tabById(key);
      res = t.type === "channels" ? await channelsFeed(t) : await searchPage(tabQuery(t), t, more ? L?.next : undefined);
    }
    if (more && L) {
      const seen = new Set(L.items.map((v) => v.id));
      L.items.push(...res.items.filter((v) => !seen.has(v.id)));
      L.next = res.next; L.shown += PAGE;
    } else {
      L = state.lists[key] = { items: res.items, next: res.next, shown: PAGE, time: Date.now() };
    }
    if (tabById(key)) store.set("cache." + key, { items: L.items.slice(0, 300), next: L.next, time: L.time });
  } catch (e) {
    state.error = friendly(e);
  }
  state.loading = null;
  render();
}

function showMore() {
  const key = activeKey();
  const L = state.lists[key];
  if (!L) return;
  const visible = L.items.filter(allowed).length;
  if (visible > L.shown) { L.shown += PAGE; render(); }
  else if (L.next) load(key, { more: true });
}

/* ---------- rendering ---------- */
function renderTabs() {
  const nav = $("#tabs");
  nav.replaceChildren(...S.tabs.map((t) => h("button", {
    class: "tab", "aria-current": (state.channel ? t.id === "subs" : !state.search && state.tab === t.id) ? "true" : "false",
    onclick: () => selectTab(t.id)
  }, t.name)));
}

function card(v, key) {
  return h("div", { class: "card" },
    h("button", { class: "thumb", "aria-label": "Play " + v.title, onclick: () => openWatch(v, key) },
      v.thumb ? h("img", { src: v.thumb, alt: "", loading: "lazy", referrerpolicy: "no-referrer" }) : null,
      h("span", { class: "dur" }, fmtDuration(v.seconds))
    ),
    h("div", { class: "card-body" },
      h("button", { class: "card-text", onclick: () => openWatch(v, key) },
        h("p", { class: "title" }, v.title),
        h("div", { class: "meta" }, h("span", {}, v.channel), h("span", {}, ago(v.published)))
      ),
      h("button", { class: "hide-btn", onclick: () => hideChannel(v) }, "Hide")
    )
  );
}

function skeleton() {
  return h("div", { class: "list" }, Array.from({ length: 3 }, () =>
    h("div", { class: "card skeleton" }, h("div", { class: "thumb" }), h("div", { class: "line" }), h("div", { class: "line short" }))));
}

function emptyState(title, text, ...buttons) {
  return h("div", { class: "empty" }, h("h2", {}, title), text ? h("p", {}, text) : null, h("div", { class: "row", }, ...buttons));
}

function channelRow(c) {
  return h("button", { class: "chan", onclick: () => openChannel(c) },
    c.thumb ? h("img", { class: "avatar", src: c.thumb, alt: "", loading: "lazy", referrerpolicy: "no-referrer" })
            : h("span", { class: "avatar initial" }, (c.name || "?").trim().charAt(0).toUpperCase()),
    h("span", { class: "chan-name" }, c.name));
}

function videoList(key, L, kids, emptyText) {
  const visible = L.items.filter(allowed);
  const shown = visible.slice(0, L.shown);
  if (!shown.length && state.loading !== key) kids.push(emptyState("Nothing here yet", emptyText));
  else kids.push(h("div", { class: "list" }, shown.map((v) => card(v, key))));
  if (state.loading === key) kids.push(h("p", { class: "empty" }, "Loading..."));
  else if (visible.length > L.shown || L.next) kids.push(h("button", { class: "more", onclick: showMore }, "Show more"));
}

function render() {
  renderTabs();
  const input = $("#searchInput");
  input.placeholder = state.channel ? `Search ${state.channel.name}` : state.tab === "subs" ? "Search your channels" : "Search YouTube";
  $("#clearSearch").hidden = !(state.search || (state.tab === "subs" && !state.channel && state.subsFilter));
  const main = $("#content");
  const key = activeKey();
  const L = state.lists[key];
  const kids = [];

  if (!S.apiKey) {
    main.replaceChildren(emptyState("Welcome",
      "Add your free Google key in Settings to start watching.",
      h("button", { class: "primary", onclick: openSettings }, "Open Settings")));
    return;
  }

  /* channel page */
  if (state.channel) {
    const c = state.channel;
    kids.push(h("button", { class: "crumb", onclick: () => closeChannel() }, "Subscriptions"));
    kids.push(h("div", { class: "chan-head" }, channelAvatar(c), h("h2", {}, c.name)));
    const addable = S.tabs.filter((t) => t.type === "channels" && !tabHasChannel(t, c.id));
    if (addable.length) kids.push(h("div", { class: "watch-actions chan-actions" },
      addable.map((t) => h("button", { onclick: () => addChannelToTab(t.id, c) }, `Add to ${t.name}`))));
    if (state.search) kids.push(h("p", { class: "note" }, h("span", {}, `Results for "${state.search.q}"`),
      h("button", { onclick: clearSearch }, "All videos")));
    if (state.error) kids.push(h("p", { class: "note" }, h("span", {}, state.error)));
    if (!L && state.loading === key) kids.push(skeleton());
    else if (L) videoList(key, L, kids, state.search ? "No videos matched. Try other words." : "This channel has no videos that pass your filters.");
    main.replaceChildren(...kids);
    return;
  }

  if (state.search) kids.push(h("p", { class: "note" }, h("span", {}, `Results for "${state.search.q}"`)));

  /* subscriptions tab */
  if (key === "subs") {
    const subs = store.get("subs");
    if (!subs || !subs.channels.length) {
      main.replaceChildren(emptyState("Your subscriptions",
        getToken() ? "Loading your channels..." : "Sign in with Google once to bring in the channels you follow.",
        getToken() ? null : h("button", { class: "primary", onclick: signIn }, "Sign in with Google")));
      return;
    }
    const channels = subs.channels.filter((c) => !blockedIds.has(c.id));
    const f = state.subsFilter.trim().toLowerCase();

    if (f) {
      const matchCh = channels.filter((c) => c.name.toLowerCase().includes(f));
      kids.push(h("h3", { class: "section" }, "Channels"));
      kids.push(matchCh.length ? h("div", { class: "chan-list" }, matchCh.map(channelRow))
                               : h("p", { class: "hint" }, "None of your channels match."));
      const vids = L ? L.items.filter(allowed).filter((v) => (v.title + " " + v.channel).toLowerCase().includes(f)).slice(0, 30) : [];
      if (vids.length) {
        kids.push(h("h3", { class: "section" }, "Recent videos"));
        kids.push(h("div", { class: "list" }, vids.map((v) => card(v, key))));
      }
      kids.push(h("button", { class: "more", onclick: () => searchYouTube(state.subsFilter.trim()) }, `Search all of YouTube for "${state.subsFilter.trim()}"`));
      main.replaceChildren(...kids);
      return;
    }

    kids.push(h("div", { class: "seg-row" },
      h("div", { class: "seg" },
        h("button", { "aria-pressed": state.subsView === "latest" ? "true" : "false", onclick: () => setSubsView("latest") }, "Latest"),
        h("button", { "aria-pressed": state.subsView === "channels" ? "true" : "false", onclick: () => setSubsView("channels") }, `Channels ${channels.length}`)),
      h("button", { class: "link", onclick: () => (getToken() ? load("subs", { force: true }) : signIn()) }, getToken() ? "Update" : "Sign in to update")));

    if (state.subsView === "channels") {
      kids.push(h("div", { class: "chan-list" }, channels.map(channelRow)));
      main.replaceChildren(...kids);
      return;
    }
  }

  const ct = !state.search && tabById(key);
  if (ct && ct.type === "channels") {
    const cache = store.get("handles", {});
    const chans = channelLines(ct).map((l) => cache[l]).filter(Boolean);
    if (chans.length) kids.push(h("div", { class: "chips" }, chans.map((c) =>
      h("button", { class: "chip-btn", onclick: () => openChannel(c) }, channelAvatar(c), h("span", {}, c.name)))));
  }
  if (state.error) kids.push(h("p", { class: "note" }, h("span", {}, state.error)));
  if (!L && state.loading === key) { kids.push(skeleton()); main.replaceChildren(...kids); return; }
  if (L) videoList(key, L, kids, "Try refreshing, or change the words for this tab in Settings.");
  main.replaceChildren(...kids);
}

function channelAvatar(c) {
  return c.thumb ? h("img", { class: "avatar", src: c.thumb, alt: "", referrerpolicy: "no-referrer" })
                 : h("span", { class: "avatar initial" }, (c.name || "?").trim().charAt(0).toUpperCase());
}

function setSubsView(v) { state.subsView = v; store.set("subsView", v); render(); }

function openChannel(c) {
  state.channel = c; state.search = null; state.subsFilter = "";
  $("#searchInput").value = ""; $("#searchInput").blur();
  history.pushState({ channel: c.id }, "");
  window.scrollTo(0, 0);
  load("ch:" + c.id);
}

function closeChannel(fromPop = false) {
  if (!state.channel) return;
  state.channel = null; state.search = null;
  $("#searchInput").value = "";
  if (!fromPop && history.state && history.state.channel) { ignorePop = true; history.back(); }
  window.scrollTo(0, 0);
  render();
}

function clearSearch() {
  $("#searchInput").value = "";
  if (state.channel) { state.search = null; render(); return; }
  if (state.tab === "subs" && state.subsFilter) { state.subsFilter = ""; render(); return; }
  selectTab(state.tab);
}

function searchYouTube(q) {
  if (!q) return;
  state.subsFilter = "";
  state.search = { q };
  delete state.lists.search;
  window.scrollTo(0, 0);
  load("search");
}

function selectTab(id) {
  state.search = null; state.subsFilter = ""; state.channel = null; $("#searchInput").value = "";
  state.tab = id; store.set("lastTab", id);
  window.scrollTo(0, 0);
  load(id);
}

function hideChannel(v) {
  if (blockedIds.has(v.channelId)) return;
  S.blockChannels.push({ id: v.channelId, name: v.channel });
  saveSettings();
  render();
  toast(`Hidden: ${v.channel}`, 5000, { label: "Undo", fn: () => {
    S.blockChannels = S.blockChannels.filter((c) => c.id !== v.channelId);
    saveSettings(); render();
  } });
}

/* ---------- watch view ---------- */
let player = null, apiReady = null;
function loadPlayerApi() {
  if (apiReady) return apiReady;
  apiReady = new Promise((resolve) => {
    window.onYouTubeIframeAPIReady = () => resolve();
    document.head.append(h("script", { src: "https://www.youtube.com/iframe_api" }));
  });
  return apiReady;
}

async function openWatch(v, key) {
  if (S.openOnYouTube) {
    window.open("https://www.youtube.com/watch?v=" + encodeURIComponent(v.id), "_blank", "noopener");
    return;
  }
  try { player && player.destroy(); } catch {}
  player = null;
  state.watchKey = key;
  const w = $("#watch");
  w.hidden = false; w.scrollTop = 0;
  document.body.style.overflow = "hidden";
  if (!history.state || !history.state.watch) history.pushState({ watch: v.id }, "");
  $("#upNext").hidden = true;

  $("#watchInfo").replaceChildren(
    h("h2", {}, v.title),
    h("div", { class: "meta" }, h("span", {}, v.channel), h("span", {}, ago(v.published)), h("span", {}, fmtDuration(v.seconds))),
    h("div", { class: "watch-actions" },
      h("button", { onclick: () => { hideChannel(v); closeWatch(); } }, "Hide this channel"))
  );

  const wrap = $(".player-wrap");
  if (!v.embeddable) { showPlayerMessage(v, "This channel doesn't allow playing outside YouTube."); return; }
  wrap.replaceChildren(h("div", { id: "player" }));
  await loadPlayerApi();
  if ($("#watch").hidden) return;
  player = new YT.Player("player", {
    host: "https://www.youtube-nocookie.com",
    videoId: v.id,
    playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1, iv_load_policy: 3 },
    events: {
      onStateChange: (e) => { if (e.data === 0) showUpNext(v); },
      onError: (e) => { if ([101, 150, 153].includes(e.data)) showPlayerMessage(v, "This video can't play here."); }
    }
  });
}

function showPlayerMessage(v, msg) {
  $(".player-wrap").replaceChildren(h("div", { class: "player-msg" },
    h("div", {}, h("p", {}, msg),
      h("a", { class: "secondary", href: "https://www.youtube.com/watch?v=" + encodeURIComponent(v.id), target: "_blank", rel: "noopener" }, "Open on YouTube"))));
}

function showUpNext(current) {
  const L = state.lists[state.watchKey];
  if (!L) return;
  const visible = L.items.filter(allowed);
  const idx = visible.findIndex((x) => x.id === current.id);
  const picks = [...visible.slice(idx + 1), ...visible.slice(0, Math.max(idx, 0))].filter((x) => x.id !== current.id).slice(0, 4);
  if (!picks.length) return;
  const box = $("#upNext");
  box.replaceChildren(h("h3", {}, "Pick what's next"), h("div", { class: "list" }, picks.map((p) => card(p, state.watchKey))));
  box.hidden = false;
}

function closeWatch(fromPop = false) {
  const w = $("#watch");
  if (w.hidden) return;
  try { player && player.destroy(); } catch {}
  player = null;
  $(".player-wrap").replaceChildren(h("div", { id: "player" }));
  w.hidden = true;
  $("#upNext").replaceChildren(); $("#upNext").hidden = true;
  document.body.style.overflow = "";
  if (!fromPop && history.state && history.state.watch) { ignorePop = true; history.back(); }
  render();
}

/* ---------- settings sheet ---------- */
function openSettings() {
  const sheet = $("#settings");
  const f = {};
  const field = (label, el) => h("label", { class: "field" }, h("span", {}, label), el);

  f.apiKey = h("input", { type: "text", value: S.apiKey, autocapitalize: "off", autocorrect: "off", spellcheck: "false", placeholder: "AIza..." });
  f.clientId = h("input", { type: "text", value: S.clientId, autocapitalize: "off", autocorrect: "off", spellcheck: "false", placeholder: "....apps.googleusercontent.com" });
  f.min = h("input", { type: "number", inputmode: "decimal", min: "0", step: "0.5", value: String(S.minMinutes) });
  f.yt = h("input", { type: "checkbox", class: "check" });
  f.yt.checked = !!S.openOnYouTube;
  f.words = h("textarea", { placeholder: "One word or phrase per line", autocapitalize: "off" });
  f.words.value = S.blockWords || "";

  const tabFields = S.tabs.filter((t) => t.type === "search" || t.type === "channels").map((t) => {
    const ta = h("textarea", { autocapitalize: "off", autocorrect: "off", spellcheck: "false" });
    ta.value = (t.type === "channels" ? t.channels : t.q) || "";
    f["tab_" + t.id] = ta;
    if (t.type !== "channels") return field(t.name, ta);
    const bad = channelLines(t).filter((l) => unresolved.has(l));
    return h("div", {}, field(`${t.name} channels (one @handle per line)`, ta),
      bad.length ? h("p", { class: "hint" }, `Couldn't find: ${bad.join(", ")}. Check the spelling on YouTube.`) : null);
  });

  const chipList = h("div", { class: "chip-list" });
  const drawChips = () => chipList.replaceChildren(...(S.blockChannels.length
    ? S.blockChannels.map((c) => h("div", { class: "chip" }, h("span", {}, c.name),
        h("button", { onclick: () => { S.blockChannels = S.blockChannels.filter((x) => x.id !== c.id); saveSettings(); drawChips(); } }, "Unhide")))
    : [h("p", { class: "hint" }, "Tap Hide on any video to hide its channel.")]));
  drawChips();

  const signedIn = !!getToken();
  const subs = store.get("subs");

  const save = () => {
    const before = JSON.stringify(S.tabs);
    S.apiKey = f.apiKey.value.trim() || BUILT_IN.apiKey;
    S.clientId = f.clientId.value.trim() || BUILT_IN.clientId;
    S.minMinutes = Math.max(0, Number(f.min.value) || 0);
    S.blockWords = f.words.value;
    S.openOnYouTube = f.yt.checked;
    S.tabs.forEach((t) => { if (f["tab_" + t.id]) { if (t.type === "channels") t.channels = f["tab_" + t.id].value; else t.q = f["tab_" + t.id].value; } });
    if (JSON.stringify(S.tabs) !== before) S.tabs.forEach((t) => { store.del("cache." + t.id); delete state.lists[t.id]; });
    saveSettings();
    closeSettings();
    toast("Saved");
    load(activeKey());
  };

  sheet.replaceChildren(h("div", { class: "sheet-inner" },
    h("div", { class: "sheet-head" },
      h("button", { onclick: closeSettings }, "Cancel"),
      h("h2", {}, "Settings"),
      h("button", { onclick: save }, "Save")),

    h("div", { class: "group" },
      h("h3", {}, "YouTube account"),
      h("p", { class: "hint" }, signedIn
        ? "Signed in. Sign-in lasts about an hour; your feed stays saved after that."
        : (subs ? `Your ${subs.channels.length} channels are saved. Sign in to update them.` : "Sign in once to load your subscriptions.")),
      h("div", { class: "row" },
        signedIn ? h("button", { class: "secondary", onclick: () => { signOut(); closeSettings(); } }, "Sign out")
                 : h("button", { class: "primary", onclick: () => { save(); signIn(); } }, "Sign in with Google"))),

    h("div", { class: "group" },
      h("h3", {}, "Playback"),
      h("label", { class: "toggle" },
        h("span", {}, h("strong", {}, "Open videos on YouTube"),
          h("span", { class: "hint" }, "Saves to your YouTube history. Turn off to play here on this page instead (no history).")),
        f.yt)),

    h("div", { class: "group" },
      h("h3", {}, "Filters"),
      h("p", { class: "hint" }, "Strict SafeSearch is always on. Videos shorter than this are hidden, so Shorts never show."),
      field("Minimum length (minutes)", f.min),
      field("Blocked words", f.words)),

    h("div", { class: "group" },
      h("h3", {}, "Hidden channels"),
      chipList),

    h("div", { class: "group" },
      h("h3", {}, "Tab topics"),
      h("p", { class: "hint" }, "Search tabs: each line is a search. Channel tabs: each line is a channel's @handle, and the tab shows their newest videos. You can also open any channel and tap Add to AI."),
      ...tabFields),

    h("div", { class: "group" },
      h("h3", {}, "Google keys"),
      h("p", { class: "hint" }, "Saved only on this phone."),
      field("API key", f.apiKey),
      field("OAuth Client ID", f.clientId)),

    h("div", { class: "group" },
      h("h3", {}, "Backup"),
      h("p", { class: "hint" }, "Copy your settings somewhere safe, like Notes, in case this phone clears website data."),
      h("div", { class: "row" },
        h("button", { class: "secondary", onclick: copySettings }, "Copy settings"),
        h("button", { class: "secondary", onclick: restoreSettings }, "Restore settings")))
  ));
  sheet.hidden = false; sheet.scrollTop = 0;
  document.body.style.overflow = "hidden";
}
function closeSettings() { $("#settings").hidden = true; if ($("#watch").hidden) document.body.style.overflow = ""; }

async function copySettings() {
  const text = btoa(unescape(encodeURIComponent(JSON.stringify(S))));
  try { await navigator.clipboard.writeText(text); toast("Settings copied. Paste them into Notes."); }
  catch { window.prompt("Copy this text and keep it in Notes:", text); }
}
function restoreSettings() {
  const text = window.prompt("Paste the settings text you saved:");
  if (!text) return;
  try {
    const obj = JSON.parse(decodeURIComponent(escape(atob(text.trim()))));
    S = withBuiltIn(Object.assign(loadSettings(), obj));
    saveSettings();
    state.lists = {};
    S.tabs.forEach((t) => store.del("cache." + t.id));
    closeSettings(); toast("Settings restored"); load(activeKey());
  } catch { toast("That text didn't work. Try copying it again."); }
}

/* ---------- events ---------- */
$("#searchForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $("#searchInput").value.trim();
  $("#searchInput").blur();
  if (!q) return;
  if (state.channel) {
    state.search = { q };
    delete state.lists["chs:" + state.channel.id];
    window.scrollTo(0, 0);
    load("chs:" + state.channel.id);
  } else if (state.tab === "subs" && !state.search) {
    state.subsFilter = q; render();
  } else {
    searchYouTube(q);
  }
});
$("#searchInput").addEventListener("input", (e) => {
  if (state.tab === "subs" && !state.channel && !state.search) { state.subsFilter = e.target.value; render(); }
});
$("#clearSearch").addEventListener("click", clearSearch);
$("#settingsBtn").addEventListener("click", openSettings);
$("#refreshBtn").addEventListener("click", () => { window.scrollTo(0, 0); load(activeKey(), { force: true }); });
$("#backBtn").addEventListener("click", () => closeWatch());
window.addEventListener("popstate", () => {
  if (ignorePop) { ignorePop = false; return; }
  if (!$("#watch").hidden) closeWatch(true);
  else if (state.channel) closeChannel(true);
});

/* ---------- start ---------- */
buildFilter();
if (!tabById(state.tab)) state.tab = S.tabs[0].id;
const justSignedIn = handleRedirect();
if (justSignedIn) { state.tab = "subs"; load("subs", { force: true }); toast("Signed in"); }
else load(state.tab);
