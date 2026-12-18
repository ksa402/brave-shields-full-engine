// Twitch ad-blocking helpers shared by MV2 and MV3.
// Stream-swap script (vaft) is vendored from ryanbr/TwitchAdSolutions (MIT).

export function isTwitchHost (host) {
  return host === 'twitch.tv' || host.endsWith('.twitch.tv')
}

export function shouldBlockTwitchAds (host, siteSettings, globalSettings) {
  return !!globalSettings.twitchAdblock &&
    isTwitchHost(host) &&
    !!siteSettings.shields &&
    siteSettings.adblock !== 'off'
}

// Hides Twitch Stream Display Ads (L-bar / lower-third / side-by-side banners)
// and pins the player back to full size so it never shrinks into a corner.
export const TWITCH_SDA_CSS = [
  '.stream-display-ad__wrapper,',
  '.stream-display-ad__container,',
  '[data-test-selector="sda-wrapper"],',
  '[data-a-target="video-ad-label"],',
  '[data-a-target="video-ad-countdown"],',
  'button[aria-label="Learn more about this ad"] { display: none !important; }',
  '.video-player--stream-display-ad_lower-third,',
  '.video-player--stream-display-ad_side-by-side,',
  '.video-player__container[class*="stream-display-ad"] {',
  '  width: 100% !important; height: 100% !important; inset: 0 !important; transform: none !important;',
  '}'
].join('\n')
