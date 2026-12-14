import crypto from 'node:crypto';

export function nowIso() {
  return new Date().toISOString();
}

export function genId(prefix = 'em') {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function round1(value) {
  return Math.round(value * 10) / 10;
}

// 常见密钥 / 凭据样式（按顺序套用；命中替换为 [secret]/[email]/[phone]）
const BUILTIN_REDACTIONS = [
  { re: /(https?:\/\/[^\s/:@]+:)[^\s/@]+@/g, to: '$1[secret]@' },
  { re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, to: '[email]' },
  { re: /\b(?:sk|rk)-[A-Za-z0-9_-]{8,}\b/g, to: '[secret]' },
  { re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{10,}\b/g, to: '[secret]' },
  { re: /\bgithub_pat_[A-Za-z0-9_]{10,}\b/g, to: '[secret]' },
  { re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, to: '[secret]' },
  { re: /\bAIza[0-9A-Za-z_-]{20,}\b/g, to: '[secret]' },
  { re: /\bxox[a-z]-[A-Za-z0-9-]{10,}\b/g, to: '[secret]' },
  { re: /\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g, to: '[secret]' },
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{4,}\b/g, to: '[secret]' },
  { re: /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g, to: '[secret]' },
  { re: /\b1[3-9]\d{9}\b/g, to: '[phone]' },
];

function compileExtraPatterns(extraPatterns) {
  if (!Array.isArray(extraPatterns)) return [];
  const out = [];
  for (const p of extraPatterns.slice(0, 50)) {
    if (typeof p !== 'string') continue;
    const src = p.trim();
    if (!src || src.length > 200) continue;
    try { out.push({ re: new RegExp(src, 'g'), to: '[redacted]' }); } catch { /* 无效规则跳过 */ }
  }
  return out;
}

export function sanitizeText(text, redact = true, maxLen = 80, extraPatterns = []) {
  if (!text || typeof text !== 'string') return '';
  let out = text.replace(/\s+/g, ' ').trim();
  if (redact) {
    for (const { re, to } of BUILTIN_REDACTIONS) out = out.replace(re, to);
    for (const { re, to } of compileExtraPatterns(extraPatterns)) out = out.replace(re, to);
  }
  if (out.length > maxLen) {
    out = out.slice(0, maxLen) + '…';
  }
  return out;
}

export function extractUserText(ev) {
  const d = ev?.data;
  if (!d) return '';
  if (typeof d.text === 'string') return d.text;
  if (typeof d.content === 'string') return d.content;
  if (Array.isArray(d.content)) {
    return d.content
      .filter((c) => c && (c.type === 'text' || typeof c.text === 'string'))
      .map((c) => c.text || '')
      .join('\n');
  }
  if (d.message && Array.isArray(d.message.content)) {
    return d.message.content
      .filter((c) => c && c.type === 'text')
      .map((c) => c.text || '')
      .join('\n');
  }
  return '';
}

export function extractAssistantText(ev) {
  const d = ev?.data;
  if (!d) return '';
  if (d.message && Array.isArray(d.message.content)) {
    return d.message.content
      .filter((c) => c && c.type === 'text')
      .map((c) => c.text || '')
      .join('\n');
  }
  if (Array.isArray(d.content)) {
    return d.content
      .filter((c) => c && c.type === 'text')
      .map((c) => c.text || '')
      .join('\n');
  }
  if (typeof d.text === 'string') return d.text;
  return '';
}
