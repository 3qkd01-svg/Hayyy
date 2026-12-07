export const PLAN1_URL = 'https://hay8888.ink/mobile/?platfrom=app&device=native#/';

// Keep login verification and envelope controls visible; skip decorative media.
export function shouldSkipMedia(request) {
  if (!['image', 'media'].includes(request.resourceType())) return false;
  return !/(captcha|challenge|turnstile|recaptcha|hcaptcha|verification|verify|geetest|arkose|funcaptcha|redbag|redpack|hongbao|img_rp_)/i.test(request.url());
}

export function isTracker(request) {
  try {
    const host = new URL(request.url()).hostname;
    return /^(www\.)?googletagmanager\.com$|^connect\.facebook\.net$|(^|\.)hotjar\.com$|^plausible\.qmcapp\.com$/i.test(host);
  } catch { return false; }
}

// Read only the UI's login flag. No cookie, password or token is exported.
export function loginFlag() {
  const root = document.querySelector('#app')?.__vue__;
  const flag = root?.$store?.getters?.['user/loginStatus'];
  return flag === true || flag === 1;
}
