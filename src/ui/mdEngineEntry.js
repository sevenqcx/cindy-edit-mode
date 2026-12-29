import { marked } from 'marked';

export function parseMarkdown(body) {
  return marked.parse(body || '', { gfm: true, breaks: true });
}
