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
    <div class="bayan-dl-strip">
      <a
        :href="downloadUrls.mac"
        class="bayan-dl-cell"
        :class="{ 'is-recommended': recommended === 'mac' }"
        rel="noopener"
      >
        <div class="bayan-dl-head">
          <span class="bayan-dl-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
              <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.96 6.33c.67-.81 1.12-1.94 1-3.08-.96.04-2.13.64-2.82 1.45-.61.71-1.15 1.86-1 2.97 1.07.08 2.15-.54 2.82-1.34z" />
            </svg>
          </span>
          <span v-if="recommended === 'mac'" class="bayan-dl-rec">
            <span class="bayan-dl-dot" aria-hidden="true"></span>
            Recommended
          </span>
          <span v-else-if="latestTag" class="bayan-dl-ver">{{ latestTag }}</span>
        </div>
        <div class="bayan-dl-info">
          <strong>macOS</strong>
          <span>Universal · Apple Silicon &amp; Intel</span>
        </div>
        <span class="bayan-dl-action">
          <span>Download{{ latestTag ? ` ${latestTag}` : '' }}</span>
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
          </svg>
        </span>
      </a>

      <a
        :href="downloadUrls.win"
        class="bayan-dl-cell"
        :class="{ 'is-recommended': recommended === 'win' }"
        rel="noopener"
      >
        <div class="bayan-dl-head">
          <span class="bayan-dl-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
              <path d="M3 5.5 10.5 4.4v7.1H3V5.5zm8.6-1.3L21 2.8v8.7h-9.4V4.2zM3 12.6h7.5v7.1L3 18.6v-6zm8.6 0H21v8.7l-9.4-1.4v-7.3z" />
            </svg>
          </span>
          <span v-if="recommended === 'win'" class="bayan-dl-rec">
            <span class="bayan-dl-dot" aria-hidden="true"></span>
            Recommended
          </span>
          <span v-else-if="latestTag" class="bayan-dl-ver">{{ latestTag }}</span>
        </div>
        <div class="bayan-dl-info">
          <strong>Windows</strong>
          <span>Installer · .exe (64-bit)</span>
        </div>
        <span class="bayan-dl-action">
          <span>Download{{ latestTag ? ` ${latestTag}` : '' }}</span>
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
          </svg>
        </span>
      </a>

      <a
        :href="downloadUrls.linux"
        class="bayan-dl-cell"
        :class="{ 'is-recommended': recommended === 'linux' }"
        rel="noopener"
      >
        <div class="bayan-dl-head">
          <span class="bayan-dl-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="4" width="18" height="14" rx="2" />
              <path d="m7 9 3 2.5L7 14m5 0h4M8 21h8m-4-3v3" />
            </svg>
          </span>
          <span v-if="recommended === 'linux'" class="bayan-dl-rec">
            <span class="bayan-dl-dot" aria-hidden="true"></span>
            Recommended
          </span>
          <span v-else-if="latestTag" class="bayan-dl-ver">{{ latestTag }}</span>
        </div>
        <div class="bayan-dl-info">
          <strong>Linux</strong>
          <span>Desktop Archive · .tar.gz</span>
        </div>
        <span class="bayan-dl-action">
          <span>Download{{ latestTag ? ` ${latestTag}` : '' }}</span>
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 3v12m0 0-4-4m4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
          </svg>
        </span>
      </a>
    </div>

    <div class="bayan-dl-footer">
      <a :href="RELEASES_URL" class="bayan-dl-all" rel="noopener">
        View all releases &amp; server packages (macOS, Linux, Windows, .deb, .rpm) →
      </a>
    </div>
  </div>
</template>

<style scoped>
.bayan-downloads {
  margin: 0.75rem 0 0.5rem;
}

.bayan-dl-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border: 1px solid var(--bayan-line-strong, var(--vp-c-border));
  border-radius: 4px;
  overflow: hidden;
  background-color: var(--bayan-bg-elevated, var(--vp-c-bg-soft));
}

@media (max-width: 760px) {
  .bayan-dl-strip {
    grid-template-columns: 1fr;
  }
}

.bayan-dl-cell {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding: 1.4rem 1.5rem;
  border-right: 1px solid var(--bayan-line, var(--vp-c-divider));
  color: var(--bayan-ink, var(--vp-c-text-1));
  text-decoration: none !important;
  transition: background-color 0.15s ease;
}

.bayan-dl-cell:last-child {
  border-right: 0;
}

@media (max-width: 760px) {
  .bayan-dl-cell {
    border-right: 0;
    border-bottom: 1px solid var(--bayan-line, var(--vp-c-divider));
  }

  .bayan-dl-cell:last-child {
    border-bottom: 0;
  }
}

.bayan-dl-cell:hover {
  background-color: var(--bayan-bg-subtle, var(--vp-c-bg-alt));
}

.bayan-dl-cell:focus-visible {
  outline: 2px solid var(--bayan-accent, var(--vp-c-brand-1));
  outline-offset: -2px;
}

.bayan-dl-cell.is-recommended {
  background-color: var(--bayan-accent-soft, var(--vp-c-brand-soft));
}

.bayan-dl-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.bayan-dl-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--bayan-ink, var(--vp-c-text-1));
}

.bayan-dl-cell.is-recommended .bayan-dl-icon {
  color: var(--bayan-accent, var(--vp-c-brand-1));
}

.bayan-dl-rec {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-family: var(--vp-font-family-mono);
  font-size: 0.66rem;
  font-weight: 500;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--bayan-accent, var(--vp-c-brand-1));
}

.bayan-dl-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background-color: var(--bayan-accent, var(--vp-c-brand-1));
}

.bayan-dl-ver {
  font-family: var(--vp-font-family-mono);
  font-size: 0.68rem;
  color: var(--bayan-ink-faint, var(--vp-c-text-3));
}

.bayan-dl-info {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.bayan-dl-info strong {
  font-size: 1.05rem;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: var(--bayan-ink, var(--vp-c-text-1));
}

.bayan-dl-info span {
  font-size: 0.82rem;
  color: var(--bayan-ink-muted, var(--vp-c-text-2));
}

.bayan-dl-action {
  margin-top: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.55rem 0.78rem;
  border-radius: 4px;
  border: 1px solid var(--bayan-line-strong, var(--vp-c-border));
  background-color: var(--bayan-bg, var(--vp-c-bg));
  font-family: var(--vp-font-family-mono);
  font-size: 0.76rem;
  font-weight: 500;
  color: var(--bayan-ink, var(--vp-c-text-1));
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.bayan-dl-cell.is-recommended .bayan-dl-action,
.bayan-dl-cell:hover .bayan-dl-action {
  background-color: var(--bayan-accent, var(--vp-c-brand-1));
  border-color: var(--bayan-accent, var(--vp-c-brand-1));
  color: #ffffff;
}

.bayan-dl-cell.is-recommended:hover .bayan-dl-action {
  background-color: var(--bayan-accent-hover, var(--vp-c-brand-2));
  border-color: var(--bayan-accent-hover, var(--vp-c-brand-2));
}

.bayan-dl-footer {
  margin-top: 0.85rem;
}

.bayan-dl-all {
  font-family: var(--vp-font-family-mono);
  font-size: 0.74rem;
  color: var(--bayan-ink-muted, var(--vp-c-text-2));
  text-decoration: none;
  transition: color 0.15s ease;
}

.bayan-dl-all:hover {
  color: var(--bayan-accent, var(--vp-c-brand-1));
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
