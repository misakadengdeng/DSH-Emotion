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

export function sanitizeText(text, redact = true, maxLen = 80) {
  if (!text || typeof text !== 'string') return '';
  let out = text.replace(/\s+/g, ' ').trim();
  if (redact) {
    // 简单脱敏：邮箱、手机号、长 token/密钥样式串
    out = out
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
      .replace(/\b(?:sk-|ghp_|Bearer\s+)[A-Za-z0-9_-]{8,}\b/gi, '[secret]')
      .replace(/\b1[3-9]\d{9}\b/g, '[phone]');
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
