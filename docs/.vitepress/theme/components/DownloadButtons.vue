<script setup lang="ts">
import { onMounted, ref } from 'vue'

interface GitHubAsset {
  name: string
  browser_download_url: string
}

interface GitHubRelease {
  tag_name?: string
  assets?: GitHubAsset[]
}

type PlatformKey = 'mac' | 'win' | 'linux'

const RELEASES_URL = 'https://github.com/ahmad-moussawi/bayan/releases/latest'
const LATEST_API_URL = 'https://api.github.com/repos/ahmad-moussawi/bayan/releases/latest'

const recommended = ref<PlatformKey | null>(null)
const latestTag = ref<string | null>(null)
const downloadUrls = ref<Record<PlatformKey, string>>({
  mac: RELEASES_URL,
  win: RELEASES_URL,
  linux: RELEASES_URL,
})

function detectPlatform(): PlatformKey | null {
  if (typeof navigator === 'undefined') return null
  const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
  const hint = `${uaData?.platform ?? ''} ${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`.toLowerCase()
  if (hint.includes('win')) return 'win'
  if (hint.includes('mac') || hint.includes('darwin')) return 'mac'
  if (hint.includes('linux')) return 'linux'
  return null
}

function findAssetUrl(assets: GitHubAsset[], patterns: RegExp[]): string | null {
  for (const pattern of patterns) {
    const match = assets.find((asset) => pattern.test(asset.name))
    if (match?.browser_download_url) return match.browser_download_url
  }
  return null
}

onMounted(async () => {
  recommended.value = detectPlatform()

  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 4000)

  try {
    const res = await fetch(LATEST_API_URL, {
      signal: controller.signal,
      headers: { Accept: 'application/vnd.github+json' },
    })
    if (!res.ok) return

    const release = (await res.json()) as GitHubRelease
    const assets = Array.isArray(release.assets) ? release.assets : []

    if (release.tag_name) {
      latestTag.value = release.tag_name
    }

    const macUrl = findAssetUrl(assets, [/^Bayan_.*_darwin_universal\.zip$/i])
    const winUrl = findAssetUrl(assets, [
      /^bayan-desktop_.*_windows_amd64-setup\.exe$/i,
      /^bayan-desktop_.*_windows_amd64\.exe$/i,
    ])
    const linuxUrl = findAssetUrl(assets, [/^bayan-desktop_.*_linux_amd64\.tar\.gz$/i])

    downloadUrls.value = {
      mac: macUrl ?? RELEASES_URL,
      win: winUrl ?? RELEASES_URL,
      linux: linuxUrl ?? RELEASES_URL,
    }
  } catch {
    // Keep fallback links to the latest GitHub Releases page.
  } finally {
    window.clearTimeout(timeout)
  }
})
</script>

<template>
  <div class="bayan-downloads">
    <div class="bayan-downloads-grid">
      <a
        :href="downloadUrls.mac"
        class="bayan-download-card"
        :class="{ 'is-recommended': recommended === 'mac' }"
        rel="noopener"
      >
        <div class="bayan-card-top">
          <span class="bayan-platform-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
              <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.96 6.33c.67-.81 1.12-1.94 1-3.08-.96.04-2.13.64-2.82 1.45-.61.71-1.15 1.86-1 2.97 1.07.08 2.15-.54 2.82-1.34z" />
            </svg>
          </span>
          <span v-if="recommended === 'mac'" class="bayan-badge">Recommended</span>
        </div>
        <div class="bayan-card-body">
          <strong class="bayan-platform-title">macOS</strong>
          <span class="bayan-platform-meta">Universal · Apple Silicon &amp; Intel</span>
        </div>
        <span class="bayan-card-cta">
          Download{{ latestTag ? ` ${latestTag}` : '' }}
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
          </svg>
        </span>
      </a>

      <a
        :href="downloadUrls.win"
        class="bayan-download-card"
        :class="{ 'is-recommended': recommended === 'win' }"
        rel="noopener"
      >
        <div class="bayan-card-top">
          <span class="bayan-platform-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <path d="M3 5.5 10.5 4.4v7.1H3V5.5zm8.6-1.3L21 2.8v8.7h-9.4V4.2zM3 12.6h7.5v7.1L3 18.6v-6zm8.6 0H21v8.7l-9.4-1.4v-7.3z" />
            </svg>
          </span>
          <span v-if="recommended === 'win'" class="bayan-badge">Recommended</span>
        </div>
        <div class="bayan-card-body">
          <strong class="bayan-platform-title">Windows</strong>
          <span class="bayan-platform-meta">Installer · .exe (64-bit)</span>
        </div>
        <span class="bayan-card-cta">
          Download{{ latestTag ? ` ${latestTag}` : '' }}
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
          </svg>
        </span>
      </a>

      <a
        :href="downloadUrls.linux"
        class="bayan-download-card"
        :class="{ 'is-recommended': recommended === 'linux' }"
        rel="noopener"
      >
        <div class="bayan-card-top">
          <span class="bayan-platform-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="4" width="18" height="14" rx="2" />
              <path d="m7 9 3 2.5L7 14m5 0h4M8 21h8m-4-3v3" />
            </svg>
          </span>
          <span v-if="recommended === 'linux'" class="bayan-badge">Recommended</span>
        </div>
        <div class="bayan-card-body">
          <strong class="bayan-platform-title">Linux</strong>
          <span class="bayan-platform-meta">Desktop Archive · .tar.gz</span>
        </div>
        <span class="bayan-card-cta">
          Download{{ latestTag ? ` ${latestTag}` : '' }}
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
          </svg>
        </span>
      </a>
    </div>

    <div class="bayan-downloads-footer">
      <a :href="RELEASES_URL" class="bayan-all-releases" rel="noopener">
        View all releases &amp; server packages (macOS, Linux, Windows, .deb, .rpm) →
      </a>
    </div>
  </div>
