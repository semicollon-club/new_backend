export async function notify(message, url = process.env.OPS_DISCORD_WEBHOOK, send = fetch) {
  if (!url) return false;
  if (!/^https:\/\/discord\.com\/api\/webhooks\/[0-9]+\/[A-Za-z0-9_.-]+$/.test(url))
    throw new Error("Invalid operations webhook configuration");
  try {
    const result = await send(url + "?wait=true", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: message.slice(0, 1900), allowed_mentions: { parse: [] } }),
    });
    if (result.ok) return true;
  } catch { /* Never expose the webhook URL or raw response in logs. */ }
  throw new Error("Operations notification failed");
}
