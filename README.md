# GGplay (Stremio Addon) 🎮🎬

A high-performance Stremio Addon designed for **direct HTTP & HLS streaming** of Movies and TV Series with **4K UHD and 1080p** resolution support.

> **Zero BitTorrent / Zero P2P**: All streams are delivered over standard HTTP/HTTPS directly from cloud CDNs. No torrent trackers, no peer-to-peer uploading, and no external debrid subscription required.

---

## ✨ Features (v1.0.0)

- **TV Series & Movies**: Full support for episodic TV series (Season/Episode tracking) and feature films.
- **4K UHD & 1080p Full HD**: Automatic detection and priority ranking for **4K Ultra HD (2160p)**, **1080p**, **720p**, and **Auto Adaptive** streams.
- **Multi-Source Engine**:
  - **Vidlink Provider**: Resilient datacenter-friendly direct streams with multiple audio tracks and multilingual subtitles.
  - **Videasy Network**: High-speed multi-quality streams (4K 2160p, 1080p, 720p, 480p) for movies and series.
  - **Cinejoy Network**: Multi-CDN streaming with 4K HEVC and Dolby Digital Plus 5.1 audio support.
  - **VixSrc Network**: Multi-rendition HLS playlists with embedded language options.
  - **VAPlayer**: High-speed CDN mirror links for movies.
  - **DirectWeb**: Direct 4K UHD reference demos and open cinema archives.
- **Security & Hardening**:
  - **SSRF Protection**: Blocks internal IP ranges (`127.0.0.1`, `10.0.0.0/8`, `192.168.0.0/16`, AWS/GCP `169.254.169.254`).
  - **HMAC Signed Proxy URLs**: Proxy routes require an HMAC-SHA256 signature and expiration check, preventing open relay exploitation.
  - **CRLF & Header Sanitization**: Strips newline injections and strictly validates IMDb IDs (`^tt\d{7,10}$`).
  - **LRU Bounded Cache**: Auto-evicting memory cache prevents memory leaks in serverless runtimes.
- **Direct Playback**: Serves direct CDN links where supported, bypassing serverless timeouts and eliminating buffering.

---

## ⚡ Deployment on Vercel

The addon is deployed and runs 24/7 in the cloud.

* **Production URL:** `https://ggplay-gf.vercel.app`
* **Stremio Manifest URL:** `https://ggplay-gf.vercel.app/manifest.json`

### Installing on Stremio (Mobile, TV, or Desktop)

1. Open **Stremio** on your device.
2. Go to the **Addons** tab (the puzzle icon).
3. In the search bar at the top, paste:
   ```
   https://ggplay-gf.vercel.app/manifest.json
   ```
4. Tap **Install**.

---

## 💻 Local Testing & Verification

Run the automated test suite locally to verify all endpoints and security protections:
```powershell
npm test
```

To run locally on port 7000:
```powershell
npm start
```

---

## ⚖️ Legal & Privacy Disclaimer

- **No Media Hosting**: This addon does not host, upload, store, cache, or retransmit any video files or audiovisual content.
- **Index Aggregation Only**: All media links are retrieved on-demand from publicly indexed third-party sources over standard HTTP.
- **Client Playback**: Video playback occurs directly between the user's client media player and third-party content distribution networks.
- **No Personal Logging**: This application operates a strict zero-log policy. It does not track, log, or store user IP addresses, request queries, or viewing history.
