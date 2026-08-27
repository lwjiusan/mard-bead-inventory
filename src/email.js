export async function sendActionEmail(env, { to, subject, title, text, actionUrl, actionLabel }) {
  if (!env.EMAIL) {
    if (env.APP_ENV === 'production') throw new Error('尚未配置Cloudflare邮件发送服务');
    return { testUrl: actionUrl };
  }

  const from = env.EMAIL_FROM || 'no-reply@example.com';
  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#222">
    <div style="max-width:560px;margin:30px auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px">
      <h2>${escapeHtml(title)}</h2><p>${escapeHtml(text)}</p>
      <p><a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:12px 18px;background:#667eea;color:#fff;text-decoration:none;border-radius:8px">${escapeHtml(actionLabel)}</a></p>
      <p style="font-size:12px;color:#777;word-break:break-all">如果按钮无法打开，请复制此链接：${escapeHtml(actionUrl)}</p>
    </div></body></html>`;
  await env.EMAIL.send({ from, to, subject, html, text: `${text}\n${actionUrl}` });
  return { testUrl: null };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[char]);
}

