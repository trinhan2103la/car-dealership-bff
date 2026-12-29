/** Regex User-Agent của bot đã biết (Req 18.5). User-Agent trống/thiếu coi là bot; tránh từ khóa chung như `http`, `client`. */
export const BOT_USER_AGENT_PATTERNS: readonly RegExp[] = [
  /bot\b/i,
  /crawl/i,
  /spider/i,
  /slurp/i,
  /scrap(?:er|y)/i,
  /headless/i,
  /lighthouse/i,
  /pagespeed/i,
  /pingdom/i,
  /uptimerobot/i,
  /facebookexternalhit/i,
  /bingpreview/i,
  /mediapartners/i,
  /petalsearch/i,
  /ahrefs/i,
  /semrush/i,
  /(?:^|[\s(])curl\//i,
  /wget\//i,
  /python-requests/i,
  /python-urllib/i,
  /aiohttp/i,
  /go-http-client/i,
  /java\/\d/i,
  /apache-httpclient/i,
  /libwww-perl/i,
  /node-fetch/i,
  /undici/i,
  /axios\//i,
  /postmanruntime/i,
  /phantomjs/i,
  /playwright/i,
  /puppeteer/i,
  /selenium/i,
];

export function isBotUserAgent(userAgent: string | undefined): boolean {
  if (userAgent === undefined || userAgent.trim() === '') return true;
  return BOT_USER_AGENT_PATTERNS.some((pattern) => pattern.test(userAgent));
}
