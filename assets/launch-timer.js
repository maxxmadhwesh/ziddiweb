/**
 * Ziddi Top Announcement Banner Controller
 * Keeps the standard live App Store / Google Play banner clean across all pages.
 */

(function () {
  function ensureStandardTopBanner() {
    const banner = document.querySelector('.top-announcement-banner');
    if (!banner) return;

    banner.style.background = '';
    banner.style.borderBottom = '';
    banner.style.boxShadow = '';

    const badge = banner.querySelector('.banner-badge');
    if (badge) {
      badge.innerHTML = '🎉 APP IS LIVE';
      badge.style.background = '';
      badge.style.color = '';
      badge.style.fontWeight = '';
      badge.style.boxShadow = '';
    }

    const existing = document.getElementById('launchModalBackdrop');
    if (existing) existing.remove();
  }

  window.openLaunchModal = function () {};
  window.closeLaunchModal = function () {};

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureStandardTopBanner);
  } else {
    ensureStandardTopBanner();
  }
})();
