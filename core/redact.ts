const RULES: [string, RegExp][] = [
  ["anthropic-api-key", /\b(sk-ant-api03-[a-zA-Z0-9_\-]{93}AA)(?:[\x60'"\s;]|\\[nr]|$)/g],
  ["anthropic-admin-api-key", /\b(sk-ant-admin01-[a-zA-Z0-9_\-]{93}AA)(?:[\x60'"\s;]|\\[nr]|$)/g],
  ["aws-access-token", /\b((?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA)[A-Z2-7]{16})\b/g],
  ["github-app-token", /(?:ghu|ghs)_[0-9a-zA-Z]{36}/g],
  ["github-fine-grained-pat", /github_pat_\w{82}/g],
  ["github-oauth", /gho_[0-9a-zA-Z]{36}/g],
  ["github-pat", /ghp_[0-9a-zA-Z]{36}/g],
  ["github-refresh-token", /ghr_[0-9a-zA-Z]{36}/g],
  ["linear-api-key", /lin_api_[a-zA-Z0-9]{40}/g],
  ["npm-access-token", /\b(npm_[a-z0-9]{36})(?:[\x60'"\s;]|\\[nr]|$)/gi],
  ["openai-api-key", /\b(sk-(?:proj|svcacct|admin)-(?:[A-Za-z0-9_-]{74}|[A-Za-z0-9_-]{58})T3BlbkFJ(?:[A-Za-z0-9_-]{74}|[A-Za-z0-9_-]{58})\b|sk-[a-zA-Z0-9]{20}T3BlbkFJ[a-zA-Z0-9]{20})(?:[\x60'"\s;]|\\[nr]|$)/g],
  ["private-key", /-----BEGIN[ A-Z0-9_-]{0,100}PRIVATE KEY(?: BLOCK)?-----[\s\S-]{64,}?KEY(?: BLOCK)?-----/gi],
  ["slack-app-token", /xapp-\d-[A-Z0-9]+-\d+-[a-z0-9]+/gi],
  ["slack-bot-token", /xoxb-[0-9]{10,13}-[0-9]{10,13}[a-zA-Z0-9-]*/g],
  ["slack-user-token", /xox[pe](?:-[0-9]{10,13}){3}-[a-zA-Z0-9-]{28,34}/g],
  ["slack-webhook-url", /(?:https?:\/\/)?hooks.slack.com\/(?:services|workflows|triggers)\/[A-Za-z0-9+/]{43,56}/g],
];

export function redactSecrets(text: string): string {
  let out = text;
  for (const [id, re] of RULES) {
    out = out.replace(re, (m: string, g1: unknown) => (typeof g1 === "string" ? m.replace(g1, `[REDACTED:${id}]`) : `[REDACTED:${id}]`));
  }
  return out;
}
