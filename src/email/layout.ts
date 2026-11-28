/**
 * HTML and text bodies for every email Hangar sends. Email-safe: tables, inline styles, no web fonts, no images
 * except the workspace logo. One accent (the workspace's client colour) on the single button.
 */
export type Brand = { name: string; logo: string; accent: string; address: string };
export type Content = { heading: string; paragraphs: string[]; button?: { label: string; url: string }; footnote?: string };

export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Dark text on light accents, white on dark ones (WCAG relative luminance). */
export function textOn(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#FFFFFF';
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#1C1C1B' : '#FFFFFF';
}

const initials = (name: string) =>
  name.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w[0] ?? '')).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || 'H';

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

/** Safe http(s) or data:image URL for an href/src, otherwise empty. */
const safeUrl = (u: string) => (/^(https?:\/\/|data:image\/)/i.test(u) ? u : '');

export function renderHtml(b: Brand, c: Content, lang: string) {
  const accent = /^#[0-9a-f]{6}$/i.test(b.accent) ? b.accent : '#24476B';
  const logo = safeUrl(b.logo)
    ? `<img src="${esc(b.logo)}" width="32" height="32" alt="" style="display:block;width:32px;height:32px;border-radius:8px;border:0">`
    : `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="32" height="32" align="center" bgcolor="${accent}" style="width:32px;height:32px;border-radius:8px;background:${accent};color:${textOn(accent)};font:600 12px ${FONT}">${esc(initials(b.name))}</td></tr></table>`;
  const url = c.button && safeUrl(c.button.url);
  const button = c.button && url
    ? `<tr><td style="padding:8px 0 4px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="${accent}" style="border-radius:8px;background:${accent}">
<a href="${esc(url)}" style="display:inline-block;padding:12px 20px;font:600 15px ${FONT};color:${textOn(accent)};text-decoration:none;border-radius:8px">${esc(c.button.label)}</a></td></tr></table></td></tr>
<tr><td style="padding:12px 0 0;font:13px/1.5 ${FONT};color:#6E6E6A">${lang === 'de' ? 'Oder diesen Link öffnen:' : 'Or open this link:'}<br><a href="${esc(url)}" style="color:#3A3A38;word-break:break-all">${esc(url)}</a></td></tr>`
    : '';
  const paras = c.paragraphs.map((p) => `<tr><td style="padding:0 0 14px;font:16px/1.5 ${FONT};color:#3A3A38">${esc(p).replace(/\n/g, '<br>')}</td></tr>`).join('');
  const foot = [c.footnote, b.name, b.address].filter(Boolean).map((s) => esc(s!).replace(/\n/g, '<br>')).join('<br>');
  return `<!doctype html>
<html lang="${lang === 'de' ? 'de' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(c.heading)}</title></head>
<body style="margin:0;padding:0;background:#F7F7F6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#F7F7F6" style="background:#F7F7F6"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td style="padding:0 0 16px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="padding-right:10px">${logo}</td><td style="font:600 15px ${FONT};color:#1C1C1B">${esc(b.name)}</td></tr></table></td></tr>
<tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;border:1px solid #E6E6E3;border-radius:12px;padding:28px 28px 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="padding:0 0 14px;font:600 22px/1.3 ${FONT};color:#1C1C1B">${esc(c.heading)}</td></tr>
${paras}${button}
</table></td></tr>
<tr><td style="padding:16px 4px 0;font:12px/1.5 ${FONT};color:#6E6E6A">${foot}</td></tr>
</table></td></tr></table>
</body></html>`;
}

export function renderText(b: Brand, c: Content) {
  const parts = [c.heading, '', ...c.paragraphs.flatMap((p) => [p, ''])];
  if (c.button) parts.push(`${c.button.label}: ${c.button.url}`, '');
  return [...parts, '-- ', c.footnote, b.name, b.address].filter((x) => x != null && x !== undefined).join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}
