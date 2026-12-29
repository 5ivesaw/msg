// Visitor network/device metadata collector (Admin-only!) + Discord Webhook notifier

import { APP_CONFIG } from "./config.js?v=3005";
import { decodeHook } from "./crypto.js?v=3005";
import { formatBytes } from "./media.js?v=3005";

let cachedMeta = null;

function countryCodeToFlag(cc) {
  if (!cc || cc.length !== 2) return "";
  const upper = cc.toUpperCase();
  return String.fromCodePoint(...[...upper].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

function parseDeviceInfo() {
  const ua = navigator.userAgent || "";
  let browser = "Browser";
  if (/Edg\//.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/.test(ua)) browser = "Opera";
  else if (/Chrome\//.test(ua) && !/Chromium/.test(ua)) browser = "Chrome";
  else if (/Firefox\//.test(ua)) browser = "Firefox";
  else if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) browser = "Safari";

  let os = "Unknown OS";
  if (/Windows/.test(ua)) os = "Windows";
  else if (/Android/.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/.test(ua)) os = "iOS";
  else if (/Mac OS X/.test(ua)) os = "macOS";
  else if (/Linux/.test(ua)) os = "Linux";

  const isMobile = /Mobi|Android|iPhone|iPad/i.test(ua);
  return {
    browser,
    os,
    device: `${browser} · ${os}${isMobile ? " (Mobile)" : ""}`,
    screen: `${window.screen?.width || "?"}x${window.screen?.height || "?"}`,
    lang: navigator.language || "en",
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  };
}

async function fetchJsonTimeout(url, ms = 4200) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

export async function collectVisitorMeta(force = false) {
  if (cachedMeta && !force) return cachedMeta;
  const dev = parseDeviceInfo();
  let geo = { ip: "Unavailable", country: "Unknown", countryCode: "", flag: "", city: "", region: "", isp: "Unknown" };

  try {
    const d = await fetchJsonTimeout("https://ipwho.is/", 4200);
    if (d && d.success !== false && d.ip) {
      geo = {
        ip: d.ip,
        country: d.country || "Unknown",
        countryCode: d.country_code || "",
        flag: d.flag?.emoji || countryCodeToFlag(d.country_code),
        city: d.city || "",
        region: d.region || "",
        isp: d.connection?.isp || d.connection?.org || "Unknown"
      };
    } else throw new Error("ipwho.is failed");
  } catch {
    try {
      const d = await fetchJsonTimeout("https://get.geojs.io/v1/ip/geo.json", 4200);
      if (d && d.ip) {
        geo = {
          ip: d.ip,
          country: d.country || "Unknown",
          countryCode: d.country_code || "",
          flag: countryCodeToFlag(d.country_code),
          city: d.city || "",
          region: d.region || "",
          isp: d.organization_name || d.organization || "Unknown"
        };
      } else throw new Error("geojs failed");
    } catch {
      try {
        const d = await fetchJsonTimeout("https://api.ipify.org?format=json", 3200);
        if (d && d.ip) geo.ip = d.ip;
      } catch {}
    }
  }

  cachedMeta = { ...geo, ...dev };
  return cachedMeta;
}

function getWebhookUrl() {
  if (APP_CONFIG.webhookProxyUrl) return APP_CONFIG.webhookProxyUrl;
  return decodeHook(APP_CONFIG.hook);
}

function dataUriToBlob(dataUri) {
  const [header, b64] = dataUri.split(",");
  const mime = (header.match(/data:([^;]+)/) || [])[1] || "image/webp";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { blob: new Blob([bytes], { type: mime }), ext: mime.split("/")[1] || "webp" };
}

export async function sendDiscordNotification({
  guestPubkey,
  threadId,
  threadTitle,
  senderName,
  avatar,
  text,
  image,
  media,
  replyTo,
  meta
}) {
  const url = getWebhookUrl();
  if (!url) return false;

  const locationParts = [meta?.city, meta?.region, meta?.country].filter(Boolean);
  const locationText = `${meta?.flag ? meta.flag + " " : ""}${locationParts.join(", ") || "Unknown"}`;
  const replyLink = `${APP_CONFIG.siteUrl}/#admin/${encodeURIComponent(guestPubkey)}/${encodeURIComponent(threadId)}`;

  const cleanName = (senderName || "Anonymous").slice(0, 64);
  let desc = (text || "").trim();
  if (replyTo?.snippet) {
    desc = `> *${replyTo.author || "Reply"}:* ${replyTo.snippet.slice(0, 120)}\n\n${desc}`;
  }
  if (media) {
    const labelMap = { image: "Image", gif: "Animated GIF", video: "Video", audio: "Voice Note", file: "File" };
    const mediaTag = `**[${labelMap[media.kind] || "Attachment"} · ${formatBytes(media.size)}${media.duration ? ` · ${media.duration}s` : ""} · E2EE]**`;
    desc = desc ? `${desc}\n\n${mediaTag}` : mediaTag;
  } else if (!desc && image) {
    desc = "**[Image attachment]**";
  }
  if (desc.length > 3800) desc = desc.slice(0, 3800) + "…";

  const embed = {
    author: { name: `${cleanName} · ${threadTitle || "New chat"}`, url: replyLink },
    description: desc,
    color: 0x6d8dff,
    fields: [
      { name: "Location", value: locationText.slice(0, 120), inline: true },
      { name: "IP Address", value: `\`${meta?.ip || "Unknown"}\``, inline: true },
      { name: "ISP / Network", value: (meta?.isp || "Unknown").slice(0, 100), inline: true },
      { name: "Device", value: `${meta?.device || "Unknown"} (${meta?.screen || "?"})`.slice(0, 120), inline: true },
      { name: "Timezone", value: `${meta?.tz || "UTC"} · ${meta?.lang || "en"}`.slice(0, 80), inline: true },
      { name: "Reply Live", value: `[Open in Admin Panel →](${replyLink})`, inline: true }
    ],
    footer: { text: `5ivesaw.github.io/msg · Visitor ${guestPubkey.slice(0, 8)} · E2EE` },
    timestamp: new Date().toISOString()
  };

  const payload = { username: `${cleanName} (msg)`.slice(0, 80), embeds: [embed] };
  if (avatar && /^https?:\/\//i.test(avatar)) {
    payload.avatar_url = avatar;
    embed.author.icon_url = avatar;
  }

  // Attach small inline preview image if present
  const inlineImg = image || (media?.kind === "image" && media?.inlineData ? media.inlineData : null);
  if (inlineImg && inlineImg.startsWith("data:image/")) {
    try {
      const { blob, ext } = dataUriToBlob(inlineImg);
      const filename = `attachment.${ext}`;
      embed.image = { url: `attachment://${filename}` };
      const form = new FormData();
      form.append("payload_json", JSON.stringify(payload));
      form.append("files[0]", blob, filename);
      const res = await fetch(url, { method: "POST", body: form });
      if (res.ok || res.status === 204) return true;
      delete embed.image;
    } catch { delete embed.image; }
  }

  try {
    let res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (res.status === 429) {
      const d = await res.json().catch(() => ({}));
      await new Promise((r) => setTimeout(r, Math.min(4000, Math.ceil((d.retry_after || 1) * 1000))));
      res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    }
    return res.ok || res.status === 204;
  } catch {
    return false;
  }
}