</template>

<style scoped>
.bayan-downloads {
  margin: 1.5rem 0 2rem;
}

.bayan-downloads-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1rem;
}

@media (max-width: 760px) {
  .bayan-downloads-grid {
    grid-template-columns: 1fr;
  }
}

.bayan-download-card {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  padding: 1.25rem;
  border-radius: 12px;
  border: 1px solid var(--vp-c-border);
  background-color: var(--vp-c-bg-soft);
  color: var(--vp-c-text-1);
  text-decoration: none !important;
  transition: border-color 0.2s ease, transform 0.2s ease, box-shadow 0.2s ease;
}

.bayan-download-card:hover {
  border-color: var(--vp-c-brand-1);
  transform: translateY(-2px);
  box-shadow: 0 8px 24px rgba(36, 97, 234, 0.12);
}

.bayan-download-card:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.bayan-download-card.is-recommended {
  border-color: var(--vp-c-brand-1);
  background: linear-gradient(180deg, var(--vp-c-brand-soft) 0%, var(--vp-c-bg-soft) 100%);
}

.bayan-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.bayan-platform-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background-color: var(--vp-c-bg);
  border: 1px solid var(--vp-c-border);
  color: var(--vp-c-text-1);
}

.bayan-download-card.is-recommended .bayan-platform-icon {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.bayan-badge {
  font-size: 0.7rem;
  font-weight: 600;
  line-height: 1;
  padding: 0.32rem 0.55rem;
  border-radius: 999px;
  background-color: var(--vp-c-brand-1);
  color: #ffffff;
}

.bayan-card-body {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.bayan-platform-title {
  font-size: 1.05rem;
  font-weight: 600;
  color: var(--vp-c-text-1);
}

.bayan-platform-meta {
  font-size: 0.85rem;
  color: var(--vp-c-text-2);
}

.bayan-card-cta {
  margin-top: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  padding: 0.58rem 0.9rem;
  border-radius: 8px;
  font-size: 0.88rem;
  font-weight: 600;
  background-color: var(--vp-c-bg);
  border: 1px solid var(--vp-c-border);
  color: var(--vp-c-text-1);
  transition: background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease;
}

.bayan-download-card.is-recommended .bayan-card-cta,
.bayan-download-card:hover .bayan-card-cta {
  background-color: var(--vp-c-brand-1);
  border-color: var(--vp-c-brand-1);
  color: #ffffff;
}

.bayan-download-card.is-recommended:hover .bayan-card-cta {
  background-color: var(--vp-c-brand-2);
  border-color: var(--vp-c-brand-2);
}

.bayan-downloads-footer {
  margin-top: 0.95rem;
  text-align: center;
}

.bayan-all-releases {
  font-size: 0.88rem;
  font-weight: 500;
  color: var(--vp-c-brand-1);
  text-decoration: none;
}

.bayan-all-releases:hover {
  text-decoration: underline;
}
</style>
