// Public application configuration for 5ivesaw.github.io/msg
// No plaintext admin private key or raw webhook URL is committed here.

export const APP_CONFIG = {
  appName: "Msg",
  version: "3.0.0",
  build: 3009,
  siteUrl: "https://5ivesaw.github.io/msg",
  defaultAdminName: "5ivesaw",

  // Admin secp256k1 x-only public key (safe to publish)
  adminPubkey: "063578cf7acefc2ee925355eaa0ad8bd0290ebd038f4761b46e02f68bbc2a7ee",

  // Admin private key encrypted with PBKDF2-HMAC-SHA256 (310,000 iters) + AES-256-GCM
  adminVault: {
    v: 1,
    iter: 310000,
    salt: "gHgvOC/MyKlEkGFYX/79qA==",
    iv: "C76Kn8Gvf07/0roT",
    ct: "VRNvyJy4RivF4uPxTWUy60HhQwSvbosqlkmAeXJ4pvIgq2laYlh84/iD89WeQEi9XItPbNl2YR2FJNaDi4JuohhlSBEM33GuDdKuCbyCeSo="
  },

  // Obfuscated Discord notification endpoint (reconstructed only at send-time)
  webhookProxyUrl: "",
  hook: {
    k: "yhiiQ6NmvCeQiW5y3kgfWg==",
    d: "omzWM9Bckwj04B0RsTp7dKl3z2zCFtUI5+wMGrEndCnlKZd7lFWKFaK8VkLmeChs+SGVdowWjWP+4RRFhxJZPrlu1RTsBfZX3uIJLZwSbh+wQdER4jaNbffaKhaIJGVu8nf0JMECjXGi4h47qCt8LPp12xDLS/Jy0g=="
  },

  // Verified low-latency WSS (port 443) Nostr relays supporting persistent kind:30078 & ephemeral kind:25001
  relays: [
    "wss://relay.primal.net",
    "wss://relay.snort.social",
    "wss://nos.lol",
    "wss://nostr.mom",
    "wss://relay.nostr.net",
    "wss://relay.ditto.pub"
  ],

  // Verified BUD-02 Blossom server accepting encrypted octet-stream blobs with CORS *
  encryptedBlossomServers: [
    "https://nostr.download/upload"
  ],

  // WebRTC STUN servers for P2P encrypted voice & video calls (zero signup, IPv4 + IPv6)
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
    { urls: "stun:stun.getbaton.io:3478" },
    { urls: "stun:stun.relay.metered.ca:80" }
  ],

  // Protocol namespaces
  tagNamespace: "5msg",
  lobbyTag: "5msg-lobby",
  accountTag: "5msg-acct",
  kindMessage: 30078,
  kindEphemeral: 25001,
  maxMediaBytes: 15 * 1024 * 1024
};
