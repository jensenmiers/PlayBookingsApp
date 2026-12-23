'use client'

export function navigateToUrl(url: string) {
  window.location.assign(url)
}

export function replaceUrl(url: string) {
  window.location.replace(url)
}
