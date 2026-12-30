export function parseWorkerTitle(title) {
  if (typeof title !== 'string') return { role: '', label: '' };
  const trimmed = title.trim();
  const parts = trimmed.split(/\s*[·|]\s*/).filter(Boolean);
  if (parts.length >= 3 && /^worker$/i.test(parts[0])) {
    return { role: parts[1], label: parts.slice(2).join(' · ') };
  }
  if (parts.length === 2 && /^worker$/i.test(parts[0])) {
    return { role: parts[1], label: parts[1] };
  }
  return { role: trimmed, label: '' };
}

const jobs = new Map(Object.entries({
  developer:'开发', reviewer:'验收', designer:'设计', researcher:'调研', tester:'测试', writer:'文案',
}));

export function workerName(node, locale='zh-CN') {
  if (node.kind!=='worker') return node.role || '';
  const parsed=parseWorkerTitle(node.title);
  const role=String(parsed.label ? parsed.role : node.role || parsed.role || '').trim();
  const label=String(parsed.label && parsed.label!==parsed.role ? parsed.label : node.label || '').trim();
  const display=/^zh/i.test(locale) ? jobs.get(role.toLowerCase()) || role : role;
  return label && ![role,display,'worker'].some(v=>v.toLowerCase()===label.toLowerCase())
    ? [display,label].filter(Boolean).join(' · ') : display;
}
